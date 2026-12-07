// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/dashboard/routes/my-account.ts: 대시보드의 개인 데이터 받기와 계정 삭제.
// 최근 로그인만, 티켓은 한 번만 그 세션에서, 받기는 10분에 한 번(봇 쪽 실패는 세지 않는다), 묶음에는 이 사람의 기기 기록까지. 삭제는 이 기기를 포함한 모든 세션을 끝내고 쿠키를 지우고, 디스코드 진입점과 같은 개수를 지운다.
// 진짜 OAuth 경로(가짜 디스코드)로 로그인시킨다. 세션은 임시 SQLite

import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import session from "express-session";
import path from "node:path";
import type { Server } from "node:http";
import { createAuthRouter } from "../../src/dashboard/routes/auth.ts";
import { createLoginDevicesRouter, endAllSessions } from "../../src/dashboard/routes/login-devices.ts";
import { createMyAccountRouter } from "../../src/dashboard/routes/my-account.ts";
import { noteDevice } from "../../src/dashboard/login-devices.ts";
import type { DiscordHttp } from "../../src/dashboard/discord-api.ts";
import { RECENT_LOGIN_MS } from "../../src/dashboard/middleware/recent-login.ts";
import { SqliteSessionStore } from "../../src/dashboard/session-store.ts";
import * as secrets from "../../src/store/secrets.ts";
import * as userSettings from "../../src/store/user-settings.ts";
import { newSecretsKey } from "../../src/rules/secrets-key.ts";
import { unzip } from "../../src/infra/zip.ts";
import * as listening from "../../src/store/listening.ts";
import { listeningDb } from "../../src/store/listening-db.ts";
import * as playerSessions from "../../src/store/player-sessions.ts";
import { eraseAccount } from "../../src/usecases/account-erase.ts";
import type { AccountErased, AccountExport } from "../../src/dashboard/contract/identity.ts";
import type { BotContext } from "../../src/app/bot-context.ts";
import { fake } from "../helpers/fake.ts";
import { openTempStore } from "../helpers/temp-store.ts";
import * as listen from "../helpers/listen.ts";
import { cookieJar } from "../helpers/cookie-jar.ts";
import config from "../../src/config/index.ts";
import { sessionCookieName } from "../../src/dashboard/cookies.ts";
import * as sessionRequests from "../../src/dashboard/session-requests.ts";
import { useAppId } from "../../src/infra/app-id.ts";
useAppId("123456789012345678"); // 기동이 봇 토큰으로 읽어 넣는 앱 ID

const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";

const temp = openTempStore("my-account-");
let store: SqliteSessionStore;
let server: Server;
let base: string;
const revoked: string[] = [];
let userId = "u1";

before(async () => {
  secrets._useKey(newSecretsKey());
  store = new SqliteSessionStore({ dbPath: path.join(temp.dir, "sessions.db") });
  let n = 0;
  const http = fake<DiscordHttp>({
    async post(url: string, body: URLSearchParams) {
      if (url.endsWith("/revoke")) {
        revoked.push(String(body.get("token")));
        return { data: {} };
      }
      return { data: { access_token: `tok${++n}`, token_type: "Bearer" } };
    },
    async get() {
      return { data: { id: userId, username: userId, global_name: null, avatar: null } };
    },
  });
  const app = express();
  app.locals.bot = fake<BotContext>({ players: fake<BotContext["players"]>({ values: () => new Map().values() }), accounts: { endSessions: (id: string) => endAllSessions(store, id, http) } });
  app.use(express.json());
  app.use(session({ name: sessionCookieName(false), secret: "test-secret", resave: false, saveUninitialized: false, rolling: true, store }));
  app.use(noteDevice);
  app.use(sessionRequests.bind);
  app.use("/auth", createAuthRouter({ http }));
  app.use("/api/me/devices", createLoginDevicesRouter({ places: { load: async () => false, locate: () => null }, http }));
  app.use("/api/me/account", createMyAccountRouter());
  // 로그인한 지 오래된 것처럼(최근 로그인 확인)
  app.post("/age-login", (req, res) => {
    req.session.loginAt = Date.now() - RECENT_LOGIN_MS - 1;
    res.status(204).end();
  });
  server = await listen.listenForFetch(app);
  base = listen.baseUrl(server);
  config.dashboard.url = base;
});
after(() => {
  server.close();
  store.close();
  secrets._useKey();
  temp.close();
});

// 쿠키 하나 = 기기 하나
function device() {
  const jar = cookieJar();
  const go = async (p: string, init: RequestInit = {}) => {
    const res = await fetch(base + p, { redirect: "manual", ...init, headers: { cookie: jar.header(), "user-agent": CHROME, ...(init.headers as Record<string, string>) } });
    jar.take(res);
    return res;
  };
  const login = async (who: string) => {
    userId = who;
    const state = new URL((await go("/auth/login")).headers.get("location") ?? "").searchParams.get("state");
    await go(`/auth/callback?code=c&state=${state}`);
  };
  return { go, login, cookie: () => jar.header() };
}

const post = { method: "POST" };

test("받기: 티켓은 그 세션에서 한 번만, 묶음에는 이 사람의 기기 기록까지, 10분 안에 다시 받으면 429", async () => {
  const pc = device();
  const phone = device();
  const other = device();
  await pc.login("x1");
  await phone.login("x1");
  await other.login("x2");
  userSettings.setLanguage("x1", "ko");

  const { url } = (await (await pc.go("/api/me/account/export", post)).json()) as AccountExport;
  assert.match(url, /^\/api\/me\/account\/export\/[0-9a-f]{32}$/);
  assert.equal((await phone.go(url)).status, 404, "같은 사람의 다른 기기라도 다른 세션");

  const { url: again } = (await (await pc.go("/api/me/account/export", post)).json()) as AccountExport;
  const res = await pc.go(again);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "application/zip");
  assert.equal(res.headers.get("cache-control"), "no-store");
  const files = unzip(Buffer.from(await res.arrayBuffer()));
  assert.deepEqual(files.map((one) => one.name).sort(), ["README.txt", "data.json", "personal-plays.csv"]);
  const data = JSON.parse(files.find((one) => one.name === "data.json")!.data.toString("utf8")) as { userId: string; account: { language: string }; sessions: Array<{ browser: string; ip: string }> };
  assert.equal(data.userId, "x1");
  assert.equal(data.account.language, "ko");
  assert.equal(data.sessions.length, 2, "다른 사람의 세션은 없다");
  assert.ok(data.sessions.every((one) => one.browser === CHROME && typeof one.ip === "string"));
  assert.match(files.find((one) => one.name === "README.txt")!.data.toString("utf8"), /sessions:/);

  assert.equal((await pc.go(again)).status, 404, "티켓은 한 번만");
  const soon = await pc.go("/api/me/account/export", post);
  assert.equal(soon.status, 429);
  assert.equal(((await soon.json()) as { code: string; minutes: number }).code, "export-too-soon");
  assert.ok(Number(soon.headers.get("retry-after")) > 500);
  assert.equal((await phone.go("/api/me/account/export", post)).status, 429, "간격은 사람마다");
  assert.equal((await other.go("/api/me/account/export", post)).status, 200, "다른 사람은 따로");
});

test("로그인한 지 오래면 받기와 삭제 모두 다시 로그인", async () => {
  const pc = device();
  await pc.login("y1");
  await pc.go("/age-login", post);
  for (const p of ["/api/me/account/export", "/api/me/account/erase"]) {
    const res = await pc.go(p, post);
    assert.equal(res.status, 403);
    assert.equal(((await res.json()) as { code: string }).code, "reauth-required");
  }
  assert.equal(userSettings.languageOf("y1"), null);
  assert.equal((await pc.go("/api/me/devices")).status, 200, "세션은 그대로");
});

test("삭제: 이 기기를 포함한 해당 사용자의 모든 세션을 끝내고 토큰을 폐기하고 쿠키를 지운다. 다른 사람은 그대로", async () => {
  const pc = device();
  const phone = device();
  const other = device();
  await pc.login("z1");
  await phone.login("z1");
  await other.login("z2");
  userSettings.setLanguage("z1", "ko");
  revoked.length = 0;

  const res = await pc.go("/api/me/account/erase", post);
  assert.equal(res.status, 200);
  const body = (await res.json()) as AccountErased;
  assert.equal(body.counts.sessions, 2);
  assert.equal(typeof body.at, "number");
  assert.match(res.headers.get("set-cookie") ?? "", new RegExp(`${sessionCookieName(false)}=;`), "이 브라우저의 쿠키를 지운다");
  assert.equal(revoked.length, 1, "모든 세션을 끝냈으니 디스코드 토큰을 폐기한다(승인 단위라 한 번으로 두 기기 모두 폐기)");
  assert.equal(userSettings.languageOf("z1"), null);

  assert.equal((await pc.go("/api/me/devices")).status, 401);
  assert.equal((await phone.go("/api/me/devices")).status, 401);
  assert.equal(store.sessionsOf("z1").length, 0, "지운 세션을 응답 끝에 다시 저장하지 않는다");
  assert.equal((await other.go("/api/me/devices")).status, 200);
});

test("받기가 봇 쪽에서 실패하면 오류로 답하고 간격에 세지 않는다", async () => {
  const pc = device();
  await pc.login("w1");
  const { url } = (await (await pc.go("/api/me/account/export", post)).json()) as AccountExport;
  // 개인 기록 표를 잠깐 치워 묶음 만들기를 실패시킨다
  listeningDb.get().exec("ALTER TABLE personal_plays RENAME TO personal_plays_away");
  try {
    assert.equal((await pc.go(url)).status, 500);
  } finally {
    listeningDb.get().exec("ALTER TABLE personal_plays_away RENAME TO personal_plays");
  }
  const again = await pc.go("/api/me/account/export", post);
  assert.equal(again.status, 200, "실패한 받기는 10분 간격에 들지 않는다");
});

test("같은 데이터를 대시보드와 디스코드 진입점으로 지우면 지운 개수가 같다(세션 수만 진입점마다 다르다)", async () => {
  const seed = (userId: string, guildId: string) => {
    // 개인 기록은 켠 사람의 것만 쓴다
    userSettings.setListening(userId, { on: true, deletedAt: null });
    const at = Date.now() - 3_600_000;
    for (const playId of ["a", "b"]) {
      listening.write({
        items: [{ key: `yt:${userId}${playId}`, platform: "youtube", title: playId, uploader: null, uploaderId: null, thumbnail: null, lengthMs: 200_000, kind: "track", seenAt: 0 }],
        personal: [{ userId, playId: `${userId}-${playId}`, guildId, itemKey: `yt:${userId}${playId}`, requestKey: null, kind: "track", startedAt: at, endedAt: at + 1000, recordedFrom: at, playedMs: 1000, heardMs: 1000, togetherMs: 0, audioLengthMs: null, displayLengthMs: 200_000, endPositionMs: 1000, endReason: "finished", addedVia: null, mine: true, extra: {} }],
      });
    }
    listeningDb.get().prepare("INSERT INTO saved_recaps (scope, owner, year, recap, version, created_at) VALUES ('user', ?, 2025, '{}', 1, ?)").run(userId, at);
    const sessions = playerSessions.sessions();
    sessions.saveSession(guildId, { voiceChannelId: "v1", textChannelId: "c1", volume: 40, loopMode: "off", autoplay: null, userPaused: false, positionMs: 0 });
    sessions.replaceTracks(guildId, { current: { title: "now", duration: 0, platform: "youtube", pageUrl: "https://y/now", requestKey: "https://y/now", audioUrl: "https://www.youtube.com/watch?v=now", requestedBy: { id: userId } } });
  };
  seed("v-dash", "g-dash");
  seed("v-disc", "g-disc");
  const pc = device();
  await pc.login("v-dash");
  const dashboard = (await (await pc.go("/api/me/account/erase", post)).json()) as AccountErased;
  const discord = await eraseAccount("v-disc", "discord", { players: () => [], endSessions: () => () => 0 });
  assert.ok(discord.ok);
  const { sessions: dashSessions, ...dashCounts } = dashboard.counts;
  const { sessions: discSessions, ...discCounts } = discord.counts;
  assert.deepEqual(dashCounts, { personalPlays: 2, savedRecaps: 1, queueRows: 1 });
  assert.deepEqual(discCounts, dashCounts);
  assert.equal(dashSessions, 1);
  assert.equal(discSessions, 0);
});
