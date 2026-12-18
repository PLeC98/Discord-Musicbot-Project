// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 청취 기록 통계, 청취 기록 표(운영자 패널 DB 브라우저), 개인 데이터 받기에 넣을 개인 기록을 만드는 조회 워커. 1년 치 재생을 읽고 묶는 일을 음성 프레임 타이머가 도는 메인 스레드에서 하지 않는다.
// 받은 경로로 읽기 전용 연결을 조회마다 열고 닫는다(열어 두면 Windows에서 그 파일을 지우거나 바꿀 수 없다). 필터링에 필요한 값은 조회에 담겨 온다

import { parentPort } from "node:worker_threads";
import Database from "better-sqlite3";
import { messageOf } from "../rules/error-kind.ts";
import { aggregate, groupsOf, heardKeysOf, segmentPlaysOf, type Span, type StatHour, type StatInfo, type StatItem, type StatPlay, type StatSegment, type Stats, type StatsInput } from "../rules/listening-stats.ts";
import { albumSegmentKeyOf, segmentKeyOf, SEGMENT_PREFIX } from "../rules/listening-keys.ts";
import { clockOf, recapBefore, recapRange, type Clock, type RecapPeriod } from "../rules/local-clock.ts";
import { HOUR_MS, type PlayKind, type RequestMeta } from "../rules/listening.ts";
import { NameGroups, type NameLink } from "../rules/name-groups.ts";
import { trackGenreGroup } from "../rules/genre-groups.ts";
import type { ExportJob, GridJob, GridReply, RecapJob, RecapReply, StatsJob, StatsReply } from "./listening-query.ts";
import { exportPlaysText, type ExportPlaysReply } from "./personal-export-rows.ts";
import { chartOf, newSongsSince, previousOf, recapOf, type Charts, type Previous, type Totals } from "../rules/listening-recap.ts";
import { recapExtrasOf, serverFactsOf, extrasSongKeys } from "../rules/recap-extras.ts";
import { gridRead } from "../rules/grid-query.ts";
import type { ListeningRow } from "../rules/listening-grid.ts";
import { listeningRows, listeningSpec } from "./listening-grid-rows.ts";
import { EFFECTIVE_LINKS_SQL } from "./name-links-sql.ts";

type Row = Record<string, unknown>;
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
const json = (v: unknown): Record<string, unknown> => {
  if (typeof v !== "string") return {};
  try {
    const value: unknown = JSON.parse(v);
    return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};
const segmentsOf = (v: unknown): StatSegment[] => (Array.isArray(v) ? v.filter((s): s is StatSegment => typeof s?.title === "string" && typeof s.at === "number" && typeof s.heardMs === "number").map(({ title, at, heardMs }) => ({ title, at, heardMs })) : []);
const spans = (v: unknown): Span[] => (Array.isArray(v) ? v.filter((s): s is Span => Array.isArray(s) && typeof s[0] === "number" && typeof s[1] === "number") : []);

function playOf(r: Row, personal: boolean): StatPlay {
  const extra = json(r.extra);
  return {
    id: String(personal ? r.play_id : r.id),
    itemKey: String(r.item_key),
    kind: String(r.kind) as PlayKind,
    startedAt: Number(r.started_at),
    playedMs: Number(r.played_ms),
    heardMs: Number(r.heard_ms),
    lengthMs: num(r.audio_length_ms) ?? num(r.display_length_ms),
    endReason: str(r.end_reason),
    addedVia: str(r.added_via),
    requestKey: str(r.request_key),
    mine: Number(r.mine) === 1,
    ...(personal ? {} : { maxListeners: Number(r.listeners_max) || 0 }),
    heard: spans(extra.heard),
    skipped: spans(extra.skipped),
    request: extra.request && typeof extra.request === "object" ? (extra.request as RequestMeta) : null,
    segments: segmentsOf(extra.segments),
  };
}

const ARRAY = (v: unknown) => (typeof v === "string" ? (JSON.parse(v) as string[]) : []);

// 곡 정보의 장르 그룹(장르가 없거나 읽을 수 없으면 null)
function genreOf(v: unknown): string | null {
  try {
    const genres: unknown = typeof v === "string" ? JSON.parse(v) : null;
    return Array.isArray(genres) ? trackGenreGroup(genres.filter((g): g is { name: string; count?: number | null } => typeof g?.name === "string")) : null;
  } catch {
    return null;
  }
}

// 곡 정보를 이름 그룹으로 바꾼다: 가수는 그룹의 표시 이름, 곡 키는 그룹의 대표 키. 작품 키가 있는 확인되지 않은 곡은 가수 없이 작품과 곡 제목으로 합친다
function groupedInfo(r: Row, groups: NameGroups): StatInfo | null {
  if (r.t_kind === null || r.t_kind === undefined) return null;
  const kind = String(r.t_kind);
  const artists = ARRAY(r.t_artists);
  const title = str(r.t_title);
  const confirmed = r.t_evidence === "confirmed";
  const workKey = str(r.t_work_key);
  const facets = { genre: genreOf(r.t_genres), year: num(r.t_release_year) };
  if (!confirmed && kind === "song" && workKey) return { kind, artists: [], title, songKey: `work:${workKey}`, confirmed: true, ...facets };
  return { kind, artists: confirmed ? artists.map((a) => groups.artistName(a)) : artists, title, songKey: confirmed ? groups.songKey(kind, artists, title) : str(r.t_song_key), confirmed, ...facets };
}

// 재생 항목과 그 곡 정보(이름 그룹을 적용한다). 믹스는 챕터도 읽는다
function itemsOf(conn: Database.Database, keys: string[], groups: NameGroups): Map<string, StatItem> {
  const get = conn.prepare(
    `SELECT i.key, i.platform, i.title, i.uploader, i.uploader_id, i.thumbnail, t.kind AS t_kind, t.artists AS t_artists, t.title AS t_title, t.song_key AS t_song_key, t.work_key AS t_work_key, t.evidence AS t_evidence,
            t.genres AS t_genres, t.release_year AS t_release_year, t.album AS t_album, CASE WHEN t.kind = 'mix' THEN i.raw END AS mix_raw
     FROM items i LEFT JOIN track_info t ON t.target = i.key WHERE i.key = ?`,
  );
  const out = new Map<string, StatItem>();
  for (const key of keys) {
    const r = get.get(key) as Row | undefined;
    if (!r) continue;
    const info = groupedInfo(r, groups);
    // 앨범 이름과 가수가 있는 믹스는 앨범 통째 영상이라 챕터마다 영상의 키로 판정을 찾는다
    const album = r.mix_raw && str(r.t_album) !== null && ARRAY(r.t_artists).length > 0;
    const chapters = r.mix_raw ? chaptersOf(json(r.mix_raw).chapters).map((c) => (album ? { ...c, key: albumSegmentKeyOf(key, c.title) } : c)) : [];
    out.set(key, { key, platform: str(r.platform), title: str(r.title), uploader: str(r.uploader), uploaderId: str(r.uploader_id), thumbnail: str(r.thumbnail), info, ...(chapters.length ? { chapters } : {}) });
  }
  return out;
}

// 음원 메타데이터의 챕터(초)를 영상 안의 위치(ms)로
const chaptersOf = (v: unknown) => (Array.isArray(v) ? v.flatMap((c) => (typeof c?.start === "number" && typeof c.end === "number" && typeof c.title === "string" && c.title.trim() ? [{ start: c.start * 1000, end: c.end * 1000, title: c.title.trim() }] : [])) : []);

// 곡 구간의 곡 정보. 라디오 구간과 믹스의 챕터는 제목(받은 문자열 그대로)으로, 앨범 통째 영상의 챕터는 그 키로 찾는다
function segmentInfos(conn: Database.Database, plays: StatPlay[], items: Map<string, StatItem>, groups: NameGroups): Map<string, StatInfo> {
  const titles = new Set([...plays.flatMap((p) => (p.segments ?? []).map((s) => s.title)), ...[...items.values()].flatMap((i) => (i.chapters ?? []).map((c) => c.key ?? c.title))]);
  const get = conn.prepare(
    `SELECT kind AS t_kind, artists AS t_artists, title AS t_title, song_key AS t_song_key, work_key AS t_work_key, evidence AS t_evidence, genres AS t_genres, release_year AS t_release_year
     FROM track_info WHERE target = ?`,
  );
  const out = new Map<string, StatInfo>();
  for (const title of titles) {
    const r = get.get(title.startsWith(SEGMENT_PREFIX) ? title : segmentKeyOf(title)) as Row | undefined;
    const info = r ? groupedInfo(r, groups) : null;
    if (info) out.set(title, info);
  }
  return out;
}

// 기간에 포함된 재생(기간 안에 시작했거나 기간 안에 시간 행이 있는 긴 방송)과 재생 시간 행. 기간 밖으로 이어지는 재생은 기간 밖의 시간 행도 읽는다(채널 필터링에 재생의 모든 행이 필요하다).
// own: 누구의 행인지 정하는 조건(서버는 guild_id, 사용자는 user_id와 서버 필터). to: 기간의 끝(제외, 없으면 지금까지)
function rowsInPeriod(conn: Database.Database, tables: { plays: string; hours: string; id: string; own: string }, params: Record<string, unknown> & { from: number | null; to?: number | null }, hourColumns: string) {
  const { plays: P, hours: H, id, own } = tables;
  const to = params.to ?? null;
  const beforeEnd = to === null ? "" : "AND started_at < @to";
  const hourEnd = to === null ? "" : "AND hour < @to";
  const p = { ...params, to, fromHour: params.from === null ? null : Math.floor(params.from / HOUR_MS) * HOUR_MS };
  let plays: Row[];
  let hours: Row[];
  if (params.from === null) {
    plays = conn.prepare(`SELECT * FROM ${P} WHERE ${own} AND recorded_from >= @deleted ${beforeEnd}`).all(p) as Row[];
    hours = conn.prepare(`SELECT ${hourColumns} FROM ${H} WHERE ${own} ${hourEnd}`).all(p) as Row[];
  } else {
    plays = conn
      .prepare(
        `SELECT * FROM ${P} WHERE ${own} AND started_at >= @from AND recorded_from >= @deleted ${beforeEnd}
         UNION ALL SELECT * FROM ${P} WHERE ${own} AND ${id} IN (SELECT DISTINCT play_id FROM ${H} WHERE ${own} AND hour >= @fromHour ${hourEnd}) AND started_at < @from AND recorded_from >= @deleted`,
      )
      .all(p) as Row[];
    hours = conn.prepare(`SELECT ${hourColumns} FROM ${H} WHERE ${own} AND hour >= @fromHour ${hourEnd}`).all(p) as Row[];
    const earlier = conn.prepare(`SELECT ${hourColumns} FROM ${H} WHERE ${own} AND play_id = @play AND hour < @fromHour`);
    for (const r of plays) if (Number(r.started_at) < params.from) hours.push(...(earlier.all({ ...p, play: r[id] }) as Row[]));
  }
  if (to !== null) {
    const later = conn.prepare(`SELECT ${hourColumns} FROM ${H} WHERE ${own} AND play_id = @play AND hour >= @to`);
    // 일시정지한 시간은 재생 시간에 들지 않으므로 끝난 시각으로 고른다(끝나지 않은 재생 포함)
    for (const r of plays) if (r.ended_at === null || Number(r.ended_at) >= to) hours.push(...(later.all({ ...p, play: r[id] }) as Row[]));
  }
  return { plays, hours };
}

// 서버 통계. 재생한 채널을 모두 볼 수 있는 재생만 집계한다(지금 있는 채널은 보는 사람의 권한, 없어진 채널은 기록 당시 모두에게 공개였는지)
// to: 기간의 끝(리캡), channels: 서버 리캡이 집계하는 채널(listening-query의 RecapChannels, 없으면 viewer)
type Range = { from: number | null; to?: number | null; channels?: "viewer" | "audience" | "public" };

function guildRows(conn: Database.Database, q: Extract<StatsJob["query"], { kind: "guild" }> & Range) {
  const params = { owner: q.guildId, from: q.from, to: q.to ?? null, deleted: q.deletedAt ?? 0 };
  const { plays, hours: hourRows } = rowsInPeriod(conn, { plays: "plays", hours: "play_hours", id: "id", own: "guild_id = @owner" }, params, "play_id, hour, channel_id, channel_public, heard_ms, listener_ms, together_ms");
  const visible = new Set(q.visibleChannels);
  const existing = new Set(q.existingChannels);
  const hidden = new Set<string>();
  // 채널을 모르는 재생(채널을 알기 전에 끝났다)은 볼 수 있는지 판정할 수 없어 집계하지 않는다
  const placed = new Set<string>();
  for (const h of hourRows) {
    const channel = String(h.channel_id);
    placed.add(String(h.play_id));
    const recordedPublic = Number(h.channel_public) === 1;
    const sees = q.channels === "public" ? recordedPublic : q.channels === "audience" ? visible.has(channel) : existing.has(channel) ? visible.has(channel) : recordedPublic;
    if (!sees) hidden.add(String(h.play_id));
  }
  const kept = plays.filter((r) => placed.has(String(r.id)) && !hidden.has(String(r.id))).map((r) => playOf(r, false));
  const ids = new Set(kept.map((p) => p.id));
  const hours: StatHour[] = hourRows.filter((h) => ids.has(String(h.play_id))).map((h) => ({ playId: String(h.play_id), hour: Number(h.hour), heardMs: Number(h.heard_ms), listenerMs: Number(h.listener_ms), togetherMs: Number(h.together_ms) }));
  return { plays: kept, hours, guilds: [] as string[] };
}

// 내 통계. guildId가 있으면 그 서버에서 들은 것만
// 곡 도중 사용 중지, 비공개 세션, 이어 틀기로 한 재생의 개인 기록이 조각으로 나뉘면(시작 시각과 재생 항목이 같으면) 한 재생으로 합친다.
// 조각마다 세면 한 번 들은 곡이 두 번이 된다. 들은 시간과 위치 구간은 더하고, 끝난 원인은 나중 조각의 것을 쓰며, 시간 행은 앞 조각의 id로 옮긴다
function joinPieces(rows: Row[], hours: StatHour[]): { plays: StatPlay[]; hours: StatHour[] } {
  const heads = new Map<string, { play: StatPlay; from: number; last: number }>();
  const moved = new Map<string, string>();
  const plays: StatPlay[] = [];
  for (const r of rows) {
    const one = playOf(r, true);
    const from = Number(r.recorded_from);
    const key = `${one.startedAt}|${one.itemKey}`;
    const head = heads.get(key);
    if (!head) {
      heads.set(key, { play: one, from, last: from });
      plays.push(one);
      continue;
    }
    const p = head.play;
    moved.set(one.id, p.id);
    p.heardMs += one.heardMs;
    p.playedMs = Math.max(p.playedMs, one.playedMs);
    p.heard = [...p.heard, ...one.heard];
    p.skipped = [...p.skipped, ...one.skipped];
    p.mine ||= one.mine;
    if (one.segments?.length) p.segments = [...(p.segments ?? []), ...one.segments];
    if (from >= head.last) {
      head.last = from;
      p.endReason = one.endReason;
    }
  }
  return { plays, hours: hours.map((h) => ({ ...h, playId: moved.get(h.playId) ?? h.playId })) };
}

function userRows(conn: Database.Database, q: Extract<StatsJob["query"], { kind: "user" }> & Range) {
  const params = { owner: q.userId, guild: q.guildId, from: q.from, to: q.to ?? null, deleted: q.deletedAt ?? 0 };
  const found = rowsInPeriod(conn, { plays: "personal_plays", hours: "personal_hours", id: "play_id", own: "user_id = @owner AND (@guild IS NULL OR guild_id = @guild)" }, params, "play_id, hour, heard_ms, together_ms");
  const ids = new Set(found.plays.map((r) => String(r.play_id)));
  const read: StatHour[] = found.hours.filter((h) => ids.has(String(h.play_id))).map((h) => ({ playId: String(h.play_id), hour: Number(h.hour), heardMs: Number(h.heard_ms), listenerMs: 0, togetherMs: Number(h.together_ms) }));
  const { plays, hours } = joinPieces(found.plays, read);
  const guilds = conn
    .prepare("SELECT DISTINCT guild_id FROM personal_plays WHERE user_id = ? AND recorded_from >= ?")
    .pluck()
    .all(q.userId, q.deletedAt ?? 0) as string[];
  return { plays, hours, guilds };
}

function run(job: StatsJob): StatsReply {
  const conn = new Database(job.file, { readonly: true, fileMustExist: true });
  try {
    const q = job.query;
    // 행을 다 읽을 때까지 한 읽기 트랜잭션으로 본다(그사이 봇이 쓴 것이 반쯤 섞이지 않게)
    const rows = conn.transaction(() => {
      const found = q.kind === "guild" ? guildRows(conn, q) : userRows(conn, q);
      // 이름 그룹은 기간과 상관없이 실제로 쓰는 이름 짝 전체로 만든다
      const groups = new NameGroups(conn.prepare(EFFECTIVE_LINKS_SQL).all() as NameLink[]);
      const items = itemsOf(conn, [...new Set(found.plays.map((p) => p.itemKey))], groups);
      return { ...found, items, segments: segmentInfos(conn, found.plays, items, groups) };
    })();
    const stats = aggregate({ plays: rows.plays, hours: rows.hours, items: rows.items, segments: rows.segments, from: q.from, to: q.to ?? null, clock: clockOf(q.timeZone), personal: q.kind === "user" });
    return { stats, guilds: rows.guilds };
  } finally {
    conn.close();
  }
}

// 해당 사용자(서버)의 기록이 그 시각 전부터 온전하면 true: 남은 기록이 그 시각 전에 시작했거나, 보관 기간 정리가 그 앞을 지운 경계가 그 시각 전이다.
// 마지막 삭제가 그 이후면 남은 기록도 그 이후에 시작하고, 경계보다 늦은 삭제는 경계를 무효로 만든다.
// 정리는 매달 1일 0시 앞을 지우지만 남은 첫 기록은 그날 처음 튼 시각이라, 경계가 없으면 아무것도 지우지 않은 달에도 온전하지 않다고 본다
function completeSince(conn: Database.Database, q: RecapJob["query"], at: number): boolean {
  const kept = q.keptSince ?? null;
  if (kept !== null && kept >= (q.deletedAt ?? 0) && kept <= at) return true;
  const first = firstRecorded(conn, q);
  return first !== null && first <= at;
}

// 마지막 삭제 뒤 남은 첫 기록의 시각. 없으면 null
function firstRecorded(conn: Database.Database, q: RecapJob["query"]): number | null {
  const first =
    q.kind === "guild"
      ? conn
          .prepare("SELECT MIN(recorded_from) FROM plays WHERE guild_id = ? AND recorded_from >= ?")
          .pluck()
          .get(q.guildId, q.deletedAt ?? 0)
      : conn
          .prepare("SELECT MIN(recorded_from) FROM personal_plays WHERE user_id = ? AND (? IS NULL OR guild_id = ?) AND recorded_from >= ?")
          .pluck()
          .get(q.userId, q.guildId, q.guildId, q.deletedAt ?? 0);
  return first === null || first === undefined ? null : Number(first);
}

// 기간 전에 들은 곡 줄과 가수 줄의 키(새로 들은 곡, 새로 만난 가수)와 곡 줄마다 처음 들은 때. 보통은 재생 항목마다 한 줄만 보면 되지만,
// 곡 구간이 있는 재생(라디오 구간을 기록한 재생, 챕터가 있는 믹스)은 어느 구간을 들었는지 보려고 재생마다 읽는다
function heardBeforeOf(conn: Database.Database, q: RecapJob["query"], groups: NameGroups): { songs: Set<string>; artists: Set<string>; first: Map<string, number> } {
  const personal = q.kind === "user";
  const [table, own] = personal ? ["personal_plays", "user_id = @owner AND (@guild IS NULL OR guild_id = @guild)"] : ["plays", "guild_id = @owner"];
  const params = { owner: personal ? q.userId : q.guildId, guild: personal ? q.guildId : null, from: q.from, deleted: q.deletedAt ?? 0 };
  const before = `${own} AND started_at < @from AND recorded_from >= @deleted`;
  const firsts = conn.prepare(`SELECT item_key, kind, MIN(started_at) AS started_at FROM ${table} WHERE ${before} GROUP BY item_key, kind`).all(params) as Row[];
  const items = itemsOf(conn, [...new Set(firsts.map((r) => String(r.item_key)))], groups);
  const mixes = [...items.values()].filter((i) => i.chapters?.length).map((i) => i.key);
  const withSegments = (conn.prepare(`SELECT * FROM ${table} WHERE ${before} AND (extra LIKE '%"segments"%' OR item_key IN (SELECT value FROM json_each(@mixes)))`).all({ ...params, mixes: JSON.stringify(mixes) }) as Row[]).map((r) => playOf(r, personal));
  const plays = [...firsts.map((r) => playOf({ item_key: r.item_key, kind: r.kind, started_at: r.started_at }, personal)), ...withSegments];
  const segments = segmentInfos(conn, withSegments, items, groups);
  const first = new Map<string, number>();
  const seen = (key: string | undefined, at: number) => key && first.set(key, Math.min(first.get(key) ?? at, at));
  for (const p of plays) {
    const item = items.get(p.itemKey);
    seen(groupsOf(p, item).song, p.startedAt);
    for (const s of segmentPlaysOf(p, item, { segments, from: null })) seen(s.song, s.at);
  }
  return { ...heardKeysOf(plays, items, segments), first };
}

// 이전 같은 기간을 같은 채널 조건으로 읽은 재료. known: 여러 기간을 차례로 읽을 때 이미 읽은 재생 항목(없는 것만 읽어 채운다)
function previousRowsOf(conn: Database.Database, q: RecapJob["query"], [from, to]: [number, number], groups: NameGroups, known?: Map<string, StatItem>) {
  const range = { ...q, from, to };
  const found = q.kind === "guild" ? guildRows(conn, range as Extract<RecapJob["query"], { kind: "guild" }>) : userRows(conn, range as Extract<RecapJob["query"], { kind: "user" }>);
  const keys = [...new Set(found.plays.map((p) => p.itemKey))];
  const fetched = itemsOf(conn, known ? keys.filter((key) => !known.has(key)) : keys, groups);
  const items = known ? new Map<string, StatItem>() : fetched;
  if (known) {
    for (const [key, item] of fetched) known.set(key, item);
    for (const key of keys) {
      const item = known.get(key);
      if (item) items.set(key, item);
    }
  }
  return { plays: found.plays, hours: found.hours, items, segments: segmentInfos(conn, found.plays, items, groups), from, to, clock: clockOf(q.timeZone), personal: q.kind === "user" };
}

// 이전 같은 기간을 같은 채널 조건으로 집계한 것
const previousStatsOf = (conn: Database.Database, q: RecapJob["query"], range: [number, number], groups: NameGroups): Previous => previousOf(aggregate(previousRowsOf(conn, q, range, groups)));

// 원본이 지워진 작년의 이맘때까지 합계: 지워진 달은 저장된 연간 리캡의 달별 합계, 정리 경계부터는 원본. 합계만 비교하고 순위 비교는 없다.
// 경계가 작년 기간 안의, 그 시간대로 매달 1일 0시일 때만 쓴다(정리 뒤에 시간대를 바꿨으면 달이 맞지 않아 비교하지 않는다)
function splicedPrevious(conn: Database.Database, q: RecapJob["query"], groups: NameGroups): Previous | null {
  const kept = q.keptSince ?? null;
  if (!q.previous || !q.previousMonths || kept === null || kept < (q.deletedAt ?? 0) || kept <= q.previous[0] || kept >= q.previous[1]) return null;
  const local = clockOf(q.timeZone).local(kept);
  const start = clockOf(q.timeZone).local(q.previous[0]);
  if (local.d !== 1 || local.hour !== 0 || local.y !== start.y || q.previousMonths.length !== 12) return null;
  const raw = previousStatsOf(conn, q, [kept, q.previous[1]], groups).totals;
  const gone = q.previousMonths.slice(0, local.m - 1);
  const add = (key: keyof Totals) => gone.reduce((sum, one) => sum + one[key], raw[key]);
  return { totals: { heardMs: add("heardMs"), plays: add("plays"), days: add("days") }, artistShares: null };
}

// 연간 리캡의 달별 합계(저장해 두면 원본을 지운 뒤에도 달 단위로 작년과 비교할 수 있다). 기간 합계와 같은 계산법(재생은 시작한 달, 시간과 날은 시간 행의 달)
function monthTotals(read: { plays: StatPlay[]; hours: StatsInput["hours"]; items: Map<string, StatItem>; segments: Map<string, StatInfo> }, y: number, clock: Clock, personal: boolean): Totals[] {
  return Array.from({ length: 12 }, (_, i) => {
    const [from, to] = recapRange({ kind: "month", y, m: i + 1 }, clock);
    const { summary } = aggregate({ plays: read.plays, hours: read.hours, items: read.items, segments: read.segments, from, to, clock, personal });
    return { heardMs: summary.heardMs, plays: summary.plays, days: summary.days };
  });
}

// 서버 안의 나의 재료: 후보 서버마다 내가 채널에 없을 때 나온 재생(서버 리캡과 같은 채널 필터링). 그런 재생이 가장 많은 서버 하나.
// 내 개인 기록이 그 서버에서 처음 시작한 때(마지막 삭제 뒤)보다 앞의 재생은 내가 있었는지 몰라 세지 않는다
function absentRowsOf(conn: Database.Database, q: Extract<RecapJob["query"], { kind: "user" }>, groups: NameGroups) {
  let best: { guildId: string; plays: StatPlay[]; hours: StatHour[] } | null = null;
  for (const server of q.servers ?? []) {
    const mine = conn
      .prepare("SELECT play_id FROM personal_plays WHERE user_id = ? AND guild_id = ? AND recorded_from >= ?")
      .pluck()
      .all(q.userId, server.guildId, q.deletedAt ?? 0) as string[];
    const since = conn
      .prepare("SELECT MIN(recorded_from) FROM personal_plays WHERE user_id = ? AND guild_id = ? AND recorded_from >= ?")
      .pluck()
      .get(q.userId, server.guildId, q.deletedAt ?? 0);
    if (typeof since !== "number") continue;
    const rows = guildRows(conn, { kind: "guild", guildId: server.guildId, deletedAt: server.deletedAt, visibleChannels: server.visibleChannels, existingChannels: server.existingChannels, timeZone: q.timeZone, from: q.from, to: q.to, channels: "viewer" });
    const present = new Set(mine);
    const plays = rows.plays.filter((p) => !present.has(p.id) && p.startedAt >= since && p.startedAt >= q.from && p.heardMs > 0);
    if (plays.length > (best?.plays.length ?? 0)) {
      const ids = new Set(plays.map((p) => p.id));
      best = { guildId: server.guildId, plays, hours: rows.hours.filter((h) => ids.has(h.playId)) };
    }
  }
  if (!best) return null;
  const items = itemsOf(conn, [...new Set(best.plays.map((p) => p.itemKey))], groups);
  return { guildId: best.guildId, plays: best.plays, hours: best.hours, items, segments: segmentInfos(conn, best.plays, items, groups) };
}

// 이전 같은 기간의 재료와 비교 값: 원본이 온전하면 원본, 아니면 저장된 연간 리캡의 합계나 원본과 저장본을 이은 합계. stats: 원본을 집계한 것(순위표 계산에 다시 쓴다)
function previousParts(conn: Database.Database, q: RecapJob["query"], groups: NameGroups) {
  const complete = q.previous !== null && completeSince(conn, q, q.previous[0]);
  if (complete && q.previous) {
    const previousRows = previousRowsOf(conn, q, q.previous, groups);
    const stats = aggregate(previousRows);
    return { previousRows, previous: previousOf(stats), stats };
  }
  return { previousRows: null, previous: q.previousSaved ? { totals: q.previousSaved, artistShares: null } : splicedPrevious(conn, q, groups), stats: null };
}

/** 순위표 표기에서 거슬러 올라가 보는 같은 단위 기간의 수(10년) */
const CHART_PERIODS: Record<RecapPeriod["kind"], number> = { month: 120, quarter: 40, year: 10 };
/** 순위표를 구할 기간을 묶어 한 번에 읽는 수(1년 치). 기간마다 따로 읽으면 쿼리마다 드는 고정 비용이 커서 두 배쯤 느리다 */
const CHART_CHUNK: Record<RecapPeriod["kind"], number> = { month: 12, quarter: 4, year: 1 };

// 여러 기간을 한 번에 읽은 재료에서 [from, to) 기간에 해당하는 부분: rowsInPeriod와 같은 기준(기간 안에 시작했거나, 앞서 시작해 기간 안에 시간 행이 있는 재생)의 재생과 기간 안의 시간 행.
// 기간 끝 이후에 시작한 재생은 넣지 않는다(기간 끝이 정시가 아닌 시간대에서는 그 재생의 시간 행이 기간 안에 들어간다)
function sliceRows(rows: ReturnType<typeof previousRowsOf>, from: number, to: number): StatsInput {
  const fromHour = Math.floor(from / HOUR_MS) * HOUR_MS;
  const hours = rows.hours.filter((h) => h.hour >= fromHour && h.hour < to);
  const ids = new Set(hours.map((h) => h.playId));
  const plays = rows.plays.filter((p) => p.startedAt < to && (p.startedAt >= from || ids.has(p.id)));
  return { ...rows, plays, hours, from, to };
}

// 기간 하나의 집계를 내는 함수: 지난 기간 비교에서 이미 집계한 바로 앞 기간(previous, 범위가 같으면 다시 읽지 않는다)이 아니면 1년 치 묶음을 읽어 그 기간에 해당하는 부분을 집계한다.
// 기간을 거슬러 올라가며 차례로 호출한다(묶음은 그 기간을 끝으로 하는 1년 치)
function periodStatsOf(conn: Database.Database, q: RecapJob["query"], clock: Clock, groups: NameGroups, previous: { range: [number, number]; stats: Stats } | null) {
  const known = new Map<string, StatItem>();
  let chunk: ReturnType<typeof previousRowsOf> | null = null;
  return (p: RecapPeriod, from: number, to: number): Stats => {
    if (previous && previous.range[0] === from && previous.range[1] === to) return previous.stats;
    if (!chunk || from < chunk.from) {
      let start = p;
      for (let n = 1; n < CHART_CHUNK[p.kind]; n++) start = recapBefore(start);
      chunk = previousRowsOf(conn, q, [recapRange(start, clock)[0], to], groups, known);
    }
    return aggregate(sliceRows(chunk, from, to));
  };
}

// 순위표 표기의 재료: 바로 앞 같은 기간부터 거슬러 같은 단위 기간마다 그 기간 리캡의 순위표(rules의 chartOf)를 같은 채널 조건으로 구한다. 진행 중인 기간도 다 끝난 앞 기간 전체와 견준다.
// 1년 치씩 읽는다(기록 전체를 메모리에 한 번에 올리지 않게). 보관 기간 정리로 앞부분이 지워진 기간은 순위표를 알 수 없어 거기서 멈춘다
function chartsOf(conn: Database.Database, q: RecapJob["query"], clock: Clock, groups: NameGroups, previous: { range: [number, number]; stats: Stats } | null): Charts {
  const kept = q.keptSince ?? null;
  const cut = kept !== null && kept >= (q.deletedAt ?? 0) ? kept : null;
  const first = firstRecorded(conn, q);
  const charts = [];
  const statsOf = periodStatsOf(conn, q, clock, groups, previous);
  // 바로 앞 기간부터 정리로 지워졌으면 지난 순위표를 모른다(순위표가 없었던 것과 다르다)
  let unknown = false;
  for (let p = recapBefore(q.period); charts.length < CHART_PERIODS[q.period.kind]; p = recapBefore(p)) {
    const [from, to] = recapRange(p, clock);
    if (cut !== null && from < cut) {
      unknown = !charts.length;
      break;
    }
    if (first === null || to <= first) break;
    charts.push(chartOf(statsOf(p, from, to), q.period.kind));
  }
  const [last = { songs: null, artists: null }, ...earlier] = charts;
  const ever = (which: "songs" | "artists") => new Set(earlier.flatMap((c) => c[which] ?? []));
  return { last: unknown ? null : last, earlier: { songs: ever("songs"), artists: ever("artists") }, fresh: completeSince(conn, q, newSongsSince(q.period, clock)) };
}

// 리캡 하나의 재료를 한 읽기 트랜잭션으로 읽는다.
// 지난 기간 비교는 이전 같은 기간의 시작부터, 새로 들은 곡과 가수는 그보다 더 앞(rules의 newSongsSince)부터 기록이 온전할 때만.
// 작년 원본이 지워졌으면 작년 비교는 저장된 연간 리캡의 합계로(순위 비교는 없다)
function readRecap(conn: Database.Database, q: RecapJob["query"], clock: Clock) {
  const found = q.kind === "guild" ? guildRows(conn, q) : userRows(conn, q);
  const groups = new NameGroups(conn.prepare(EFFECTIVE_LINKS_SQL).all() as NameLink[]);
  const items = itemsOf(conn, [...new Set(found.plays.map((p) => p.itemKey))], groups);
  const before = completeSince(conn, q, newSongsSince(q.period, clock)) ? heardBeforeOf(conn, q, groups) : null;
  const { stats: previousStats, ...previous } = previousParts(conn, q, groups);
  return {
    ...found,
    items,
    segments: segmentInfos(conn, found.plays, items, groups),
    songsBefore: before?.songs ?? null,
    artistsBefore: before?.artists ?? null,
    firstHeard: before?.first ?? null,
    recordedBefore: q.extras ? completeSince(conn, q, q.from) : false,
    ...previous,
    charts: chartsOf(conn, q, clock, groups, previousStats && q.previous ? { range: q.previous, stats: previousStats } : null),
    absent: q.extras && q.kind === "user" ? absentRowsOf(conn, q, groups) : null,
  };
}

function runRecap(job: RecapJob): RecapReply {
  const conn = new Database(job.file, { readonly: true, fileMustExist: true });
  try {
    const q = job.query;
    const clock = clockOf(q.timeZone);
    const read = conn.transaction(() => readRecap(conn, q, clock))();
    const months = q.withMonths && q.period.kind === "year" ? monthTotals(read, q.period.y, clock, q.kind === "user") : null;
    const input = { plays: read.plays, hours: read.hours, items: read.items, segments: read.segments, from: q.from, to: q.to, clock, personal: q.kind === "user", period: q.period, songsBefore: read.songsBefore, artistsBefore: read.artistsBefore, previous: read.previous, charts: read.charts, months };
    const recap = recapOf(input);
    if (!q.extras || !recap.opened) return { recap, extras: null };
    const { stats, ...extras } = recapExtrasOf({ ...input, recap, firstHeard: read.firstHeard, recordedBefore: read.recordedBefore, previous: read.previous, previousRows: read.previousRows });
    const facts = read.absent ? serverFactsOf({ ...read.absent, from: q.from, to: q.to, clock }, stats) : null;
    const server = facts && read.absent ? { ...facts, guildId: read.absent.guildId } : null;
    // 소리 구간 표를 붙일 곡 줄마다 그 재생 항목(화면에는 보내지 않는다)
    const rows = new Map([...stats.songs, ...(read.absent ? aggregate({ ...read.absent, from: q.from, to: q.to, clock, personal: false, keys: true, limit: Number.POSITIVE_INFINITY }).songs : [])].map((e) => [e.key, e.itemKeys ?? []]));
    const songKeys = Object.fromEntries([...extrasSongKeys({ ...extras, server })].map((key) => [key, rows.get(key) ?? []]));
    return { recap, extras: { ...extras, server }, songKeys };
  } finally {
    conn.close();
  }
}

const collators = new Map<string, Intl.Collator>();

// 필터링하고 정렬한 청취 기록 표. 스크롤로 이어지는 같은 읽기(표, 필터, 정렬)의 구간은 다시 읽지 않고 자르고, 데이터가 바뀌면 다시 읽는다
const GRID_CACHE_MS = 5_000;
let gridCache: { key: string; at: number; rows: ListeningRow[]; total: number } | null = null;

// 데이터의 지금 상태(바뀌면 달라지는 값). 행을 다 읽지 않고 본다
const stateOf = (conn: Database.Database) => JSON.stringify(conn.prepare("SELECT (SELECT MAX(judged_at) FROM track_info), (SELECT COUNT(*) FROM track_info), (SELECT MAX(id) FROM track_edits), (SELECT COUNT(undone_at) FROM track_edits), (SELECT MAX(rowid) FROM plays), (SELECT COUNT(*) FROM items), (SELECT COUNT(*) FROM name_links)").raw().get());

/** 청취 기록 표 하나의 구간. 행은 한 읽기 트랜잭션으로 모두 읽는다 */
async function runGrid(job: GridJob): Promise<GridReply> {
  const { offset, limit, ...rest } = job.query;
  const conn = new Database(job.file, { readonly: true, fileMustExist: true });
  let read: { key: string; rows: ListeningRow[] | null };
  try {
    read = conn.transaction(() => {
      const key = JSON.stringify([job.file, job.table, rest, job.locale, stateOf(conn)]);
      const fresh = gridCache?.key === key && Date.now() - gridCache.at < GRID_CACHE_MS;
      return { key, rows: fresh ? null : listeningRows(conn, job.table) };
    })();
  } finally {
    conn.close();
  }
  const slice = (cache: NonNullable<typeof gridCache>): GridReply => ({ ok: true, rows: cache.rows.slice(offset, offset + limit), matched: cache.rows.length, total: cache.total });
  if (!read.rows && gridCache) return slice(gridCache);
  const all = read.rows ?? [];
  let collator = collators.get(job.locale);
  if (!collator) collators.set(job.locale, (collator = new Intl.Collator(job.locale)));
  // 취소 신호를 넘기지 않아 null이 오지 않는다. 맞는 행 전부를 정렬해 두고 구간은 여기서 자른다
  const found = (await gridRead(all, listeningSpec(job.table), { ...job.query, offset: 0, limit: all.length || 1 }, { compare: collator.compare })) as Exclude<Awaited<ReturnType<typeof gridRead>>, null>;
  if (!found.ok) return found;
  gridCache = { key: read.key, at: Date.now(), rows: found.rows as ListeningRow[], total: all.length };
  return slice(gridCache);
}

function runExport(job: ExportJob): ExportPlaysReply {
  const conn = new Database(job.file, { readonly: true, fileMustExist: true });
  try {
    return exportPlaysText(conn, job.userId);
  } finally {
    conn.close();
  }
}

type Message = { id: number; job: StatsJob } | { id: number; recap: RecapJob } | { id: number; grid: GridJob } | { id: number; exportPlays: ExportJob } | { close: true };

// 조회마다 시작을 먼저 알린다(호출하는 쪽은 그때부터 제한 시간을 잰다)
parentPort?.on("message", (message: Message) => {
  if ("close" in message) {
    parentPort?.close();
    return;
  }
  parentPort?.postMessage({ id: message.id, started: true });
  if ("grid" in message) {
    runGrid(message.grid).then(
      (reply) => parentPort?.postMessage({ id: message.id, reply }),
      (error: unknown) => parentPort?.postMessage({ id: message.id, error: messageOf(error) }),
    );
    return;
  }
  try {
    parentPort?.postMessage({ id: message.id, reply: "exportPlays" in message ? runExport(message.exportPlays) : "recap" in message ? runRecap(message.recap) : run(message.job) });
  } catch (error) {
    parentPort?.postMessage({ id: message.id, error: messageOf(error) });
  }
});
