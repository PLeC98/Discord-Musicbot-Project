// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 청취 기록의 읽기, 쓰기(listening.db). 쓰기는 기록기(player/listening-recorder)가 모아 한 트랜잭션으로 한다.
// 재생과 재생 시간의 값은 누적값이라 같은 행을 다시 써도 결과가 같다.

import { listeningDb } from "./listening-db.ts";
import { mayKeep } from "./listening-guilds.ts";
import { writePersonal, type PersonalRecord, type PersonalHourRecord } from "./listening-personal.ts";
import { HISTORY_MATCH, NO_FILTER, type HistoryCursor, type HistoryFilter } from "./history-filter.ts";
import { withShown, type EndKind, type PlayKind, type RequestMeta } from "../rules/listening.ts";

/** 위치 구간 [시작, 끝](영상 안의 밀리초) */
type Span = [number, number];

/** 인터넷 라디오의 곡 구간 하나. title: 방송이 보낸 제목, raw: UTF-8이 아니면 원본 바이트(base64), at: 처음 들은 때, heardMs: 청취 시간 */
type Segment = { title: string; raw?: string; at: number; heardMs: number };

/** extra 열. skipped: SponsorBlock으로 건너뛴 구간, heard: 소리를 낸 위치 구간, request: 곡을 넣을 때 출처가 준 요청 메타데이터(player/track의 requestMeta), segments: 라디오의 곡 구간(들은 순서) */
type PlayExtra = { skipped?: Span[]; heard?: Span[]; request?: RequestMeta; segments?: Segment[] };

/** 곡 구간의 제목과 그 제목이 나온 재생 항목. target: 곡 정보의 대상(seg:), source: radio, chapter */
type TitleRecord = { target: string; text: string; source: "radio" | "chapter" | "album"; itemKey: string; seenAt: number };

type Listeners = { start: number; end: number; over30s: number; max: number; joins: number; leaves: number; undetermined: number };

type PlayRecord = {
  id: string;
  guildId: string;
  itemKey: string;
  requestKey: string | null;
  kind: PlayKind;
  startedAt: number;
  /** 닫히지 않았으면 null */
  endedAt: number | null;
  /** 이 서버의 기록이 이 재생을 쓰기 시작한 때 */
  recordedFrom: number;
  playedMs: number;
  /** playedMs 중 한 명 이상 듣고 있던 시간 */
  heardMs: number;
  audioLengthMs: number | null;
  displayLengthMs: number | null;
  displayLengthSource: string | null;
  endPositionMs: number | null;
  /** unknown: 봇이 꺼져 끝을 모른 채 다음 기동 때 닫았다 */
  endReason: EndKind | "unknown" | null;
  addedVia: string | null;
  autoplayGenre: string | null;
  autoplaySource: string | null;
  loopMode: string | null;
  replayed: boolean;
  listeners: Listeners;
  extra: PlayExtra;
};

/** 재생 시간 한 행: 재생 하나의 UTC 정시 hour부터 한 시간, 음성 채널 하나에서 */
type HourRecord = {
  playId: string;
  /** 그 시간이 시작하는 UTC 밀리초 */
  hour: number;
  channelId: string;
  guildId: string;
  channelPublic: boolean;
  playedMs: number;
  heardMs: number;
  listenerMs: number;
  togetherMs: number;
};

/** 재생 항목. seenAt: 이 재생의 시작(처음, 마지막으로 재생한 때를 맞춘다) */
type ItemRecord = {
  key: string;
  platform: string;
  title: string | null;
  uploader: string | null;
  uploaderId: string | null;
  thumbnail: string | null;
  lengthMs: number | null;
  kind: PlayKind;
  seenAt: number;
};

/** 한 번에 쓸 것. personal, personalHours: 개인 기록(store/listening-personal) */
type Batch = { plays?: PlayRecord[]; hours?: HourRecord[]; items?: ItemRecord[]; personal?: PersonalRecord[]; personalHours?: PersonalHourRecord[]; titles?: TitleRecord[] };

// 열기 전에 호출하면 예외를 던진다
const conn = () => listeningDb.get();

const playParams = (p: PlayRecord) => ({
  id: p.id,
  guild_id: p.guildId,
  item_key: p.itemKey,
  request_key: p.requestKey,
  kind: p.kind,
  started_at: p.startedAt,
  ended_at: p.endedAt,
  recorded_from: p.recordedFrom,
  played_ms: Math.round(p.playedMs),
  heard_ms: Math.round(p.heardMs),
  audio_length_ms: p.audioLengthMs,
  display_length_ms: p.displayLengthMs,
  display_length_source: p.displayLengthSource,
  end_position_ms: p.endPositionMs === null ? null : Math.round(p.endPositionMs),
  end_reason: p.endReason,
  added_via: p.addedVia,
  autoplay_genre: p.autoplayGenre,
  autoplay_source: p.autoplaySource,
  loop_mode: p.loopMode,
  replayed: p.replayed ? 1 : 0,
  listeners_start: p.listeners.start,
  listeners_end: p.listeners.end,
  listeners_30s: p.listeners.over30s,
  listeners_max: p.listeners.max,
  joins: p.listeners.joins,
  leaves: p.listeners.leaves,
  undetermined: p.listeners.undetermined,
  extra: p.extra.skipped?.length || p.extra.heard?.length || p.extra.request || p.extra.segments?.length ? JSON.stringify(p.extra) : null,
});

const PLAY_COLUMNS = Object.keys(playParams(blankPlay()));

// 열 이름만 얻으려고 만드는 빈 재생
function blankPlay(): PlayRecord {
  const listeners = { start: 0, end: 0, over30s: 0, max: 0, joins: 0, leaves: 0, undetermined: 0 };
  return { id: "", guildId: "", itemKey: "", requestKey: null, kind: "track", startedAt: 0, endedAt: null, recordedFrom: 0, playedMs: 0, heardMs: 0, audioLengthMs: null, displayLengthMs: null, displayLengthSource: null, endPositionMs: null, endReason: null, addedVia: null, autoplayGenre: null, autoplaySource: null, loopMode: null, replayed: false, listeners, extra: {} };
}
// 처음 쓴 뒤 바뀌지 않는 열(재생을 연 서버, 항목, 시작)
const FIXED = new Set(["id", "guild_id", "item_key", "started_at"]);

const UPSERT_PLAY = `INSERT INTO plays (${PLAY_COLUMNS.join(", ")}) VALUES (${PLAY_COLUMNS.map((c) => "@" + c).join(", ")})
  ON CONFLICT(id) DO UPDATE SET ${PLAY_COLUMNS.filter((c) => !FIXED.has(c))
    .map((c) => `${c} = excluded.${c}`)
    .join(", ")}`;

const UPSERT_HOUR = `INSERT INTO play_hours (play_id, hour, channel_id, guild_id, channel_public, played_ms, heard_ms, listener_ms, together_ms)
  VALUES (@play_id, @hour, @channel_id, @guild_id, @channel_public, @played_ms, @heard_ms, @listener_ms, @together_ms)
  ON CONFLICT(play_id, hour, channel_id) DO UPDATE SET played_ms = excluded.played_ms, heard_ms = excluded.heard_ms,
    listener_ms = excluded.listener_ms, together_ms = excluded.together_ms`;

// 이름, 썸네일 같은 표시 값은 새로 받은 것이 있으면 바꾸고, 음원 메타데이터(raw)는 여기서 건드리지 않는다
const UPSERT_ITEM = `INSERT INTO items (key, platform, title, uploader, uploader_id, thumbnail, length_ms, kind, first_seen, last_seen)
  VALUES (@key, @platform, @title, @uploader, @uploader_id, @thumbnail, @length_ms, @kind, @seen, @seen)
  ON CONFLICT(key) DO UPDATE SET title = COALESCE(excluded.title, items.title), uploader = COALESCE(excluded.uploader, items.uploader),
    uploader_id = COALESCE(excluded.uploader_id, items.uploader_id), thumbnail = COALESCE(excluded.thumbnail, items.thumbnail),
    length_ms = COALESCE(excluded.length_ms, items.length_ms), first_seen = MIN(items.first_seen, excluded.first_seen),
    last_seen = MAX(items.last_seen, excluded.last_seen)`;

const UPSERT_TITLE = `INSERT INTO segment_titles (target, text, source, first_seen, last_seen) VALUES (@target, @text, @source, @seen, @seen)
  ON CONFLICT(target) DO UPDATE SET first_seen = MIN(segment_titles.first_seen, excluded.first_seen), last_seen = MAX(segment_titles.last_seen, excluded.last_seen),
    source = CASE WHEN excluded.source = 'radio' THEN 'radio' ELSE segment_titles.source END`;
const LINK_TITLE = "INSERT OR IGNORE INTO segment_items (target, item_key) VALUES (?, ?)";

type ItemsListener = (keys: string[]) => void;
const itemsListeners = new Set<ItemsListener>();

/** 재생 항목이나 곡 구간의 제목이 새로 쓰이거나 음원 메타데이터를 받은 뒤 호출할 리스너를 붙인다(곡 정보 판정). 리스너의 오류는 쓰기에 번지지 않는다. 떼는 함수를 돌려준다 */
function onItemsChanged(fn: ItemsListener): () => void {
  itemsListeners.add(fn);
  return () => itemsListeners.delete(fn);
}

function announceItems(keys: string[]) {
  if (!keys.length) return;
  for (const fn of itemsListeners) {
    try {
      fn(keys);
    } catch {
      // 판정은 다음 기동의 훑기가 다시 한다
    }
  }
}

/**
 * 모은 행을 한 트랜잭션으로 쓴다. 항목, 재생, 재생 시간 차례(재생 시간은 재생을 가리킨다). 잠겨 있거나 실패하면 예외를 던지고 아무것도 쓰지 않는다.
 * 서버 기록이 꺼졌거나 삭제 시각보다 앞서 기록을 시작한 재생은 쓰지 않고 버린다(끄기와 엇갈려 늦게 온 쓰기). 개인 기록도 해당 사용자의 설정으로 같이 필터링한다
 */
function write({ plays: all = [], hours: allHours = [], items = [], personal = [], personalHours = [], titles = [] }: Batch) {
  const plays = all.filter((p) => mayKeep(p.guildId, p.recordedFrom));
  const kept = new Set(plays.map((p) => p.id));
  const hours = allHours.filter((h) => kept.has(h.playId));
  const db = conn();
  const item = db.prepare(UPSERT_ITEM);
  const play = db.prepare(UPSERT_PLAY);
  const hour = db.prepare(UPSERT_HOUR);
  const title = db.prepare(UPSERT_TITLE);
  const link = db.prepare(LINK_TITLE);
  db.transaction(() => {
    for (const i of items) item.run({ key: i.key, platform: i.platform, title: i.title, uploader: i.uploader, uploader_id: i.uploaderId, thumbnail: i.thumbnail, length_ms: i.lengthMs, kind: i.kind, seen: i.seenAt });
    for (const p of plays) play.run(playParams(p));
    for (const h of hours)
      hour.run({
        play_id: h.playId,
        hour: h.hour,
        channel_id: h.channelId,
        guild_id: h.guildId,
        channel_public: h.channelPublic ? 1 : 0,
        played_ms: Math.round(h.playedMs),
        heard_ms: Math.round(h.heardMs),
        listener_ms: Math.round(h.listenerMs),
        together_ms: Math.round(h.togetherMs),
      });
    writePersonal(personal, personalHours);
    for (const t of titles) {
      title.run({ target: t.target, text: t.text, source: t.source, seen: t.seenAt });
      link.run(t.target, t.itemKey);
    }
  })();
  announceItems([...new Set([...items.map((i) => i.key), ...titles.map((t) => t.target)])]);
}

// 음원 메타데이터를 받았을 때의 항목 행. 없으면 만들되(재생한 적이 없으니 처음, 마지막 재생 시각은 받은 때) 있으면 표시 값의 빈 열만 채운다
const INSERT_META_ITEM = `INSERT INTO items (key, platform, title, uploader, uploader_id, thumbnail, length_ms, kind, first_seen, last_seen)
  VALUES (@key, @platform, @title, @uploader, @uploader_id, @thumbnail, @length_ms, @kind, @seen, @seen)
  ON CONFLICT(key) DO UPDATE SET title = COALESCE(items.title, excluded.title), uploader = COALESCE(items.uploader, excluded.uploader),
    uploader_id = COALESCE(items.uploader_id, excluded.uploader_id), thumbnail = COALESCE(items.thumbnail, excluded.thumbnail),
    length_ms = COALESCE(items.length_ms, excluded.length_ms)`;

const blank = (v: unknown) => v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0);

/** 이미 받은 음원 메타데이터에 새로 받은 것의 빈 필드만 채운다(한 단계 아래 객체까지). 형식 버전(v)이 다르면 새것으로 바꾼다 */
function fillBlank(old: Record<string, unknown>, next: Record<string, unknown>): Record<string, unknown> {
  if (old.v !== next.v) return next;
  const out: Record<string, unknown> = { ...old };
  for (const [key, value] of Object.entries(next)) {
    const had = out[key];
    if (had && value && typeof had === "object" && typeof value === "object" && !Array.isArray(had) && !Array.isArray(value)) out[key] = fillBlank({ v: 0, ...(had as object) }, { v: 0, ...(value as object) });
    else if (blank(had)) out[key] = value;
  }
  if (out.v === 0) delete out.v;
  return out;
}

/** 음원 메타데이터를 그 항목에 쓴다(한 트랜잭션). 항목이 없으면 만들고, 이미 있으면 빈 필드만 채운다. 처음 받은 곳(source)과 때를 남긴다 */
function putAudioMeta(item: ItemRecord, raw: Record<string, unknown>, source: string, at: number) {
  const db = conn();
  db.transaction(() => {
    db.prepare(INSERT_META_ITEM).run({ key: item.key, platform: item.platform, title: item.title, uploader: item.uploader, uploader_id: item.uploaderId, thumbnail: item.thumbnail, length_ms: item.lengthMs, kind: item.kind, seen: at });
    const old = db.prepare("SELECT raw FROM items WHERE key = ?").pluck().get(item.key) as string | null | undefined;
    let merged = raw;
    if (old) {
      try {
        merged = fillBlank(JSON.parse(old) as Record<string, unknown>, raw);
      } catch {
        // 못 읽는 옛 음원 메타데이터는 새것으로 바꾼다
      }
    }
    db.prepare("UPDATE items SET raw = ?, raw_source = COALESCE(raw_source, ?), raw_at = COALESCE(raw_at, ?) WHERE key = ?").run(JSON.stringify(merged), source, at, item.key);
  })();
  announceItems([item.key]);
}

/** 그 항목의 음원 메타데이터. 없으면 null */
function audioMetaOf(key: string): Record<string, unknown> | null {
  const text = conn().prepare("SELECT raw FROM items WHERE key = ?").pluck().get(key) as string | null | undefined;
  if (!text) return null;
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
}

type PlayRow = Record<string, unknown>;

function playOf(r: PlayRow): PlayRecord {
  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
  let extra: PlayExtra = {};
  if (typeof r.extra === "string") {
    try {
      extra = JSON.parse(r.extra) as PlayExtra;
    } catch {
      // 못 읽는 extra는 비운다(구간은 믹스 계산에만 쓴다)
      extra = {};
    }
  }
  return {
    id: String(r.id),
    guildId: String(r.guild_id),
    itemKey: String(r.item_key),
    requestKey: str(r.request_key),
    kind: String(r.kind) as PlayKind,
    startedAt: Number(r.started_at),
    endedAt: num(r.ended_at),
    recordedFrom: Number(r.recorded_from),
    playedMs: Number(r.played_ms),
    heardMs: Number(r.heard_ms),
    audioLengthMs: num(r.audio_length_ms),
    displayLengthMs: num(r.display_length_ms),
    displayLengthSource: str(r.display_length_source),
    endPositionMs: num(r.end_position_ms),
    endReason: str(r.end_reason) as PlayRecord["endReason"],
    addedVia: str(r.added_via),
    autoplayGenre: str(r.autoplay_genre),
    autoplaySource: str(r.autoplay_source),
    loopMode: str(r.loop_mode),
    replayed: Number(r.replayed) === 1,
    listeners: {
      start: Number(r.listeners_start),
      end: Number(r.listeners_end),
      over30s: Number(r.listeners_30s),
      max: Number(r.listeners_max),
      joins: Number(r.joins),
      leaves: Number(r.leaves),
      undetermined: Number(r.undetermined),
    },
    extra,
  };
}

/** 재생 하나. 없으면 null(이어 재생할 때 세션이 가리키던 재생을 다시 연다) */
function play(id: string): PlayRecord | null {
  const r = conn().prepare("SELECT * FROM plays WHERE id = ?").get(id) as PlayRow | undefined;
  return r ? playOf(r) : null;
}

function hoursOf(playId: string): HourRecord[] {
  const rows = conn().prepare("SELECT * FROM play_hours WHERE play_id = ? ORDER BY hour, channel_id").all(playId) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    playId: String(r.play_id),
    hour: Number(r.hour),
    channelId: String(r.channel_id),
    guildId: String(r.guild_id),
    channelPublic: Number(r.channel_public) === 1,
    playedMs: Number(r.played_ms),
    heardMs: Number(r.heard_ms),
    listenerMs: Number(r.listener_ms),
    togetherMs: Number(r.together_ms),
  }));
}

/** 닫히지 않은 재생 전부(봇이 죽어 열린 채 남은 것) */
function openPlays(): PlayRecord[] {
  return (conn().prepare("SELECT * FROM plays WHERE ended_at IS NULL").all() as PlayRow[]).map(playOf);
}

/** 열린 재생을 마지막으로 쓴 값 그대로 닫는다. at: 닫은 때로 적을 시각 */
function closeOpen(ids: string[], at: number) {
  const db = conn();
  const close = db.prepare("UPDATE plays SET ended_at = MAX(started_at, ?), end_reason = COALESCE(end_reason, 'unknown') WHERE id = ? AND ended_at IS NULL");
  db.transaction(() => {
    for (const id of ids) close.run(at, id);
  })();
}

/** 최근 재생 기록의 한 줄. channels: 그 재생이 소리를 낸 음성 채널과 기록 당시 모두에게 공개였는지 */
type RecentPlay = PlayRecord & {
  title: string | null;
  uploader: string | null;
  thumbnail: string | null;
  platform: string | null;
  channels: Array<{ id: string; public: boolean }>;
};

/** 그 서버의 최근 재생(최근에 시작한 것부터, 같으면 재생 id 역순). before: 이 자리 뒤의 것만(더 보기), filter: 찾기 조건 */
function recent(guildId: string, { limit = 50, before = null, filter = NO_FILTER }: { limit?: number; before?: HistoryCursor | null; filter?: HistoryFilter } = {}): RecentPlay[] {
  const db = conn();
  const rows = db
    .prepare(
      `SELECT p.*, i.title AS i_title, i.uploader AS i_uploader, i.thumbnail AS i_thumbnail, i.platform AS i_platform
       FROM plays p LEFT JOIN items i ON i.key = p.item_key
       WHERE p.guild_id = @guildId AND (@at IS NULL OR p.started_at < @at OR (p.started_at = @at AND p.id < @id)) AND ${HISTORY_MATCH}
       ORDER BY p.started_at DESC, p.id DESC LIMIT @limit`,
    )
    .all({ guildId, at: before?.at ?? null, id: before?.id ?? null, limit, ...filter }) as Array<PlayRow & { i_title: string | null; i_uploader: string | null; i_thumbnail: string | null; i_platform: string | null }>;
  const channels = db.prepare("SELECT DISTINCT channel_id, channel_public FROM play_hours WHERE play_id = ?");
  return rows.map((r) => ({
    ...withShown(playOf(r), { title: r.i_title, uploader: r.i_uploader, thumbnail: r.i_thumbnail }),
    platform: r.i_platform,
    channels: (channels.all(r.id) as Array<{ channel_id: string; channel_public: number }>).map((c) => ({ id: c.channel_id, public: c.channel_public === 1 })),
  }));
}

/** 그 서버의 재생 중 ids에 든 것(지울 재생을 확인한다). 없는 id는 빠진다 */
function playsByIds(guildId: string, ids: readonly string[]): Array<{ id: string; itemKey: string; startedAt: number; endedAt: number | null; recordedFrom: number; channels: Array<{ id: string; public: boolean }> }> {
  const db = conn();
  const one = db.prepare("SELECT id, item_key, started_at, ended_at, recorded_from FROM plays WHERE id = ? AND guild_id = ?");
  const channels = db.prepare("SELECT DISTINCT channel_id, channel_public FROM play_hours WHERE play_id = ?");
  return ids.flatMap((id) => {
    const r = one.get(id, guildId) as { id: string; item_key: string; started_at: number; ended_at: number | null; recorded_from: number } | undefined;
    if (!r) return [];
    return [{ id: r.id, itemKey: r.item_key, startedAt: r.started_at, endedAt: r.ended_at, recordedFrom: r.recorded_from, channels: (channels.all(r.id) as Array<{ channel_id: string; channel_public: number }>).map((c) => ({ id: c.channel_id, public: c.channel_public === 1 })) }];
  });
}

/** 그 서버의 끝난 재생을 지운다(시간 행은 함께 지워진다). 열린 재생은 기록기가 다시 쓰므로 지우지 않는다. 지운 재생 수 */
function deletePlays(guildId: string, ids: readonly string[]): number {
  const db = conn();
  const drop = db.prepare("DELETE FROM plays WHERE id = ? AND guild_id = ? AND ended_at IS NOT NULL");
  const note = db.prepare("INSERT INTO snapshot_erasures (scope, owner, play_id, at) VALUES ('guild', ?, ?, ?)");
  const at = Date.now();
  return db.transaction(() =>
    ids.reduce((n, id) => {
      const gone = drop.run(id, guildId).changes;
      if (gone) note.run(guildId, id, at);
      return n + gone;
    }, 0),
  )();
}

type DeletedListener = () => void;
const deletedListeners = new Set<DeletedListener>();

/** 사람이 청취 기록을 지운 뒤 호출할 리스너를 붙인다(계산해 둔 리캡을 버린다). 리스너의 오류는 지우기에 번지지 않는다. 떼는 함수를 돌려준다 */
function onHistoryDeleted(fn: DeletedListener): () => void {
  deletedListeners.add(fn);
  return () => deletedListeners.delete(fn);
}

/** 청취 기록을 지웠다고 알린다 */
function historyDeleted() {
  for (const fn of deletedListeners) {
    try {
      fn();
    } catch {
      // 계산해 둔 리캡은 시간이 지나면 저절로 버려진다
    }
  }
}

/** 재생 항목의 제목, 올린 사람, 썸네일. 없으면 null */
function itemBriefOf(key: string): { title: string | null; uploader: string | null; thumbnail: string | null } | null {
  const row = conn().prepare("SELECT title, uploader, thumbnail FROM items WHERE key = ?").get(key) as { title: string | null; uploader: string | null; thumbnail: string | null } | undefined;
  return row ?? null;
}

export { write, putAudioMeta, itemBriefOf, audioMetaOf, fillBlank, play, hoursOf, openPlays, closeOpen, recent, playsByIds, deletePlays, onItemsChanged, onHistoryDeleted, historyDeleted };
export type { PlayKind, PlayRecord, HourRecord, ItemRecord, Batch, Span, PlayExtra, Listeners, RecentPlay, Segment, TitleRecord };
