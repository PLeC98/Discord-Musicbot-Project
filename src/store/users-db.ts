// 사용자 데이터 DB(users.db). 그 사람 본인이 정한 값(개인 언어)을 담는다. 설정 DB와 따로 두는 이유는 되돌리기와 지우기다:
// 설정 스냅샷을 복원해도 사람들의 선택이 되돌아가면 안 되고, 지우기 요청은 스냅샷에 남지 않게 한 번에 지운다.
// 구조 버전이 맞지 않으면 열지 않고 멈춘다(새로 만들어 사람들의 선택을 지우지 않는다).
// 명령 전체 백업은 이 파일의 사본을 users.restore.db로 담고, 다음 기동이 열기 전에 교체한다(풀어서 users.db를 덮으면 남은 -wal이 새 파일에 얹혀 깨질 수 있다).
// 백업 뒤에 끄거나 삭제한 것이 복원으로 되살아나지 않게 현재 파일의 개인 청취 기록 설정을 사본에 옮긴다: 켜짐 여부와 보관 기간은 현재 값, 마지막 삭제 시각은 둘 중 늦은 쪽이다

import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { codedError } from "../rules/error-kind.ts";
import { DbFile } from "./sqlite.ts";
import type { Db } from "./sqlite.ts";
import { keepCurrent } from "./snapshot-files.ts";
import { L } from "../infra/log/text.ts";

const VERSION = 1;

const usersDb = new DbFile({
  label: L.core.usersDbLabel(),
  fileName: "users.db",
  version: VERSION,
  synchronous: "FULL",
  onMismatch: {
    hint: (found, file) => L.core.usersDbSchemaMismatch({ dbVersion: found, botVersion: VERSION, file }),
  },
  createTables,
});

function createTables(db: Db) {
  db.exec(`
    -- 사람별 설정. 사람마다 문서 하나(store/user-settings가 모양을 맞춘다). 고른 것이 있는 사람만 행이 있다
    CREATE TABLE IF NOT EXISTS user_settings (
      user_id     TEXT    PRIMARY KEY,
      data_json   TEXT    NOT NULL
    );
  `);
}

/** 명령 전체 백업이 담는 이름. 다음 기동이 users.db로 교체한다 */
const STAGED_USERS = "users.restore.db";

type Listening = { on: boolean; deletedAt: number | null; incognitoUntil?: unknown };
type Doc = Record<string, unknown> & { listening?: Listening };

const docOf = (json: unknown): Doc => {
  try {
    const doc: unknown = typeof json === "string" ? JSON.parse(json) : null;
    return doc && typeof doc === "object" && !Array.isArray(doc) ? (doc as Doc) : {};
  } catch {
    return {};
  }
};
const later = (a: number | null | undefined, b: number | null | undefined) => (typeof a !== "number" ? (b ?? null) : typeof b !== "number" ? a : Math.max(a, b));

/** 현재 파일에서 사본으로 옮길 것: 개인 청취 기록 설정과 기록 보관 기간(정하지 않았으면 없다) */
type Kept = { listening: Listening; retention?: unknown };

// 현재 파일의 개인 청취 기록 설정과 보관 기간. 파일이 없으면 빈 목록, 읽을 수 없으면 null
function currentListening(file: string): Map<string, Kept> | null {
  if (!fs.existsSync(file)) return new Map();
  try {
    const db = new Database(file, { readonly: true, fileMustExist: true });
    try {
      const has = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'user_settings'").get();
      const rows = has ? (db.prepare("SELECT user_id, data_json FROM user_settings").all() as Array<{ user_id: string; data_json: string }>) : [];
      const out = new Map<string, Kept>();
      for (const row of rows) {
        const doc = docOf(row.data_json);
        if (doc.listening && typeof doc.listening === "object") out.set(row.user_id, { listening: doc.listening, retention: doc.listeningRetention });
      }
      return out;
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

function keepListening(staged: string, current: Map<string, Kept>) {
  const db = new Database(staged, { fileMustExist: true });
  try {
    db.transaction(() => {
      const read = db.prepare("SELECT data_json FROM user_settings WHERE user_id = ?").pluck();
      const write = db.prepare("INSERT INTO user_settings (user_id, data_json) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET data_json = excluded.data_json");
      for (const [userId, { listening: now, retention }] of current) {
        const doc = docOf(read.get(userId));
        // 보관 기간은 현재 값(백업의 더 긴 기간 때문에 되살아난 오래된 기록이 남지 않게)
        if (retention === undefined) delete doc.listeningRetention;
        else doc.listeningRetention = retention;
        // 비공개 세션도 지금 값(백업의 것이 되살아나 기록이 빠지지 않게)
        doc.listening = { on: now.on, deletedAt: later(now.deletedAt, doc.listening?.deletedAt), ...(typeof now.incognitoUntil === "number" ? { incognitoUntil: now.incognitoUntil } : {}) };
        write.run(userId, JSON.stringify(doc));
      }
    })();
  } finally {
    db.close();
  }
}

/**
 * 풀어 둔 전체 백업의 사본(users.restore.db)이 있으면 현재 파일의 개인 청취 기록 설정과 보관 기간을 옮긴 뒤 교체한다(나머지는 사본의 것). 기동 때 users.db를 열기 전에 호출한다.
 * 교체했으면 { kept: 설정을 옮긴 사람 수, unreadable: 현재 파일을 읽지 못했다 }, 사본이 없으면 null.
 * 구조 버전이 맞지 않으면 교체하지 않고 멈춘다(현재 파일을 지우지 않는다, 사본은 남는다)
 */
function applyStagedUsers(dir: string): { kept: number; unreadable: boolean } | null {
  const staged = path.join(dir, STAGED_USERS);
  if (!fs.existsSync(staged)) return null;
  const db = new Database(staged, { readonly: true, fileMustExist: true });
  const found = (() => {
    try {
      return db.pragma("user_version", { simple: true }) as number;
    } finally {
      db.close();
    }
  })();
  if (found !== VERSION) throw Object.assign(codedError("RESTORE_FAILED", L.core.stagedUsersDbSkipped({ version: found, botVersion: VERSION, stagedFile: STAGED_USERS })), { dbFile: "users.db" });
  const current = path.join(dir, "users.db");
  const listening = currentListening(current);
  try {
    if (listening?.size) keepListening(staged, listening);
  } catch (error) {
    throw Object.assign(codedError("RESTORE_FAILED", L.core.stagedUsersDbApplyFailed({ error: (error as Error).message }), { cause: error }), { dbFile: "users.db" });
  }
  try {
    if (fs.existsSync(current)) keepCurrent(dir, "users", current);
    for (const leftover of [current, `${current}-wal`, `${current}-shm`]) fs.rmSync(leftover, { force: true });
    fs.renameSync(staged, current);
    for (const leftover of [`${staged}-wal`, `${staged}-shm`]) fs.rmSync(leftover, { force: true });
  } catch (error) {
    throw Object.assign(codedError("RESTORE_FAILED", L.core.stagedUsersDbApplyFailed({ error: (error as Error).message }), { cause: error }), { dbFile: "users.db" });
  }
  return { kept: listening?.size ?? 0, unreadable: listening === null };
}

export { usersDb, applyStagedUsers, STAGED_USERS };
