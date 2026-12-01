// 서버마다의 청취 기록 설정과 상태(guild_state), 그리고 서버 기록 삭제. 지킬 규칙: 재생은 기록이 켜진 서버의 것만 있고, 마지막 삭제 시각보다 앞서 기록을 시작한(recorded_from) 재생은 없다.
// 설정을 바꾸는 쓰기는 체크포인트까지 기다린다. 파일이 synchronous = NORMAL이라 정전에 마지막 쓰기가 되돌아갈 수 있는데, 끈 것이 되돌아가면 안 된다

import { listeningDb } from "./listening-db.ts";
import type { Db } from "./sqlite.ts";
import * as audioCache from "./audio-cache.ts";
import { purgeNameEditsStep, type NamePurge } from "./track-edits.ts";
import { purgeLookupsStep } from "./track-lookups.ts";

/** timeZone: 서버 통계의 시간대(IANA 이름). 정하지 않았으면 null */
type GuildState = {
  guildId: string;
  enabled: boolean;
  enabledAt: number | null;
  deletedAt: number | null;
  leftAt: number | null;
  timeZone: string | null;
  /** 서버 리캡에서 제외할 키(재생 항목 키, 올린 사람 키). 서버 기록을 지우면 함께 비운다 */
  recapExcluded: string[];
  /** 서버 기록의 보관 기간(개월). null이면 무기한 */
  retentionMonths: number | null;
};

type StateRow = { guild_id: string; enabled: number; enabled_at: number | null; deleted_at: number | null; left_at: number | null; timezone: string | null; recap_excluded: string | null; retention_months: number | null };

// 제외할 키 목록(JSON 배열). 읽지 못하면 비어 있다
function keysOf(text: string | null): string[] {
  try {
    const value: unknown = text ? JSON.parse(text) : [];
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

const stateOf = (r: StateRow): GuildState => ({ guildId: r.guild_id, enabled: r.enabled !== 0, enabledAt: r.enabled_at, deletedAt: r.deleted_at, leftAt: r.left_at, timeZone: r.timezone, recapExcluded: keysOf(r.recap_excluded), retentionMonths: r.retention_months });
const defaultState = (guildId: string): GuildState => ({ guildId, enabled: true, enabledAt: null, deletedAt: null, leftAt: null, timeZone: null, recapExcluded: [], retentionMonths: null });

// 기록기가 쓸 때마다 보므로 메모리에 둔다. DB를 다시 열면 새로 읽는다
let cached: { db: Db; states: Map<string, GuildState> } | null = null;
function states(): Map<string, GuildState> {
  const db = listeningDb.get();
  if (!cached || cached.db !== db) {
    const rows = db.prepare("SELECT guild_id, enabled, enabled_at, deleted_at, left_at, timezone, recap_excluded, retention_months FROM guild_state").all() as StateRow[];
    cached = { db, states: new Map(rows.map((r) => [r.guild_id, stateOf(r)])) };
  }
  return cached.states;
}

/** 그 서버의 청취 기록 상태. 행이 없으면 기본값(켜짐) */
function guildState(guildId: string): GuildState {
  return states().get(guildId) ?? defaultState(guildId);
}

/** 이 재생을 서버 기록에 남겨도 되나: 서버 기록이 켜져 있고, 마지막 삭제 뒤에 기록을 시작했다 */
function mayKeep(guildId: string, recordedFrom: number): boolean {
  const s = guildState(guildId);
  return s.enabled && (s.deletedAt === null || recordedFrom >= s.deletedAt);
}

// 상태 행을 쓰고 디스크까지 내린다
function save(next: GuildState, at: number) {
  const db = listeningDb.get();
  db.prepare(
    `INSERT INTO guild_state (guild_id, enabled, enabled_at, deleted_at, left_at, timezone, recap_excluded, retention_months, updated_at) VALUES (@guild_id, @enabled, @enabled_at, @deleted_at, @left_at, @timezone, @recap_excluded, @retention_months, @at)
     ON CONFLICT(guild_id) DO UPDATE SET enabled = excluded.enabled, enabled_at = excluded.enabled_at, deleted_at = excluded.deleted_at, left_at = excluded.left_at, timezone = excluded.timezone, recap_excluded = excluded.recap_excluded, retention_months = excluded.retention_months, updated_at = excluded.updated_at`,
  ).run({ guild_id: next.guildId, enabled: next.enabled ? 1 : 0, enabled_at: next.enabledAt, deleted_at: next.deletedAt, left_at: next.leftAt, timezone: next.timeZone, recap_excluded: next.recapExcluded.length ? JSON.stringify(next.recapExcluded) : null, retention_months: next.retentionMonths, at });
  db.pragma("wal_checkpoint(FULL)");
  states().set(next.guildId, next);
}

/** 서버 기록을 켜거나 끈다. 끄면 삭제 시각을 남긴다(행 삭제는 purgeStep이 한다). 바뀌었으면 true */
function setEnabled(guildId: string, on: boolean, at = Date.now()): boolean {
  const now = guildState(guildId);
  if (now.enabled === on && states().has(guildId)) return false;
  save(on ? { ...now, enabled: true, enabledAt: at } : { ...now, enabled: false, deletedAt: at, recapExcluded: [] }, at);
  return now.enabled !== on;
}

/** 서버 통계의 시간대를 정한다(IANA 이름). null이면 정하지 않은 것으로. 바뀌었으면 true */
function setTimeZone(guildId: string, timeZone: string | null, at = Date.now()): boolean {
  const now = guildState(guildId);
  if (now.timeZone === timeZone) return false;
  save({ ...now, timeZone }, at);
  return true;
}

/** 서버 기록을 삭제한 것으로 적는다(켜짐은 그대로). 봇이 나간 지 오래된 서버를 정리할 때 쓴다 */
function markDeleted(guildId: string, at = Date.now()) {
  save({ ...guildState(guildId), deletedAt: at, recapExcluded: [] }, at);
}

/** 서버 기록의 보관 기간(개월, null이면 무기한)을 정한다. 바뀌었으면 true */
function setRetention(guildId: string, months: number | null, at = Date.now()): boolean {
  const now = guildState(guildId);
  if (now.retentionMonths === months) return false;
  save({ ...now, retentionMonths: months }, at);
  return true;
}

/** 서버 리캡에서 제외할 키를 정한다 */
function setRecapExcluded(guildId: string, keys: string[], at = Date.now()) {
  save({ ...guildState(guildId), recapExcluded: keys }, at);
}

/** 봇이 서버에서 나간 때를 적거나(at, 이미 적혀 있으면 그대로 둔다) 지운다(null, 돌아왔다) */
function setLeftAt(guildId: string, at: number | null) {
  const now = guildState(guildId);
  if (now.leftAt === at || (at !== null && now.leftAt !== null)) return;
  if (at === null && !states().has(guildId)) return;
  save({ ...now, leftAt: at }, at ?? Date.now());
}

/** 보관 기간을 정한 서버(기록이 켜진 것만) */
function retentionGuilds(): GuildState[] {
  return [...states().values()].filter((s) => s.enabled && s.retentionMonths !== null);
}

/** 나간 지 오래된 서버(나간 시각이 before보다 앞) */
function leftBefore(before: number): GuildState[] {
  return [...states().values()].filter((s) => s.leftAt !== null && s.leftAt < before);
}

/** 모든 서버의 기록을 삭제한 것으로 적는다(운영자의 청취 기록 초기화). 행 삭제는 purgeStep이 한다. 켜짐 설정은 그대로다 */
function markAllDeleted(at = Date.now()) {
  const db = listeningDb.get();
  const ids = new Set([...recordedGuilds(), ...states().keys()]);
  const put = db.prepare(
    `INSERT INTO guild_state (guild_id, deleted_at, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(guild_id) DO UPDATE SET deleted_at = excluded.deleted_at, recap_excluded = NULL, updated_at = excluded.updated_at`,
  );
  db.transaction(() => {
    for (const id of ids) put.run(id, at, at);
  })();
  db.pragma("wal_checkpoint(FULL)");
  for (const id of ids) states().set(id, { ...guildState(id), deletedAt: at, recapExcluded: [] });
}

const playCount = () => (listeningDb.get().prepare("SELECT COUNT(*) FROM plays").pluck().get() as number) ?? 0;

/** 기록에 재생이 있는 서버 id(기동할 때 봇이 없는 서버를 찾는다) */
function recordedGuilds(): string[] {
  return (listeningDb.get().prepare("SELECT DISTINCT guild_id FROM plays").pluck().all() as string[]).filter(Boolean);
}

// 캐시 파일이 있는 음원인가. 캐시 DB를 못 보면 있는 것으로 친다(지우면 다시 받을 수 없을 수 있다)
function cachedAudio(key: string): boolean {
  try {
    return audioCache.lookupByAudioKey(key) !== null;
  } catch {
    return true;
  }
}

// 정리의 지금 단계. after: 마지막으로 훑은 위치(키 순서). 다 끝나면 처음으로 돌아간다
let stage: { kind: "plays" } | { kind: "items"; after: string } | { kind: "edits"; state: NamePurge | null } | { kind: "lookups"; after: string } | { kind: "vacuum" } = { kind: "plays" };

/** 정리 한 단계에서 파일에 반환할 빈 페이지 수(4KB 페이지). 한 번에 다 반환하면 봇 스레드가 오래 막힌다 */
const VACUUM_PAGES = 256;

/**
 * 정리 한 단계. 차례로 규칙에 어긋난 재생을 limit개까지 삭제하고,
 * 쓰이지 않는 재생 항목과 그 곡 정보, 수정, 이름에 건 수정, 외부 조회 결과를 지우고, 생긴 빈 공간을 나눠 파일에 반환한다.
 * 캐시 파일이 있는 음원의 항목은 남긴다. 캐시에 있는 곡은 다시 틀어도 추출하지 않아 음원 메타데이터를 다시 받을 수 없다.
 * 봇 스레드가 오래 막히지 않게 한 단계의 작업량을 제한한다. removed: 이번에 지운 행 수, done: 더 할 것이 없다
 */
function purgeStep(limit = 500, cached: (key: string) => boolean = cachedAudio): { removed: number; done: boolean } {
  const db = listeningDb.get();
  if (stage.kind === "plays") {
    const plays = db
      .prepare(
        `DELETE FROM plays WHERE id IN (
           SELECT p.id FROM plays p JOIN guild_state g ON g.guild_id = p.guild_id
           WHERE g.enabled = 0 OR (g.deleted_at IS NOT NULL AND p.recorded_from < g.deleted_at) LIMIT ?)`,
      )
      .run(limit).changes;
    if (plays > 0) return { removed: plays, done: false };
    stage = { kind: "items", after: "" };
  }
  if (stage.kind === "items") {
    const rows = db
      .prepare(
        `SELECT i.key AS key, EXISTS (SELECT 1 FROM plays p WHERE p.item_key = i.key) OR EXISTS (SELECT 1 FROM personal_plays pp WHERE pp.item_key = i.key) AS used
         FROM (SELECT key FROM items WHERE key > ? ORDER BY key LIMIT ?) i`,
      )
      .all(stage.after, limit) as Array<{ key: string; used: number }>;
    if (rows.length > 0) {
      stage = { kind: "items", after: rows[rows.length - 1].key };
      const gone = rows.filter((r) => !r.used && !cached(r.key)).map((r) => r.key);
      if (gone.length) {
        const marks = gone.map(() => "?").join(", ");
        db.transaction(() => {
          db.prepare(`DELETE FROM items WHERE key IN (${marks})`).run(...gone);
          db.prepare(`DELETE FROM track_info WHERE target IN (${marks})`).run(...gone);
          db.prepare(`DELETE FROM name_links WHERE target IN (${marks})`).run(...gone);
          db.prepare(`DELETE FROM track_edits WHERE target IN (${marks})`).run(...gone);
          db.prepare(`DELETE FROM track_lookups WHERE target IN (${marks})`).run(...gone);
          // 그 항목에서만 나온 곡 구간의 제목도 지운다
          const titles = db
            .prepare(`SELECT DISTINCT target FROM segment_items WHERE item_key IN (${marks})`)
            .pluck()
            .all(...gone) as string[];
          db.prepare(`DELETE FROM segment_items WHERE item_key IN (${marks})`).run(...gone);
          const linked = db.prepare("SELECT 1 FROM segment_items WHERE target = ?");
          const orphan = titles.filter((target) => !linked.get(target));
          if (orphan.length) {
            const at = orphan.map(() => "?").join(", ");
            for (const table of ["segment_titles", "track_info", "name_links", "track_edits", "track_lookups"]) db.prepare(`DELETE FROM ${table} WHERE target IN (${at})`).run(...orphan);
          }
        })();
      }
      return { removed: gone.length, done: false };
    }
    stage = { kind: "edits", state: null };
  }
  if (stage.kind === "edits") {
    const step = purgeNameEditsStep(stage.state, limit);
    stage = step.state ? { kind: "edits", state: step.state } : { kind: "lookups", after: "" };
    return { removed: step.removed, done: false };
  }
  if (stage.kind === "lookups") {
    const step = purgeLookupsStep(stage.after, limit);
    stage = step.next === null ? { kind: "vacuum" } : { kind: "lookups", after: step.next };
    return { removed: step.removed, done: false };
  }
  if ((db.pragma("freelist_count", { simple: true }) as number) === 0) {
    stage = { kind: "plays" };
    return { removed: 0, done: true };
  }
  db.pragma(`incremental_vacuum(${VACUUM_PAGES})`);
  return { removed: 0, done: false };
}

export { guildState, mayKeep, setEnabled, setTimeZone, setRetention, retentionGuilds, setRecapExcluded, markDeleted, markAllDeleted, playCount, setLeftAt, leftBefore, recordedGuilds, purgeStep };
export type { GuildState };
