// 청취 기록 통계의 조회 워커. 1년 치 재생을 읽고 묶는 데 수십 ms가 걸려 음성 프레임 타이머가 도는 메인 스레드에서 돌리지 않는다.
// 받은 경로로 읽기 전용 연결을 직접 연다(store 모듈의 연결, users.db, 메모리의 서버 상태를 모른다. 거르는 데 필요한 값은 조회에 실려 온다).
// 연결은 조회마다 열고 닫는다. 열어 두면 Windows에서 그 파일을 지우거나 바꿀 수 없다. close를 받으면 끝난다

import { parentPort } from "node:worker_threads";
import Database from "better-sqlite3";
import { messageOf } from "../rules/error-kind.ts";
import { aggregate, type Span, type StatHour, type StatItem, type StatPlay } from "../rules/listening-stats.ts";
import { clockOf } from "../rules/local-clock.ts";
import type { PlayKind, RequestMeta } from "../rules/listening.ts";
import type { StatsJob, StatsReply } from "./listening-query.ts";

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
    heard: spans(extra.heard),
    skipped: spans(extra.skipped),
    request: extra.request && typeof extra.request === "object" ? (extra.request as RequestMeta) : null,
  };
}

const ARRAY = (v: unknown) => (typeof v === "string" ? (JSON.parse(v) as string[]) : []);

// 각 재생의 재생 항목과 곡 정보
function itemsOf(conn: Database.Database, keys: string[]): Map<string, StatItem> {
  const get = conn.prepare(
    `SELECT i.key, i.platform, i.title, i.uploader, i.uploader_id, i.thumbnail, t.kind AS t_kind, t.artists AS t_artists, t.title AS t_title, t.song_key AS t_song_key, t.evidence AS t_evidence
     FROM items i LEFT JOIN track_info t ON t.target = i.key WHERE i.key = ?`,
  );
  const out = new Map<string, StatItem>();
  for (const key of keys) {
    const r = get.get(key) as Row | undefined;
    if (!r) continue;
    const info = r.t_kind === null || r.t_kind === undefined ? null : { kind: String(r.t_kind), artists: ARRAY(r.t_artists), title: str(r.t_title), songKey: str(r.t_song_key), confirmed: r.t_evidence === "confirmed" };
    out.set(key, { key, platform: str(r.platform), title: str(r.title), uploader: str(r.uploader), uploaderId: str(r.uploader_id), thumbnail: str(r.thumbnail), info });
  }
  return out;
}

// 서버 통계. 재생한 채널을 모두 볼 수 있는 재생만 센다(지금 있는 채널은 보는 사람의 권한, 없어진 채널은 기록 당시 모두에게 공개였는지)
function guildRows(conn: Database.Database, q: Extract<StatsJob["query"], { kind: "guild" }>) {
  const scope = `SELECT play_id AS id FROM play_hours WHERE guild_id = @guild AND (@from IS NULL OR hour >= @from)
                 UNION SELECT id FROM plays WHERE guild_id = @guild AND (@from IS NULL OR started_at >= @from)`;
  const params = { guild: q.guildId, from: q.from, deleted: q.deletedAt ?? 0 };
  const plays = conn.prepare(`SELECT * FROM plays WHERE id IN (${scope}) AND recorded_from >= @deleted`).all(params) as Row[];
  const hourRows = conn.prepare(`SELECT play_id, hour, channel_id, channel_public, heard_ms, listener_ms, together_ms FROM play_hours WHERE play_id IN (${scope})`).all(params) as Row[];
  const visible = new Set(q.visibleChannels);
  const existing = new Set(q.existingChannels);
  const hidden = new Set<string>();
  for (const h of hourRows) {
    const channel = String(h.channel_id);
    const sees = existing.has(channel) ? visible.has(channel) : Number(h.channel_public) === 1;
    if (!sees) hidden.add(String(h.play_id));
  }
  const kept = plays.filter((r) => !hidden.has(String(r.id))).map((r) => playOf(r, false));
  const ids = new Set(kept.map((p) => p.id));
  const hours: StatHour[] = hourRows.filter((h) => ids.has(String(h.play_id))).map((h) => ({ playId: String(h.play_id), hour: Number(h.hour), heardMs: Number(h.heard_ms), listenerMs: Number(h.listener_ms), togetherMs: Number(h.together_ms) }));
  return { plays: kept, hours, guilds: [] as string[] };
}

// 내 통계. guildId가 있으면 그 서버에서 들은 것만
function userRows(conn: Database.Database, q: Extract<StatsJob["query"], { kind: "user" }>) {
  const scope = `SELECT play_id FROM personal_hours WHERE user_id = @user AND (@from IS NULL OR hour >= @from) AND (@guild IS NULL OR guild_id = @guild)
                 UNION SELECT play_id FROM personal_plays WHERE user_id = @user AND (@from IS NULL OR started_at >= @from) AND (@guild IS NULL OR guild_id = @guild)`;
  const params = { user: q.userId, from: q.from, guild: q.guildId, deleted: q.deletedAt ?? 0 };
  const plays = (conn.prepare(`SELECT * FROM personal_plays WHERE user_id = @user AND play_id IN (${scope}) AND recorded_from >= @deleted`).all(params) as Row[]).map((r) => playOf(r, true));
  const ids = new Set(plays.map((p) => p.id));
  const hours: StatHour[] = (conn.prepare(`SELECT play_id, hour, heard_ms, together_ms FROM personal_hours WHERE user_id = @user AND play_id IN (${scope})`).all(params) as Row[]).filter((h) => ids.has(String(h.play_id))).map((h) => ({ playId: String(h.play_id), hour: Number(h.hour), heardMs: Number(h.heard_ms), listenerMs: 0, togetherMs: Number(h.together_ms) }));
  const guilds = conn
    .prepare("SELECT DISTINCT guild_id FROM personal_plays WHERE user_id = ? AND recorded_from >= ?")
    .pluck()
    .all(q.userId, q.deletedAt ?? 0) as string[];
  return { plays, hours, guilds };
}

/** 조회 하나 */
function run(job: StatsJob): StatsReply {
  const conn = new Database(job.file, { readonly: true, fileMustExist: true });
  try {
    const q = job.query;
    // 행을 다 읽을 때까지 한 읽기 트랜잭션으로 본다(그사이 봇이 쓴 것이 반쯤 섞이지 않게)
    const rows = conn.transaction(() => {
      const found = q.kind === "guild" ? guildRows(conn, q) : userRows(conn, q);
      return { ...found, items: itemsOf(conn, [...new Set(found.plays.map((p) => p.itemKey))]) };
    })();
    const stats = aggregate({ plays: rows.plays, hours: rows.hours, items: rows.items, from: q.from, clock: clockOf(q.timeZone), personal: q.kind === "user" });
    return { stats, guilds: rows.guilds };
  } finally {
    conn.close();
  }
}

type Message = { id: number; job: StatsJob } | { close: true };

parentPort?.on("message", (message: Message) => {
  if ("close" in message) {
    parentPort?.close();
    return;
  }
  try {
    parentPort?.postMessage({ id: message.id, reply: run(message.job) });
  } catch (error) {
    parentPort?.postMessage({ id: message.id, error: messageOf(error) });
  }
});
