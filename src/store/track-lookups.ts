// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 외부 조회 결과(lookups)와 곡 정보마다 쓰는 조회(track_lookups)의 읽기와 쓰기

import { listeningDb } from "./listening-db.ts";
import { ACOUSTID, ACOUSTID_KINDS } from "../rules/track-lookup.ts";
import { SEGMENT_PREFIX } from "../rules/listening-keys.ts";

/** 저장한 조회 결과 하나. value는 rules/lookup-data의 모양(found일 때만) */
type LookupRow = { key: string; status: "found" | "none"; value: unknown; askedAt: number; misses: number; retryAt: number | null };

const conn = () => listeningDb.get();

const parse = (text: unknown): unknown => {
  if (typeof text !== "string") return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/** 조회 불가 결과의 value */
const UNAVAILABLE = { unavailable: true };
/** 조회 불가 결과인지(그 항목이 캐시되면 다시 조회한다) */
const isUnavailable = (row: LookupRow | null) => row?.status === "none" && (row.value as { unavailable?: unknown } | null)?.unavailable === true;

type Raw = { key: string; status: string; value: string | null; asked_at: number; misses: number; retry_at: number | null };
const rowOf = (r: Raw): LookupRow => ({ key: r.key, status: r.status === "found" ? "found" : "none", value: parse(r.value), askedAt: r.asked_at, misses: r.misses, retryAt: r.retry_at });

/** 키 하나를 읽는 함수. 판정 한 틱 동안 쓴다(같은 키는 한 번만 읽는다). 없으면 null */
function lookupReader(): (key: string) => LookupRow | null {
  const one = conn().prepare("SELECT key, status, value, asked_at, misses, retry_at FROM lookups WHERE key = ?");
  const seen = new Map<string, LookupRow | null>();
  return (key) => {
    const hit = seen.get(key);
    if (hit !== undefined) return hit;
    const r = one.get(key) as Raw | undefined;
    const row = r ? rowOf(r) : null;
    seen.set(key, row);
    return row;
  };
}

/** 결과를 쓰고 그 키를 쓰는 곡 정보의 대상을 돌려준다. retryAt: misses로 다시 조회할 시각. unavailable은 misses를 올리지 않고 다시 조회하지 않는다 */
function putLookup(key: string, result: { status: "found"; value: unknown } | { status: "none" } | { status: "unavailable" }, askedAt: number, retryAt: (misses: number) => number | null): string[] {
  const db = conn();
  return db.transaction(() => {
    const before = db.prepare("SELECT misses FROM lookups WHERE key = ?").get(key) as { misses: number } | undefined;
    const kept = before?.misses ?? 0;
    const misses = result.status === "found" ? 0 : result.status === "unavailable" ? kept : kept + 1;
    const value = result.status === "found" ? JSON.stringify(result.value) : result.status === "unavailable" ? JSON.stringify(UNAVAILABLE) : null;
    db.prepare(
      `INSERT INTO lookups (key, status, value, asked_at, misses, retry_at) VALUES (@key, @status, @value, @askedAt, @misses, @retryAt)
       ON CONFLICT(key) DO UPDATE SET status = excluded.status, value = excluded.value, asked_at = excluded.asked_at, misses = excluded.misses, retry_at = excluded.retry_at`,
    ).run({ key, status: result.status === "found" ? "found" : "none", value, askedAt, misses, retryAt: result.status === "unavailable" ? null : retryAt(misses) });
    return (db.prepare("SELECT target FROM track_lookups WHERE key = ?").all(key) as Array<{ target: string }>).map((r) => r.target);
  })();
}

/** 결과가 없거나 다시 조회할 때가 된 키. after 다음 limit개를 본다. next: 다음 위치(다 봤으면 null) */
function dueKeys(after: string, limit: number, now: number): { keys: string[]; next: string | null } {
  const rows = conn()
    .prepare(
      `SELECT t.key AS key, (l.key IS NULL OR (l.retry_at IS NOT NULL AND l.retry_at <= @now)) AS due
       FROM (SELECT DISTINCT key FROM track_lookups WHERE key > @after ORDER BY key LIMIT @limit) t LEFT JOIN lookups l ON l.key = t.key`,
    )
    .all({ after, limit, now }) as Array<{ key: string; due: number }>;
  return { keys: rows.filter((r) => r.due).map((r) => r.key), next: rows.length < limit ? null : (rows.at(-1)?.key ?? null) };
}

/** 정리 한 단계: 어느 곡 정보도 쓰지 않는 조회 결과를 지운다. after, next는 dueKeys와 같다 */
function purgeLookupsStep(after: string, limit: number): { removed: number; next: string | null } {
  const db = conn();
  const keys = (db.prepare("SELECT key FROM lookups WHERE key > ? ORDER BY key LIMIT ?").all(after, limit) as Array<{ key: string }>).map((r) => r.key);
  if (!keys.length) return { removed: 0, next: null };
  const marks = keys.map(() => "?").join(", ");
  const removed = db.prepare(`DELETE FROM lookups WHERE key IN (${marks}) AND NOT EXISTS (SELECT 1 FROM track_lookups t WHERE t.key = lookups.key)`).run(...keys).changes;
  return { removed, next: keys.length < limit ? null : (keys.at(-1) ?? null) };
}

/** AcoustID로 조회하는 종류인데 AcoustID 키를 아직 쓰지 않은 대상(ISRC로 녹음을 정한 곡은 AcoustID를 조회하지 않으니 뺀다). after, next는 dueKeys와 같다 */
function missingAcoustid(after: string, limit: number): { targets: string[]; next: string | null } {
  const rows = conn().prepare("SELECT target, kind, lookup FROM track_info WHERE target > ? ORDER BY target LIMIT ?").all(after, limit) as Array<{ target: string; kind: string; lookup: string | null }>;
  const has = conn().prepare("SELECT 1 FROM track_lookups WHERE target = ? AND key = ?");
  // 곡 구간의 제목은 소리 파일이 없어 AcoustID로 조회하지 않는다
  const targets = rows.filter((r) => ACOUSTID_KINDS.includes(r.kind) && r.lookup !== "isrc" && !r.target.startsWith(SEGMENT_PREFIX) && !has.get(r.target, ACOUSTID + r.target)).map((r) => r.target);
  return { targets, next: rows.length < limit ? null : (rows.at(-1)?.target ?? null) };
}

/** AcoustID 응답을 기다리는(결과가 아직 없는) 곡 정보의 대상 */
function waitingAcoustid(): string[] {
  const rows = conn()
    .prepare("SELECT t.target AS target FROM track_lookups t LEFT JOIN lookups l ON l.key = t.key WHERE t.key >= ? AND t.key < ? AND l.key IS NULL")
    .all(ACOUSTID, ACOUSTID.slice(0, -1) + ";") as Array<{ target: string }>;
  return rows.map((r) => r.target);
}

export { lookupReader, putLookup, dueKeys, purgeLookupsStep, missingAcoustid, waitingAcoustid, isUnavailable };
export type { LookupRow };
