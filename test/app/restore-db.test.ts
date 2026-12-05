// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/app/restore-db.ts: 복원만 하는 명령의 종료 코드. 깨진 DB 없음과 복원은 0, 봇 실행 중, 물을 수 없음, 거절은 78, 묻는 동안 Ctrl+C는 130

import fs from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { openTempStore } from "../helpers/temp-store.ts";
import * as stores from "../../src/store/stores.ts";
import * as snapshots from "../../src/store/snapshots.ts";
import * as userSettings from "../../src/store/user-settings.ts";
import { acquireInstanceLock } from "../../src/infra/instance-lock.ts";
import { restoreDb, INTERRUPTED } from "../../src/app/restore-db.ts";
import { EXIT } from "../../src/app/exit-codes.ts";

const store = openTempStore("restore-db-");
const backups = path.join(store.dir, "backups");
after(() => store.close());

// 가짜 입출력. typed: 물으면 넣을 글(null이면 터미널이 아니다)
function terminal(typed: string | null) {
  const tty = typed !== null;
  const stdin = Object.assign(new PassThrough(), { isTTY: tty, setRawMode: () => stdin });
  const stdout = Object.assign(new PassThrough(), { isTTY: tty, columns: 80 });
  let asked = 0;
  stdout.on("data", (chunk: Buffer) => {
    if (!chunk.toString().includes("[y/N]") || typed === null) return;
    asked++;
    setImmediate(() => stdin.write(typed));
  });
  return { io: { terminal: { stdin, stdout }, now: () => new Date(2026, 9, 11, 9, 0, 0).getTime() }, asked: () => asked };
}

const usersDb = path.join(store.dir, "users.db");
const healthy = () => stores.inspect(store.dir).every((one) => one.health.state === "ok");

beforeEach(async () => {
  stores.close();
  fs.rmSync(backups, { recursive: true, force: true });
  for (const name of fs.readdirSync(store.dir)) if (/\.db(-wal|-shm)?$|\.restore\.db/.test(name)) fs.rmSync(path.join(store.dir, name), { force: true });
  stores.open(store.dir);
  userSettings.setLanguage("before", "ko");
  await snapshots.take("before-import", new Date(2026, 9, 11, 7, 0, 0));
  stores.close();
  userSettings.forgetCache();
});

function breakUsers() {
  const bytes = fs.readFileSync(usersDb);
  bytes.write("이건 DB가 아님", 0);
  fs.writeFileSync(usersDb, bytes);
}

test("깨진 DB가 없으면 묻지 않고 0", async () => {
  const t = terminal("y\r");
  assert.equal(await restoreDb(store.dir, t.io), EXIT.stopped);
  assert.equal(t.asked(), 0);
});

test("터미널이 아니고 yes가 없으면 복원하지 않고 78, yes면 복원하고 0", async () => {
  breakUsers();
  assert.equal(await restoreDb(store.dir, terminal(null).io), EXIT.badSetup);
  assert.equal(healthy(), false);
  assert.equal(await restoreDb(store.dir, { ...terminal(null).io, yes: true }), EXIT.stopped);
  assert.equal(healthy(), true);
});

test("터미널에서 아니오면 78, 예면 0", async () => {
  breakUsers();
  const no = terminal("n\r");
  assert.equal(await restoreDb(store.dir, no.io), EXIT.badSetup);
  assert.equal(no.asked(), 1);
  assert.equal(await restoreDb(store.dir, terminal("y\r").io), EXIT.stopped);
  assert.equal(healthy(), true);
});

test("묻는 동안 Ctrl+C면 130", async () => {
  breakUsers();
  assert.equal(await restoreDb(store.dir, terminal("\u0003").io), INTERRUPTED);
  assert.equal(healthy(), false);
});

test("봇이 돌고 있으면(잠금) 검사도 하지 않고 78", async () => {
  breakUsers();
  const bot = await acquireInstanceLock(store.dir);
  try {
    assert.equal(await restoreDb(store.dir, { ...terminal(null).io, yes: true }), EXIT.badSetup);
    assert.equal(healthy(), false, "깨진 파일을 건드리지 않는다");
  } finally {
    if (bot.ok) await bot.release();
  }
});
