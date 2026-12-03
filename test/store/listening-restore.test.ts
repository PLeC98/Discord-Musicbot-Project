// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/store/listening-restore.ts: 예약한 청취 기록 DB로 교체할 때 현재 파일의 켜짐 여부와 마지막 삭제 시각을 지킨다(스냅샷 뒤에 끈 기록이 되살아나지 않는다)

import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { applyStagedListening, STAGED_LISTENING } from "../../src/store/listening-restore.ts";
import { createTables, LISTENING_VERSION } from "../../src/store/listening-db.ts";
import { codeOf } from "../../src/rules/error-kind.ts";

const dirs: string[] = [];
after(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

function fileWith(file: string, states: Array<{ guild: string; enabled: number; deletedAt: number | null; timezone?: string }>, version = LISTENING_VERSION) {
  const db = new Database(file);
  createTables(db);
  db.pragma(`user_version = ${version}`);
  const put = db.prepare("INSERT INTO guild_state (guild_id, enabled, deleted_at, timezone, updated_at) VALUES (?, ?, ?, ?, 0)");
  for (const s of states) put.run(s.guild, s.enabled, s.deletedAt, s.timezone ?? null);
  db.close();
}
const stateIn = (file: string) => {
  const db = new Database(file, { readonly: true });
  try {
    return Object.fromEntries((db.prepare("SELECT guild_id, enabled, deleted_at, timezone FROM guild_state ORDER BY guild_id").all() as Array<{ guild_id: string; enabled: number; deleted_at: number | null; timezone: string | null }>).map((r) => [r.guild_id, [r.enabled, r.deleted_at, r.timezone]]));
  } finally {
    db.close();
  }
};
const tempDir = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "listening-restore-"));
  dirs.push(dir);
  return dir;
};

test("교체하며 켜짐은 현재 값, 마지막 삭제 시각은 늦은 쪽, 나머지는 백업 것을 쓴다. 현재 파일에 없는 서버는 백업 그대로다", () => {
  const dir = tempDir();
  fileWith(path.join(dir, "listening.db"), [
    { guild: "offNow", enabled: 0, deletedAt: 500 },
    { guild: "both", enabled: 1, deletedAt: 100 },
  ]);
  fileWith(path.join(dir, STAGED_LISTENING), [
    { guild: "offNow", enabled: 1, deletedAt: null, timezone: "Asia/Seoul" },
    { guild: "both", enabled: 1, deletedAt: 300 },
    { guild: "backupOnly", enabled: 0, deletedAt: 50 },
  ]);
  assert.deepEqual(applyStagedListening(dir), { kept: 2, unreadable: false });
  assert.equal(fs.existsSync(path.join(dir, STAGED_LISTENING)), false);
  assert.deepEqual(stateIn(path.join(dir, "listening.db")), {
    backupOnly: [0, 50, null],
    both: [1, 300, null],
    offNow: [0, 500, "Asia/Seoul"],
  });
});

test("교체하기 전의 현재 파일은 backups에 before-restore 사본으로 남긴다", () => {
  const dir = tempDir();
  fileWith(path.join(dir, "listening.db"), [{ guild: "now", enabled: 1, deletedAt: null }]);
  fileWith(path.join(dir, STAGED_LISTENING), [{ guild: "backup", enabled: 1, deletedAt: null }]);
  applyStagedListening(dir);
  const kept = fs.readdirSync(path.join(dir, "backups"));
  assert.equal(kept.length, 1);
  assert.match(kept[0], /^listening-before-restore-\d{4}-\d{2}-\d{2}-\d{6}\.db$/);
  assert.deepEqual(Object.keys(stateIn(path.join(dir, "backups", kept[0]))), ["now"]);
});

test("사본이 없으면 교체하지 않고, 구조 버전이 다르면 교체하지 않고 멈춘다(현재 파일과 사본을 남긴다)", () => {
  const dir = tempDir();
  assert.equal(applyStagedListening(dir), null);
  fileWith(path.join(dir, "listening.db"), [{ guild: "g", enabled: 0, deletedAt: 1 }]);
  fileWith(path.join(dir, STAGED_LISTENING), [], LISTENING_VERSION + 1);
  assert.throws(
    () => applyStagedListening(dir),
    (error) => codeOf(error) === "RESTORE_FAILED",
  );
  assert.ok(fs.existsSync(path.join(dir, STAGED_LISTENING)));
  assert.deepEqual(stateIn(path.join(dir, "listening.db")), { g: [0, 1, null] });
});

test("현재 파일이 없으면 백업 그대로 쓴다", () => {
  const dir = tempDir();
  fileWith(path.join(dir, STAGED_LISTENING), [{ guild: "g", enabled: 1, deletedAt: null }]);
  assert.deepEqual(applyStagedListening(dir), { kept: 0, unreadable: false });
  assert.deepEqual(stateIn(path.join(dir, "listening.db")), { g: [1, null, null] });
});

test("보관 기간은 현재 값을 지킨다(백업의 더 긴 기간으로 지운 기록이 남지 않게)", () => {
  const dir = tempDir();
  fileWith(path.join(dir, "listening.db"), [{ guild: "kept", enabled: 1, deletedAt: null }]);
  fileWith(path.join(dir, STAGED_LISTENING), [{ guild: "kept", enabled: 1, deletedAt: null }]);
  const now = new Database(path.join(dir, "listening.db"));
  now.prepare("UPDATE guild_state SET retention_months = 13 WHERE guild_id = 'kept'").run();
  now.close();
  applyStagedListening(dir);
  const db = new Database(path.join(dir, "listening.db"), { readonly: true });
  assert.equal(db.prepare("SELECT retention_months FROM guild_state WHERE guild_id = 'kept'").pluck().get(), 13);
  db.close();
});
