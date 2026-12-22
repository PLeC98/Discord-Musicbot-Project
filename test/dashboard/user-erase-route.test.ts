// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/dashboard/routes/user-erase.ts: 운영자의 대행 삭제. 운영자만, 삭제는 최근 로그인만, 자기 자신과 형식이 틀린 id 는 거절.
// 미리 보기는 디스코드 이름 조회의 세 경우(찾음, 없음, 실패)와 지금 DB 에 남은 것, 삭제는 본인 삭제와 같은 유스케이스(via operator). 감사 기록에는 대상 id 만 남고 이름은 남지 않는다

// 운영자 id 는 모듈을 불러올 때 읽는다
process.env.OWNER_ID = "100000000000000001";

import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";

const { listenForFetch, baseUrl } = await import("../helpers/listen.ts");
const { fake, fakeBot } = await import("../helpers/fake.ts");
const { openTempStore } = await import("../helpers/temp-store.ts");
const { userEraseRouter } = await import("../../src/dashboard/routes/user-erase.ts");
const { RECENT_LOGIN_MS } = await import("../../src/dashboard/middleware/recent-login.ts");
const userSettings = await import("../../src/store/user-settings.ts");
const accountErasures = await import("../../src/store/account-erasures.ts");
const { listeningDb } = await import("../../src/store/listening-db.ts");
const audit = await import("../../src/infra/log/audit.ts");
const { _useKey } = await import("../../src/store/secrets.ts");
const { default: config } = await import("../../src/config/index.ts");
const { RESTJSONErrorCodes } = await import("discord.js");

const OWNER = "100000000000000001";
const FOUND = "200000000000000002";
const MISSING = "300000000000000003";
const FAILING = "400000000000000004";

const store = openTempStore("user-erase-route-");
const auditDir = path.join(store.dir, "audit");
_useKey(Buffer.alloc(32, 9).toString("base64"));
audit.startAudit({ dir: auditDir, days: 365 });
let loginAt = Date.now();
let sessionUser = { id: OWNER, username: "운영자" };

const fetched: string[] = [];
const ended: string[] = [];
const bot = fakeBot({
  client: {
    users: {
      fetch: async (id: string, options: { force?: boolean; cache?: boolean }) => {
        fetched.push(`${id}:${options.force}:${options.cache}`);
        if (id === MISSING) throw Object.assign(new Error("Unknown User"), { code: RESTJSONErrorCodes.UnknownUser });
        if (id === FAILING) throw Object.assign(new Error("fetch failed"), { code: "ECONNRESET" });
        return { username: "찾은사람", displayAvatarURL: () => "https://cdn.discordapp.com/avatars/x.png" };
      },
    },
  },
});
bot.accounts = { endSessions: (id: string) => (ended.push(id), 0) };

const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  req.session = fake<typeof req.session>({ user: sessionUser, loginAt });
  next();
});
app.use("/api/admin/users", userEraseRouter);
app.locals.bot = bot;
const server = await listenForFetch(app);
const base = `${baseUrl(server)}/api/admin/users`;
after(() => {
  server.close();
  audit.stopAudit();
  _useKey();
  store.close();
});

type Json = Record<string, unknown> & { code?: string };
const post = async (pathname: string, body: unknown) => {
  const res = await fetch(`${base}/${pathname}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: res.status, json: (await res.json()) as Json };
};
const putPersonal = (userId: string, id: string) => listeningDb.get().prepare("INSERT INTO personal_plays (user_id, play_id, guild_id, item_key, kind, started_at, ended_at, recorded_from) VALUES (?, ?, 'g1', ?, 'track', 1000, 2000, 1000)").run(userId, id, `yt:${id}`);
const auditLines = () =>
  fs
    .readdirSync(auditDir)
    .filter((name) => name.startsWith("audit-"))
    .flatMap((name) => fs.readFileSync(path.join(auditDir, name), "utf8").split("\n").filter(Boolean))
    .map((line) => JSON.parse(line) as { action: string; subjects?: string[]; result: string });

test("형식이 틀린 id 는 user-id-invalid, 운영자가 아니면 막힌다", async () => {
  for (const userId of ["abc", "12345", "1".repeat(21), 1234567890]) {
    assert.deepEqual([(await post("lookup", { userId })).json.code, (await post("erase", { userId })).json.code], ["user-id-invalid", "user-id-invalid"], String(userId));
  }
  sessionUser = { id: "900000000000000009", username: "다른 사람" };
  try {
    assert.equal((await post("lookup", { userId: FOUND })).status, 403);
    assert.equal((await post("erase", { userId: FOUND })).status, 403);
  } finally {
    sessionUser = { id: OWNER, username: "운영자" };
  }
});

test("진단 로그 안내: 파일 로그를 껐어도 이전에 쓴 파일이 남아 있으면 알린다", async () => {
  const { file, fileEnabled } = config.logging;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "erase-logs-"));
  Object.assign(config.logging, { file: path.join(dir, "bot.log"), fileEnabled: false });
  const told = async () => ((await post("lookup", { userId: FOUND })).json.retention as { logFile: boolean }).logFile;
  try {
    assert.equal(await told(), false);
    fs.writeFileSync(path.join(dir, "bot-2026-12-01T09-00-00.000.log"), "x\n");
    assert.equal(await told(), true);
  } finally {
    Object.assign(config.logging, { file, fileEnabled });
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("미리 보기: 이름 조회의 세 경우와 지금 DB 에 남은 것(언어만 정한 사람도 설정 있음), 캐시에 넣지 않고 새로 묻는다", async () => {
  userSettings.setLanguage(FOUND, "ko");
  putPersonal(FOUND, "a");
  putPersonal(FOUND, "b");
  const found = await post("lookup", { userId: FOUND });
  const { retention, ...rest } = found.json;
  assert.deepEqual(rest, { userId: FOUND, name: "찾은사람", avatar: "https://cdn.discordapp.com/avatars/x.png", lookup: "found", settings: true, personalPlays: 2, queueRows: 0, pending: false, sessions: 0 });
  assert.deepEqual(Object.keys(retention as object).sort(), ["auditDays", "copyDays", "erasureMonths", "logDays", "logFile", "tombstoneDays"], "삭제 통보에 적을 보관 기간");
  assert.ok(fetched.includes(`${FOUND}:true:false`));
  const missing = await post("lookup", { userId: MISSING });
  assert.deepEqual([missing.json.lookup, missing.json.name, missing.json.settings, missing.json.personalPlays], ["missing", null, false, 0]);
  assert.equal((await post("lookup", { userId: FAILING })).json.lookup, "failed");
});

test("삭제: 최근 로그인만, 자기 자신은 거절, 본인 삭제와 같은 것을 지우고 via operator 로 큐에 남긴다", async () => {
  loginAt = Date.now() - RECENT_LOGIN_MS - 1;
  try {
    assert.equal((await post("erase", { userId: FOUND })).json.code, "reauth-required");
  } finally {
    loginAt = Date.now();
  }
  assert.equal((await post("erase", { userId: OWNER })).json.code, "user-erase-self");

  const done = await post("erase", { userId: FOUND });
  assert.equal(done.status, 200);
  assert.deepEqual(done.json.counts, { personalPlays: 2, queueRows: 0, sessions: 0 });
  assert.deepEqual(ended, [FOUND]);
  assert.equal(userSettings.hasSettings(FOUND), false);
  assert.equal(accountErasures.pending(accountErasures.liveDir()).find((one) => one.userId === FOUND)?.via, "operator");
  const after = await post("lookup", { userId: FOUND });
  assert.deepEqual([after.json.settings, after.json.personalPlays, after.json.pending], [false, 0, true]);
});

test("지금 DB 에 남은 것이 없는 id 도 지울 수 있다(스냅샷 사본에 남았을 수 있다)", async () => {
  const done = await post("erase", { userId: MISSING });
  assert.deepEqual([done.status, done.json.counts], [200, { personalPlays: 0, queueRows: 0, sessions: 0 }]);
  assert.ok(accountErasures.isPending(accountErasures.liveDir(), MISSING));
});

test("감사 기록: 조회와 삭제가 대상 id 와 함께 남고, 주소와 기록에 이름은 없다", async () => {
  const lines = auditLines().filter((line) => line.action.startsWith("POST /api/admin/users/"));
  assert.ok(lines.some((line) => line.action === "POST /api/admin/users/lookup" && line.subjects?.[0] === FOUND && line.result === "200"));
  assert.ok(lines.some((line) => line.action === "POST /api/admin/users/erase" && line.subjects?.[0] === FOUND && line.result === "200"));
  for (const line of lines) {
    assert.ok(!line.action.includes(FOUND), "주소에 id 가 없다");
    assert.ok(!JSON.stringify(line).includes("찾은사람"), "조회한 이름은 남기지 않는다");
  }
});
