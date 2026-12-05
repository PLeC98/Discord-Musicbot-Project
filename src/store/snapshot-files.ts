// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 스냅샷 폴더(DB 폴더의 backups/)의 이름 규칙과 파일 다루기. 스냅샷(store/snapshots)과 예약한 복원의 교체(applyStaged*)가 함께 쓴다.
// 이름: <DB>-<종류>-<시각>.db. 같은 종류와 시각의 settings, users, listening 셋이 한 묶음이다. 같은 초에 또 뜨면 시각 뒤에 -2, -3을 붙인다(꼬리가 클수록 나중에 뜬 것)

import fs from "fs";
import path from "path";
import Database from "better-sqlite3";
import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "core" });
import { ownerOnly } from "../infra/owner-only.ts";
import { codeOf, messageOf } from "../rules/error-kind.ts";
import { SNAPSHOT_DBS, type SnapshotDb, type SnapshotKind } from "../rules/snapshots.ts";
import { L } from "../infra/log/text.ts";

const NAME = /^(settings|users|listening)-(daily|before-import|before-restore|before-reset)-(\d{4})-(\d{2})-(\d{2})(?:-(\d{2})(\d{2})(\d{2}))?(?:-(\d+))?\.db$/;

/**
 * 스냅샷 파일 이름을 푼다. key: 묶음 이름(DB를 뺀 종류와 시각), at: 이름의 시각(로컬 시각, ms), seq: 같은 초의 순번(꼬리가 없으면 1).
 * 형식에 맞지 않으면 null
 */
function parseName(name: string): { db: SnapshotDb; kind: SnapshotKind; key: string; at: number; seq: number } | null {
  const m = NAME.exec(name);
  if (!m) return null;
  const [, db, kind, y, mo, d, h = "0", mi = "0", s = "0", n = "1"] = m;
  return { db: db as SnapshotDb, kind: kind as SnapshotKind, key: name.slice(db.length + 1, -".db".length), at: new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s)).getTime(), seq: Number(n) };
}

// 깨진 DB 파일의 사본: <파일 이름에서 .db를 뺀 것>-broken-<시각>.db. 스냅샷에 담지 않는 DB도 있다
const BROKEN = /^([a-z]+(?:-[a-z]+)*)-broken-(\d{4})-(\d{2})-(\d{2})-(\d{2})(\d{2})(\d{2})(?:-(\d+))?\.db$/;

/** 깨진 파일 사본의 이름을 푼다. base: DB 파일 이름에서 .db를 뺀 것, at: 이름의 시각(로컬 시각, ms), seq: 같은 초의 순번. 형식에 맞지 않으면 null */
function parseBroken(name: string): { base: string; at: number; seq: number } | null {
  const m = BROKEN.exec(name);
  if (!m) return null;
  const [, base, y, mo, d, h, mi, s, n = "1"] = m;
  return { base, at: new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s)).getTime(), seq: Number(n) };
}

/** 새것부터 늘어놓는 비교(시각, 같은 초면 순번). 이름 글자로 견주면 -10이 -2보다 앞서지 않는다 */
const newestFirst = (a: { at: number; seq: number }, b: { at: number; seq: number }) => b.at - a.at || b.seq - a.seq;

/** 예약한 복원이 놓이는 이름(DB 폴더 안). 다음 기동이 열기 전에 교체한다 */
const stagedName = (db: SnapshotDb) => `${db}.restore.db`;

const pad = (n: number) => String(n).padStart(2, "0");
const day = (at: Date) => `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
const stamp = (at: Date) => `${day(at)}-${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}`;

const backupsOf = (dir: string) => path.join(dir, "backups");

// 이름 묶음의 .part를 모두 새로 만든다. 하나라도 이미 있으면(겹쳐 뜨는 중이거나 다 뜬 같은 이름) 만든 것을 지우고 false를 돌려준다
function tryClaim(folder: string, names: string[]): boolean {
  const made: string[] = [];
  const release = () => {
    for (const one of made) fs.rmSync(path.join(folder, `${one}.part`), { force: true });
  };
  for (const name of names) {
    try {
      fs.closeSync(fs.openSync(path.join(folder, `${name}.part`), "wx", 0o600));
    } catch (error) {
      release();
      if (codeOf(error) === "EEXIST") return false;
      throw error;
    }
    made.push(name);
    if (fs.existsSync(path.join(folder, name))) {
      release();
      return false;
    }
  }
  return true;
}

/**
 * backups/에 같은 시각의 새 이름 묶음을 잡는다(같은 초면 셋 모두 -2, -3 꼬리). 이름마다 <이름>.part를 빈 파일로 만들어 겹쳐 뜨는 것끼리도 구분한다.
 * 다 뜨면 호출부가 .part를 그 이름으로 바꾼다. 돌려주는 순서는 dbs의 순서
 */
function claimSet(folder: string, base: (db: SnapshotDb) => string, dbs: readonly SnapshotDb[] = SNAPSHOT_DBS): string[] {
  return claimNames(folder, dbs.map(base));
}

// 이름 앞부분(bases)마다 같은 꼬리의 새 이름을 잡는다. 꼬리는 폴더에 있는 같은 앞부분의 가장 큰 꼬리 다음부터(정리로 빈 번호를 다시 쓰면 새 사본이 옛것으로 정렬된다)
function claimNames(folder: string, bases: readonly string[]): string[] {
  for (let n = nextSeq(folder, bases); ; n++) {
    const names = bases.map((base) => `${base}${n > 1 ? `-${n}` : ""}.db`);
    if (tryClaim(folder, names)) return names;
  }
}

// bases 가운데 어느 것이든 폴더에 쓰인(.part 포함) 가장 큰 꼬리 + 1. 없으면 1
function nextSeq(folder: string, bases: readonly string[]): number {
  let max = 0;
  for (const name of fs.readdirSync(folder)) {
    for (const base of bases) {
      if (!name.startsWith(base)) continue;
      const m = /^(?:-(\d+))?\.db(?:\.part)?$/.exec(name.slice(base.length));
      if (m) max = Math.max(max, Number(m[1] ?? 1));
    }
  }
  return max + 1;
}

// 읽어 보아 깨졌는가(quick_check가 ok가 아니거나 열지 못한다)
function damaged(file: string): boolean {
  try {
    const db = new Database(file, { readonly: true, fileMustExist: true });
    try {
      return db.pragma("quick_check(1)", { simple: true }) !== "ok";
    } finally {
      db.close();
    }
  } catch {
    // 열지 못하는 파일은 깨진 것으로 본다(멀쩡한 복원점으로 남기지 않는다)
    return true;
  }
}

/** 뜬 파일의 WAL 모드를 끈다(그대로면 읽기 전용으로 열 때마다 -wal, -shm이 생겨 남는다). 연결을 닫고 돌아오므로 호출부는 그 뒤에 이름을 바꾼다. 실패해도 사본은 온전하다 */
function dropWal(file: string) {
  try {
    const db = new Database(file, { fileMustExist: true });
    try {
      db.pragma("journal_mode = DELETE");
    } finally {
      db.close();
    }
  } catch (error) {
    log.warn(L.core.dbCopyJournalFailed({ file: path.basename(file), error: messageOf(error) }));
  }
}

/** 파일 내용을 디스크까지 내린다(fsync). 이름을 바꾸기 전에 불러, 전원이 꺼져도 이름만 있고 빈 사본이 남지 않게 한다 */
// 폴더 안에서 이름을 바꾼 결과를 디스크에 반영한다. Windows는 폴더를 열 수 없고 NTFS가 저널로 메타데이터를 보호한다
function syncDir(dir: string) {
  if (process.platform === "win32") return;
  const fd = fs.openSync(dir, "r");
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function syncFile(file: string) {
  const fd = fs.openSync(file, "r+");
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

// SQLite를 거쳐 읽어(-wal의 내용까지) 한 파일로 쓴다. 읽지 못하면 알리고 false
function serializeTo(current: string, temp: string): boolean {
  try {
    const conn = new Database(current, { fileMustExist: true });
    try {
      fs.writeFileSync(temp, conn.serialize());
    } finally {
      conn.close();
    }
    dropWal(temp);
    return true;
  } catch (error) {
    log.warn(L.core.replacedDbReadFailed({ file: path.basename(current), error: messageOf(error) }));
    return false;
  }
}

/**
 * 교체하기 전의 DB 파일을 before-restore 스냅샷으로 남기고 그 이름을 돌려준다. 연결이 모두 닫혔을 때 부른다.
 * SQLite를 거쳐 읽어(-wal의 내용까지) 한 파일로 쓰고, 깨져서 읽지 못하면(복원이 가장 필요한 때) 있는 그대로 복사한다.
 * 남긴 사본이 검사를 통과하지 못하면 before-restore가 아니라 깨진 파일 사본(<DB>-broken-<시각>.db)으로 남긴다(멀쩡한 복원점을 밀어내지 않게)
 */
function keepCurrent(dir: string, db: SnapshotDb, current: string, at = new Date()): string {
  const folder = backupsOf(dir);
  fs.mkdirSync(folder, { recursive: true });
  const temp = path.join(folder, `${db}-keeping-${stamp(at)}-${process.pid}.db.part`);
  // 깨진 파일은 읽지 않고 그대로 복사한다(읽으면 SQLite가 엉뚱한 오류를 낸다)
  if (damaged(current) || !serializeTo(current, temp)) fs.copyFileSync(current, temp);
  syncFile(temp);
  const [name] = claimNames(folder, [damaged(temp) ? `${db}-broken-${stamp(at)}` : `${db}-before-restore-${stamp(at)}`]);
  fs.renameSync(temp, path.join(folder, name));
  fs.rmSync(path.join(folder, `${name}.part`), { force: true });
  ownerOnly(path.join(folder, name));
  return name;
}

/**
 * 깨진 DB 파일을 곁 파일(-wal, -shm)과 함께 깨진 파일 사본 자리로 옮기고 그 이름을 돌려준다(다시 만들 수 있는 DB, 연결이 없을 때).
 * file: DB 폴더 안의 파일 경로
 */
function moveBroken(dir: string, file: string, at = new Date()): string {
  const folder = backupsOf(dir);
  fs.mkdirSync(folder, { recursive: true });
  const [name] = claimNames(folder, [`${path.basename(file, ".db")}-broken-${stamp(at)}`]);
  for (const side of ["-wal", "-shm"]) if (fs.existsSync(file + side)) fs.renameSync(file + side, path.join(folder, name + side));
  fs.renameSync(file, path.join(folder, name));
  fs.rmSync(path.join(folder, `${name}.part`), { force: true });
  ownerOnly(path.join(folder, name));
  return name;
}

export { SNAPSHOT_DBS, parseName, parseBroken, newestFirst, stagedName, moveBroken, day, stamp, backupsOf, claimSet, dropWal, syncDir, syncFile, keepCurrent };
export type { SnapshotDb };
