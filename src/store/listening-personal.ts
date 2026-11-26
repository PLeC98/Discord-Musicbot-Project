// 개인 청취 기록(listening.db의 personal_plays, personal_hours). 쓰기는 기록기가 서버 기록과 같은 트랜잭션으로 한다(store/listening의 write).
// 지킬 규칙: 개인 기록은 청취 기록 설정이 있는 사람(켜짐이나 사용 중지)의 것만 있고, 그 사람의 마지막 삭제 시각보다 앞서 기록을 시작한(recorded_from) 것은 없다.
// 사용 중지만으로는 지우지 않는다. 설정은 users.db, 기록은 listening.db라 한 트랜잭션이 아니므로, 쓸 때 다시 보고 정리(purgeStep)가 어긋난 행을 지운다

import { listeningDb } from "./listening-db.ts";
import * as userSettings from "./user-settings.ts";
import type { UserListening } from "./user-settings.ts";
import type { Span } from "./listening.ts";
import { withNames, type EndKind, type PlayKind, type RequestMeta } from "../rules/listening.ts";

/** extra 열 */
type PersonalExtra = { heard?: Span[]; skipped?: Span[]; request?: RequestMeta; loopMode?: string | null; autoplayGenre?: string | null; autoplaySource?: string | null; replayed?: boolean };

/** 개인 기록 한 행 */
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

/** 열린 트랜잭션 안에서 개인 기록을 쓴다(store/listening의 write가 부른다). 남기면 안 되는 행은 버린다. 쓴 행 수 */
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

/** 그 재생의 개인 기록들과 시간 행(다음 기동, /join으로 같은 재생을 이어 틀 때 누적을 다시 읽는다) */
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

/** 최근에 들은 기록의 한 행: 개인 기록과 재생 항목의 표시 값 */
type RecentPersonal = PersonalRecord & { title: string | null; uploader: string | null; thumbnail: string | null; platform: string | null };

/** 그 사람의 최근 개인 기록(최근에 시작한 것부터). before: 이 시작 시각보다 앞의 것만(더 보기). 설정이 없거나 삭제 시각보다 앞선 것은 없다 */
function recentPersonal(userId: string, { limit = 30, before = null }: { limit?: number; before?: number | null } = {}): RecentPersonal[] {
  const setting = userSettings.listeningOf(userId);
  if (!setting) return [];
  const rows = conn()
    .prepare(
      `SELECT p.*, i.title AS i_title, i.uploader AS i_uploader, i.thumbnail AS i_thumbnail, i.platform AS i_platform
       FROM personal_plays p LEFT JOIN items i ON i.key = p.item_key
       WHERE p.user_id = ? AND p.recorded_from >= ? AND (? IS NULL OR p.started_at < ?)
       ORDER BY p.started_at DESC LIMIT ?`,
    )
    .all(userId, setting.deletedAt ?? 0, before, before, limit) as Row[];
  return rows.map((r) => ({ ...withNames(personalOf(r), str(r.i_title), str(r.i_uploader)), thumbnail: str(r.i_thumbnail), platform: str(r.i_platform) }));
}

/** 개인 기록 행 수. userId를 주면 그 사람의 것만(초기화 카드, 확인 창) */
function personalCount(userId?: string): number {
  return (userId ? conn().prepare("SELECT COUNT(*) FROM personal_plays WHERE user_id = ?").pluck().get(userId) : conn().prepare("SELECT COUNT(*) FROM personal_plays").pluck().get()) as number;
}

/** 정리 한 바퀴의 진행 위치: 마지막으로 다 본 사용자(사용자 id 순). 바퀴마다 새로 만든다 */
type PurgePass = { after: string };

/**
 * 규칙에 어긋난 개인 기록(설정이 없는 사람의 것, 마지막 삭제 시각보다 앞서 기록을 시작한 것)을 한 단계만큼 지운다: 행은 limit개까지, 사용자는 scan명까지 본다.
 * 사용자를 id 순으로 하나씩 꺼내 보므로 한 단계에서 전체 기록이나 전체 사용자를 훑지 않는다. done: 이번 바퀴에서 볼 사용자가 더 없다.
 * settings: 청취 기록 설정이 있는 사용자와 그 설정(users.db를 한 번 읽어 넘긴다), pass: 이번 바퀴의 진행 위치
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

export { mayKeepPersonal, writePersonal, personalOfPlay, closeOpenPersonal, recentPersonal, personalCount, purgePersonalStep };
export type { PersonalRecord, PersonalHourRecord, PersonalExtra, RecentPersonal, PurgePass };
