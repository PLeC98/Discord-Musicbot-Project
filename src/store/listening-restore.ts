// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 예약한 청취 기록 DB(listening.restore.db)로 listening.db를 교체한다. 스냅샷 뒤에 서버 기록을 끈 것이 복원으로 되살아나지 않게 현재 파일의 서버 상태를 사본에 옮긴다:
// 켜짐 여부, 봇이 나간 때, 보관 기간은 현재 값, 마지막 삭제 시각은 둘 중 늦은 쪽, 시간대 같은 나머지와 현재 파일에 행이 없는 서버는 사본 것.
// 보관 기간을 현재 값으로 두면 사본에서 되살아난 오래된 기록은 다음 정리가 다시 지운다.
// 현재 파일을 읽지 못해도 모든 서버를 끄지 않는다(끄면 그 서버의 기록을 지운다). 개인 기록은 사람별 설정이 users.db에 있어 다음 정리 때 지운 기록을 다시 지운다

import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { codedError, messageOf } from "../rules/error-kind.ts";
import { ERASED_EDITOR } from "../rules/listening.ts";
import { createTables, LISTENING_VERSION } from "./listening-db.ts";
import * as accountErasures from "./account-erasures.ts";
import { keepCurrent, stagedName } from "./snapshot-files.ts";
import logger from "../infra/log/logger.ts";
import { L } from "../infra/log/text.ts";
import type { LogText } from "../infra/log/log-text.ts";
const log = logger.child({ category: "core" });

/** 예약한 복원의 이름. 다음 기동이 listening.db로 교체한다 */
const STAGED_LISTENING = stagedName("listening");

type StateRow = { guild_id: string; enabled: number; enabled_at: number | null; deleted_at: number | null; left_at: number | null; retention_months: number | null };

// 현재 파일의 서버 상태. 파일이 없으면 빈 목록, 읽을 수 없으면 null
function currentStates(file: string): StateRow[] | null {
  if (!fs.existsSync(file)) return [];
  try {
    const db = new Database(file, { readonly: true, fileMustExist: true });
    try {
      const has = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'guild_state'").get();
      return has ? (db.prepare("SELECT guild_id, enabled, enabled_at, deleted_at, left_at, retention_months FROM guild_state").all() as StateRow[]) : [];
    } finally {
      db.close();
    }
  } catch (error) {
    log.warn(L.core.currentDbReadFailed({ db: "listening.db", error: messageOf(error) }));
    return null;
  }
}

/**
 * 예약한 사본이 있으면 현재 파일의 서버 상태를 옮긴 뒤 교체한다. 기동 때 listening.db를 열기 전에 호출한다. 교체했으면 { kept: 옮긴 서버 수, unreadable: 현재 파일을 읽지 못했다 }, 사본이 없으면 null.
 * 구조 버전이 맞지 않으면 교체하지 않고 예외를 던진다(현재 파일과 사본은 그대로 남는다)
 */
// 사본에서 계정을 지운 사람의 개인 기록(삭제 요청 전에 시작한 것)과 개인 리캡(그 전에 만든 것)을 지우고,
// 해당 사용자가 고치거나 되돌린 곡 정보 수정의 id 를 계정 삭제와 같은 표식으로 바꾼다
function dropErased(db: Database.Database, erasedAt: (userId: string) => number | null) {
  const people = db.prepare("SELECT user_id FROM personal_plays UNION SELECT owner FROM saved_recaps WHERE scope = 'user' UNION SELECT by FROM track_edits UNION SELECT undone_by FROM track_edits WHERE undone_by IS NOT NULL").pluck().all() as string[];
  const plays = db.prepare("DELETE FROM personal_plays WHERE user_id = ? AND recorded_from < ?");
  const recaps = db.prepare("DELETE FROM saved_recaps WHERE scope = 'user' AND owner = ? AND created_at < ?");
  const editedBy = db.prepare("UPDATE track_edits SET by = ? WHERE by = ? AND at < ?");
  const undoneBy = db.prepare("UPDATE track_edits SET undone_by = ? WHERE undone_by = ? AND undone_at < ?");
  for (const id of people) {
    const at = erasedAt(id);
    if (at === null) continue;
    plays.run(id, at);
    recaps.run(id, at);
    editedBy.run(ERASED_EDITOR, id, at);
    undoneBy.run(ERASED_EDITOR, id, at);
  }
}

function applyStagedListening(dir: string): { kept: number; unreadable: boolean } | null {
  const staged = path.join(dir, STAGED_LISTENING);
  if (!fs.existsSync(staged)) return null;
  const current = path.join(dir, "listening.db");
  const fail = (message: LogText, cause: unknown) => Object.assign(codedError("RESTORE_FAILED", message, { cause }), { dbFile: "listening.db" });

  const states = currentStates(current);
  // 계정을 지운 사람의 개인 기록과 리캡은 사본에서도 뺀다(삭제 요청 전에 시작한 것만)
  const erasedAt = accountErasures.restoreMatcher(dir, "listening.db");
  try {
    const db = new Database(staged, { fileMustExist: true });
    // 개인 기록을 지우면 시간별 행도 함께 지워지게 한다
    db.pragma("foreign_keys = ON");
    try {
      const found = db.pragma("user_version", { simple: true }) as number;
      if (found !== LISTENING_VERSION) throw Object.assign(codedError("RESTORE_FAILED", L.core.stagedListeningDbSkipped({ version: found, botVersion: LISTENING_VERSION, stagedFile: STAGED_LISTENING })), { dbFile: "listening.db" });
      db.transaction(() => {
        createTables(db);
        const keep = db.prepare(
          `INSERT INTO guild_state (guild_id, enabled, enabled_at, deleted_at, left_at, retention_months, updated_at) VALUES (@guild_id, @enabled, @enabled_at, @deleted_at, @left_at, @retention_months, @at)
           ON CONFLICT(guild_id) DO UPDATE SET enabled = excluded.enabled, enabled_at = excluded.enabled_at, left_at = excluded.left_at, retention_months = excluded.retention_months, updated_at = excluded.updated_at,
             deleted_at = CASE WHEN guild_state.deleted_at IS NULL THEN excluded.deleted_at WHEN excluded.deleted_at IS NULL THEN guild_state.deleted_at ELSE MAX(guild_state.deleted_at, excluded.deleted_at) END`,
        );
        const at = Date.now();
        for (const s of states ?? []) keep.run({ ...s, at });
        dropErased(db, erasedAt);
      })();
    } finally {
      db.close();
    }
  } catch (error) {
    if ((error as { dbFile?: string }).dbFile) throw error;
    throw fail(L.core.stagedListeningDbApplyFailed({ error: (error as Error).message }), error);
  }

  try {
    if (fs.existsSync(current)) keepCurrent(dir, "listening", current);
    for (const leftover of [current, `${current}-wal`, `${current}-shm`]) fs.rmSync(leftover, { force: true });
    fs.renameSync(staged, current);
    // 예약 설명(store/snapshots)과 구조를 보느라 열었을 때 남았을 수 있는 곁 파일
    for (const leftover of [`${staged}.json`, `${staged}-wal`, `${staged}-shm`]) fs.rmSync(leftover, { force: true });
  } catch (error) {
    throw fail(L.core.stagedListeningDbApplyFailed({ error: (error as Error).message }), error);
  }
  return { kept: states?.length ?? 0, unreadable: states === null };
}

export { applyStagedListening, STAGED_LISTENING };
