// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 계정 삭제의 작업 큐와 묘비(database/erasures.json). 스냅샷에 담지 않고(SQLite가 아니다), 복원은 읽기만 하고, 봇 전체 초기화 때도 지우지 않는다.
// 그래서 진행 중인 삭제와 묘비가 복원이나 초기화로 사라지지 않고, 작업 큐의 평문 사용자 id가 사본에 들어가지 않는다.
// 쓰기는 임시 파일에 쓰고 fsync한 뒤 이름을 바꾼다. 읽지 못하면(깨짐) ERASURES_UNREADABLE 예외(복원과 사본 지우기를 멈춘다)

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { codedError } from "../rules/error-kind.ts";
import { ownerOnly } from "../infra/owner-only.ts";
import { erasureKey } from "./secrets.ts";
import { parseName } from "./snapshot-files.ts";
import { settingsDb } from "./settings-db.ts";
import { L } from "../infra/log/text.ts";

const FILE = "erasures.json";
/** 묘비의 보관 기간(ms). 해당 사용자의 작업이 남아 있으면 지우지 않는다 */
const TOMBSTONE_MS = 30 * 24 * 60 * 60_000;

/**
 * 처리 중인 삭제. requestedAt: 모든 판단의 기준 시각(이보다 앞서 기록을 시작한 것만 지운다), via: 진입점,
 * done: 끝낸 단계, counts: 지운 개수(다시 돌아도 두 번 세지 않게 처음에 센다)
 */
type PendingErasure = { userId: string; requestedAt: number; via: "discord" | "dashboard" | "operator"; done: string[]; counts: Record<string, number> };
/** 묘비. key: HMAC-SHA256(사용자 id) hex, keyId: 만든 키 버전, erasedAt: 삭제 요청 시각 */
type Tombstone = { key: string; keyId: string; erasedAt: number };
type Erasures = { pending: PendingErasure[]; tombstones: Tombstone[] };

const fileOf = (dir: string) => path.join(dir, FILE);

/** dir(DB 폴더)의 큐와 묘비. 파일이 없으면 빈 것. 읽지 못하면 ERASURES_UNREADABLE 예외 */
function read(dir: string): Erasures {
  const file = fileOf(dir);
  if (!fs.existsSync(file)) return { pending: [], tombstones: [] };
  let data: Partial<Erasures>;
  try {
    data = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<Erasures>;
  } catch (error) {
    throw codedError("ERASURES_UNREADABLE", L.core.erasuresUnreadable({ file }), { cause: error });
  }
  if (!Array.isArray(data.pending) || !Array.isArray(data.tombstones)) throw codedError("ERASURES_UNREADABLE", L.core.erasuresUnreadable({ file }));
  return { pending: data.pending, tombstones: data.tombstones };
}

function write(dir: string, data: Erasures) {
  const file = fileOf(dir);
  const part = `${file}.part`;
  const fd = fs.openSync(part, "w", 0o600);
  try {
    fs.writeSync(fd, JSON.stringify(data));
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(part, file);
  ownerOnly(file);
}

/** 큐와 묘비를 읽어 고친 뒤 쓴다. change가 반환한 값을 반환한다 */
function update<T>(dir: string, change: (data: Erasures) => T): T {
  const data = read(dir);
  const out = change(data);
  write(dir, data);
  return out;
}

/** 사용자 id의 묘비 키(지금 SECRETS_KEY로) */
function keyOf(userId: string): { key: string; keyId: string } {
  const { key, id } = erasureKey();
  return { key: crypto.createHmac("sha256", key).update(userId).digest("hex"), keyId: id };
}

/** 삭제를 큐에 넣고 묘비를 단다. 이미 진행 중이면 그것을 반환한다 */
function enqueue(dir: string, userId: string, via: PendingErasure["via"], at: number): PendingErasure {
  return update(dir, (data) => {
    const found = data.pending.find((one) => one.userId === userId);
    if (found) return found;
    const entry: PendingErasure = { userId, requestedAt: at, via, done: [], counts: {} };
    data.pending.push(entry);
    const { key, keyId } = keyOf(userId);
    data.tombstones = data.tombstones.filter((one) => one.key !== key);
    data.tombstones.push({ key, keyId, erasedAt: at });
    return entry;
  });
}

/** 진행 중인 삭제(없으면 빈 목록) */
const pending = (dir: string) => read(dir).pending;

/** 해당 사용자의 삭제가 처리 중인지 여부 */
const isPending = (dir: string, userId: string) => pending(dir).some((one) => one.userId === userId);

/** 진행 중인 삭제의 단계를 적는다(개수를 함께 적을 수 있다) */
function markDone(dir: string, userId: string, step: string, counts?: Record<string, number>) {
  update(dir, (data) => {
    const entry = data.pending.find((one) => one.userId === userId);
    if (!entry) return;
    if (!entry.done.includes(step)) entry.done.push(step);
    if (counts) entry.counts = { ...entry.counts, ...counts };
  });
}

/** 진행 중인 삭제를 끝낸다(큐에서 뺀다. 묘비는 남는다) */
function finish(dir: string, userId: string) {
  update(dir, (data) => {
    data.pending = data.pending.filter((one) => one.userId !== userId);
  });
}

/**
 * 복원과 재가입이 쓰는 묘비 맞추기. erasedAt(userId): 지금 키로 맞는 묘비의 삭제 시각(없으면 null).
 * foreign: 지금 키로 맞출 수 없는(다른 SECRETS_KEY로 만든) 묘비가 보관 기간 안에 있다
 */
function matcher(dir: string, now = Date.now()): { erasedAt: (userId: string) => number | null; foreign: boolean } {
  const live = read(dir).tombstones.filter((one) => now - one.erasedAt < TOMBSTONE_MS);
  // 묘비가 없으면 키를 꺼내지 않는다(SECRETS_KEY 가 없는 테스트와 첫 기동)
  if (!live.length) return { erasedAt: () => null, foreign: false };
  const { id } = erasureKey();
  const mine = new Map(live.filter((one) => one.keyId === id).map((one) => [one.key, one.erasedAt]));
  return { erasedAt: (userId) => (mine.size ? (mine.get(keyOf(userId).key) ?? null) : null), foreign: live.some((one) => one.keyId !== id) };
}

/** 보관 기간이 지난 묘비를 지운다(해당 사용자의 삭제가 진행 중이면 남긴다). 지운 수 */
function expireTombstones(dir: string, now = Date.now()): number {
  if (!fs.existsSync(fileOf(dir))) return 0;
  return update(dir, (data) => {
    const busy = new Set(data.pending.map((one) => keyOf(one.userId).key));
    const before = data.tombstones.length;
    data.tombstones = data.tombstones.filter((one) => now - one.erasedAt < TOMBSTONE_MS || busy.has(one.key));
    return before - data.tombstones.length;
  });
}

/**
 * 복원(예약한 사본으로 교체)이 쓰는 묘비 맞추기. 계정 삭제 기록을 읽지 못하거나 지금 키로 맞출 수 없는 묘비가 보관 기간 안에 있으면
 * RESTORE_FAILED 예외(dbFile 을 단다. 지운 사람이 되살아날 수 있어 교체하지 않는다)
 */
function restoreMatcher(dir: string, dbFile: string): (userId: string) => number | null {
  let found: ReturnType<typeof matcher>;
  try {
    found = matcher(dir);
  } catch (error) {
    throw Object.assign(codedError("RESTORE_FAILED", L.core.erasuresUnreadable({ file: fileOf(dir) }), { cause: error }), { dbFile });
  }
  if (found.foreign) throw Object.assign(codedError("RESTORE_FAILED", L.core.restoreErasureKeyMismatch()), { dbFile });
  return found.erasedAt;
}

/** 예약한 사본이 담은 때(예약 설명의 원본 스냅샷 이름에서). 모르면(손으로 넣은 사본) 가장 오래된 시각으로 본다 */
function stagedCopyAt(staged: string): number {
  try {
    const from = (JSON.parse(fs.readFileSync(`${staged}.json`, "utf8")) as { from?: string }).from;
    return (from ? parseName(from)?.at : undefined) ?? Number.NEGATIVE_INFINITY;
  } catch {
    return Number.NEGATIVE_INFINITY;
  }
}

/** 지금 DB 폴더(열린 settings.db 가 있는 곳). 열기 전이면 예외를 던진다 */
const liveDir = () => path.dirname(settingsDb.get().name);

/** 지금 키로 맞는 묘비의 삭제 시각(없거나 계정 삭제 기록을 읽지 못하면 null). 다시 켤 때 이 시각 전의 기록이 들어오지 않게 막는 데 쓴다 */
function erasedAtNow(userId: string): number | null {
  try {
    return matcher(liveDir()).erasedAt(userId);
  } catch {
    // 기록을 읽지 못하면 복원과 사본 지우기가 멈추고 알린다. 켜기는 막지 않는다
    return null;
  }
}

export { liveDir, erasedAtNow };
export { read, enqueue, pending, isPending, markDone, finish, matcher, restoreMatcher, stagedCopyAt, expireTombstones, keyOf, FILE as ERASURES_FILE, TOMBSTONE_MS };
export type { PendingErasure, Tombstone, Erasures };
