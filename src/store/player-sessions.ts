// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 플레이어 세션 저장소. 서버당 세션 한 행 + 현재곡, 대기열, 기록 트랙 행.
// DB는 재시작 복원용 사본이다. 재생 중의 원본은 메모리 배열이고, 슬롯 안의 행 순서는 그 배열 순서와 같다.
// 그래서 i번째 곡은 seq를 들고 다니지 않고 `ORDER BY seq LIMIT 1 OFFSET i`로 찾는다.

import { HISTORY_MAX } from "../rules/history.ts";
import { stateDb } from "./state-db.ts";
import type { Db } from "./sqlite.ts";
import { SessionTrackRow, checked } from "./rows.ts";
import type { SessionTrackRow as TrackRow } from "./rows.ts";
import { isAudioFoundBy } from "../rules/audio-found-by.ts";
import { L } from "../infra/log/text.ts";
import type { RequestMeta } from "../rules/listening.ts";
import type { Loop } from "../rules/loop-cycle.ts";

// 끼워넣을 때 양옆의 중간값을 쓰므로 간격이 클수록 재번호 없이 오래 버틴다
const GAP = 1_000_000_000;
// better-sqlite3는 정수를 JS Number로 준다. 2^53을 넘으면 정밀도가 깨지므로 그 전에 재번호한다
const SEQ_LIMIT = Number.MAX_SAFE_INTEGER - GAP;

const TRACK_COLUMNS = ["track_id", "page_url", "request_key", "audio_url", "title", "artist", "album", "duration_sec", "thumbnail", "platform", "is_live", "requester_id", "entry", "audio_found_by"] as const;

type Slot = "current" | "queue" | "history";

/** 저장할 곡(여기서 읽는 필드만 적는다). 대기열의 곡에 되읽은 곡의 필드(requesterId)가 섞여 온다 */
type TrackIn = {
  id?: string | null;
  pageUrl?: string | null;
  requestKey?: string | null;
  audioUrl?: string | null;
  title?: string | null;
  artist?: string | null;
  album?: string | null;
  duration?: unknown;
  thumbnail?: string | null;
  platform?: string | null;
  isLive?: boolean | null;
  requestedBy?: { id?: string | null } | null;
  requesterId?: string | null;
  audioFoundBy?: string | null;
  /** 청취 기록이 남기는 것(session_track_marks) */
  addedVia?: string | null;
  autoplay?: boolean;
  autoplayGenre?: string | null;
  pickedFrom?: string | null;
  requestMeta?: Record<string, unknown> | null;
  /** 대기열 항목 번호(열거되지 않는 필드라 펼쳐 넘기면 빠진다. 곡 객체를 그대로 넘긴다) */
  readonly entry?: number;
};

/** player_sessions 한 행 */
type SessionRow = {
  guild_id: string;
  voice_channel_id: string | null;
  text_channel_id: string | null;
  volume: number;
  loop_mode: Loop;
  autoplay: string | null;
  user_paused: number;
  position_ms: number;
  auto_resume: number;
};

/** 세션 한 벌(트랙 말고). 저장할 때는 빠진 필드를 기본값으로 */
type SessionState = {
  voiceChannelId?: string | null;
  textChannelId?: string | null;
  volume?: number;
  loopMode?: Loop;
  autoplay?: string | null;
  userPaused?: boolean;
  positionMs?: number;
  /** 명령 없이 붙는 길(기동 복원, 24/7 자리 지킴이)도 이어 틀어도 되는가. false면 /join으로만 이어 듣는다. 저장할 때 빠지면 true */
  autoResume?: boolean;
  /** 지금 곡의 청취 기록 재생 id(session_listening) */
  playId?: string | null;
};

/** 곡마다 청취 기록이 남기는 것. 항목 번호로 곡 행에 붙인다 */
type Marks = { addedVia?: "link" | "search" | "playlist"; autoplay?: boolean; autoplayGenre?: string; pickedFrom?: string; requestMeta?: RequestMeta };
type MarkRow = { entry: number; added_via: string | null; autoplay: number; autoplay_genre: string | null; picked_from: string | null };
const ADDED_VIA = new Set(["link", "search", "playlist"]);

function withRequestMeta(marks: Map<number, Marks>, entry: number, json: string) {
  try {
    marks.set(entry, { ...marks.get(entry), requestMeta: JSON.parse(json) as RequestMeta });
  } catch {
    // 못 읽는 요청 메타데이터는 버린다(청취 기록에만 쓰는 값이다)
  }
}

function marksOf(row: MarkRow): Marks {
  const marks: Marks = {};
  if (row.added_via && ADDED_VIA.has(row.added_via)) marks.addedVia = row.added_via as Marks["addedVia"];
  if (row.autoplay) marks.autoplay = true;
  if (row.autoplay_genre) marks.autoplayGenre = row.autoplay_genre;
  if (row.picked_from) marks.pickedFrom = row.picked_from;
  return marks;
}

// 되읽은 트랙 행. 형식을 검사하기 전이라 열의 타입은 모른다(슬롯은 표의 CHECK가 지킨다)
type RawTrackRow = { guild_id: string; slot: Slot; seq: number; [column: string]: unknown };
type TrackParams = ReturnType<typeof toRow>;

const orNull = <T>(value: T | null | undefined) => value || null;

function toRow(track: TrackIn) {
  return {
    track_id: orNull(track.id),
    page_url: orNull(track.pageUrl),
    request_key: orNull(track.requestKey),
    audio_url: orNull(track.audioUrl),
    title: orNull(track.title),
    artist: orNull(track.artist),
    album: orNull(track.album),
    // 곡 모델에서 길이 0은 모름이다. 0보다 큰 유한한 수만 적는다
    duration_sec: typeof track.duration === "number" && Number.isFinite(track.duration) && track.duration > 0 ? track.duration : null,
    thumbnail: orNull(track.thumbnail),
    platform: orNull(track.platform),
    is_live: track.isLive ? 1 : 0,
    requester_id: track.requestedBy?.id || orNull(track.requesterId),
    entry: Number.isInteger(track.entry) && (track.entry as number) > 0 ? (track.entry as number) : null,
    audio_found_by: orNull(track.audioFoundBy),
  };
}

function fromRow(row: TrackRow) {
  return {
    id: row.track_id,
    title: row.title,
    pageUrl: row.page_url,
    requestKey: row.request_key,
    audioUrl: row.audio_url ?? undefined,
    audioFoundBy: isAudioFoundBy(row.audio_found_by) ? row.audio_found_by : undefined,
    duration: row.duration_sec,
    thumbnail: row.thumbnail,
    artist: row.artist,
    album: row.album,
    platform: row.platform,
    isLive: Boolean(row.is_live),
    requesterId: row.requester_id,
    entry: row.entry,
  };
}

function sessionFromRow(row: SessionRow, playId: string | null = null) {
  return {
    playId,
    voiceChannelId: row.voice_channel_id,
    textChannelId: row.text_channel_id,
    volume: row.volume,
    loopMode: row.loop_mode,
    autoplay: row.autoplay,
    userPaused: Boolean(row.user_paused),
    positionMs: row.position_ms,
    autoResume: row.auto_resume !== 0,
  };
}

function queries(conn: Db) {
  const cols = TRACK_COLUMNS.join(", ");
  const params = TRACK_COLUMNS.map((c) => `@${c}`).join(", ");
  return {
    ensure: conn.prepare<[string]>("INSERT OR IGNORE INTO player_sessions (guild_id) VALUES (?)"),
    upsert: conn.prepare<SessionRow>(`
        INSERT INTO player_sessions (guild_id, voice_channel_id, text_channel_id, volume, loop_mode, autoplay,
                                     user_paused, position_ms, auto_resume)
        VALUES (@guild_id, @voice_channel_id, @text_channel_id, @volume, @loop_mode, @autoplay,
                @user_paused, @position_ms, @auto_resume)
        ON CONFLICT(guild_id) DO UPDATE SET
          voice_channel_id = excluded.voice_channel_id, text_channel_id = excluded.text_channel_id,
          volume = excluded.volume, loop_mode = excluded.loop_mode, autoplay = excluded.autoplay,
          user_paused = excluded.user_paused, position_ms = excluded.position_ms, auto_resume = excluded.auto_resume`),
    autoResume: conn.prepare<[string]>("UPDATE player_sessions SET auto_resume = 1 WHERE guild_id = ?"),
    position: conn.prepare<[number, string]>("UPDATE player_sessions SET position_ms = ? WHERE guild_id = ?"),
    deleteSession: conn.prepare<[string]>("DELETE FROM player_sessions WHERE guild_id = ?"),
    deleteGuildTracks: conn.prepare<[string]>("DELETE FROM session_tracks WHERE guild_id = ?"),
    insert: conn.prepare<TrackParams & { guild_id: string; slot: Slot; seq: number }>(`INSERT INTO session_tracks (guild_id, slot, seq, ${cols}) VALUES (@guild_id, @slot, @seq, ${params})`),
    minSeq: conn.prepare<[string, Slot], { v: number | null }>("SELECT MIN(seq) AS v FROM session_tracks WHERE guild_id = ? AND slot = ?"),
    maxSeq: conn.prepare<[string, Slot], { v: number | null }>("SELECT MAX(seq) AS v FROM session_tracks WHERE guild_id = ? AND slot = ?"),
    count: conn.prepare<[string, Slot], { n: number }>("SELECT COUNT(*) AS n FROM session_tracks WHERE guild_id = ? AND slot = ?"),
    rowidAt: conn.prepare<[string, Slot, number], { rowid: number }>("SELECT rowid FROM session_tracks WHERE guild_id = ? AND slot = ? ORDER BY seq LIMIT 1 OFFSET ?"),
    lastRowid: conn.prepare<[string, Slot], { rowid: number }>("SELECT rowid FROM session_tracks WHERE guild_id = ? AND slot = ? ORDER BY seq DESC LIMIT 1"),
    deleteRow: conn.prepare<[number]>("DELETE FROM session_tracks WHERE rowid = ?"),
    deleteAt: conn.prepare<[string, Slot, number]>("DELETE FROM session_tracks WHERE guild_id = ? AND slot = ? AND seq = ?"),
    deleteSlot: conn.prepare<[string, Slot]>("DELETE FROM session_tracks WHERE guild_id = ? AND slot = ?"),
    toCurrent: conn.prepare<[number]>("UPDATE session_tracks SET slot = 'current', seq = 0 WHERE rowid = ?"),
    setSeq: conn.prepare<[number, number]>("UPDATE session_tracks SET seq = ? WHERE rowid = ?"),
    seqs: conn.prepare<[string, Slot], { rowid: number; seq: number }>("SELECT rowid, seq FROM session_tracks WHERE guild_id = ? AND slot = ? ORDER BY seq"),
    slotRows: conn.prepare<[string, Slot], RawTrackRow>("SELECT * FROM session_tracks WHERE guild_id = ? AND slot = ? ORDER BY seq"),
    oneSession: conn.prepare<[string], SessionRow>("SELECT * FROM player_sessions WHERE guild_id = ?"),
    allSessions: conn.prepare<[], SessionRow>("SELECT * FROM player_sessions"),
    guildTracks: conn.prepare<[string], RawTrackRow>("SELECT * FROM session_tracks WHERE guild_id = ? ORDER BY slot, seq"),
    allTracks: conn.prepare<[], RawTrackRow>("SELECT * FROM session_tracks ORDER BY guild_id, slot, seq"),
    putPlayId: conn.prepare<[string, string]>("INSERT INTO session_listening (guild_id, play_id) VALUES (?, ?) ON CONFLICT(guild_id) DO UPDATE SET play_id = excluded.play_id"),
    dropPlayId: conn.prepare<[string]>("DELETE FROM session_listening WHERE guild_id = ?"),
    playIdOf: conn.prepare<[string], { play_id: string }>("SELECT play_id FROM session_listening WHERE guild_id = ?"),
    allPlayIds: conn.prepare<[], { guild_id: string; play_id: string }>("SELECT guild_id, play_id FROM session_listening"),
    putMarks: conn.prepare<{ guild_id: string; entry: number; added_via: string | null; autoplay: number; autoplay_genre: string | null; picked_from: string | null }>("INSERT OR REPLACE INTO session_track_marks (guild_id, entry, added_via, autoplay, autoplay_genre, picked_from) VALUES (@guild_id, @entry, @added_via, @autoplay, @autoplay_genre, @picked_from)"),
    guildMarks: conn.prepare<[string], MarkRow>("SELECT entry, added_via, autoplay, autoplay_genre, picked_from FROM session_track_marks WHERE guild_id = ?"),
    allMarks: conn.prepare<[], MarkRow & { guild_id: string }>("SELECT guild_id, entry, added_via, autoplay, autoplay_genre, picked_from FROM session_track_marks"),
    dropMarks: conn.prepare<[string]>("DELETE FROM session_track_marks WHERE guild_id = ?"),
    putFacts: conn.prepare<[string, number, string]>("INSERT OR REPLACE INTO session_track_facts (guild_id, entry, facts) VALUES (?, ?, ?)"),
    guildFacts: conn.prepare<[string], { entry: number; facts: string }>("SELECT entry, facts FROM session_track_facts WHERE guild_id = ?"),
    allFacts: conn.prepare<[], { guild_id: string; entry: number; facts: string }>("SELECT guild_id, entry, facts FROM session_track_facts"),
    dropFacts: conn.prepare<[string]>("DELETE FROM session_track_facts WHERE guild_id = ?"),
    pruneFacts: conn.prepare<[string, string]>("DELETE FROM session_track_facts WHERE guild_id = ? AND entry NOT IN (SELECT entry FROM session_tracks WHERE guild_id = ? AND entry IS NOT NULL)"),
    pruneMarks: conn.prepare<[string, string]>("DELETE FROM session_track_marks WHERE guild_id = ? AND entry NOT IN (SELECT entry FROM session_tracks WHERE guild_id = ? AND entry IS NOT NULL)"),
    liveRefs: conn.prepare<[], { audio_url: string }>("SELECT audio_url FROM session_tracks WHERE slot IN ('current', 'queue') AND audio_url IS NOT NULL"),
    frontRefs: conn.prepare<[number], { audio_url: string }>("SELECT audio_url FROM (SELECT audio_url, slot, ROW_NUMBER() OVER (PARTITION BY guild_id, slot ORDER BY seq) AS n FROM session_tracks WHERE slot IN ('current', 'queue')) WHERE audio_url IS NOT NULL AND (slot = 'current' OR n <= ?)"),
  };
}

class PlayerSessionStore {
  db: Db;
  q: ReturnType<typeof queries>;

  constructor(conn: Db) {
    this.db = conn;
    this.q = queries(conn);
  }

  _tx<T>(fn: () => T): T {
    return this.db.transaction(fn)();
  }

  _ensure(guildId: string) {
    this.q.ensure.run(guildId);
  }

  _insert(guildId: string, slot: Slot, seq: number, track: TrackIn) {
    const row = toRow(track);
    this.q.insert.run({ guild_id: guildId, slot, seq, ...row });
    if (row.entry && (track.addedVia || track.autoplay || track.autoplayGenre || track.pickedFrom)) {
      this.q.putMarks.run({ guild_id: guildId, entry: row.entry, added_via: orNull(track.addedVia), autoplay: track.autoplay ? 1 : 0, autoplay_genre: orNull(track.autoplayGenre), picked_from: orNull(track.pickedFrom) });
    }
    if (row.entry && track.requestMeta) this.q.putFacts.run(guildId, row.entry, JSON.stringify(track.requestMeta));
  }

  // 슬롯을 0, GAP, 2, GAP…로 다시 매긴다. 행 id가 바뀌므로 호출한 쪽은 위치를 다시 읽어야 한다.
  _renumber(guildId: string, slot: Slot) {
    const rows = this.q.slotRows.all(guildId, slot);
    this.q.deleteSlot.run(guildId, slot);
    rows.forEach((row, i) => {
      // 같은 표의 열을 그대로 옮긴다
      const columns = Object.fromEntries(TRACK_COLUMNS.map((c) => [c, row[c]])) as TrackParams;
      this.q.insert.run({ guild_id: row.guild_id, slot: row.slot, seq: i * GAP, ...columns });
    });
  }

  _seqAfterLast(guildId: string, slot: Slot): number {
    let max = this.q.maxSeq.get(guildId, slot)?.v ?? null;
    if (max === null) return 0;
    if (max > SEQ_LIMIT) {
      this._renumber(guildId, slot);
      max = this.q.maxSeq.get(guildId, slot)?.v ?? 0;
    }
    return max + GAP;
  }

  _seqBeforeFirst(guildId: string, slot: Slot): number {
    let min = this.q.minSeq.get(guildId, slot)?.v ?? null;
    if (min === null) return 0;
    if (min < -SEQ_LIMIT) {
      this._renumber(guildId, slot);
      min = this.q.minSeq.get(guildId, slot)?.v ?? 0;
    }
    return min - GAP;
  }

  // ── 세션 행 ──

  saveSession(guildId: string, s: SessionState) {
    this.q.upsert.run({
      guild_id: guildId,
      voice_channel_id: s.voiceChannelId ?? null,
      text_channel_id: s.textChannelId ?? null,
      volume: s.volume ?? 100,
      loop_mode: s.loopMode ?? "off",
      autoplay: s.autoplay || null,
      user_paused: s.userPaused ? 1 : 0,
      position_ms: Math.max(0, Math.round(s.positionMs ?? 0)),
      auto_resume: s.autoResume === false ? 0 : 1,
    });
    if (s.playId) this.q.putPlayId.run(guildId, s.playId);
    else this.q.dropPlayId.run(guildId);
  }

  /** /join으로 이어 틀었으니 명령 없이 붙는 길도 이어 틀 수 있는 세션으로 바꾼다. 행의 다른 열은 그대로 둔다 */
  markAutoResume(guildId: string) {
    this.q.autoResume.run(guildId);
  }

  // 재생 위치만 저장한다. 도는 플레이어 전부를 한 트랜잭션으로
  savePositions(entries: Array<{ guildId: string; positionMs?: number }>) {
    this._tx(() => {
      for (const e of entries) this.q.position.run(Math.max(0, Math.round(e.positionMs ?? 0)), e.guildId);
    });
  }

  removeSession(guildId: string) {
    this._tx(() => {
      this.q.dropMarks.run(guildId);
      this.q.dropFacts.run(guildId);
      this.q.dropPlayId.run(guildId);
      this.q.deleteGuildTracks.run(guildId);
      this.q.deleteSession.run(guildId);
    });
  }

  // ── 트랙 행 (한 곡씩) ──

  // 지금 곡이 바뀌면 위치도 0으로 돌린다. 새 곡의 재생이 위치를 쓰기 전에 꺼지면 앞 곡의 위치로 열게 된다
  setCurrent(guildId: string, track: TrackIn | null | undefined) {
    this._tx(() => {
      this.q.deleteSlot.run(guildId, "current");
      this.q.position.run(0, guildId);
      if (!track) return; // 비우기만 할 때는 세션 행을 새로 만들지 않는다
      this._ensure(guildId);
      this._insert(guildId, "current", 0, track);
    });
  }

  append(guildId: string, tracks: TrackIn[] | null | undefined, { front = false } = {}) {
    if (!tracks?.length) return;
    this._tx(() => {
      this._ensure(guildId);
      if (front) {
        for (let i = tracks.length - 1; i >= 0; i--) this._insert(guildId, "queue", this._seqBeforeFirst(guildId, "queue"), tracks[i]);
      } else {
        for (const track of tracks) this._insert(guildId, "queue", this._seqAfterLast(guildId, "queue"), track);
      }
    });
  }

  // 대기열 index번째를 현재곡으로 올린다. 있던 현재곡 행은 버리고(기록은 retire가 따로 남긴다) 위치는 setCurrent와 같이 0으로 돌린다
  take(guildId: string, index: number): boolean {
    return this._tx(() => {
      const row = this.q.rowidAt.get(guildId, "queue", index);
      if (!row) return false;
      this.q.deleteSlot.run(guildId, "current");
      this.q.position.run(0, guildId);
      this.q.toCurrent.run(row.rowid);
      return true;
    });
  }

  retire(guildId: string, track: TrackIn, { requeue = false } = {}) {
    this._tx(() => {
      this._ensure(guildId);
      this._insert(guildId, "history", this._seqAfterLast(guildId, "history"), track);
      while ((this.q.count.get(guildId, "history")?.n ?? 0) > HISTORY_MAX) {
        const oldest = this.q.rowidAt.get(guildId, "history", 0);
        if (!oldest) break;
        this.q.deleteRow.run(oldest.rowid);
      }
      if (requeue) this._insert(guildId, "queue", this._seqAfterLast(guildId, "queue"), track);
      // 곡이 끝날 때마다 사라진 곡의 것을 치운다(대기열에서 뺀 곡, 기록에서 밀려난 곡)
      this.q.pruneMarks.run(guildId, guildId);
      this.q.pruneFacts.run(guildId, guildId);
    });
  }

  removeAt(guildId: string, index: number): boolean {
    return this._tx(() => {
      const row = this.q.rowidAt.get(guildId, "queue", index);
      if (!row) return false;
      this.q.deleteRow.run(row.rowid);
      return true;
    });
  }

  move(guildId: string, from: number, to: number): boolean {
    return this._tx(() => {
      let rows = this.q.seqs.all(guildId, "queue");
      if (!(from >= 0 && from < rows.length && to >= 0 && to < rows.length)) return false;
      if (from === to) return true;

      const place = () => {
        const list = rows.slice();
        const [moving] = list.splice(from, 1);
        const prev = list[to - 1];
        const next = list[to];
        const seq = !prev ? next.seq - GAP : !next ? prev.seq + GAP : Math.floor((prev.seq + next.seq) / 2);
        const fits = (!prev || seq > prev.seq) && (!next || seq < next.seq) && Math.abs(seq) <= SEQ_LIMIT;
        return { moving, seq, fits };
      };

      let spot = place();
      if (!spot.fits) {
        this._renumber(guildId, "queue");
        rows = this.q.seqs.all(guildId, "queue");
        spot = place();
      }
      this.q.setSeq.run(spot.seq, spot.moving.rowid);
      return true;
    });
  }

  // 이전곡. 기록의 마지막 곡을 대기열 맨 앞에, 중단된 현재곡을 그 뒤에. 대기열 반복 사본(copy번째)은 먼저 뺀다.
  // fromHistory: 기록 끝에서 꺼낸 곡이다(기록 행을 삭제한다). 대기열 반복의 이전 곡은 대기열 끝에서 오므로 기록을 두고 copy만 옮긴다
  rewind(guildId: string, track: TrackIn, { copy = -1, current = null, fromHistory = true }: { copy?: number; current?: TrackIn | null; fromHistory?: boolean } = {}): boolean {
    return this._tx(() => {
      const last = fromHistory ? this.q.lastRowid.get(guildId, "history") : null;
      const copyRow = copy >= 0 ? this.q.rowidAt.get(guildId, "queue", copy) : null;
      if ((fromHistory && !last) || (copy >= 0 && !copyRow)) return false;
      if (copyRow) this.q.deleteRow.run(copyRow.rowid);
      if (last) this.q.deleteRow.run(last.rowid);
      if (current) this._insert(guildId, "queue", this._seqBeforeFirst(guildId, "queue"), current);
      this._insert(guildId, "queue", this._seqBeforeFirst(guildId, "queue"), track);
      return true;
    });
  }

  clearQueue(guildId: string) {
    this.q.deleteSlot.run(guildId, "queue");
  }

  reset(guildId: string, { history = false } = {}) {
    this._tx(() => {
      this.q.deleteSlot.run(guildId, "current");
      this.q.deleteSlot.run(guildId, "queue");
      if (history) this.q.deleteSlot.run(guildId, "history");
    });
  }

  // ── 트랙 행 (통째로). 셔플처럼 드문 것, 그리고 어긋났을 때 ──

  replaceTracks(guildId: string, { current = null, queue = [], history = [] }: { current?: TrackIn | null; queue?: TrackIn[]; history?: TrackIn[] }) {
    this._tx(() => {
      this._ensure(guildId);
      this.q.deleteGuildTracks.run(guildId);
      this.q.dropMarks.run(guildId);
      this.q.dropFacts.run(guildId);
      if (current) this._insert(guildId, "current", 0, current);
      queue.forEach((track, i) => this._insert(guildId, "queue", i * GAP, track));
      history.slice(-HISTORY_MAX).forEach((track, i) => this._insert(guildId, "history", i * GAP, track));
    });
  }

  // ── 읽기 ──

  load(guildId: string) {
    const session = this.q.oneSession.get(guildId);
    if (!session) return null;
    const marks = new Map(this.q.guildMarks.all(guildId).map((m) => [m.entry, marksOf(m)]));
    for (const f of this.q.guildFacts.all(guildId)) withRequestMeta(marks, f.entry, f.facts);
    return { guildId, session: sessionFromRow(session, this.q.playIdOf.get(guildId)?.play_id ?? null), ...this._group(this.q.guildTracks.all(guildId), marks) };
  }

  _group(rows: RawTrackRow[], marks: ReadonlyMap<number, Marks>) {
    return groupTracks(rows, marks, (row) => this.q.deleteAt.run(row.guild_id, row.slot, row.seq));
  }

  loadAll() {
    const byGuild = new Map<string, RawTrackRow[]>();
    for (const row of this.q.allTracks.all()) {
      const list = byGuild.get(row.guild_id);
      if (list) list.push(row);
      else byGuild.set(row.guild_id, [row]);
    }
    const playIds = new Map(this.q.allPlayIds.all().map((r) => [r.guild_id, r.play_id]));
    const marksByGuild = new Map<string, Map<number, Marks>>();
    for (const m of this.q.allMarks.all()) {
      let marks = marksByGuild.get(m.guild_id);
      if (!marks) marksByGuild.set(m.guild_id, (marks = new Map()));
      marks.set(m.entry, marksOf(m));
    }
    for (const f of this.q.allFacts.all()) {
      let marks = marksByGuild.get(f.guild_id);
      if (!marks) marksByGuild.set(f.guild_id, (marks = new Map()));
      withRequestMeta(marks, f.entry, f.facts);
    }
    return this.q.allSessions.all().map((s) => ({ guildId: s.guild_id, session: sessionFromRow(s, playIds.get(s.guild_id) ?? null), ...this._group(byGuild.get(s.guild_id) || [], marksByGuild.get(s.guild_id) ?? new Map()) }));
  }

  // 기동 시 고아 파일 정리가 지켜야 할 곡의 음원 주소. 현재곡과 대기열(기록은 다시 다운로드하면 된다)
  liveAudioUrls(): string[] {
    return this.q.liveRefs.all().map((r) => r.audio_url);
  }

  // 퇴거가 지켜야 할 곡의 음원 주소. 서버마다 현재곡과 대기열 앞 `ahead` 곡(곧 미리 다운로드할 곡)
  frontAudioUrls(ahead: number): string[] {
    return this.q.frontRefs.all(ahead).map((r) => r.audio_url);
  }
}

type RestoredTrack = ReturnType<typeof fromRow> & Marks;

// 형식이 틀린 행은 버리고 DB에서도 삭제한다. 남겨 두면 메모리의 i번째와 DB의 i번째 행이 어긋난다
function groupTracks(rows: RawTrackRow[], marks: ReadonlyMap<number, Marks>, drop: (row: RawTrackRow) => void) {
  const out: { current: RestoredTrack | null; queue: RestoredTrack[]; history: RestoredTrack[] } = { current: null, queue: [], history: [] };
  for (const raw of rows) {
    const row = checked(SessionTrackRow, raw, L.cache.sessionTrackRow());
    if (!row) {
      drop(raw);
      continue;
    }
    const track: RestoredTrack = { ...fromRow(row), ...(row.entry ? marks.get(row.entry) : undefined) };
    if (row.slot === "current") out.current = track;
    else out[row.slot].push(track);
  }
  return out;
}

// 열린 실행 상태 DB에 붙은 저장소 하나. 다시 열면(테스트의 임시 DB 등) 새로 붙는다. 열기 전에 호출하면 예외를 던진다
let bound: PlayerSessionStore | null = null;
function sessions(): PlayerSessionStore {
  const conn = stateDb.get();
  if (!bound || bound.db !== conn) bound = new PlayerSessionStore(conn);
  return bound;
}

/** 저장된 대기열(지금 곡, 대기열, 최근 곡)에서 해당 사용자가 넣은 곡에서 넣은 사람 칸을 비운다(계정 삭제. 곡은 남긴다). 비운 곡 수 */
function clearRequester(userId: string): number {
  return stateDb.get().prepare("UPDATE session_tracks SET requester_id = NULL WHERE requester_id = ?").run(userId).changes;
}

/** 내보내기: 저장된 대기열에서 해당 사용자가 넣은 곡(서버, 자리, 제목, 링크) */
function requestedTracks(userId: string): Array<{ guildId: string; slot: string; title: string | null; pageUrl: string | null }> {
  return (stateDb.get().prepare("SELECT guild_id, slot, title, page_url FROM session_tracks WHERE requester_id = ? ORDER BY guild_id, slot, seq").all(userId) as Array<{ guild_id: string; slot: string; title: string | null; page_url: string | null }>).map((r) => ({
    guildId: r.guild_id,
    slot: r.slot,
    title: r.title,
    pageUrl: r.page_url,
  }));
}

/** 해당 사용자가 넣은 저장된 곡 수 */
function requestedBy(userId: string): number {
  return stateDb.get().prepare("SELECT COUNT(*) FROM session_tracks WHERE requester_id = ?").pluck().get(userId) as number;
}

/** 되살릴 곡(지금 곡이나 대기열)이 있는 세션인가 */
const hasTracks = (saved: RestoredSession | null): saved is RestoredSession => Boolean(saved && (saved.current || saved.queue.length > 0));

export { PlayerSessionStore, sessions, hasTracks, clearRequester, requestedBy, requestedTracks, GAP, SEQ_LIMIT };

type RestoredSession = NonNullable<ReturnType<PlayerSessionStore["load"]>>;
export type { TrackIn, SessionState, RestoredTrack, RestoredSession };
