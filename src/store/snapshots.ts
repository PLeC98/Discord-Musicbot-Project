// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// DB 스냅샷. 설정(settings.db), 사용자 데이터(users.db), 청취 기록(listening.db)을 DB 폴더의 backups/ 에 SQLite 백업으로 뜬다(쓰는 중에도 한 시점의 사본).
// 셋은 같은 종류와 시각으로 한 묶음이다. 비밀값은 암호문 그대로라 같은 SECRETS_KEY가 있어야 복호화된다.
//   daily           하루 한 번(기동 시 오늘 것이 없으면 + 한 시간마다 살핀다). DB마다 7개. 이름에 뜬 시각까지 담는다(목록, 후보 고르기가 이름의 시각을 본다)
//   before-import   설정을 불러오기 전, before-restore 복원으로 교체하기 전, before-reset 초기화하기 전. 셋 합쳐 DB마다 5개, 30일
// 뜬 사본은 워커에서 검사하고 통과한 것만 남긴다. 검사에 걸리면 원본이 깨졌을 수 있어 그 회차는 옛 사본을 정리하지 않는다.
// 지운 청취 기록(서버, 개인의 삭제 시각과 끄기, 보관 기간, 골라 지운 재생, 초기화)은 사본과 예약한 복원에서도 지운다(eraseSoon).
// 복원: 묶음에서 고른 DB를 <DB>.restore.db로 예약하면, 다음 기동이 열기 전에 현재 파일을 스냅샷으로 남기고 교체한다(열린 DB를 교체하지 않는다).

import fs from "fs";
import path from "path";
import { Worker } from "node:worker_threads";
import Database from "better-sqlite3";
import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "core" });
import { codeOf, codedError, messageOf } from "../rules/error-kind.ts";
import { settingsDb } from "./settings-db.ts";
import { usersDb } from "./users-db.ts";
import { listeningDb } from "./listening-db.ts";
import { fileBytes, type DbFile } from "./sqlite.ts";
import * as userSettings from "./user-settings.ts";
import { ownerOnly } from "../infra/owner-only.ts";
import { repeatingFailure } from "../infra/repeating-failure.ts";
import { SNAPSHOT_DBS, type Snapshot, type SnapshotDb, type SnapshotKind, type SnapshotSet, type StagedSnapshot } from "../rules/snapshots.ts";
import { L } from "../infra/log/text.ts";
import { rule } from "../rules/rule-problem.ts";
import { ruleError } from "../rules/text/index.ts";
import { backupsOf, claimSet, day, dropWal, keepCurrent, newestFirst, parseBroken, parseName, stagedName, stamp, syncDir, syncFile } from "./snapshot-files.ts";
import type { CheckResult, EraseResult, EraseSpec, GuildRow, JournalRow, SnapshotJob } from "./snapshot-worker.ts";
import { renameRetry } from "../infra/version-folders.ts";
import * as accountErasures from "./account-erasures.ts";

const KEEP_DAILY = 7;
const KEEP_OTHERS = 5;
/** daily가 아닌 것(before-*)을 남기는 기간(ms). 되돌릴 수 있는 기간이자 지운 데이터가 사본에 남는 최대 기간이다 */
const OTHERS_MAX_AGE_MS = 30 * 24 * 60 * 60_000;
/** 깨진 파일 사본을 남기는 기간(ms). 사본은 열 수 없어 지운 데이터를 사본에서 지우지 못하므로 삭제 요청의 처리 기한(10일)보다 짧게 둔다 */
const BROKEN_MAX_AGE_MS = 7 * 24 * 60 * 60_000;
const CHECK_MS = 60 * 60_000;
// 뜨다 멈춰 남은 .part를 이만큼 지나면 삭제한다(뜨는 중인 것은 건드리지 않게)
const STALE_PART_MS = 60 * 60_000;
/** 워커 일 하나의 제한 시간(ms). 큰 청취 기록 사본의 integrity_check, VACUUM은 몇 분 걸릴 수 있다 */
const JOB_TIMEOUT_MS = 10 * 60_000;
/** 지금 DB에서 지운 뒤 사본에 반영하기까지 기다리는 시간(ms). 잇따른 삭제를 한 번에 묶는다 */
const ERASE_DELAY_MS = 5_000;
const STAGED = stagedName("settings");

const SOURCES: Record<SnapshotDb, DbFile> = { settings: settingsDb, users: usersDb, listening: listeningDb };

let timer: NodeJS.Timeout | null = null;
let eraseTimer: NodeJS.Timeout | null = null;
// 기동(startDaily) 뒤에만 사본에서 지운다. 테스트가 연 임시 DB에서 타이머가 돌지 않게
let armed = false;
const listFailure = repeatingFailure({ error: (line) => log.warn(line), info: (line) => log.info(line) }, L.core.snapshotDirRead());
/** DB마다 마지막 검사(시각 ms, 통과했나) */
const lastChecks = new Map<SnapshotDb, { at: number; ok: boolean }>();
// 지운 데이터를 아직 빼지 못한 사본(이름). 복원 후보에서 뺀다. 사본에서 지우기가 모두 끝나면 비운다
const uncleaned = new Set<string>();
// 사본 지우기가 실패해 다음 확인(한 시간마다)에서 다시 할 것이 있다
let eraseOwed = false;

/** DB 폴더(settings.db가 있는 곳). 열기 전이면 예외를 던진다 */
const dbDir = () => path.dirname(settingsDb.get().name);

// 스냅샷 파일을 하나씩 차례로 다룬다(뜨기와 사본에서 지우기가 같은 파일을 동시에 건드리지 않게)
let chain: Promise<unknown> = Promise.resolve();
function serial<T>(work: () => Promise<T>): Promise<T> {
  const run = chain.then(work, work);
  chain = run.catch(() => undefined);
  return run;
}

type Found = Snapshot & { db: SnapshotDb; key: string; seq: number };

// 폴더의 스냅샷 전부(새것부터). 폴더가 없으면 아직 뜬 것이 없다
function listAll(dir: string): Found[] {
  const folder = backupsOf(dir);
  let names: string[];
  try {
    names = fs.readdirSync(folder);
    listFailure.ok();
  } catch (error) {
    if (codeOf(error) !== "ENOENT") listFailure.fail(L.core.snapshotDirListFailed({ dir: folder, error: codeOf(error) ?? messageOf(error) }));
    return [];
  }
  const found: Found[] = [];
  for (const name of names) {
    const parsed = parseName(name);
    if (!parsed) continue;
    found.push({ name, db: parsed.db, key: parsed.key, kind: parsed.kind, at: parsed.at, seq: parsed.seq, bytes: fs.statSync(path.join(folder, name)).size });
  }
  return found.sort((a, b) => newestFirst(a, b) || b.name.localeCompare(a.name));
}

/** 남아 있는 깨진 파일 사본의 이름(새것부터) */
function brokenCopies(dir = dbDir()): string[] {
  try {
    return fs
      .readdirSync(backupsOf(dir))
      .flatMap((name) => {
        const parsed = parseBroken(name);
        return parsed ? [{ name, at: parsed.at, seq: parsed.seq }] : [];
      })
      .sort(newestFirst)
      .map((one) => one.name);
  } catch (error) {
    // 폴더가 없으면 사본도 없다
    if (codeOf(error) === "ENOENT") return [];
    throw error;
  }
}

/** 묶음 목록(새것부터, 백업 탭) */
function sets(dir = dbDir()): SnapshotSet[] {
  const byKey = new Map<string, SnapshotSet>();
  for (const one of listAll(dir)) {
    const set = byKey.get(one.key) ?? { key: one.key, kind: one.kind, at: one.at, bytes: {} };
    set.bytes[one.db] = one.bytes;
    byKey.set(one.key, set);
  }
  return [...byKey.values()];
}

// 삭제하지 못하면(Windows에서 다른 프로그램이 열어 둠) 남기고 알린다. 다음 정리가 다시 삭제한다
function removeQuietly(file: string) {
  try {
    fs.rmSync(file, { force: true });
  } catch (error) {
    log.warn(L.core.oldSnapshotRemoveFailed({ file: path.basename(file), error: messageOf(error) }));
  }
}

// 깨진 파일 사본 가운데 지울 것: DB마다 가장 새것 하나를 기간 동안만 남긴다
function staleBroken(folder: string, now: number): string[] {
  const broken = fs
    .readdirSync(folder)
    .flatMap((name) => {
      const parsed = parseBroken(name);
      return parsed ? [{ name, ...parsed }] : [];
    })
    .sort((a, b) => newestFirst(a, b) || b.name.localeCompare(a.name));
  const seen = new Set<string>();
  const stale: string[] = [];
  for (const one of broken) {
    if (seen.has(one.base) || now - one.at > BROKEN_MAX_AGE_MS) stale.push(one.name);
    seen.add(one.base);
  }
  return stale;
}

// 오래된 것을 삭제한다(DB마다, 매일 것과 그 밖의 것 따로). 보조 파일(-wal, -shm), 뜨다 멈춰 남은 .part도 삭제한다.
// 이미 끝낸 일(뜨기, 교체) 뒤에 호출하므로 예외를 던지지 않는다. backups/가 없으면(새 PC에 옮긴 폴더) 할 일이 없다
function prune(dir: string, now = Date.now()) {
  const folder = backupsOf(dir);
  try {
    if (!fs.existsSync(folder)) return;
    const all = listAll(dir);
    const extra: Found[] = [];
    for (const db of SNAPSHOT_DBS) {
      const mine = all.filter((one) => one.db === db);
      extra.push(...mine.filter((one) => one.kind === "daily").slice(KEEP_DAILY));
      const others = mine.filter((one) => one.kind !== "daily");
      extra.push(...others.filter((one, i) => i >= KEEP_OTHERS || now - one.at > OTHERS_MAX_AGE_MS));
    }
    const doomed = [...extra.map((one) => one.name), ...staleBroken(folder, now)];
    for (const name of doomed) for (const side of ["", "-wal", "-shm"]) removeQuietly(path.join(folder, name + side));
    for (const name of fs.readdirSync(folder)) {
      const file = path.join(folder, name);
      // 본 파일이 없는 보조 파일(보조 파일을 남기고 삭제했던 것, 뜨다 멈춘 .part, 지우다 멈춘 .erase의 것)
      const main = /^(.+\.db(?:\.part|\.erase)?)-(?:wal|shm|journal)$/.exec(name)?.[1];
      if (main && !fs.existsSync(path.join(folder, main))) removeQuietly(file);
      if (!/\.db\.(?:part|erase)$/.test(name)) continue;
      const stat = fs.statSync(file, { throwIfNoEntry: false });
      if (stat && Date.now() - stat.mtimeMs > STALE_PART_MS) removeQuietly(file);
    }
  } catch (error) {
    log.warn(L.core.oldSnapshotsCleanFailed({ error: messageOf(error) }));
  }
}

/** 워커 하나를 띄워 일 하나를 맡기고 끝낸다. 실패, 상한 초과, 워커 종료면 SNAPSHOT_JOB_FAILED 예외 */
function runJob<T>(job: SnapshotJob): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const worker = new Worker(new URL("./snapshot-worker.ts", import.meta.url));
    let settled = false;
    const finish = (done: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(limit);
      void worker.terminate();
      done();
    };
    const limit = setTimeout(() => finish(() => reject(codedError("SNAPSHOT_JOB_FAILED", L.core.snapshotJobTimedOut({ minutes: JOB_TIMEOUT_MS / 60_000 })))), JOB_TIMEOUT_MS);
    worker.once("message", ({ reply, error }: { reply?: T; error?: string }) => finish(() => (error === undefined ? resolve(reply as T) : reject(codedError("SNAPSHOT_JOB_FAILED", L.core.snapshotJobFailed({ error }))))));
    worker.once("error", (error) => finish(() => reject(codedError("SNAPSHOT_JOB_FAILED", L.core.snapshotJobFailed({ error: messageOf(error) }), { cause: error }))));
    worker.once("exit", (code) => finish(() => reject(codedError("SNAPSHOT_JOB_FAILED", L.core.snapshotWorkerExited({ code })))));
    worker.postMessage(job);
  });
}

/** 파일마다 integrity_check(워커). 사본을 검사해 봇이 멈추지 않으니 quick_check가 보지 않는 인덱스까지 본다 */
const checkFiles = (files: string[]): Promise<CheckResult[]> => runJob<CheckResult[]>({ check: { files, full: true } });

const freeBytesOf = (dir: string): number | null => {
  try {
    const st = fs.statfsSync(dir);
    return st.bavail * st.bsize;
  } catch {
    // 남은 공간을 알 수 없는 파일 시스템이면 뜨기를 막지 않는다
    return null;
  }
};

type TakeOptions = {
  /** false면 호출부가 교체를 확정한 뒤 tidy()를 호출한다(뜨는 사이 중단한 조작이 앞 복원점을 삭제하지 않게) */
  tidy?: boolean;
  /** 사본 검사(테스트가 바꿔 끼운다) */
  check?: (files: string[]) => Promise<CheckResult[]>;
  /** DB 폴더 드라이브의 남은 바이트(모르면 null. 테스트가 바꿔 끼운다) */
  freeBytes?: (dir: string) => number | null;
};

/**
 * 지금 세 DB를 한 묶음으로 뜨고 설정 DB 사본의 이름을 돌려준다. 매일 것은 하루 한 이름, 그 밖은 뜰 때마다 새 이름(앞 복원점을 덮지 않는다).
 * 남은 공간이 세 DB 크기 합의 두 배보다 적으면 SNAPSHOT_NO_SPACE, 사본 검사에 걸리면 SNAPSHOT_CHECK_FAILED 예외를 던진다(새 사본은 남기지 않고 옛 것도 정리하지 않는다)
 */
function take(kind: SnapshotKind, at = new Date(), { tidy: tidyAfter = true, check = checkFiles, freeBytes = freeBytesOf }: TakeOptions = {}): Promise<string> {
  return serial(async () => {
    const dir = dbDir();
    const folder = backupsOf(dir);
    fs.mkdirSync(folder, { recursive: true });
    const need = 2 * SNAPSHOT_DBS.reduce((sum, db) => sum + fileBytes(SOURCES[db].get().name), 0);
    const free = freeBytes(folder);
    if (free !== null && free < need) throw codedError("SNAPSHOT_NO_SPACE", L.core.snapshotNoSpace({ needMb: Math.ceil(need / 1024 / 1024), freeMb: Math.floor(free / 1024 / 1024) }));

    const names = claimSet(folder, (db) => `${db}-${kind}-${stamp(at)}`);
    const parts = names.map((name) => path.join(folder, `${name}.part`));
    try {
      for (const [i, db] of SNAPSHOT_DBS.entries()) {
        // 봇이 쓰는 연결로 뜬다(다른 연결이 쓰기를 하면 백업이 처음부터 다시 돈다)
        await SOURCES[db].get().backup(parts[i]);
        dropWal(parts[i]);
      }
      const results = await check(parts);
      const checkedAt = Date.now();
      for (const [i, db] of SNAPSHOT_DBS.entries()) lastChecks.set(db, { at: checkedAt, ok: results[i]?.ok === true });
      const bad = SNAPSHOT_DBS.findIndex((_db, i) => results[i]?.ok !== true);
      if (bad >= 0) throw codedError("SNAPSHOT_CHECK_FAILED", L.core.snapshotCheckFailed({ db: SNAPSHOT_DBS[bad], detail: results[bad]?.detail ?? "" }));
      // 다 뜬 뒤에 그 이름으로 바꾼다(뜨다 멈춰도 반쯤 뜬 파일이 목록에 남지 않는다)
      for (const [i, part] of parts.entries()) {
        syncFile(part);
        fs.renameSync(part, path.join(folder, names[i]));
        ownerOnly(path.join(folder, names[i]));
      }
    } catch (error) {
      for (const part of parts) fs.rmSync(part, { force: true });
      throw error;
    }
    if (tidyAfter) prune(dir, at.getTime());
    return names[0];
  });
}

/** 오래된 스냅샷을 삭제한다(take를 tidy 없이 호출한 뒤) */
function tidy() {
  prune(dbDir());
}

/** 오늘 묶음이 다 있지 않으면 뜬다. 뜬 설정 DB 사본의 이름(떴으면) */
async function ensureDaily(at = new Date()) {
  const today = listAll(dbDir()).filter((one) => one.kind === "daily" && one.name.startsWith(`${one.db}-daily-${day(at)}`));
  if (SNAPSHOT_DBS.every((db) => today.some((one) => one.db === db))) return null;
  const name = await take("daily", at);
  log.info(L.core.snapshotSaved({ set: parseName(name)?.key ?? name }));
  return name;
}

/** 기동 시. 오늘 것을 뜨고 한 시간마다 살핀다(자정을 넘겨 돌아도 하루 한 번). 그때마다 오래된 사본과 깨진 파일 사본을 정리하고, 남은 삭제 장부도 사본에 적용한다 */
function startDaily() {
  const check = () => {
    // 깨진 파일 사본의 만료 처리는 스냅샷을 뜨지 않는 날에도 한다(오래 꺼져 있다가 켠 기동 포함)
    tidy();
    // 실패한 사본 지우기는 다음 확인에서 다시 한다
    if (eraseOwed) eraseSoon(0);
    return ensureDaily().catch((error: unknown) => {
      if (codeOf(error) === "SNAPSHOT_CHECK_FAILED") log.error(L.core.snapshotSaveFailed({ error: messageOf(error) }));
      else log.warn(L.core.snapshotSaveFailed({ error: messageOf(error) }));
    });
  };
  armed = true;
  void check();
  eraseSoon();
  timer = setInterval(() => void check(), CHECK_MS);
  timer.unref();
}

function stopDaily() {
  if (timer) clearInterval(timer);
  timer = null;
  armed = false;
  if (eraseTimer) clearTimeout(eraseTimer);
  eraseTimer = null;
}

/** DB마다 마지막 검사(이번 실행에서 뜬 적이 없으면 빠진다) */
function checks(): Array<{ db: SnapshotDb; at: number; ok: boolean }> {
  return SNAPSHOT_DBS.flatMap((db) => {
    const one = lastChecks.get(db);
    return one ? [{ db, ...one }] : [];
  });
}

/** 사본 바꿔 끼우기의 바깥 경계(테스트가 실패를 넣는다). rename: 이름 바꾸기, freeBytes: 드라이브의 남은 바이트(모르면 null) */
type EraseIo = { rename: (from: string, to: string) => Promise<void>; freeBytes: (dir: string) => number | null };
const REAL_ERASE_IO: EraseIo = { rename: (from, to) => fs.promises.rename(from, to), freeBytes: freeBytesOf };

// 사본에서 지울 근거를 지금 파일에서 한 번 읽는다(사본마다 같은 근거를 쓰고, 다 적용한 장부만 지우게)
function eraseSpec(): EraseSpec & { journalMax: number } {
  const db = listeningDb.get();
  const guilds = db.prepare("SELECT guild_id, enabled, deleted_at FROM guild_state").all() as GuildRow[];
  const journal = db.prepare("SELECT id, scope, owner, play_id, before FROM snapshot_erasures ORDER BY id").all() as JournalRow[];
  const accounts = accountErasures.pending(dbDir()).map((one): [string, number] => [one.userId, one.requestedAt]);
  return { guilds, journal, people: peopleNow(), accounts, journalMax: journal.at(-1)?.id ?? 0 };
}

// 사본 하나에서 지운다(워커가 작업 파일에 쓰고 검사, 대조한 뒤 여기서 바꿔 끼운다). 지운 행 수. 못 하면 SNAPSHOT_ERASE_FAILED 예외(원본은 그대로)
async function eraseCopy(file: string, spec: EraseSpec, io: EraseIo): Promise<number> {
  const name = path.basename(file);
  const size = fs.statSync(file).size;
  const free = io.freeBytes(path.dirname(file));
  // 작업 파일과 VACUUM의 임시 공간
  if (free !== null && free < size * 2) throw codedError("SNAPSHOT_ERASE_FAILED", L.core.snapshotEraseNoSpace({ name, needMb: Math.ceil((size * 2) / 1048576), freeMb: Math.floor(free / 1048576) }));
  const out = `${file}.erase`;
  const done = await runJob<EraseResult>({ erase: { file, out, spec } });
  if (done.problem) throw codedError("SNAPSHOT_ERASE_FAILED", L.core.snapshotEraseRefused({ name, problem: done.problem }));
  if (!done.removed) return 0;
  if (!(await renameRetry(out, file, io.rename))) {
    fs.rmSync(out, { force: true });
    throw codedError("SNAPSHOT_ERASE_FAILED", L.core.snapshotEraseSwapFailed({ name }));
  }
  ownerOnly(file);
  syncDir(path.dirname(file));
  return done.removed;
}

// 사용자 데이터 사본 하나에서 지운 계정의 행을 지운다(청취 기록 사본과 같은 길: 작업 파일, 검사, 바꿔 끼우기). 지운 행 수
async function eraseUsersCopy(file: string, users: string[], io: EraseIo): Promise<number> {
  const name = path.basename(file);
  const size = fs.statSync(file).size;
  const free = io.freeBytes(path.dirname(file));
  if (free !== null && free < size * 2) throw codedError("SNAPSHOT_ERASE_FAILED", L.core.snapshotEraseNoSpace({ name, needMb: Math.ceil((size * 2) / 1048576), freeMb: Math.floor(free / 1048576) }));
  const out = `${file}.erase`;
  const done = await runJob<EraseResult>({ eraseUsers: { file, out, users } });
  if (done.problem) throw codedError("SNAPSHOT_ERASE_FAILED", L.core.snapshotEraseRefused({ name, problem: done.problem }));
  if (!done.removed) return 0;
  if (!(await renameRetry(out, file, io.rename))) {
    fs.rmSync(out, { force: true });
    throw codedError("SNAPSHOT_ERASE_FAILED", L.core.snapshotEraseSwapFailed({ name }));
  }
  ownerOnly(file);
  syncDir(path.dirname(file));
  return done.removed;
}

// 깨진 파일 사본을 모두 지운다. 열 수 없어 지운 계정의 행만 뺄 수 없으므로 계정 삭제가 처리 중이면 기간을 기다리지 않는다
function dropBroken(dir: string) {
  const names = brokenCopies(dir);
  for (const name of names) for (const side of ["", "-wal", "-shm"]) removeQuietly(path.join(backupsOf(dir), name + side));
  if (names.length) log.info(L.core.brokenCopiesDropped({ names: names.join(", ") }));
}

// 사본(또는 예약한 복원)이 담은 때. 사용자 데이터 사본은 이보다 뒤에 삭제를 요청한 계정의 행만 지운다(그 뒤에 뜬 사본의 행은 재가입한 것이다). 모르면 가장 오래된 시각으로 본다
function copiedAt(dir: string, file: string): number {
  const found = parseName(path.basename(file));
  if (found) return found.at;
  try {
    const from = (JSON.parse(fs.readFileSync(`${file}.json`, "utf8")) as { from?: string }).from;
    return (from ? parseName(from)?.at : undefined) ?? Number.NEGATIVE_INFINITY;
  } catch {
    return Number.NEGATIVE_INFINITY;
  }
}

// 계정 삭제를 요청하고 이만큼 지나도 고치지 못한 사본은 사본째 지운다(표준지침 32조 10일 안, 깨진 사본과 같은 7일)
const ACCOUNT_COPY_LIMIT_MS = 7 * 24 * 60 * 60_000;
const erasedListeners = new Set<(included: readonly string[]) => void>();

/** 사본 지우기가 모든 사본에서 끝날 때마다 부른다(included: 그 회차에 담긴 지운 계정의 사용자 id. 계정 삭제가 마무리를 건다). 해제 함수를 돌려준다 */
function onErased(fn: (included: readonly string[]) => void): () => void {
  erasedListeners.add(fn);
  return () => erasedListeners.delete(fn);
}

/**
 * 지운 데이터를 모든 사본과 예약한 복원에서도 지운다. 청취 기록은 지금 파일의 서버 상태와 사람별 기록 설정, 장부(snapshot_erasures), 계정 삭제 큐로,
 * 사용자 데이터는 계정 삭제 큐로. 사본은 하나씩 고치고, 하나가 실패하면 나머지는 건드리지 않고 SNAPSHOT_ERASE_FAILED 예외(그 사본부터는 복원 후보에서 빠지고 다음 확인에서 다시 한다).
 * 계정 삭제가 처리 중이면 깨진 파일 사본을 먼저 지우고, 지운 계정이 고친 곡 정보 수정의 id 를 바꾼다. 요청하고 7일이 지나도 고치지 못한 사본은 사본째 지우고 넘어간다.
 * 모두 되면 적용한 장부를 지우고 onErased를 부른다. 지우거나 바꾼 행 수를 돌려준다
 */
function eraseNow(io: EraseIo = REAL_ERASE_IO): Promise<number> {
  return serial(async () => {
    const dir = dbDir();
    // 목록은 차례 줄 안에서 만든다(앞선 작업이 새 사본을 떴을 수 있다)
    const copies = (db: SnapshotDb) => {
      const files = listAll(dir)
        .filter((one) => one.db === db)
        .map((one) => path.join(backupsOf(dir), one.name));
      // 예약한 복원도 다음 기동에 들어올 사본이다
      if (fs.existsSync(stagedFile(dir, db))) files.push(stagedFile(dir, db));
      return files;
    };
    const { journalMax, ...spec } = eraseSpec();
    const pending = accountErasures.pending(dir);
    if (pending.length) dropBroken(dir);
    const overdue = pending.some((one) => Date.now() - one.requestedAt > ACCOUNT_COPY_LIMIT_MS);
    const jobs: Array<{ file: string; run: () => Promise<number> }> = [
      ...copies("listening").map((file) => ({ file, run: () => eraseCopy(file, spec, io) })),
      ...copies("users").map((file) => {
        const at = copiedAt(dir, file);
        const users = pending.filter((one) => at < one.requestedAt).map((one) => one.userId);
        return { file, run: () => (users.length ? eraseUsersCopy(file, users, io) : Promise.resolve(0)) };
      }),
    ];
    let rows = 0;
    let changed = 0;
    for (const [i, job] of jobs.entries()) {
      try {
        const removed = await job.run();
        rows += removed;
        if (removed) changed++;
      } catch (error) {
        if (!overdue) {
          for (const left of jobs.slice(i)) uncleaned.add(path.basename(left.file));
          eraseOwed = true;
          throw error;
        }
        // 지운 계정의 데이터를 기한 안에 없애려고 고치지 못한 사본을 지운다(다른 사람의 복원 지점 하나가 사라진다)
        for (const side of ["", "-journal", ".erase", ".json"]) fs.rmSync(`${job.file}${side}`, { force: true });
        log.warn(L.core.snapshotCopyDropped({ name: path.basename(job.file), error: messageOf(error) }));
      }
    }
    uncleaned.clear();
    eraseOwed = false;
    if (journalMax) listeningDb.get().prepare("DELETE FROM snapshot_erasures WHERE id <= ?").run(journalMax);
    if (rows) log.info(L.core.snapshotsErased({ rows, files: changed }));
    const included = spec.accounts.map(([userId]) => userId);
    for (const fn of erasedListeners) fn(included);
    return rows;
  });
}

/** 청취 기록을 지운 뒤 부른다. 잠시 뒤 사본에서도 지운다(잇따른 호출은 한 번으로 묶는다). 실패는 warn이고 다음 호출이 다시 한다. startDaily 전에는 하지 않는다 */
function eraseSoon(delayMs = ERASE_DELAY_MS) {
  if (!armed) return;
  if (eraseTimer) clearTimeout(eraseTimer);
  eraseTimer = setTimeout(() => {
    eraseTimer = null;
    eraseNow().catch((error: unknown) => log.warn(L.core.snapshotEraseFailed({ error: messageOf(error) })));
  }, delayMs);
  eraseTimer.unref();
}

// 스냅샷 파일이 이 봇의 그 DB 형식인지(구조 버전, 표). 아니면 SNAPSHOT_MISMATCH 예외를 던진다
function checkVersion(db: SnapshotDb, file: string) {
  const conn = new Database(file, { readonly: true, fileMustExist: true });
  try {
    const found = conn.pragma("user_version", { simple: true }) as number;
    const version = SOURCES[db].spec.version;
    if (found !== version) throw ruleError(rule("snapshot-version", { version: found, botVersion: version }), { code: "SNAPSHOT_MISMATCH" });
    if (db === "settings") conn.prepare("SELECT COUNT(*) FROM documents").get();
  } finally {
    conn.close();
  }
}

const stagedFile = (dir: string, db: SnapshotDb) => path.join(dir, stagedName(db));

/**
 * 기동 시(DB를 열기 전) 그 DB의 스냅샷 사본 가운데 쓸 수 있는 가장 새것. 구조 버전이 봇과 같고 표가 있고 quick_check를 통과해야 한다.
 * 없으면 null. dir: DB 폴더
 */
function newestHealthy(dir: string, db: SnapshotDb): { name: string; at: number } | null {
  for (const one of listAll(dir).filter((found) => found.db === db && !uncleaned.has(found.name))) {
    try {
      const conn = new Database(path.join(backupsOf(dir), one.name), { readonly: true, fileMustExist: true });
      try {
        const tables = conn.prepare("SELECT COUNT(*) FROM sqlite_master WHERE type = 'table'").pluck().get() as number;
        if (conn.pragma("user_version", { simple: true }) === SOURCES[db].spec.version && tables > 0 && conn.pragma("quick_check(1)", { simple: true }) === "ok") return { name: one.name, at: one.at };
      } finally {
        conn.close();
      }
    } catch {
      // 열지 못하는 사본은 건너뛰고 더 옛것을 본다
    }
  }
  return null;
}

/** 기동 시 고른 사본(name)을 그 DB의 복원으로 예약한다(검사는 newestHealthy가 했다). 다음의 applyStaged*가 교체한다 */
function stageForStartup(dir: string, db: SnapshotDb, name: string) {
  const to = stagedFile(dir, db);
  fs.copyFileSync(path.join(backupsOf(dir), name), `${to}.tmp`);
  fs.renameSync(`${to}.tmp`, to);
  ownerOnly(to);
  fs.writeFileSync(`${to}.json`, JSON.stringify({ from: name }));
}
const peopleNow = () => [...userSettings.listeningUsers()].map(([userId, setting]): [string, number | null] => [userId, setting.deletedAt]);

/** 예약한 복원을 모두 취소한다 */
function unstage() {
  const dir = dbDir();
  for (const db of SNAPSHOT_DBS) for (const file of [stagedFile(dir, db), `${stagedFile(dir, db)}.json`, `${stagedFile(dir, db)}.tmp`, `${stagedFile(dir, db)}.tmp.erase`]) fs.rmSync(file, { force: true });
}

type StageOptions = {
  /** 예약한 사람이 앱 소유자가 아니다. 교체할 때 봇 운영자 범위는 현재 값을 그대로 둔다(해당 사용자가 범위를 바꾸지 못하게) */
  keepScope?: boolean;
  /** 사본 검사(테스트가 바꿔 끼운다) */
  check?: (files: string[]) => Promise<CheckResult[]>;
};

/**
 * 묶음(key)에서 고른 DB를 복원으로 예약한다(다음 기동에 교체한다). 앞서 예약한 것은 취소한다.
 * 묶음에 없는 DB면 SNAPSHOT_NOT_FOUND, 구조 버전이 다르면 SNAPSHOT_MISMATCH, 사본이 검사를 통과하지 못하면 SNAPSHOT_DAMAGED 예외(그때는 아무것도 예약하지 않는다).
 * 청취 기록은 스냅샷 이후 지운 것을 빼고 예약한다
 */
function stage(key: string, dbs: readonly SnapshotDb[], { keepScope = false, check = checkFiles }: StageOptions = {}): Promise<void> {
  return serial(async () => {
    const dir = dbDir();
    const have = new Map(listAll(dir).map((one) => [one.name, one]));
    const names = dbs.map((db) => `${db}-${key}.db`);
    if (!dbs.length || names.some((name, i) => have.get(name)?.db !== dbs[i])) throw codedError("SNAPSHOT_NOT_FOUND", L.core.snapshotNotFound({ name: key }));
    const erasing = names.find((name) => uncleaned.has(name));
    if (erasing) throw ruleError(rule("snapshot-erasing", { name: erasing }), { code: "SNAPSHOT_ERASING" });
    const files = names.map((name) => path.join(backupsOf(dir), name));
    for (const [i, db] of dbs.entries()) checkVersion(db, files[i]);
    const results = await check(files);
    const bad = files.findIndex((_file, i) => results[i]?.ok !== true);
    if (bad >= 0) throw ruleError(rule("snapshot-damaged", { name: names[bad] }), { code: "SNAPSHOT_DAMAGED" });

    unstage();
    try {
      for (const [i, db] of dbs.entries()) {
        const to = stagedFile(dir, db);
        fs.copyFileSync(files[i], `${to}.tmp`);
        if (db === "listening") await eraseCopy(`${to}.tmp`, eraseSpec(), REAL_ERASE_IO);
        if (db === "users") {
          const at = parseName(names[i])?.at ?? Number.NEGATIVE_INFINITY;
          const users = accountErasures
            .pending(dir)
            .filter((one) => at < one.requestedAt)
            .map((one) => one.userId);
          if (users.length) await eraseUsersCopy(`${to}.tmp`, users, REAL_ERASE_IO);
        }
        fs.renameSync(`${to}.tmp`, to);
        ownerOnly(to);
        fs.writeFileSync(`${to}.json`, JSON.stringify({ from: names[i], ...(db === "settings" && keepScope ? { keepScope: true } : {}) }));
      }
    } catch (error) {
      // 일부만 예약된 채로 두지 않는다
      unstage();
      throw error;
    }
  });
}

// 봇 운영자 범위(운영 설정값 OPERATOR_SCOPE). 앱 소유자만 바꾸므로 앱 소유자가 예약하지 않은 복원은 현재 값을 옮겨 둔다
const SCOPE_KEY = "OPERATOR_SCOPE";

// 예약 설명 파일에 범위를 그대로 두라고 적혀 있나(읽지 못하면 아니다)
function keepsScope(dir: string) {
  try {
    return (JSON.parse(fs.readFileSync(path.join(dir, `${STAGED}.json`), "utf8")) as { keepScope?: unknown }).keepScope === true;
  } catch {
    return false;
  }
}

function tunablesIn(db: Database.Database): Record<string, unknown> {
  const row = db.prepare("SELECT data_json FROM documents WHERE name = 'tunables'").get() as { data_json: string } | undefined;
  const data: unknown = row ? JSON.parse(row.data_json) : {};
  return data && typeof data === "object" ? (data as Record<string, unknown>) : {};
}

// 지금 DB 의 봇 운영자 범위를 복원할 DB 에 옮긴다(값이 없으면 복원할 DB 에서도 뺀다)
function carryScope(current: string, staged: string) {
  const from = new Database(current, { readonly: true, fileMustExist: true });
  let scope: unknown;
  try {
    scope = tunablesIn(from)[SCOPE_KEY];
  } finally {
    from.close();
  }
  const to = new Database(staged, { fileMustExist: true });
  try {
    const { [SCOPE_KEY]: _replaced, ...rest } = tunablesIn(to);
    const next = JSON.stringify(typeof scope === "string" ? { ...rest, [SCOPE_KEY]: scope } : rest);
    const done = to.prepare("UPDATE documents SET data_json = ?, revision = revision + 1 WHERE name = 'tunables'").run(next);
    if (!done.changes) to.prepare("INSERT INTO documents (name, data_json, revision) VALUES ('tunables', ?, 1)").run(next);
  } finally {
    to.close();
  }
}

// 예약 설명의 원래 사본 이름(설명이 없거나 손으로 놓은 예약이면 예약한 파일 이름)
function stagedFrom(dir: string, db: SnapshotDb): string {
  try {
    return (JSON.parse(fs.readFileSync(`${stagedFile(dir, db)}.json`, "utf8")) as { from?: string }).from ?? stagedName(db);
  } catch (error) {
    if (codeOf(error) !== "ENOENT") log.warn(L.core.stagedDbNoteReadFailed({ file: stagedName(db), error: messageOf(error) }));
    return stagedName(db);
  }
}

/** 예약한 복원: 묶음 이름과 DB(없으면 null). 묶음 이름은 예약 설명이 없으면 예약한 파일 이름이다 */
function staged(dir = dbDir()): StagedSnapshot | null {
  const dbs = SNAPSHOT_DBS.filter((db) => fs.existsSync(stagedFile(dir, db)));
  if (!dbs.length) return null;
  const from = stagedFrom(dir, dbs[0]);
  return { key: parseName(from)?.key ?? from, dbs };
}

/**
 * 기동 시 settings.db를 열기 전에 호출한다. 예약한 복원이 있으면 현재 파일을 before-restore 스냅샷으로 남기고 교체한다.
 * 교체한 스냅샷 이름(없었으면 null)
 */
function applyStaged(dir: string): string | null {
  if (!fs.existsSync(stagedFile(dir, "settings"))) return null;
  const from = stagedFrom(dir, "settings");
  const current = path.join(dir, "settings.db");
  // 다른 버전의 봇이 만든 설정 DB면 교체하지 않는다(교체하면 구조가 맞지 않아 어차피 열지 못한다). 예약은 남는다
  try {
    checkVersion("settings", path.join(dir, STAGED));
  } catch (error) {
    throw Object.assign(codedError("RESTORE_FAILED", L.core.stagedSettingsDbSkipped({ source: from, error: messageOf(error), stagedFile: STAGED })), { dbFile: "settings.db" });
  }
  try {
    if (fs.existsSync(current) && keepsScope(dir)) carryScope(current, path.join(dir, STAGED));
    if (fs.existsSync(current)) keepCurrent(dir, "settings", current);
    for (const leftover of [current, `${current}-wal`, `${current}-shm`]) fs.rmSync(leftover, { force: true });
    fs.renameSync(path.join(dir, STAGED), current);
    // 구조를 보느라 열었을 때 남았을 수 있는 곁 파일
    for (const leftover of [`${STAGED}-wal`, `${STAGED}-shm`]) fs.rmSync(path.join(dir, leftover), { force: true });
  } catch (error) {
    // Windows에서 다른 프로그램(SQLite 뷰어 등)이 settings.db를 열어 두면 삭제하지 못한다. 예약은 남아 다음 기동에 다시 한다
    throw Object.assign(codedError("RESTORE_FAILED", L.core.stagedSettingsDbApplyFailed({ source: from, error: messageOf(error) })), { dbFile: "settings.db" });
  }
  fs.rmSync(path.join(dir, `${STAGED}.json`), { force: true });
  prune(dir);
  return from;
}

export { ACCOUNT_COPY_LIMIT_MS, onErased, sets, brokenCopies, newestHealthy, stageForStartup, take, tidy, ensureDaily, startDaily, stopDaily, checks, eraseNow, eraseSoon, stage, unstage, staged, applyStaged, KEEP_DAILY, KEEP_OTHERS, OTHERS_MAX_AGE_MS, BROKEN_MAX_AGE_MS, STALE_PART_MS };
