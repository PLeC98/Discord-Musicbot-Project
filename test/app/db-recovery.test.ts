// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/app/db-recovery.ts: 기동 때 깨진 DB. 다시 만들 수 있는 DB는 묻지 않고 옮긴 뒤 새로, 설정, 사용자 데이터, 청취 기록은
// 검사를 통과한 가장 새 스냅샷을 터미널에서 묻고 예일 때만 복원한다. 아니오, 터미널 아님, 후보 없음이면 멈춘다. 깨진 파일은 지우지 않는다

import fs from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { openTempStore } from "../helpers/temp-store.ts";
import * as stores from "../../src/store/stores.ts";
import * as snapshots from "../../src/store/snapshots.ts";
import * as userSettings from "../../src/store/user-settings.ts";
import { recoverDatabases } from "../../src/app/db-recovery.ts";

const store = openTempStore("db-recovery-");
const backups = path.join(store.dir, "backups");
after(() => store.close());

// 터미널처럼 보이는 가짜 입출력. answer: 물으면 넣을 줄(null이면 터미널이 아니다)
function terminal(answer: string | null) {
  const tty = answer !== null;
  const stdin = Object.assign(new PassThrough(), { isTTY: tty, setRawMode: () => stdin });
  const stdout = Object.assign(new PassThrough(), { isTTY: tty, columns: 80 });
  let asked = 0;
  stdout.on("data", (chunk: Buffer) => {
    if (!chunk.toString().includes("[y/N]") || answer === null) return;
    asked++;
    setImmediate(() => stdin.write(`${answer}\r`));
  });
  return { io: { terminal: { stdin, stdout }, now: () => new Date(2026, 9, 11, 9, 0, 0).getTime() }, asked: () => asked };
}

// 파일 머리를 덮어 SQLite 파일이 아니게 만든다
function breakHeader(file: string) {
  const bytes = fs.readFileSync(file);
  bytes.write("이건 DB가 아님", 0);
  fs.writeFileSync(file, bytes);
}
const file = (name: string) => path.join(store.dir, name);
const broken = () => (fs.existsSync(backups) ? fs.readdirSync(backups).filter((name) => name.includes("-broken-")) : []);

beforeEach(async () => {
  // 테스트마다 새 DB 파일로(앞 테스트가 깨뜨린 파일을 남기지 않는다)
  stores.close();
  fs.rmSync(backups, { recursive: true, force: true });
  for (const name of fs.readdirSync(store.dir)) if (/\.db(-wal|-shm)?$|\.restore\.db/.test(name)) fs.rmSync(file(name), { force: true });
  stores.open(store.dir);
  userSettings.setLanguage("before", "ko");
  await snapshots.take("before-import", new Date(2026, 9, 11, 7, 0, 0));
  stores.close();
  userSettings.forgetCache();
});

test("터미널이 아니면 묻지 않고 멈춘다(깨진 파일은 그대로)", async () => {
  breakHeader(file("users.db"));
  const t = terminal(null);
  assert.equal(await recoverDatabases(store.dir, t.io), "stop");
  assert.equal(stores.inspect(store.dir).find((one) => one.fileName === "users.db")?.health.state, "corrupt");
});

test("아니오면 멈춘다", async () => {
  breakHeader(file("users.db"));
  const t = terminal("n");
  assert.equal(await recoverDatabases(store.dir, t.io), "stop");
  assert.equal(t.asked(), 1);
  assert.equal(stores.inspect(store.dir).find((one) => one.fileName === "users.db")?.health.state, "corrupt");
});

test("예면 가장 새 스냅샷으로 복원하고 이어 간다. 깨진 파일은 broken 사본으로 남긴다", async () => {
  breakHeader(file("users.db"));
  const t = terminal("y");
  assert.equal(await recoverDatabases(store.dir, t.io), "ok");
  assert.ok(stores.inspect(store.dir).every((one) => one.health.state === "ok"));
  const db = new Database(file("users.db"), { readonly: true });
  try {
    assert.equal(db.prepare("SELECT data_json FROM user_settings WHERE user_id = 'before'").pluck().get(), '{"language":"ko"}');
  } finally {
    db.close();
  }
  assert.equal(broken().filter((name) => name.startsWith("users-broken-")).length, 1);
  assert.deepEqual(
    fs.readdirSync(backups).filter((name) => name.includes("before-restore")),
    [],
    "깨진 파일이 멀쩡한 복원점 자리를 차지하지 않는다",
  );
});

test("다시 만들 수 있는 DB가 깨졌으면 묻지 않고 옮긴 뒤 새로 만든다", async () => {
  breakHeader(file("cache.db"));
  const t = terminal("y");
  assert.equal(await recoverDatabases(store.dir, t.io), "ok");
  assert.equal(t.asked(), 0);
  assert.equal(fs.existsSync(file("cache.db")), false, "기동이 새로 만든다");
  assert.equal(broken().filter((name) => name.startsWith("cache-broken-")).length, 1);
});

test("검사를 통과한 스냅샷이 없으면 묻지 않고 멈춘다", async () => {
  fs.rmSync(backups, { recursive: true, force: true });
  breakHeader(file("listening.db"));
  const t = terminal("y");
  assert.equal(await recoverDatabases(store.dir, t.io), "stop");
  assert.equal(t.asked(), 0);
});

test("yes(복원만 하는 명령의 --yes)면 대화형 터미널이 아니어도 묻지 않고 복원한다", async () => {
  breakHeader(file("users.db"));
  const t = terminal(null);
  assert.equal(await recoverDatabases(store.dir, { ...t.io, yes: true }), "ok");
  assert.equal(t.asked(), 0);
  assert.ok(stores.inspect(store.dir).every((one) => one.health.state === "ok"));
});
