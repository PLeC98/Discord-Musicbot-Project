// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/app/setup/save.ts, judge.ts: 정한 값의 저장과 첫 설정이 필요한지의 판단. 환경 변수로 정한 값은 저장하지 않고, 잠근 데이터가 남아 있으면 새 비밀 키를 만들지 않게 알린다

import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import config, { reloadConnection } from "../../../src/config/index.ts";
import { savedConnection } from "../../../src/config/connection.ts";
import { updateConnection } from "../../../src/config/connection-save.ts";
import { judge } from "../../../src/app/setup/judge.ts";
import { lockedLeft, makeKey, saveChoices, saveConnection } from "../../../src/app/setup/save.ts";
import type { Settled } from "../../../src/app/setup/draft.ts";
import * as tunables from "../../../src/store/tunables.ts";
import * as userSettings from "../../../src/store/user-settings.ts";
import { BASICS, foundOf } from "../../helpers/setup.ts";
import { openTempStore } from "../../helpers/temp-store.ts";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "setup-save-"));
const NAMES = ["DISCORD_TOKEN", "CLIENT_SECRET", "SECRETS_KEY", "DASHBOARD_URL", "DASHBOARD_PORT"] as const;
const before = Object.fromEntries(NAMES.map((name) => [name, process.env[name]]));
let n = 0;
let files = { secretKey: "", connection: "", database: "" };
beforeEach(() => {
  for (const name of NAMES) delete process.env[name];
  const dir = path.join(base, String(++n));
  files = { secretKey: path.join(dir, "secret.key"), connection: path.join(dir, "connection.dat"), database: path.join(dir, "database") };
  reloadConnection(files);
});
after(() => {
  for (const [name, value] of Object.entries(before)) if (value !== undefined) process.env[name] = value;
  reloadConnection({ secretKey: path.join(base, "none"), connection: path.join(base, "none") });
  fs.rmSync(base, { recursive: true, force: true });
});

const settledOf = (over: Partial<Settled> = {}): Settled => ({ token: "a.token", secret: "a-secret", address: { url: "http://localhost:33333", port: 33333, kind: "local" }, found: foundOf("a"), basics: BASICS, language: null, ...over });
const put = (name: string) => {
  fs.mkdirSync(path.dirname(path.join(files.database, name)), { recursive: true });
  fs.writeFileSync(path.join(files.database, name), "");
};

test("저장한 값이 곧바로 설정에 올라가고, 기본 주소와 포트는 적지 않는다", () => {
  makeKey(files);
  saveConnection(settledOf(), files, 1000);
  assert.deepEqual([config.discord.token, config.discord.clientSecret, config.dashboard.url], ["a.token", "a-secret", "http://localhost:33333"]);
  assert.deepEqual(savedConnection(), { appId: "a", values: { DISCORD_TOKEN: "a.token", CLIENT_SECRET: "a-secret" }, savedAt: { DISCORD_TOKEN: 1000, CLIENT_SECRET: 1000 } });
  assert.ok(!fs.readFileSync(files.connection, "utf8").includes("a.token"));
});

test("바뀐 값만 저장한 때가 바뀌고, 주소를 기본으로 되돌리면 적어 둔 것이 없어진다", () => {
  makeKey(files);
  saveConnection(settledOf({ address: { url: "https://music.example.com", port: 4000, kind: "https" } }), files, 1000);
  assert.deepEqual([config.dashboard.url, config.dashboard.port], ["https://music.example.com", 4000]);
  saveConnection(settledOf({ token: "a.next" }), files, 2000);
  assert.deepEqual(savedConnection(), { appId: "a", values: { DISCORD_TOKEN: "a.next", CLIENT_SECRET: "a-secret" }, savedAt: { DISCORD_TOKEN: 2000, CLIENT_SECRET: 1000 } });
});

test("설정을 다시 하면 시험하려던 새 대시보드 주소는 버린다", () => {
  makeKey(files);
  saveConnection(settledOf(), files);
  updateConnection((saved) => ({ ...saved, trial: { bundle: { url: "https://next.example.com", port: 4000, host: "", trustProxy: "" }, by: "1", begun: false } }), files);
  assert.ok(savedConnection()?.trial);
  saveConnection(settledOf(), files);
  assert.equal(savedConnection()?.trial, undefined);
});

test("환경 변수로 정한 값은 저장하지 않는다", () => {
  process.env.DISCORD_TOKEN = "a.shell";
  makeKey(files);
  saveConnection(settledOf({ token: "a.shell" }), files);
  assert.deepEqual(savedConnection()?.values, { CLIENT_SECRET: "a-secret" });
  assert.equal(config.discord.token, "a.shell");
});

test("비밀 키로 잠근 것이 남아 있으면 이름을 알린다. 잠금 파일과 다시 만들 수 있는 DB는 세지 않는다", () => {
  assert.deepEqual(lockedLeft(files), []);
  put(".instance.lock");
  put("cache.db");
  fs.mkdirSync(path.join(files.database, "backups"));
  assert.deepEqual(lockedLeft(files), []);
  put("settings.db");
  put("backups/settings.db");
  assert.deepEqual(lockedLeft(files), ["database/settings.db", "database/backups"]);
});

test("고른 기본 설정은 운영 설정값에, 직접 고른 언어는 혼자인 운영자의 개인 언어에 저장한다. 이미 정한 언어는 두고, 운영자가 여럿이면 저장하지 않는다", () => {
  const store = openTempStore("setup-choices-");
  try {
    tunables.load();
    const found = foundOf("a");
    saveChoices(settledOf({ basics: { ...BASICS, sponsorblock: false }, language: "ko", found: { ...found, operatorIds: ["1", "2"] } }));
    assert.equal(tunables.view().values.SPONSORBLOCK_ENABLED, "false");
    assert.equal(userSettings.languageOf("1"), null);
    saveChoices(settledOf({ basics: null, language: "ko" }));
    assert.equal(userSettings.languageOf("1"), "ko");
    userSettings.setLanguage("1", "auto");
    saveChoices(settledOf({ basics: null, language: "ko" }));
    assert.equal(userSettings.languageOf("1"), "auto");
  } finally {
    store.close();
  }
});

const rejects = async () => {
  throw Object.assign(new Error("401"), { code: "TokenInvalid" });
};

test("판단: 처음이면 토큰부터 모두 묻고, 써 온 폴더면 주소와 기본 설정은 묻지 않는다", async () => {
  const fresh = await judge(rejects, false);
  assert.ok(fresh.kind === "setup" && fresh.why === "token");
  assert.deepEqual(fresh.known, { token: null, appId: null, secret: null, address: null, port: null, basics: false });
  const used = await judge(rejects, true);
  assert.ok(used.kind === "setup" && used.known.basics && used.known.address?.url === "http://localhost:33333");
});

test("판단: 모두 있으면 켜고, 저장된 토큰이 거절되면 같은 앱의 토큰만 다시 받는다", async () => {
  makeKey(files);
  saveConnection(settledOf(), files);
  assert.deepEqual(await judge(async () => ({ id: "a" }), true), { kind: "ready", app: { id: "a" } });
  const again = await judge(rejects, true);
  assert.ok(again.kind === "setup" && again.why === "rejected");
  assert.deepEqual([again.known.token, again.known.appId, again.known.secret], [null, "a", { value: "a-secret", fixed: false }]);
});

test("판단: 환경 변수의 토큰이 거절됐거나 저장된 시크릿과 앱이 다르면 묻지 않고 멈춘다. 디스코드가 답하지 않으면 예외를 그대로 던진다", async () => {
  makeKey(files);
  saveConnection(settledOf(), files);
  process.env.DISCORD_TOKEN = "b.shell";
  reloadConnection(files);
  assert.equal((await judge(rejects, true)).kind, "stop");
  assert.equal((await judge(async () => ({ id: "b" }), true)).kind, "stop");
  process.env.CLIENT_SECRET = "b-secret";
  reloadConnection(files);
  assert.equal((await judge(async () => ({ id: "b" }), true)).kind, "ready", "둘 다 환경 변수면 저장된 앱과 비교하지 않는다");
  await assert.rejects(
    judge(async () => {
      throw new Error("503");
    }, true),
    /503/,
  );
});

test("판단: 시크릿만 없으면 토큰은 묻지 않는다", async () => {
  process.env.DISCORD_TOKEN = "a.shell";
  reloadConnection(files);
  const out = await judge(async () => ({ id: "a", name: "봇" }), false);
  assert.ok(out.kind === "setup" && out.why === "secret");
  assert.equal(out.known.token?.found.app.id, "a");
});
