// 개인 청취 기록(personal_plays, personal_hours). 지킬 규칙: 청취 기록 설정이 있는 사람(켜짐이나 사용 중지)의 것만 있고, 그 사람의 마지막 삭제 시각보다 앞서 기록을 시작한(recorded_from) 것은 없다.
// 설정은 users.db, 기록은 listening.db라 한 트랜잭션이 아니므로, 쓸 때 다시 보고 어긋난 행은 정리(purgePersonalStep)가 지운다

import { listeningDb } from "./listening-db.ts";
import * as userSettings from "./user-settings.ts";
import type { UserListening } from "./user-settings.ts";
import type { Segment, Span } from "./listening.ts";
import { HISTORY_MATCH, NO_FILTER, type HistoryFilter } from "./history-filter.ts";
import { withShown, type EndKind, type PlayKind, type RequestMeta } from "../rules/listening.ts";

type PersonalExtra = { heard?: Span[]; skipped?: Span[]; segments?: Segment[]; request?: RequestMeta; loopMode?: string | null; autoplayGenre?: string | null; autoplaySource?: string | null; replayed?: boolean };

type PersonalRecord = {
  userId: string;
  playId: string;
  guildId: string;
  itemKey: string;
  requestKey: string | null;
  kind: PlayKind;
  startedAt: number;
  endedAt: number | null;
  recordedFrom: number;
  playedMs: number;
  heardMs: number;
  togetherMs: number;
  audioLengthMs: number | null;
  displayLengthMs: number | null;
  endPositionMs: number | null;
  /** 재생의 끝. paused: 재생 도중에 이 사람이 기록을 사용 중지했다 */
  endReason: EndKind | "paused" | "unknown" | null;
  addedVia: string | null;
  mine: boolean;
  extra: PersonalExtra;
};

/** 개인 기록의 UTC 한 시간 */
type PersonalHourRecord = { userId: string; playId: string; hour: number; guildId: string; heardMs: number; togetherMs: number };

const conn = () => listeningDb.get();

/** 이 사람의 이 개인 기록을 남겨도 되나: 설정이 있고(켜짐이나 사용 중지), 마지막 삭제 뒤에 기록을 시작했다 */
function mayKeepPersonal(userId: string, recordedFrom: number, settingOf: (userId: string) => UserListening | null = userSettings.listeningOf): boolean {
  const setting = settingOf(userId);
  return setting !== null && (setting.deletedAt === null || recordedFrom >= setting.deletedAt);
}

// 처음 쓴 뒤 바뀌지 않는 열(사람, 재생, 서버, 항목, 기록 시작). recorded_from을 덮지 않아야 삭제 뒤의 쓰기가 옛 행을 되살리지 않는다
const UPSERT_PERSONAL = `INSERT INTO personal_plays (user_id, play_id, guild_id, item_key, request_key, kind, started_at, ended_at, recorded_from, played_ms, heard_ms, together_ms,
    audio_length_ms, display_length_ms, end_position_ms, end_reason, added_via, mine, extra)
  VALUES (@user_id, @play_id, @guild_id, @item_key, @request_key, @kind, @started_at, @ended_at, @recorded_from, @played_ms, @heard_ms, @together_ms,
    @audio_length_ms, @display_length_ms, @end_position_ms, @end_reason, @added_via, @mine, @extra)
  ON CONFLICT(user_id, play_id) DO UPDATE SET request_key = excluded.request_key, kind = excluded.kind, ended_at = excluded.ended_at,
    played_ms = excluded.played_ms, heard_ms = excluded.heard_ms, together_ms = excluded.together_ms, audio_length_ms = excluded.audio_length_ms,
    display_length_ms = excluded.display_length_ms, end_position_ms = excluded.end_position_ms, end_reason = excluded.end_reason,
    added_via = excluded.added_via, mine = excluded.mine, extra = excluded.extra`;

const UPSERT_PERSONAL_HOUR = `INSERT INTO personal_hours (user_id, play_id, hour, guild_id, heard_ms, together_ms) VALUES (@user_id, @play_id, @hour, @guild_id, @heard_ms, @together_ms)
  ON CONFLICT(user_id, play_id, hour) DO UPDATE SET heard_ms = excluded.heard_ms, together_ms = excluded.together_ms`;

/** 열린 트랜잭션 안에서 개인 기록을 쓴다. 남기면 안 되는 행은 버린다. 쓴 행 수 */
function writePersonal(records: PersonalRecord[], hours: PersonalHourRecord[]): number {
  const db = conn();
  const kept = records.filter((r) => mayKeepPersonal(r.userId, r.recordedFrom));
  const keys = new Set(kept.map((r) => `${r.userId}|${r.playId}`));
  const play = db.prepare(UPSERT_PERSONAL);
  const hour = db.prepare(UPSERT_PERSONAL_HOUR);
  for (const r of kept)
    play.run({
      user_id: r.userId,
      play_id: r.playId,
      guild_id: r.guildId,
      item_key: r.itemKey,
      request_key: r.requestKey,
      kind: r.kind,
      started_at: r.startedAt,
      ended_at: r.endedAt,
      recorded_from: r.recordedFrom,
      played_ms: Math.round(r.playedMs),
      heard_ms: Math.round(r.heardMs),
      together_ms: Math.round(r.togetherMs),
      audio_length_ms: r.audioLengthMs,
      display_length_ms: r.displayLengthMs,
      end_position_ms: r.endPositionMs,
      end_reason: r.endReason,
      added_via: r.addedVia,
      mine: r.mine ? 1 : 0,
      extra: Object.keys(r.extra).length ? JSON.stringify(r.extra) : null,
    });
  for (const h of hours) if (keys.has(`${h.userId}|${h.playId}`)) hour.run({ user_id: h.userId, play_id: h.playId, hour: h.hour, guild_id: h.guildId, heard_ms: Math.round(h.heardMs), together_ms: Math.round(h.togetherMs) });
  return kept.length;
}

type Row = Record<string, unknown>;
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));

function personalOf(r: Row): PersonalRecord {
  let extra: PersonalExtra = {};
  if (typeof r.extra === "string") {
    try {
      extra = JSON.parse(r.extra) as PersonalExtra;
    } catch {
      extra = {};
    }
  }
  return {
    userId: String(r.user_id),
    playId: String(r.play_id),
    guildId: String(r.guild_id),
    itemKey: String(r.item_key),
    requestKey: str(r.request_key),
    kind: String(r.kind) as PlayKind,
    startedAt: Number(r.started_at),
    endedAt: num(r.ended_at),
    recordedFrom: Number(r.recorded_from),
    playedMs: Number(r.played_ms),
    heardMs: Number(r.heard_ms),
    togetherMs: Number(r.together_ms),
    audioLengthMs: num(r.audio_length_ms),
    displayLengthMs: num(r.display_length_ms),
    endPositionMs: num(r.end_position_ms),
    endReason: str(r.end_reason) as PersonalRecord["endReason"],
    addedVia: str(r.added_via),
    mine: r.mine === 1,
    extra,
  };
}

/** 그 재생의 개인 기록들과 시간 행(같은 재생을 이어 틀 때 누적을 다시 읽는다) */
function personalOfPlay(playId: string): Array<{ record: PersonalRecord; hours: PersonalHourRecord[] }> {
  const db = conn();
  const rows = db.prepare("SELECT * FROM personal_plays WHERE play_id = ?").all(playId) as Row[];
  const hours = db.prepare("SELECT * FROM personal_hours WHERE user_id = ? AND play_id = ?");
  return rows.map((r) => ({
    record: personalOf(r),
    hours: (hours.all(r.user_id, playId) as Row[]).map((h) => ({ userId: String(h.user_id), playId, hour: Number(h.hour), guildId: String(h.guild_id), heardMs: Number(h.heard_ms), togetherMs: Number(h.together_ms) })),
  }));
}

/** 기동: 지난 실행이 열어 둔 채 남긴 개인 기록을 마지막으로 쓴 값으로 닫는다. 닫은 행 수 */
function closeOpenPersonal(at: number): number {
  return conn().prepare("UPDATE personal_plays SET ended_at = MAX(started_at, ?), end_reason = COALESCE(end_reason, 'unknown') WHERE ended_at IS NULL").run(at).changes;
}

type RecentPersonal = PersonalRecord & { title: string | null; uploader: string | null; thumbnail: string | null; platform: string | null };

/**
 * 그 사람의 최근 개인 기록(최근에 시작한 것부터). before: 이 시작 시각보다 앞의 것만(더 보기), filter: 찾기 조건, guildId: 그 서버에서 들은 것만.
 * 설정이 없거나 삭제 시각보다 앞선 것은 없다
 */
function recentPersonal(userId: string, { limit = 30, before = null, filter = NO_FILTER, guildId = null }: { limit?: number; before?: number | null; filter?: HistoryFilter; guildId?: string | null } = {}): RecentPersonal[] {
  const setting = userSettings.listeningOf(userId);
  if (!setting) return [];
  const rows = conn()
    .prepare(
      `SELECT p.*, i.title AS i_title, i.uploader AS i_uploader, i.thumbnail AS i_thumbnail, i.platform AS i_platform
       FROM personal_plays p LEFT JOIN items i ON i.key = p.item_key
       WHERE p.user_id = @userId AND p.recorded_from >= @since AND (@before IS NULL OR p.started_at < @before) AND (@guildId IS NULL OR p.guild_id = @guildId) AND ${HISTORY_MATCH}
       ORDER BY p.started_at DESC LIMIT @limit`,
    )
    .all({ userId, since: setting.deletedAt ?? 0, before, guildId, limit, ...filter }) as Row[];
  return rows.map((r) => ({ ...withShown(personalOf(r), { title: str(r.i_title), uploader: str(r.i_uploader), thumbnail: str(r.i_thumbnail) }), platform: str(r.i_platform) }));
}

/** 내보내기의 개인 기록 한 행. 시각은 밀리초, 곡은 재생 항목의 것(없으면 null) */
type ExportPlay = {
  playId: string;
  guildId: string;
  startedAt: number;
  endedAt: number | null;
  playedMs: number;
  heardMs: number;
  togetherMs: number;
  endReason: string | null;
  addedVia: string | null;
  itemKey: string;
  requestKey: string | null;
  title: string | null;
  uploader: string | null;
  platform: string | null;
};

/** 내보내기: 그 사람의 개인 기록 전부(설정과 상관없이 봇이 가진 것, 오래된 것부터) */
function personalForExport(userId: string): ExportPlay[] {
  const rows = conn()
    .prepare(
      `SELECT p.play_id, p.guild_id, p.started_at, p.ended_at, p.played_ms, p.heard_ms, p.together_ms, p.end_reason, p.added_via, p.item_key, p.request_key,
              i.title, i.uploader, i.platform
       FROM personal_plays p LEFT JOIN items i ON i.key = p.item_key
       WHERE p.user_id = ? ORDER BY p.started_at, p.play_id`,
    )
    .all(userId) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    playId: String(r.play_id),
    guildId: String(r.guild_id),
    startedAt: Number(r.started_at),
    endedAt: r.ended_at === null ? null : Number(r.ended_at),
    playedMs: Number(r.played_ms),
    heardMs: Number(r.heard_ms),
    togetherMs: Number(r.together_ms),
    endReason: str(r.end_reason),
    addedVia: str(r.added_via),
    itemKey: String(r.item_key),
    requestKey: str(r.request_key),
    title: str(r.title),
    uploader: str(r.uploader),
    platform: str(r.platform),
  }));
}

/** 그 사람의 개인 기록 중 ids(재생 id)에 든 것의 재생 항목과 시작 시각. open이 아니면 끝난 것만 */
function personalByIds(userId: string, ids: readonly string[], { open = false }: { open?: boolean } = {}): Array<{ playId: string; itemKey: string; startedAt: number }> {
  const one = conn().prepare(`SELECT play_id, item_key, started_at FROM personal_plays WHERE user_id = ? AND play_id = ?${open ? "" : " AND ended_at IS NOT NULL"}`);
  return ids.flatMap((id) => {
    const r = one.get(userId, id) as { play_id: string; item_key: string; started_at: number } | undefined;
    return r ? [{ playId: r.play_id, itemKey: r.item_key, startedAt: r.started_at }] : [];
  });
}

/** 그 사람의 개인 기록을 지운다(시간 행은 함께 지워진다). open이 아니면 끝난 것만(열린 재생은 기록기가 다시 쓴다). 지운 행 수 */
function deletePersonalPlays(userId: string, playIds: readonly string[], { open = false }: { open?: boolean } = {}): number {
  const db = conn();
  const drop = db.prepare(`DELETE FROM personal_plays WHERE user_id = ? AND play_id = ?${open ? "" : " AND ended_at IS NOT NULL"}`);
  const note = db.prepare("INSERT INTO snapshot_erasures (scope, owner, play_id, at) VALUES ('user', ?, ?, ?)");
  const at = Date.now();
  return db.transaction(() =>
    playIds.reduce((n, id) => {
      const gone = drop.run(userId, id).changes;
      if (gone) note.run(userId, id, at);
      return n + gone;
    }, 0),
  )();
}

/** 모든 사람의 개인 기록을 지웠다고 스냅샷 삭제 장부에 적는다(사용자 데이터 초기화. 행은 정리가 지운다) */
function noteAllPersonalErased(at = Date.now()) {
  conn().prepare("INSERT INTO snapshot_erasures (scope, owner, before, at) VALUES ('user', '*', ?, ?)").run(at, at);
}

/** 그 사람의 개인 기록이 있는 서버(청취 기록의 서버 거르기) */
function personalGuilds(userId: string): string[] {
  return conn().prepare("SELECT DISTINCT guild_id FROM personal_plays WHERE user_id = ?").pluck().all(userId) as string[];
}

/** 그 사람이 [from, to) 동안 서버마다 들은 시간(ms). 들은 기록이 있는 서버만 */
function personalHeardByGuild(userId: string, from: number, to: number): Map<string, number> {
  const rows = conn().prepare("SELECT guild_id AS guildId, SUM(heard_ms) AS ms FROM personal_plays WHERE user_id = ? AND started_at >= ? AND started_at < ? GROUP BY guild_id").all(userId, from, to) as Array<{ guildId: string; ms: number }>;
  return new Map(rows.filter((r) => r.ms > 0).map((r) => [r.guildId, Number(r.ms)]));
}

/** 개인 기록 행 수. userId를 주면 그 사람의 것만 */
function personalCount(userId?: string): number {
  return (userId ? conn().prepare("SELECT COUNT(*) FROM personal_plays WHERE user_id = ?").pluck().get(userId) : conn().prepare("SELECT COUNT(*) FROM personal_plays").pluck().get()) as number;
}

/** 정리 한 바퀴의 진행 위치: 마지막으로 다 본 사용자(사용자 id 순). 바퀴마다 새로 만든다 */
type PurgePass = { after: string };

/**
 * 규칙에 어긋난 개인 기록을 한 단계만큼 지운다: 행은 limit개까지, 사용자는 scan명까지 본다. done: 이번 바퀴에서 볼 사용자가 더 없다.
 * settings: 청취 기록 설정이 있는 사용자와 그 설정, pass: 이번 바퀴의 진행 위치(이 함수가 옮긴다)
 */
function purgePersonalStep(settings: ReadonlyMap<string, UserListening>, pass: PurgePass, { limit = 500, scan = 200 }: { limit?: number; scan?: number } = {}): { removed: number; done: boolean } {
  const db = conn();
  const next = db.prepare("SELECT user_id FROM personal_plays WHERE user_id > ? ORDER BY user_id LIMIT 1").pluck();
  const dropAll = db.prepare("DELETE FROM personal_plays WHERE rowid IN (SELECT rowid FROM personal_plays WHERE user_id = ? LIMIT ?)");
  const dropBefore = db.prepare("DELETE FROM personal_plays WHERE rowid IN (SELECT rowid FROM personal_plays WHERE user_id = ? AND recorded_from < ? LIMIT ?)");
  let removed = 0;
  for (let seen = 0; seen < scan; seen++) {
    const userId = next.get(pass.after) as string | undefined;
    if (userId === undefined) return { removed, done: true };
    const setting = settings.get(userId);
    const left = limit - removed;
    if (!setting) removed += dropAll.run(userId, left).changes;
    else if (setting.deletedAt !== null) removed += dropBefore.run(userId, setting.deletedAt, left).changes;
    // 한도를 채웠으면 그 사용자에게 남은 기록이 있을 수 있어 다음 단계에서 그 사용자부터 다시 본다
    if (removed >= limit) return { removed, done: false };
    pass.after = userId;
  }
  return { removed, done: false };
}

export { mayKeepPersonal, noteAllPersonalErased, writePersonal, personalOfPlay, closeOpenPersonal, recentPersonal, personalGuilds, personalHeardByGuild, personalByIds, deletePersonalPlays, personalCount, purgePersonalStep, personalForExport };
export type { PersonalRecord, PersonalHourRecord, PersonalExtra, RecentPersonal, PurgePass, ExportPlay };
