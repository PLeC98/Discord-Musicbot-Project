// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/app/setup/command.ts(pnpm run setup:bot): 바꿀 것만 다시 묻고, 다른 봇의 토큰은 다른 봇으로 바꾸기에서만 받는다. 비밀 키를 잃었으면 동의를 받고 옛 파일을 남긴 채 다시 만든다

import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import config, { reloadConnection } from "../../../src/config/index.ts";
import { connectionProblem, savedConnection } from "../../../src/config/connection.ts";
import { EXIT } from "../../../src/app/exit-codes.ts";
import { INTERRUPTED } from "../../../src/app/restore-db.ts";
import { setupCommand, type CommandIo } from "../../../src/app/setup/command.ts";
import { makeKey, saveConnection } from "../../../src/app/setup/save.ts";
import { acquireInstanceLock } from "../../../src/infra/instance-lock.ts";
import type { AppFlags } from "../../../src/infra/gateway-intents.ts";
import { fakeSetupIo, foundOf } from "../../helpers/setup.ts";

const ENTER = "\r";
const base = fs.mkdtempSync(path.join(os.tmpdir(), "setup-command-"));
const NAMES = ["DISCORD_TOKEN", "CLIENT_SECRET", "SECRETS_KEY", "DASHBOARD_URL", "DASHBOARD_PORT"] as const;
const env = Object.fromEntries(NAMES.map((name) => [name, process.env[name]]));
let n = 0;
let files: CommandIo["files"];
beforeEach(() => {
  for (const name of NAMES) delete process.env[name];
  const dir = path.join(base, String(++n));
  files = { secretKey: path.join(dir, "secret.key"), connection: path.join(dir, "connection.dat"), database: path.join(dir, "database") };
  fs.mkdirSync(files.database, { recursive: true });
  reloadConnection(files);
});
after(() => {
  for (const [name, value] of Object.entries(env)) if (value !== undefined) process.env[name] = value;
  reloadConnection({ secretKey: path.join(base, "none"), connection: path.join(base, "none") });
  fs.rmSync(base, { recursive: true, force: true, maxRetries: 5 });
});

/** 봇 a로 설정해 써 온 폴더 */
function settled() {
  makeKey(files);
  saveConnection({ token: "a.token", secret: "a-secret", address: { url: "http://localhost:33333", port: 33333, kind: "local" }, found: foundOf("a"), basics: null, language: null }, files, 1000);
  fs.writeFileSync(path.join(files.database, "settings.db"), "");
}

const appOf = async (token: string): Promise<AppFlags> => ({ id: token.split(".")[0], name: "봇", redirect_uris: ["http://localhost:33333/auth/callback"] }) as AppFlags;
async function run(keys: string[], read = appOf) {
  const { io, printed, clean } = fakeSetupIo(keys);
  try {
    return { code: await setupCommand({ ...io, files, read, screen: async () => false }), printed: printed() };
  } finally {
    clean();
  }
}

test("그대로 두고 끝내면 저장된 값이 바뀌지 않는다", async () => {
  settled();
  const before = fs.readFileSync(files.connection, "utf8");
  const { code, printed } = await run([ENTER]);
  assert.equal(code, EXIT.stopped);
  assert.match(printed, /바꾼 값이 없습니다/);
  assert.equal(fs.readFileSync(files.connection, "utf8"), before);
});

test("시크릿만 고르면 시크릿만 묻고, 나머지는 그대로다", async () => {
  settled();
  const { code, printed } = await run(["2\r", "a-next\r", ENTER, ENTER]);
  assert.equal(code, EXIT.stopped, printed);
  assert.deepEqual(savedConnection()?.values, { DISCORD_TOKEN: "a.token", CLIENT_SECRET: "a-next" });
  assert.ok(!printed.includes("a-next"));
});

test("봇 토큰 바꾸기는 같은 봇의 토큰만 받는다", async () => {
  settled();
  const { code, printed } = await run(["1\r", "b.token\r", "a.next\r", ENTER, ENTER, ENTER]);
  assert.equal(code, EXIT.stopped, printed);
  assert.equal(savedConnection()?.values.DISCORD_TOKEN, "a.next");
  assert.equal(savedConnection()?.appId, "a");
});

test("다른 봇으로 바꾸면 토큰과 시크릿을 모두 새로 받는다", async () => {
  settled();
  const { code, printed } = await run(["4\r", "y\r", "b.token\r", ENTER, ENTER, "b-secret\r", ENTER, ENTER]);
  assert.equal(code, EXIT.stopped, printed);
  assert.deepEqual([savedConnection()?.appId, savedConnection()?.values], ["b", { DISCORD_TOKEN: "b.token", CLIENT_SECRET: "b-secret" }]);
});

test("대시보드 주소를 바꿔도 쓰던 포트를 그대로 둔다", async () => {
  settled();
  saveConnection({ token: "a.token", secret: "a-secret", address: { url: "http://localhost:40000", port: 40000, kind: "local" }, found: foundOf("a"), basics: null, language: null }, files, 1000);
  const { code, printed } = await run(["3\r", "2\r", "https://bot.example\r", ENTER, ENTER]);
  assert.equal(code, EXIT.stopped, printed);
  assert.match(printed, /이 기기에서만 \(http:\/\/localhost:40000\)/);
  assert.deepEqual([config.dashboard.url, config.dashboard.port], ["https://bot.example", 40000]);
});

test("저장된 토큰을 디스코드가 거절해도 바꿀 수 있다", async () => {
  settled();
  const { code, printed } = await run([ENTER], async () => {
    throw Object.assign(new Error("401"), { code: "TokenInvalid" });
  });
  assert.equal(code, EXIT.stopped);
  assert.match(printed, /저장된 토큰을 거절/);
});

test("비밀 키를 잃었으면 동의해야 새로 만들고, 읽지 못하는 연결 파일은 이름을 바꿔 남긴다", async () => {
  settled();
  fs.rmSync(files.secretKey);
  reloadConnection(files);
  const no = await run([ENTER]);
  assert.equal(no.code, EXIT.stopped);
  assert.ok(!fs.existsSync(files.secretKey) && fs.existsSync(files.connection));

  const { code, printed } = await run(["y\r", "a.token\r", ENTER, ENTER, ENTER, ENTER, "a-secret\r", ENTER, ENTER]);
  assert.equal(code, EXIT.stopped, printed);
  assert.equal(connectionProblem(), null);
  assert.equal(config.discord.token, "a.token");
  assert.ok(fs.existsSync(`${files.connection}.old`));
});

test("Ctrl+C면 저장하지 않고 130, 봇이 실행 중이거나 터미널이 아니면 78로 끝난다", async () => {
  settled();
  assert.equal((await run(["\u0003"])).code, INTERRUPTED);
  const held = await acquireInstanceLock(files.database, "test");
  assert.ok(held.ok);
  assert.equal((await run([ENTER])).code, EXIT.badSetup);
  await held.release();
  const { io, clean } = fakeSetupIo([]);
  Object.assign(io.proc.stdin, { isTTY: false });
  assert.equal(await setupCommand({ ...io, files, read: appOf, screen: async () => false }), EXIT.badSetup);
  clean();
});
