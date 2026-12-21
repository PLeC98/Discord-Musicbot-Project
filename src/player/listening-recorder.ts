// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 청취 기록기. 플레이어 하나에 하나. 오디오 플레이어에 넘긴 리소스의 playbackDuration(읽어 간 패킷) 증가분으로 재생 하나의 시간을 재고,
// 경계(리소스 교체, 듣는 사람 변화, 곡 끝, 정시)마다 그 사이의 증가분을 그때 듣던 사람에게 나눠 더한다.
// 재생 하나는 늘 열고 서버 기록과 개인 기록에 따로 쌓는다. 쓰기는 곡 끝과 UTC 정시에 모아서 하고, 실패한 쓰기는 다음 쓰기에 다시 쓴다.

import crypto from "node:crypto";
import type { AudioResource } from "@discordjs/voice";
import * as listening from "../store/listening.ts";
import * as listeningPersonal from "../store/listening-personal.ts";
import * as userSettings from "../store/user-settings.ts";
import type { UserListening } from "../store/user-settings.ts";
import { guildState } from "../store/listening-guilds.ts";
import type { PlayRecord, HourRecord, ItemRecord, PlayKind, Span, Listeners, Segment, TitleRecord } from "../store/listening.ts";
import type { PersonalRecord, PersonalHourRecord } from "../store/listening-personal.ts";
import { endKindOf, hourOf, recordsNow, HOUR_MS, COUNTED_MS, SEGMENTS_MAX } from "../rules/listening.ts";
import type { EndKind, RequestMeta } from "../rules/listening.ts";
import { itemKeyOf, requestKeyOf, segmentKeyOf } from "../rules/listening-keys.ts";
import type { StreamTitle } from "../rules/stream-title.ts";
import { inputKind } from "../rules/input-kind.ts";
import { youtubeArt } from "../rules/track-art.ts";
import logger from "../infra/log/logger.ts";
import { messageOf } from "../rules/error-kind.ts";
import { L } from "../infra/log/text.ts";
import { logTitle } from "../infra/log/title.ts";
import type { QueuedTrack } from "./track.ts";
const log = logger.child({ category: "player" });

/** 기록기가 넘겨받는 재생 하나(CurrentPlayback에서 읽는 필드만) */
type Handed = {
  track: QueuedTrack;
  /** 이 리소스가 시작하는 곡 안의 위치 */
  startOffsetMs: number;
  resource: Pick<AudioResource, "playbackDuration"> | null;
  /** 끝 판정에 쓰는 음원 길이. 모르면 null */
  lengthMs: number | null;
  /** 리소스를 넘기기 전에 받은 인터넷 라디오의 곡 제목 */
  title?: StreamTitle | null;
};

/** 다음 기동, /join으로 이어 틀 때 세션이 가리키던 재생 */
type ResumeHint = { playId: string; itemKey: string };

type Deps = {
  guildId: string;
  /** 그 음성 채널이 @everyone에게 보이나. 모르면 false(공개로 잘못 집계하지 않게) */
  isPublic: (channelId: string) => boolean;
  /** 이 서버의 기록이 켜져 있나 */
  recording?: () => boolean;
  /** 해당 사용자의 개인 청취 기록 설정. 켜거나 끈 적이 없으면 null */
  personal?: (userId: string) => UserListening | null;
  now?: () => number;
  write?: (batch: listening.Batch) => void;
  readPlay?: (id: string) => PlayRecord | null;
  readHours?: (id: string) => HourRecord[];
  readPersonal?: (playId: string) => ReturnType<typeof listeningPersonal.personalOfPlay>;
  /** 이미 쓴 해당 사용자의 개인 행을 지운다(비공개 세션을 켰을 때 지금 재생의 것) */
  dropPersonal?: (userId: string, playIds: string[]) => void;
};

/** 서버 기록에 쌓는 것. id는 서버 재생 행의 id(재생 처음부터면 재생 id, 도중에 켰으면 새 id) */
type ServerPart = {
  id: string;
  startedAt: number;
  recordedFrom: number;
  playedMs: number;
  heardMs: number;
  listeners: Listeners;
  /** 이 서버 행에서 사람마다 청취 시간(30초 넘게 들은 인원을 센다). 저장하지 않는다 */
  heardBy: Map<string, number>;
  hours: Map<string, HourRecord>;
  spans: Span[];
  segments: SegmentPart[];
};

/** 개인 기록을 켠 한 사람에게 쌓는 것. id는 개인 기록 행의 재생 id */
type PersonPart = { id: string; recordedFrom: number; heardMs: number; togetherMs: number; hours: Map<number, PersonalHourRecord>; spans: Span[]; segments: SegmentPart[] };

/** 쌓는 중인 곡 구간. seq: 이 재생에서 몇 번째로 바뀐 제목의 구간인지(저장하지 않아 다시 읽은 구간에는 없다) */
type SegmentPart = Segment & { seq?: number };
/** 지금 듣는 곡 구간의 제목. raw: UTF-8이 아니면 원본 바이트(base64) */
type OpenTitle = { text: string; raw: string | null; seq: number };

/** 열린 재생. 서버 기록, 개인 기록과 상관없이 늘 연다 */
type Open = {
  id: string;
  track: QueuedTrack;
  item: ItemRecord;
  loop: string | null;
  /** 소리가 난 적이 있나. 소리 없이 닫히면 버린다 */
  sounded: boolean;
  startedAt: number;
  playedMs: number;
  audioLengthMs: number | null;
  skipped: Span[];
  replayed: boolean;
  endedAt: number | null;
  endReason: EndKind | null;
  endPositionMs: number | null;
  server: ServerPart | null;
  persons: Map<string, PersonPart>;
  /** 인터넷 라디오가 보낸 지금 곡의 제목. 빈 제목이 오면 null(광고, 안내 시간이 앞 곡에 붙지 않게) */
  title: OpenTitle | null;
  titleSeq: number;
  /** 이미 쓸 것에 넣은 곡 구간 제목(정시마다 같은 제목을 다시 쓰고 다시 판정하지 않게) */
  staged: Set<string>;
  /** 이 재생에서 개인 기록을 사용 중지했거나 삭제한 사람. 다시 켜면 새 id로 쌓는다(서버 행도 같다. 누적값을 덮어쓰므로 같은 id면 끄기 전의 값이 되살아난다) */
  retired: Set<string>;
};

// 재생 행의 요청 메타데이터. 다른 플랫폼에서 요청한 곡이면 재생 중 패널에 표시된 앨범 아트(곡 객체의 앨범 아트)를 함께 남긴다
const requestOf = (track: QueuedTrack, item: ItemRecord): RequestMeta => ({ ...track.requestMeta, ...(item.platform !== track.platform && track.thumbnail ? { art: track.thumbnail } : {}) });

const kindOf = (track: QueuedTrack): PlayKind => {
  if (inputKind(track.audioUrl) === "direct") return track.isLive ? "radio" : "file";
  return track.isLive ? "live" : "track";
};

const KEY_PLATFORMS: Record<string, string> = { yt: "youtube", sc: "soundcloud", dl: "direct" };

// 재생 항목 행. 다른 플랫폼에서 요청한 곡(Spotify 링크, 자동재생 후보로 찾은 유튜브 영상)의 이름과 앨범 아트는 요청 측의 것이라 항목에 쓰지 않는다.
// 유튜브 영상의 썸네일은 영상 ID로 만든다(캐시에 있는 곡은 다시 추출하지 않아 음원 메타데이터로는 채워지지 않는다)
function itemOf(track: QueuedTrack, key: string, at: number): ItemRecord {
  const platform = KEY_PLATFORMS[key.slice(0, key.indexOf(":"))] ?? track.platform;
  const own = platform === track.platform;
  return {
    key,
    platform,
    title: own ? track.title || null : null,
    uploader: own ? (track.artist ?? null) : null,
    uploaderId: null,
    thumbnail: own ? (track.thumbnail ?? null) : key.startsWith("yt:") ? youtubeArt(key.slice("yt:".length)) : null,
    lengthMs: own && track.duration ? Math.round(Number(track.duration) * 1000) : null,
    kind: kindOf(track),
    seenAt: at,
  };
}

const blankListeners = (): Listeners => ({ start: 0, end: 0, over30s: 0, max: 0, joins: 0, leaves: 0, undetermined: 0 });
const addedViaOf = (track: QueuedTrack) => track.addedVia ?? (track.autoplay ? "autoplay" : null);

// 마지막 구간의 끝에서 이어지면 늘리고, 아니면(위치 이동) 새 구간
// 지금 제목의 곡 구간에 청취 시간을 더한다. 마지막 구간과 제목이 같으면 이어 붙이고, 다르면 새 구간을 연다. 상한을 넘으면 더하지 않는다
function addHeard(segments: SegmentPart[], title: OpenTitle | null, delta: number, at: number) {
  if (!title) return;
  const last = segments[segments.length - 1];
  if (last && last.seq === title.seq) {
    last.heardMs += delta;
    return;
  }
  if (segments.length >= SEGMENTS_MAX) return;
  segments.push({ title: title.text, ...(title.raw ? { raw: title.raw } : {}), at: at - delta, heardMs: delta, seq: title.seq });
}

function extendSpan(spans: Span[], from: number, to: number) {
  const last = spans[spans.length - 1];
  if (last && last[1] === from) last[1] = Math.max(last[1], to);
  else if (to > from) spans.push([from, to]);
}

// 정시 쓰기를 같이 받는 기록기들(열린 재생이 있거나 쓰지 못한 것이 있다). 타이머 하나가 다음 UTC 정시에 모든 기록기의 것을 쓴다
const ticking = new Set<ListeningRecorder>();
let hourTimer: NodeJS.Timeout | null = null;

function armHourTimer(now: number) {
  if (hourTimer || ticking.size === 0) return;
  hourTimer = setTimeout(
    () => {
      hourTimer = null;
      writeHour([...ticking]);
      armHourTimer(Date.now());
    },
    hourOf(now) + HOUR_MS - now + 50,
  );
  hourTimer.unref?.();
}

const rowsIn = (batch: Required<listening.Batch>) => batch.plays.length + batch.personal.length;
const emptyBatch = (): Required<listening.Batch> => ({ plays: [], hours: [], items: [], personal: [], personalHours: [], titles: [] });

// 정시. 기록기마다 그때까지의 시간을 지난 시간의 행에 넣고, 모든 기록기의 쓸 것을 한 트랜잭션으로 쓴다. 실패하면 기록기마다 남겨 둔다
function writeHour(recorders: ListeningRecorder[], write: (batch: listening.Batch) => void = listening.write) {
  const batch = emptyBatch();
  for (const recorder of recorders) {
    recorder.guard(() => {
      recorder.tally();
      const own = recorder.pending();
      for (const key of Object.keys(batch) as Array<keyof typeof batch>) (batch[key] as unknown[]).push(...own[key]);
    });
  }
  if (!rowsIn(batch)) return;
  try {
    write(batch);
    for (const recorder of recorders) recorder.saved();
  } catch (error) {
    log.warn(L.player.listeningWriteFailed({ rows: rowsIn(batch), error: messageOf(error) }));
  }
}

// 개인 기록 설정이 바뀌면(사용 중지, 삭제, 사용자 데이터 초기화) 열린 재생의 해당 사용자 누적을 정리한다
userSettings.onChanged((userId, fields) => {
  if (!fields.includes("listening")) return;
  for (const recorder of ticking) recorder.personChanged(userId);
});

class ListeningRecorder {
  readonly guildId: string;
  readonly isPublic: (channelId: string) => boolean;
  readonly now: () => number;
  readonly writeBatch: (batch: listening.Batch) => void;
  readonly readPlay: (id: string) => PlayRecord | null;
  readonly readHours: (id: string) => HourRecord[];
  readonly readPersonal: (playId: string) => ReturnType<typeof listeningPersonal.personalOfPlay>;
  readonly recording: () => boolean;
  readonly personal: (userId: string) => UserListening | null;
  readonly dropPersonal: (userId: string, playIds: string[]) => void;

  open: Open | null = null;
  /** 지금 소리를 내는 리소스와 거기서 마지막으로 읽은 playbackDuration */
  resource: Handed["resource"] = null;
  readMs = 0;
  /** 이 리소스가 시작한 곡 안의 위치 */
  spanFrom = 0;
  /** 마지막 경계의 시각. 그 뒤의 증가분을 이 시각이 속한 정시에 넣는다 */
  settledAt = 0;
  channelId: string | null = null;
  listeners = new Set<string>();
  /** 지금 채널에서 멤버 캐시에 없어 봇인지 모르는 사람 수 */
  undetermined = 0;
  /** 채널을 모르는 동안 쌓인 서버 기록의 재생 시간. 채널을 알게 된 첫 경계에서 그 채널의 행에 넣는다 */
  unplacedMs = 0;
  /** 다음에 리소스가 바뀌거나 곡이 끝날 때 재생을 닫을 원인. 틀지 못한 곡을 넘기는 동안 옛 소리가 이어져 바로 닫지 않는다 */
  pendingEnd: string | null = null;
  resumeHint: ResumeHint | null = null;
  /** 쓰지 못한 행. 다음 쓰기에 함께 다시 쓴다 */
  unsaved = { plays: new Map<string, PlayRecord>(), hours: new Map<string, HourRecord>(), items: new Map<string, ItemRecord>(), personal: new Map<string, PersonalRecord>(), personalHours: new Map<string, PersonalHourRecord>(), titles: new Map<string, TitleRecord>() };

  constructor({ guildId, isPublic, recording = () => guildState(guildId).enabled, personal = userSettings.listeningOf, now = Date.now, write = listening.write, readPlay = listening.play, readHours = listening.hoursOf, readPersonal = listeningPersonal.personalOfPlay, dropPersonal = (userId, playIds) => listeningPersonal.deletePersonalPlays(userId, playIds, { open: true }) }: Deps) {
    this.guildId = guildId;
    this.isPublic = isPublic;
    this.recording = recording;
    this.personal = personal;
    this.dropPersonal = dropPersonal;
    this.now = now;
    this.writeBatch = write;
    this.readPlay = readPlay;
    this.readHours = readHours;
    this.readPersonal = readPersonal;
  }

  /** 지금 열린 재생의 id(세션 저장에 함께 들어간다). 없으면 null */
  get playId() {
    return this.open?.id ?? null;
  }

  /** 다음 기동, /join으로 이어 틀 재생. 넘긴 리소스가 같은 항목을 저장 위치에서 이어 틀 때만 그 재생을 다시 연다 */
  expectResume(hint: ResumeHint | null) {
    this.resumeHint = hint;
  }

  /**
   * 오디오 플레이어에 리소스를 넘겼다. 같은 곡을 이어 트는 것(위치 이동, 복구, 라이브 다시 열기)이면 같은 재생이고,
   * 아니면 열린 재생을 닫고 새 재생을 연다. loop: 지금 반복 모드
   */
  handed(pb: Handed, { continued, liveReopen = false, loop = null }: { continued: boolean; liveReopen?: boolean; loop?: string | null }) {
    this.guard(() => {
      const at = this.now();
      this.tally(at);
      const same = this.open !== null && (continued || liveReopen) && this.open.track === pb.track;
      if (!same) {
        const closing = this.open !== null;
        if (closing) this.close(this.pendingEnd ?? "switched", this.positionMs(), at);
        this.open = this.reopenOrStart(pb, continued, at, loop);
        if (closing) this.flush();
      }
      this.pendingEnd = null;
      this.resource = pb.resource;
      this.readMs = 0;
      this.spanFrom = pb.startOffsetMs;
      this.settledAt = at;
      if (this.open && pb.lengthMs) this.open.audioLengthMs = pb.lengthMs;
      if (this.open && pb.title) this.retitle(this.open, pb.title);
      this.enlist(at);
      ticking.add(this);
      armHourTimer(at);
    });
  }

  reopenOrStart(pb: Handed, continued: boolean, at: number, loop: string | null): Open | null {
    const track = pb.track;
    const itemKey = itemKeyOf(track.audioUrl);
    if (!itemKey) return null;
    const hint = this.resumeHint;
    this.resumeHint = null;
    const item = itemOf(track, itemKey, at);
    const open: Open = { id: crypto.randomUUID(), track, item, loop, sounded: false, startedAt: at, playedMs: 0, audioLengthMs: pb.lengthMs, skipped: [], replayed: false, endedAt: null, endReason: null, endPositionMs: null, server: null, persons: new Map(), retired: new Set(), title: null, titleSeq: 0, staged: new Set() };
    if (continued && hint && hint.itemKey === itemKey && pb.startOffsetMs > 0) this.resume(open, hint.playId);
    // 이어 연 재생에 이 서버의 행이 없으면(그때 서버 기록이 꺼져 있었다) 지금부터 새 서버 행으로 쌓는다
    if (!open.server && this.recording()) open.server = this.newServer(open.sounded ? crypto.randomUUID() : open.id, at);
    return open;
  }

  // 저장해 둔 재생의 누적을 다시 읽어 이어서 쌓는다. 서버 행은 이 서버의 것만, 개인 행은 지금 기록이 켜져 있고 남겨도 되는 것만.
  // 잇지 않는 개인 행의 사람은 새 id로 쌓는다(같은 행에 쓰면 옛 기록 시작이 남아 정리할 때 지워진다)
  resume(open: Open, playId: string) {
    const record = this.readPlay(playId);
    const server = record && record.guildId === this.guildId && this.recording() ? record : null;
    const people = this.resumable(open, playId);
    const base = server ?? people[0]?.record;
    if (!base) return;
    open.id = playId;
    open.sounded = true;
    open.startedAt = base.startedAt;
    open.playedMs = Math.max(base.playedMs, ...people.map(({ record: p }) => p.playedMs));
    open.skipped = [...(base.extra.skipped ?? [])];
    open.replayed = server ? server.replayed : Boolean(people[0]?.record.extra.replayed);
    if (server) open.server = this.serverOf(server);
    for (const { record: p, hours } of people) {
      open.persons.set(p.userId, { id: p.playId, recordedFrom: p.recordedFrom, heardMs: p.heardMs, togetherMs: p.togetherMs, hours: new Map(hours.map((h) => [h.hour, h])), spans: [...(p.extra.heard ?? [])], segments: [...(p.extra.segments ?? [])] });
    }
  }

  // 이어 쌓을 개인 행. 나머지 사람은 다시 켜면 새 id로 쌓게 적어 둔다
  resumable(open: Open, playId: string) {
    const people = [];
    for (const row of this.readPersonal(playId)) {
      const p = row.record;
      if (p.guildId === this.guildId && recordsNow(this.personal(p.userId), this.now()) && listeningPersonal.mayKeepPersonal(p.userId, p.recordedFrom, this.personal)) people.push(row);
      else open.retired.add(p.userId);
    }
    return people;
  }

  // 저장해 둔 서버 행에서 이어 쌓는다
  serverOf(server: PlayRecord): ServerPart {
    return {
      id: server.id,
      startedAt: server.startedAt,
      recordedFrom: server.recordedFrom,
      playedMs: server.playedMs,
      heardMs: server.heardMs,
      listeners: { ...server.listeners },
      heardBy: new Map(),
      hours: new Map(this.readHours(server.id).map((h) => [`${h.hour}|${h.channelId}`, h])),
      spans: [...(server.extra.heard ?? [])],
      segments: [...(server.extra.segments ?? [])],
    };
  }

  newServer(id: string, at: number): ServerPart {
    return { id, startedAt: at, recordedFrom: at, playedMs: 0, heardMs: 0, listeners: { ...blankListeners(), start: this.listeners.size, max: this.listeners.size, undetermined: this.undetermined }, heardBy: new Map(), hours: new Map(), spans: [], segments: [] };
  }

  /** 인터넷 라디오가 곡 제목을 보냈다. 열린 재생의 곡이 아니면 버린다(리소스를 넘기기 전에 온 것은 넘길 때 받는다) */
  titled(track: QueuedTrack, title: StreamTitle) {
    this.guard(() => {
      const open = this.open;
      if (!open || open.track !== track) return;
      this.tally();
      this.retitle(open, title);
    });
  }

  // 새 제목으로 바꾼다. 같은 제목이면 그대로, 빈 제목이면 지금 구간을 닫는다
  retitle(open: Open, { text, raw }: StreamTitle) {
    if (!text) open.title = null;
    else if (open.title?.text !== text) open.title = { text, raw: raw ? raw.toString("base64") : null, seq: ++open.titleSeq };
  }

  /** 지금 리소스의 곡 안 위치 */
  positionMs() {
    return this.spanFrom + this.readMs;
  }

  /** 마지막 경계 뒤의 증가분을 더한다(리소스가 멎었다) */
  settle() {
    this.guard(() => this.tally());
  }

  // 마지막 경계 뒤의 증가분을 더한다. 경계마다 호출한다(듣는 사람이 바뀌기 전, 리소스를 바꾸기 전, 곡 끝, 정시)
  // 이벤트 루프가 막히면 playbackDuration이 늦게 따라잡아, 막힌 직후 몇 초가 다음 구간에 들어갈 수 있다
  tally(at = this.now()) {
    const open = this.open;
    const res = this.resource;
    if (!open || !res) {
      if (res) this.readMs = res.playbackDuration;
      this.settledAt = at;
      return;
    }
    const total = res.playbackDuration;
    const delta = total - this.readMs;
    if (delta <= 0) {
      this.settledAt = at;
      return;
    }
    const from = this.positionMs();
    this.readMs = total;
    const hour = hourOf(this.settledAt || at);
    if (!open.sounded) {
      // 첫 소리. 리소스를 넘긴 때가 아니라 소리가 처음 난 때를 시작으로 둔다
      open.sounded = true;
      open.startedAt = Math.max(open.startedAt, at - delta);
      if (open.server && open.server.playedMs === 0) open.server.startedAt = open.server.recordedFrom = Math.max(open.server.startedAt, at - delta);
    }
    open.playedMs += delta;
    if (open.server) this.tallyServer(open.server, delta, from, hour, at);
    else this.unplacedMs = 0;
    this.tallyPeople(open, delta, from, hour, at);
    this.settledAt = at;
  }

  tallyServer(server: ServerPart, delta: number, from: number, hour: number, at: number) {
    const people = this.listeners.size;
    server.playedMs += delta;
    if (people > 0) {
      server.heardMs += delta;
      addHeard(server.segments, this.open?.title ?? null, delta, at);
    }
    for (const id of this.listeners) server.heardBy.set(id, (server.heardBy.get(id) ?? 0) + delta);
    extendSpan(server.spans, from, from + delta);
    if (!this.channelId) {
      this.unplacedMs += delta;
      return;
    }
    const row = this.hourRow(server, hour, this.channelId);
    row.playedMs += delta + this.unplacedMs;
    this.unplacedMs = 0;
    if (people > 0) row.heardMs += delta;
    row.listenerMs += delta * people;
    if (people >= 2) row.togetherMs += delta;
  }

  // 개인 기록을 쌓는 사람 중 지금 듣는 사람마다 청취 시간, 함께 들은 시간, 위치 구간을 더한다.
  // 누구에게 쌓을지는 경계마다 정해 둔다(enlist). 설정이 바뀌었다는 알림은 저장한 뒤에 오므로, 그 사이의 시간은 바뀌기 전의 설정으로 나눈다
  tallyPeople(open: Open, delta: number, from: number, hour: number, at: number) {
    const together = this.listeners.size >= 2;
    for (const [userId, person] of open.persons) {
      if (!this.listeners.has(userId)) continue;
      person.heardMs += delta;
      if (together) person.togetherMs += delta;
      let row = person.hours.get(hour);
      if (!row) {
        row = { userId, playId: person.id, hour, guildId: this.guildId, heardMs: 0, togetherMs: 0 };
        person.hours.set(hour, row);
      }
      row.heardMs += delta;
      if (together) row.togetherMs += delta;
      extendSpan(person.spans, from, from + delta);
      addHeard(person.segments, open.title, delta, at);
    }
  }

  // 지금 듣는 사람 중 개인 기록을 쌓을 때인데(켜져 있고 비공개 세션이 아니다) 아직 쌓지 않는 사람을 넣는다. 해당 사용자의 기록은 지금부터 시작한다.
  // 이 재생에서 사용 중지했거나 삭제했거나 비공개 세션이었던 사람은 새 id로 쌓는다
  enlist(at = this.now()) {
    const open = this.open;
    if (!open) return;
    for (const userId of this.listeners) {
      if (open.persons.has(userId) || !recordsNow(this.personal(userId), at)) continue;
      open.persons.set(userId, { id: open.retired.has(userId) ? crypto.randomUUID() : open.id, recordedFrom: at, heardMs: 0, togetherMs: 0, hours: new Map(), spans: [], segments: [] });
    }
  }

  // 그 정시, 그 채널의 서버 시간 행. 처음 만들 때 그 채널이 공개였는지 적는다
  hourRow(server: ServerPart, hour: number, channelId: string) {
    const key = `${hour}|${channelId}`;
    let row = server.hours.get(key);
    if (!row) {
      row = { playId: server.id, hour, channelId, guildId: this.guildId, channelPublic: this.isPublic(channelId), playedMs: 0, heardMs: 0, listenerMs: 0, togetherMs: 0 };
      server.hours.set(key, row);
    }
    return row;
  }

  /** 봇의 음성 채널과 듣는 사람이 바뀌었을 수 있다. 바뀌기 전까지의 시간을 먼저 더한다. undetermined: 멤버 캐시에 없어 봇인지 모르는 사람 수 */
  observe(channelId: string | null, listenerIds: Iterable<string>, undetermined = 0) {
    this.guard(() => {
      this.tally();
      const next = new Set(listenerIds);
      const counts = this.open?.server?.listeners;
      if (counts) {
        for (const id of next) if (!this.listeners.has(id)) counts.joins++;
        for (const id of this.listeners) if (!next.has(id)) counts.leaves++;
        counts.max = Math.max(counts.max, next.size);
        counts.undetermined = Math.max(counts.undetermined, undetermined);
      }
      this.channelId = channelId;
      this.listeners = next;
      this.undetermined = undetermined;
      this.enlist();
    });
  }

  /** 서버 기록을 껐다. 서버 쪽 누적과 쓰지 못한 서버 행을 쓰지 않고 버린다(개인 기록은 그대로 쌓는다) */
  discard() {
    this.guard(() => {
      this.tally();
      if (this.open) this.open.server = null;
      this.unplacedMs = 0;
      this.unsaved.plays.clear();
      this.unsaved.hours.clear();
      const used = new Set([...this.unsaved.personal.values()].map((p) => p.itemKey));
      for (const key of this.unsaved.items.keys()) if (!used.has(key)) this.unsaved.items.delete(key);
    });
  }

  /** 서버 기록을 다시 켰다. 곡이 재생 중이면 지금부터 새 서버 행으로 쌓는다 */
  restart() {
    this.guard(() => {
      const open = this.open;
      if (!open || open.server || !this.recording()) return;
      const at = this.now();
      this.tally(at);
      open.server = this.newServer(crypto.randomUUID(), at);
    });
  }

  /**
   * 해당 사용자의 개인 기록 설정이 바뀌었다. 쌓을 때면 지금부터 쌓고, 아니면 열린 재생의 해당 사용자 누적을 뗀다:
   * 비공개 세션이면 이 재생을 처음부터 남기지 않고(이미 쓴 행도 지운다), 사용 중지면 그때까지를 써 두고, 삭제했거나 설정이 없어졌으면 버린다
   */
  personChanged(userId: string) {
    this.guard(() => {
      const setting = this.personal(userId);
      const at = this.now();
      // 바뀌기 전까지의 시간을 먼저 나눈다. 새로 쌓는 사람이 그 전의 시간을 받지 않게
      this.tally(at);
      if (recordsNow(setting, at)) {
        this.enlist(at);
        return;
      }
      if (setting?.on) return this.forgetPerson(userId);
      const kept = this.detach(userId, at);
      this.dropUnkept(userId);
      if (kept) this.flush();
    });
  }

  // 열린 재생에서 해당 사용자를 뗀다. 남겨도 되는 누적이면 지금 위치에서 닫아 쓸 것에 넣는다. 넣었으면 true
  detach(userId: string, at: number) {
    const open = this.open;
    const person = open?.persons.get(userId);
    if (!open || !person) return false;
    open.persons.delete(userId);
    open.retired.add(userId);
    if (!listeningPersonal.mayKeepPersonal(userId, person.recordedFrom, this.personal)) return false;
    return this.stagePerson(open, userId, person, { endedAt: at, endReason: "paused", endPositionMs: this.positionMs() });
  }

  // 열린 재생에서 해당 사용자를 떼고 이 재생의 해당 사용자 행을 쓰지 않는다(쓴 것은 지운다)
  forgetPerson(userId: string) {
    const open = this.open;
    const person = open?.persons.get(userId);
    if (!open || !person) return;
    open.persons.delete(userId);
    open.retired.add(userId);
    this.forgetUnsaved(new Set([person.id]), userId);
    this.dropPersonal(userId, [person.id]);
  }

  /** 지운 재생을 쓰지 못한 행에서도 버린다(다음 쓰기가 되살리지 않게). userId가 있으면 해당 사용자의 개인 행, null이면 서버 행 */
  forgetUnsaved(playIds: ReadonlySet<string>, userId: string | null) {
    if (userId === null) {
      for (const [key, row] of this.unsaved.plays) if (playIds.has(row.id)) this.unsaved.plays.delete(key);
      for (const [key, row] of this.unsaved.hours) if (playIds.has(row.playId)) this.unsaved.hours.delete(key);
      return;
    }
    for (const [key, row] of this.unsaved.personal) if (row.userId === userId && playIds.has(row.playId)) this.unsaved.personal.delete(key);
    for (const [key, row] of this.unsaved.personalHours) if (row.userId === userId && playIds.has(row.playId)) this.unsaved.personalHours.delete(key);
  }

  // 쓰지 못한 해당 사용자의 행 중 남기면 안 되는 것(삭제 전에 시작했거나 설정이 없어졌다)을 버린다
  dropUnkept(userId: string) {
    const dropped = new Set<string>();
    for (const [key, row] of this.unsaved.personal) {
      if (row.userId !== userId || listeningPersonal.mayKeepPersonal(userId, row.recordedFrom, this.personal)) continue;
      this.unsaved.personal.delete(key);
      dropped.add(row.playId);
    }
    for (const [key, row] of this.unsaved.personalHours) if (row.userId === userId && dropped.has(row.playId)) this.unsaved.personalHours.delete(key);
  }

  /** SponsorBlock으로 곡 안의 from부터 to까지 건너뛰었다 */
  skipped(fromMs: number, toMs: number) {
    if (!this.open || toMs <= fromMs) return;
    this.open.skipped.push([Math.round(fromMs), Math.round(toMs)]);
  }

  /** /replay로 처음부터 다시 들었다(같은 재생) */
  markReplay() {
    if (this.open) this.open.replayed = true;
  }

  /** 그 곡을 틀지 못해 넘긴다. 열린 재생이 그 곡의 것이면 다음에 리소스가 바뀌거나 곡이 끝날 때 오류로 닫는다(그사이 옛 리소스가 내는 소리도 집계한다) */
  failed(track: QueuedTrack | null) {
    if (this.open && this.open.track === track) this.pendingEnd = "error";
  }

  /** 곡이 끝났다(복구하지 않기로 정했다). reason: 플레이어의 곡 끝 원인 */
  end(reason: string) {
    this.guard(() => {
      const at = this.now();
      this.tally(at);
      if (this.open) this.close(this.pendingEnd ?? reason, this.positionMs(), at);
      this.resource = null;
      this.flush();
    });
  }

  // 열린 재생을 닫아 쓸 것에 넣는다. 소리가 난 적 없으면 버린다
  close(reason: string, positionMs: number, at: number) {
    const open = this.open;
    this.open = null;
    this.pendingEnd = null;
    if (!open?.sounded) return;
    open.endedAt = at;
    open.endReason = endKindOf(reason);
    open.endPositionMs = positionMs;
    if (open.server) open.server.listeners.end = this.listeners.size;
    this.stage(open);
    const server = open.server;
    log.debug(
      L.player.listeningPlayClosed({
        track: `"${logTitle(open.track.title)}" (${open.track.platform})`,
        playedSeconds: Math.round(open.playedMs / 1000),
        heardSeconds: Math.round((server?.heardMs ?? 0) / 1000),
        maxListeners: server?.listeners.max ?? this.listeners.size,
        over30s: server ? this.over30s(server) : 0,
        end: open.endReason,
      }),
    );
  }

  over30s(server: ServerPart) {
    return Math.max(server.listeners.over30s, [...server.heardBy.values()].filter((ms) => ms > COUNTED_MS).length);
  }

  // 열린 재생의 현재 값을 쓸 것에 넣는다(서버 행, 사람마다의 개인 행)
  stage(open: Open) {
    if (!open.sounded) return;
    if (open.server) this.stageServer(open, open.server);
    for (const [userId, person] of open.persons) this.stagePerson(open, userId, person);
  }

  // 서버 행. 소리가 나지 않은 서버 행(재생 도중에 켠 직후)은 넣지 않는다. 재생 항목은 넣은 행과 함께 넣는다
  stageServer(open: Open, server: ServerPart) {
    if (server.playedMs <= 0) return;
    this.unsaved.items.set(open.item.key, open.item);
    const track = open.track;
    server.listeners.over30s = this.over30s(server);
    const extra: PlayRecord["extra"] = {};
    if (server.spans.length) extra.heard = server.spans.map((s): Span => [s[0], s[1]]);
    if (open.skipped.length) extra.skipped = open.skipped.map((s): Span => [s[0], s[1]]);
    if (track.requestMeta) extra.request = requestOf(track, open.item);
    if (server.segments.length) extra.segments = this.stageSegments(open, server.segments);
    this.unsaved.plays.set(server.id, {
      id: server.id,
      guildId: this.guildId,
      itemKey: open.item.key,
      requestKey: requestKeyOf(track.requestKey),
      kind: open.item.kind,
      startedAt: server.startedAt,
      endedAt: open.endedAt,
      recordedFrom: server.recordedFrom,
      playedMs: server.playedMs,
      heardMs: server.heardMs,
      audioLengthMs: open.audioLengthMs,
      displayLengthMs: open.item.lengthMs,
      displayLengthSource: track.durationSource ?? null,
      endPositionMs: open.endPositionMs,
      endReason: open.endReason,
      addedVia: addedViaOf(track),
      autoplayGenre: track.autoplayGenre ?? null,
      autoplaySource: track.autoplay ? (track.pickedFrom ?? null) : null,
      loopMode: open.loop,
      replayed: open.replayed,
      listeners: { ...server.listeners },
      extra,
    });
    for (const row of server.hours.values()) this.unsaved.hours.set(`${row.playId}|${row.hour}|${row.channelId}`, { ...row });
  }

  // 해당 사용자의 개인 행. 청취 시간이 없으면 넣지 않는다. end: 재생의 끝 대신 기록할 끝(사용 중지한 때와 위치). 넣었으면 true
  stagePerson(open: Open, userId: string, person: PersonPart, end: Pick<PersonalRecord, "endedAt" | "endReason" | "endPositionMs"> = open) {
    if (person.heardMs <= 0) return false;
    this.unsaved.items.set(open.item.key, open.item);
    const track = open.track;
    const extra: PersonalRecord["extra"] = {};
    if (person.spans.length) extra.heard = person.spans.map((s): Span => [s[0], s[1]]);
    if (open.skipped.length) extra.skipped = open.skipped.map((s): Span => [s[0], s[1]]);
    if (track.requestMeta) extra.request = requestOf(track, open.item);
    if (open.loop) extra.loopMode = open.loop;
    if (track.autoplay) {
      extra.autoplayGenre = track.autoplayGenre ?? null;
      extra.autoplaySource = track.pickedFrom ?? null;
    }
    if (open.replayed) extra.replayed = true;
    if (person.segments.length) extra.segments = this.stageSegments(open, person.segments);
    this.unsaved.personal.set(`${userId}|${person.id}`, {
      userId,
      playId: person.id,
      guildId: this.guildId,
      itemKey: open.item.key,
      requestKey: requestKeyOf(track.requestKey),
      kind: open.item.kind,
      startedAt: open.startedAt,
      endedAt: end.endedAt,
      recordedFrom: person.recordedFrom,
      playedMs: open.playedMs,
      heardMs: person.heardMs,
      togetherMs: person.togetherMs,
      audioLengthMs: open.audioLengthMs,
      displayLengthMs: open.item.lengthMs,
      endPositionMs: end.endPositionMs,
      endReason: end.endReason,
      addedVia: addedViaOf(track),
      mine: track.requestedBy?.id === userId,
      extra,
    });
    for (const row of person.hours.values()) this.unsaved.personalHours.set(`${userId}|${row.playId}|${row.hour}`, { ...row });
    return true;
  }

  // 저장할 곡 구간. 처음 나온 제목은 곡 정보 판정의 대상으로 함께 쓴다
  stageSegments(open: Open, segments: SegmentPart[]): Segment[] {
    for (const { title, at } of segments) {
      const target = segmentKeyOf(title);
      if (open.staged.has(target)) continue;
      open.staged.add(target);
      this.unsaved.titles.set(`${target}|${open.item.key}`, { target, text: title, source: "radio", itemKey: open.item.key, seenAt: at });
    }
    return segments.map(({ seq: _seq, ...segment }) => segment);
  }

  /** 쓸 것. 열린 재생의 현재 값도 넣는다. 시간 행은 모두 그 재생(서버 행, 개인 행)과 함께 들어 있다(stage) */
  pending(): Required<listening.Batch> {
    if (this.open) this.stage(this.open);
    const { plays, hours, items, personal, personalHours, titles } = this.unsaved;
    return { plays: [...plays.values()], hours: [...hours.values()], items: [...items.values()], personal: [...personal.values()], personalHours: [...personalHours.values()], titles: [...titles.values()] };
  }

  /** 쓸 것을 썼다 */
  saved() {
    for (const map of Object.values(this.unsaved)) map.clear();
    if (!this.open) ticking.delete(this);
  }

  // 쓸 것을 모두 쓴다. 실패하면 남겨 두고 다음에 다시 쓴다
  flush() {
    const batch = this.pending();
    if (!rowsIn(batch)) return;
    try {
      this.writeBatch(batch);
      this.saved();
    } catch (error) {
      log.warn(L.player.listeningWriteFailed({ rows: rowsIn(batch), error: messageOf(error) }));
    }
  }

  /**
   * 플레이어를 버리거나 봇을 끈다. 지금 위치에서 닫는다. 세션이 재생 id를 들고 있으면 다음 기동, /join이 같은 재생을 다시 연다.
   * 세션 저장보다 뒤에 호출한다(닫으면 재생 id가 비어 세션에 들어가지 않는다)
   */
  finish({ reason = "stop" }: { reason?: string } = {}) {
    this.guard(() => {
      const at = this.now();
      this.tally(at);
      if (this.open) this.close(this.pendingEnd ?? reason, this.positionMs(), at);
      this.flush();
      this.open = null;
      this.resource = null;
      ticking.delete(this);
    });
  }

  // 기록 쪽 예외가 재생으로 번지지 않게 여기서 막는다
  guard(fn: () => void) {
    try {
      fn();
    } catch (error) {
      log.warn(L.player.listeningRecordFailed({ guild: this.guildId, error: messageOf(error) }));
    }
  }
}

/** 기동: 지난 실행이 열어 둔 채 남긴 재생(서버 행, 개인 행)을 마지막으로 쓴 값으로 닫는다. 세션 복원, /join이 이어 트는 재생은 그때 다시 연다. 실패해도 기동은 이어 간다 */
function closeLeftovers(at = Date.now()) {
  try {
    const leftover = listening.openPlays().map((p) => p.id);
    if (leftover.length) listening.closeOpen(leftover, at);
    const personal = listeningPersonal.closeOpenPersonal(at);
    if (leftover.length + personal) log.info(L.player.listeningLeftoversClosed({ count: leftover.length + personal }));
  } catch (error) {
    log.warn(L.player.listeningLeftoversFailed({ error: messageOf(error) }));
  }
}

/** 지운 재생을 모든 기록기의 쓰지 못한 행에서 버린다. userId가 있으면 해당 사용자의 개인 행, null이면 서버 행 */
function forgetDeleted(playIds: ReadonlySet<string>, userId: string | null) {
  for (const recorder of ticking) recorder.forgetUnsaved(playIds, userId);
}

export { ListeningRecorder, closeLeftovers, writeHour, forgetDeleted };
export type { Handed, ResumeHint };
