// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// SQLite 파일 하나를 여는 래퍼. DB 파일마다(설정, 실행 상태, 캐시, AI 리퀘스트 로그, 로그인 세션) 이것으로 자기 파일을 정한다.
// 불러와도 열리지 않는다. 열기 전에 get()을 호출하면 예외를 던진다(테스트, 스크립트가 실제 DB를 건드리지 않게).

import Database from "better-sqlite3";
import path from "path";
import fs from "fs";
import { ownerOnly } from "../infra/owner-only.ts";
import logger from "../infra/log/logger.ts";
import { codedError, messageOf } from "../rules/error-kind.ts";
import { L } from "../infra/log/text.ts";
import type { LogText } from "../infra/log/log-text.ts";
const log = logger.child({ category: "core" });

type Db = Database.Database;

/** PRAGMA auto_vacuum이 돌려주는 수 */
const AUTO_VACUUM = { INCREMENTAL: 2 } as const;

/**
 * 구조 버전이 맞지 않을 때의 안내. 어느 파일이든 열지 않고 멈춘다(저절로 삭제하고 새로 만들지 않는다).
 * lost: 삭제해도 되는 파일. 삭제하면 무엇을 잃는지(안내는 "이 파일을 삭제하고 다시 시작하라")
 * hint: 삭제하면 안 되는 파일의 안내(설정 DB)
 */
type OnMismatch = { lost: LogText } | { hint: (found: number, file: string) => LogText };

/**
 * 기동 전 검사의 결과. corrupt: 파일이 깨졌다(헤더가 SQLite가 아니거나, SQLITE_CORRUPT, SQLITE_NOTADB, quick_check 실패).
 * unreadable: 깨졌다고 단정할 수 없는 실패(I/O, 잠김, 권한, 공간). 한 번 더 시도한 뒤에도 실패한 것이다. detail: 그 까닭 한 줄
 */
type Health = { state: "ok" } | { state: "corrupt" | "unreadable"; detail: string };

// SQLite 파일의 첫 16바이트
const HEADER = "SQLite format 3\0";
/** 깨짐이 아닌 실패를 다시 시도하기 전에 기다리는 시간(ms). 다른 프로그램이 잠깐 잡고 있거나 드라이브가 막 연결된 때 */
const RETRY_MS = 500;

type DbSpec = {
  /** 로그, 오류에 쓰는 이름 */
  label: LogText;
  /** 기본 파일 이름(stores가 폴더와 잇는다) */
  fileName: string;
  /** 구조를 맞지 않게 바꿀 때마다 올린다. 표를 더하기만 하면 올리지 않는다(CREATE TABLE IF NOT EXISTS) */
  version: number;
  /** 쓰기마다 디스크까지 기다리나. 잃으면 안 되는 파일은 FULL */
  synchronous: "NORMAL" | "FULL";
  /** 다른 프로세스(DB 편집기 등)가 쓰기 잠금을 쥐었을 때 기다리는 시간. 쓰기는 동기라 기다리는 동안 이벤트 루프와 재생이 멈춘다. 생략하면 5000ms */
  busyTimeoutMs?: number;
  onMismatch: OnMismatch;
  /** 삭제한 공간을 파일에서 돌려주는지(auto_vacuum). 테이블을 만들기 전, WAL을 켜기 전에만 적용되므로 테이블 만들기에 두지 않는다 */
  autoVacuum?: "INCREMENTAL";
  /** 테이블 만들기. 이미 있으면 그대로 둔다. 구조 버전과 한 트랜잭션에서 돈다 */
  createTables(db: Db): void;
};

class DbFile {
  readonly spec: DbSpec;
  conn: Db | null = null;

  constructor(spec: DbSpec) {
    this.spec = spec;
  }

  /** 이미 열었으면 아무것도 하지 않는다. 버전이 맞지 않으면 spec.onMismatch의 안내로 예외를 던진다 */
  open(file: string) {
    if (this.conn) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });

    const next = new Database(file);
    try {
      // -wal, -shm은 SQLite가 본체와 같은 권한으로 만든다
      ownerOnly(file);
      if (this.spec.autoVacuum) next.pragma(`auto_vacuum = ${this.spec.autoVacuum}`);
      next.pragma("journal_mode = WAL");
      next.pragma(`synchronous = ${this.spec.synchronous}`);
      next.pragma("foreign_keys = ON");
      next.pragma(`busy_timeout = ${this.spec.busyTimeoutMs ?? 5000}`);
      this.settle(next, file);
      // 만드는 도중 멈춰 테이블만 있고 버전이 없는 파일이 남지 않게 한 트랜잭션으로 묶는다
      next.transaction(() => {
        this.spec.createTables(next);
        next.pragma(`user_version = ${this.spec.version}`);
      })();
      if (this.spec.autoVacuum && next.pragma("auto_vacuum", { simple: true }) !== AUTO_VACUUM[this.spec.autoVacuum]) this.vacuum(next, file);
      this.conn = next;
    } catch (error) {
      next.close();
      throw error;
    }
  }

  // 이 설정 없이 만든 파일을 VACUUM으로 바꾼다(한 번). 파일 크기만큼의 여유 공간이 더 든다. 못 바꿔도 파일은 그대로 쓴다(다음 기동에 재시도한다)
  vacuum(db: Db, file: string) {
    const bytes = fs.statSync(file).size;
    log.info(L.core.dbVacuumStarted({ db: this.spec.label, sizeMb: Math.ceil(bytes / 1024 / 1024) }));
    try {
      db.exec("VACUUM");
    } catch (error) {
      log.warn(L.core.dbVacuumFailed({ db: this.spec.label, error: messageOf(error) }));
    }
    // VACUUM이 쓴 만큼 커진 -wal을 체크포인트해 줄인다. 실패했어도 한다(롤백된 쓰기도 -wal에 남는다).
    // 다른 연결이 읽는 중이면 예외를 던지지 않고 결과의 busy로 알린다
    try {
      const [result] = db.pragma("wal_checkpoint(TRUNCATE)") as Array<{ busy: number }>;
      if (result?.busy) log.warn(L.core.dbWalBusy({ db: this.spec.label }));
    } catch (error) {
      log.warn(L.core.dbWalTruncateFailed({ db: this.spec.label, error: messageOf(error) }));
    }
  }

  // 표가 있는데 버전이 다르면 멈춘다(파일은 손대지 않는다). 표가 없으면 새 파일이다
  settle(db: Db, file: string) {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").pluck().all() as string[];
    const found = db.pragma("user_version", { simple: true }) as number;
    if (!tables.length || found === this.spec.version) return;
    const rule = this.spec.onMismatch;
    const message = "hint" in rule ? rule.hint(found, file) : L.core.dbSchemaMismatch({ db: this.spec.label, dbVersion: found, botVersion: this.spec.version, file, lost: rule.lost });
    throw codedError("SCHEMA_MISMATCH", message);
  }

  /**
   * 열기 전에 파일이 깨졌는지 본다(열려 있으면 부르지 않는다). 파일이 없거나 비었으면 ok(새로 만든다).
   * 언마운트된 볼륨은 멀쩡한 파일에도 SQLITE_CORRUPT를 내므로 헤더를 직접 읽지 못하면 깨짐이 아니라 unreadable이다
   */
  health(file: string): Health {
    const once = (): Health => {
      let head: Buffer;
      try {
        if (!fs.existsSync(file)) return { state: "ok" };
        const fd = fs.openSync(file, "r");
        try {
          head = Buffer.alloc(16);
          head = head.subarray(0, fs.readSync(fd, head, 0, 16, 0));
        } finally {
          fs.closeSync(fd);
        }
      } catch (error) {
        return { state: "unreadable", detail: messageOf(error) };
      }
      if (!head.length) return { state: "ok" };
      if (head.toString("latin1") !== HEADER) return { state: "corrupt", detail: "file is not a database" };
      try {
        // 열면서 남은 -wal을 반영한다(기동 때 어차피 여는 파일이다)
        const db = new Database(file, { fileMustExist: true });
        try {
          const first = db.pragma("quick_check(1)", { simple: true });
          return first === "ok" ? { state: "ok" } : { state: "corrupt", detail: String(first) };
        } finally {
          db.close();
        }
      } catch (error) {
        const code = String((error as { code?: unknown }).code ?? "");
        return { state: code.startsWith("SQLITE_CORRUPT") || code === "SQLITE_NOTADB" ? "corrupt" : "unreadable", detail: messageOf(error) };
      }
    };
    const first = once();
    if (first.state !== "unreadable") return first;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, RETRY_MS);
    return once();
  }

  get(): Db {
    if (!this.conn) throw codedError("DB_NOT_OPEN", L.core.dbNotOpen({ db: this.spec.label }));
    return this.conn;
  }

  isOpen() {
    return this.conn !== null;
  }

  close() {
    if (!this.conn) return;
    this.conn.close();
    this.conn = null;
  }
}

/** 파일과 -wal의 크기 합. 없으면 0 */
function fileBytes(file: string) {
  const sizeOf = (target: string) => (fs.existsSync(target) ? fs.statSync(target).size : 0);
  return sizeOf(file) + sizeOf(`${file}-wal`);
}

export { DbFile, fileBytes };
export type { Db, DbSpec, Health };
