// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/store/sqlite.ts: 열기 전 깨짐 판정(health). 없는 파일, 빈 파일은 ok(새로 만든다), 머리가 SQLite가 아니거나 페이지가 깨졌으면 corrupt

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { cacheDb } from "../../src/store/cache-db.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "db-health-"));
after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
// 판정은 DB 정의와 상관없다(열지 않은 DB 파일 하나로 본다)
const probe = cacheDb;

test("없는 파일과 빈 파일은 ok", () => {
  assert.deepEqual(probe.health(path.join(dir, "none.db")), { state: "ok" });
  fs.writeFileSync(path.join(dir, "empty.db"), "");
  assert.deepEqual(probe.health(path.join(dir, "empty.db")), { state: "ok" });
});

test("머리가 SQLite가 아니면 corrupt", () => {
  fs.writeFileSync(path.join(dir, "text.db"), "SQLite 아님");
  assert.equal(probe.health(path.join(dir, "text.db")).state, "corrupt");
});

test("표 페이지가 깨졌으면 quick_check로 corrupt", () => {
  const file = path.join(dir, "pages.db");
  const db = new Database(file);
  db.exec("CREATE TABLE t (v TEXT); CREATE INDEX t_v ON t(v)");
  const put = db.prepare("INSERT INTO t VALUES (?)");
  for (let i = 0; i < 2000; i++) put.run(`행 ${i} `.repeat(10));
  db.close();
  assert.deepEqual(probe.health(file), { state: "ok" });
  // 둘째 페이지부터 덮는다(첫 페이지의 머리는 그대로)
  const fd = fs.openSync(file, "r+");
  fs.writeSync(fd, Buffer.alloc(8192, 0x5a), 0, 8192, 4096);
  fs.closeSync(fd);
  assert.equal(probe.health(file).state, "corrupt");
});
