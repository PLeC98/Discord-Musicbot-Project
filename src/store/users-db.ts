// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 사용자 데이터 DB(users.db). 사용자 본인이 정한 값(개인 언어, 개인 청취 기록 설정, 대시보드 서버 배치)을 담는다. 설정 DB와 따로 두어 설정만 복원해도 사람들의 선택이 되돌아가지 않는다.
// 구조 버전이 맞지 않으면 열지 않고 멈춘다(새로 만들어 사람들의 선택을 지우지 않는다).
// 스냅샷 복원은 사본을 users.restore.db로 예약하고 다음 기동이 열기 전에 교체한다(users.db를 바로 덮으면 남은 -wal이 새 파일에 얹혀 깨질 수 있다).
// 스냅샷 뒤에 끄거나 삭제한 것이 되살아나지 않게 현재 파일의 개인 청취 기록 설정을 사본에 옮긴다: 켜짐 여부와 보관 기간은 현재 값, 마지막 삭제 시각은 둘 중 늦은 쪽이다

import * as accountErasures from "./account-erasures.ts";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { codedError, messageOf } from "../rules/error-kind.ts";
import { DbFile } from "./sqlite.ts";
import type { Db } from "./sqlite.ts";
import { keepCurrent, stagedName } from "./snapshot-files.ts";
import logger from "../infra/log/logger.ts";
import { L } from "../infra/log/text.ts";
const log = logger.child({ category: "core" });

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

/** 예약한 복원의 이름. 다음 기동이 users.db로 교체한다 */
const STAGED_USERS = stagedName("users");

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

/** 현재 파일에서 사본으로 옮길 것: 개인 청취 기록 설정(켜거나 끈 적이 없으면 없다)과 기록 보관 기간(정하지 않았으면 없다), 보관 기간 정리가 그 앞을 지운 경계, 켜라는 안내 기록 */
type Kept = { listening?: Listening; offer?: unknown; retention?: unknown; agreedAt?: unknown; keptSince?: unknown };

// 현재 파일에서 기록 설정이나 안내 기록이 있는 사람마다 옮길 것. 파일이 없으면 빈 목록, 읽을 수 없으면 null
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
        const listening = doc.listening && typeof doc.listening === "object" ? doc.listening : undefined;
        if (listening || doc.listeningOffer !== undefined) out.set(row.user_id, { listening, offer: doc.listeningOffer, retention: doc.listeningRetention, agreedAt: doc.listeningAgreedAt, keptSince: doc.listeningKeptSince });
      }
      return out;
    } finally {
      db.close();
    }
  } catch (error) {
    log.warn(L.core.currentDbReadFailed({ db: "users.db", error: messageOf(error) }));
    return null;
  }
}

// 사본에서 계정을 지운 사람의 행을 지운다(사본이 담은 때가 삭제 요청보다 앞일 때만). 지운 수
function dropErased(staged: string, erasedAt: (userId: string) => number | null, copyAt: number): number {
  const db = new Database(staged, { fileMustExist: true });
  try {
    const ids = db.prepare("SELECT user_id FROM user_settings").pluck().all() as string[];
    const doomed = ids.filter((id) => {
      const at = erasedAt(id);
      return at !== null && copyAt < at;
    });
    const drop = db.prepare("DELETE FROM user_settings WHERE user_id = ?");
    db.transaction(() => {
      for (const id of doomed) drop.run(id);
    })();
    return doomed.length;
  } finally {
    db.close();
  }
}

// 사본의 문서에 현재 기록 설정(now)과 그에 딸린 값을 옮긴다
function keepSetting(doc: Doc, now: Listening, { retention, agreedAt, keptSince }: Kept) {
  // 만 14세 확인도 현재 값을 쓴다(동의는 현재 파일이 정본이다)
  if (agreedAt === undefined) delete doc.listeningAgreedAt;
  else doc.listeningAgreedAt = agreedAt;
  // 보관 기간은 현재 값(백업의 더 긴 기간 때문에 되살아난 오래된 기록이 남지 않게)
  if (retention === undefined) delete doc.listeningRetention;
  else doc.listeningRetention = retention;
  // 정리 경계는 늦은 쪽(listening.db는 현재 경계까지 이미 지웠다. 백업의 이른 경계를 쓰면 작년 비교가 빠진다)
  const boundary = later(typeof keptSince === "number" ? keptSince : null, typeof doc.listeningKeptSince === "number" ? doc.listeningKeptSince : null);
  if (boundary === null) delete doc.listeningKeptSince;
  else doc.listeningKeptSince = boundary;
  // 비공개 세션도 지금 값(백업의 것이 되살아나 기록이 빠지지 않게)
  doc.listening = { on: now.on, deletedAt: later(now.deletedAt, doc.listening?.deletedAt), ...(typeof now.incognitoUntil === "number" ? { incognitoUntil: now.incognitoUntil } : {}) };
}

// 현재 파일의 기록 설정과 안내 기록을 사본에 옮긴다. 현재 파일에 기록 설정이 없는 사람은 사본에서 켜져 있어도 사용 중지로 바꾼다(사본의 동의가 되살아나지 않게). 그렇게 중지한 사람 수
function keepListening(staged: string, current: Map<string, Kept>): number {
  const db = new Database(staged, { fileMustExist: true });
  try {
    return db.transaction(() => {
      const read = db.prepare("SELECT data_json FROM user_settings WHERE user_id = ?").pluck();
      const write = db.prepare("INSERT INTO user_settings (user_id, data_json) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET data_json = excluded.data_json");
      for (const [userId, kept] of current) {
        const doc = docOf(read.get(userId));
        // 안내 기록도 현재 값(백업 뒤에 거절한 사람에게 다시 안내하지 않게). 현재 파일에 기록도 설정도 없는 사람은 백업의 것을 그대로 둔다
        if (kept.offer === undefined) delete doc.listeningOffer;
        else doc.listeningOffer = kept.offer;
        if (kept.listening) keepSetting(doc, kept.listening, kept);
        write.run(userId, JSON.stringify(doc));
      }
      let paused = 0;
      for (const row of db.prepare("SELECT user_id, data_json FROM user_settings").all() as Array<{ user_id: string; data_json: string }>) {
        if (current.get(row.user_id)?.listening) continue;
        const doc = docOf(row.data_json);
        if (!doc.listening || typeof doc.listening !== "object" || doc.listening.on !== true) continue;
        doc.listening = { on: false, deletedAt: typeof doc.listening.deletedAt === "number" ? doc.listening.deletedAt : null };
        write.run(row.user_id, JSON.stringify(doc));
        paused++;
      }
      return paused;
    })();
  } finally {
    db.close();
  }
}

// 현재 파일을 읽지 못해 스냅샷 이후 끈 사람을 알 수 없으면 모두 사용 중지로 둔다(기존 기록은 지우지 않고 새로 쌓지 않는다. 다시 켜는 것은 본인이 한다)
function pauseAll(staged: string) {
  const db = new Database(staged, { fileMustExist: true });
  try {
    db.transaction(() => {
      const write = db.prepare("UPDATE user_settings SET data_json = ? WHERE user_id = ?");
      for (const row of db.prepare("SELECT user_id, data_json FROM user_settings").all() as Array<{ user_id: string; data_json: string }>) {
        const doc = docOf(row.data_json);
        if (!doc.listening || typeof doc.listening !== "object") continue;
        doc.listening = { on: false, deletedAt: typeof doc.listening.deletedAt === "number" ? doc.listening.deletedAt : null };
        write.run(JSON.stringify(doc), row.user_id);
      }
    })();
  } finally {
    db.close();
  }
}

/**
 * 예약한 사본(users.restore.db)이 있으면 현재 파일의 개인 청취 기록 설정, 보관 기간, 켜라는 안내 기록을 옮긴 뒤 교체한다(나머지는 사본의 것). 기동 때 users.db를 열기 전에 호출한다.
 * 교체했으면 { kept: 설정을 옮긴 사람 수, unreadable: 현재 파일을 읽지 못해 모든 사람의 개인 기록을 사용 중지로 두었다, paused: 현재 파일에 기록 설정이 없어 사용 중지로 넣은 사람 수, erased: 계정을 지운 사람이라 사본에서 뺀 수 }, 사본이 없으면 null.
 * 계정 삭제 기록을 읽지 못하거나 지금 SECRETS_KEY로 맞출 수 없는 묘비가 있으면 교체하지 않고 멈춘다.
 * 구조 버전이 맞지 않으면 교체하지 않고 멈춘다(현재 파일을 지우지 않는다, 사본은 남는다)
 */
function applyStagedUsers(dir: string): { kept: number; unreadable: boolean; paused: number; erased: number } | null {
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
  // 계정을 지운 사람의 행은 사본에서도 뺀다(해당 사용자가 삭제한 뒤에 뜬 사본의 행은 재가입한 것이라 둔다)
  const erasedAt = accountErasures.restoreMatcher(dir, "users.db");
  let erased: number;
  let paused = 0;
  const listening = currentListening(current);
  try {
    erased = dropErased(staged, erasedAt, accountErasures.stagedCopyAt(staged));
    if (listening === null) pauseAll(staged);
    else paused = keepListening(staged, listening);
  } catch (error) {
    throw Object.assign(codedError("RESTORE_FAILED", L.core.stagedUsersDbApplyFailed({ error: (error as Error).message }), { cause: error }), { dbFile: "users.db" });
  }
  try {
    if (fs.existsSync(current)) keepCurrent(dir, "users", current);
    for (const leftover of [current, `${current}-wal`, `${current}-shm`]) fs.rmSync(leftover, { force: true });
    fs.renameSync(staged, current);
    // 예약 설명(store/snapshots)과 구조를 보느라 열었을 때 남았을 수 있는 곁 파일
    for (const leftover of [`${staged}.json`, `${staged}-wal`, `${staged}-shm`]) fs.rmSync(leftover, { force: true });
  } catch (error) {
    throw Object.assign(codedError("RESTORE_FAILED", L.core.stagedUsersDbApplyFailed({ error: (error as Error).message }), { cause: error }), { dbFile: "users.db" });
  }
  return { kept: [...(listening?.values() ?? [])].filter((one) => one.listening).length, unreadable: listening === null, paused, erased };
}

export { usersDb, applyStagedUsers, STAGED_USERS };
