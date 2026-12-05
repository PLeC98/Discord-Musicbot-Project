// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/infra/instance-lock.ts: 같은 폴더에서는 프로세스 하나만 잠금을 쥔다. 다른 프로세스도 막고, 쥔 프로세스가 강제로 죽으면 OS가 놓는다

import { test, after } from "node:test";
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { acquireInstanceLock, LOCK_FILES } from "../../src/infra/instance-lock.ts";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "instance-lock-"));
after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
let made = 0;
const dir = () => path.join(root, `d${made++}`);

test("둘째는 쥐지 못하고 쥔 실행의 pid를 받는다. 놓으면 다시 쥔다", async () => {
  const where = dir();
  const first = await acquireInstanceLock(where);
  assert.equal(first.ok, true);
  const second = await acquireInstanceLock(where);
  assert.deepEqual(second, { ok: false, holder: process.pid, elsewhere: null });
  if (first.ok) await first.release();
  const third = await acquireInstanceLock(where);
  assert.equal(third.ok, true);
  if (third.ok) await third.release();
});

test("쥐는 동안 폴더에 잠금 파일 두 개 말고는 생기지 않는다(봇 전체 초기화와 정리가 남겨 두는 이름)", async () => {
  const where = dir();
  const held = await acquireInstanceLock(where);
  assert.deepEqual(fs.readdirSync(where).sort(), [...LOCK_FILES].sort());
  if (held.ok) await held.release();
});

test("폴더가 다르면 따로 쥔다", async () => {
  const a = await acquireInstanceLock(dir());
  const b = await acquireInstanceLock(dir());
  assert.equal(a.ok && b.ok, true);
  if (a.ok) await a.release();
  if (b.ok) await b.release();
});

test("다른 호스트(컨테이너)가 쥐었으면 pid 대신 호스트 이름", async () => {
  const where = dir();
  const first = await acquireInstanceLock(where);
  fs.writeFileSync(path.join(where, LOCK_FILES[1]), JSON.stringify({ pid: 7, host: "other-container", startedAt: 0 }));
  assert.deepEqual(await acquireInstanceLock(where), { ok: false, holder: null, elsewhere: "other-container" });
  if (first.ok) await first.release();
});

// 다른 프로세스: 잠금을 쥔 채 대기하게 하고, 쥐었다는 출력을 받은 뒤 확인한다
function holdIn(where: string) {
  const code = `const { DatabaseSync } = require("node:sqlite"); const db = new DatabaseSync(process.argv[1]); db.exec("BEGIN EXCLUSIVE"); console.log("held"); setInterval(() => {}, 1000);`;
  const child = childProcess.spawn(process.execPath, ["-e", code, path.join(where, LOCK_FILES[0])], { stdio: ["ignore", "pipe", "inherit"] });
  const held = new Promise<void>((done) => child.stdout.once("data", () => done()));
  return { child, held };
}

test("다른 프로세스가 쥐면 거절, 그 프로세스를 강제로 죽이면 쥔다", async () => {
  const where = dir();
  fs.mkdirSync(where, { recursive: true });
  const { child, held } = holdIn(where);
  await held;
  assert.equal((await acquireInstanceLock(where)).ok, false);
  const exited = new Promise((done) => child.once("exit", done));
  child.kill("SIGKILL");
  await exited;
  const again = await acquireInstanceLock(where);
  assert.equal(again.ok, true);
  if (again.ok) await again.release();
});
