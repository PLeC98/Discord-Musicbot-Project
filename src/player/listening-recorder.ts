// 청취 기록기. 플레이어 하나에 하나. 오디오 플레이어에 실제로 넘긴 리소스를 따라가며 재생 하나의 시간을 잰다.
// 시간은 리소스의 playbackDuration(읽어 간 패킷)의 증가분이다. 일시정지, 버퍼링, 음성이 끊긴 동안은 늘지 않고,
// 이벤트 루프가 막힌 뒤에는 늦게 따라잡으므로 합은 낸 소리와 맞고 막힌 직후 몇 초가 다음 구간에 들어갈 수 있다.
// 경계(리소스 교체, 듣는 사람 변화, 곡 끝, 정시)마다 그 사이의 증가분을 그때 듣던 사람들에게 나눠 더한다.
// 쓰기는 곡이 끝날 때와 UTC 정시에 모아서 한다. 실패한 쓰기는 닫힌 재생이라도 남겨 두었다가 다음 쓰기에 다시 쓴다.
// 기록 쪽 예외는 재생으로 번지지 않게 여기서 막는다.

import crypto from "node:crypto";
import type { AudioResource } from "@discordjs/voice";
import * as listening from "../store/listening.ts";
import { guildState } from "../store/listening-guilds.ts";
import type { PlayRecord, HourRecord, ItemRecord, PlayKind, Span } from "../store/listening.ts";
import { endKindOf, hourOf, HOUR_MS, COUNTED_MS } from "../rules/listening.ts";
import { itemKeyOf, requestKeyOf } from "../rules/listening-keys.ts";
import { inputKind } from "../rules/input-kind.ts";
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
};

/** 다음 기동, /join으로 이어 틀 때 세션이 가리키던 재생 */
type ResumeHint = { playId: string; itemKey: string };

type Deps = {
  guildId: string;
  /** 그 음성 채널이 @everyone에게 보이나. 모르면 false(공개로 잘못 세지 않게) */
  isPublic: (channelId: string) => boolean;
  /** 이 서버의 기록이 켜져 있나. 꺼져 있으면 재생을 열지 않는다 */
  recording?: () => boolean;
  now?: () => number;
  write?: (batch: listening.Batch) => void;
  readPlay?: (id: string) => PlayRecord | null;
  readHours?: (id: string) => HourRecord[];
};

type Open = {
  record: PlayRecord;
  item: ItemRecord;
  track: QueuedTrack;
  hours: Map<string, HourRecord>;
  /** 이 재생에서 사람마다 들은 시간(30초 넘게 들은 인원을 센다). 저장하지 않는다 */
  heardBy: Map<string, number>;
  /** 소리가 난 적이 있나. 소리 없이 닫히면 버린다 */
  sounded: boolean;
};

const kindOf = (track: QueuedTrack): PlayKind => {
  if (inputKind(track.audioUrl) === "direct") return track.isLive ? "radio" : "file";
  return track.isLive ? "live" : "track";
};

// 재생 항목 행. 표시 값은 곡 객체에 있는 것(출처가 준 것)
const itemOf = (track: QueuedTrack, key: string, at: number): ItemRecord => ({ key, platform: track.platform, title: track.title || null, uploader: track.artist ?? null, uploaderId: null, thumbnail: track.thumbnail ?? null, lengthMs: track.duration ? Math.round(Number(track.duration) * 1000) : null, kind: kindOf(track), seenAt: at });

const blankListeners = () => ({ start: 0, end: 0, over30s: 0, max: 0, joins: 0, leaves: 0, undetermined: 0 });

// 마지막 구간의 끝에서 이어지면 늘리고, 아니면(위치 이동) 새 구간
function extendSpan(spans: Span[], from: number, to: number) {
  const last = spans[spans.length - 1];
  if (last && last[1] === from) last[1] = Math.max(last[1], to);
  else if (to > from) spans.push([from, to]);
}

// 정시 쓰기를 같이 받는 기록기들. 타이머 하나가 다음 UTC 정시에 모든 기록기의 것을 쓴다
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

// 정시. 기록기마다 그때까지의 시간을 지난 시간의 행에 넣고, 모든 기록기의 쓸 것을 한 트랜잭션으로 쓴다. 실패하면 기록기마다 남겨 둔다
function writeHour(recorders: ListeningRecorder[], write: (batch: listening.Batch) => void = listening.write) {
  const batch: Required<listening.Batch> = { plays: [], hours: [], items: [] };
  for (const recorder of recorders) {
    recorder.guard(() => {
      recorder.tally();
      const own = recorder.pending();
      batch.plays.push(...own.plays);
      batch.hours.push(...own.hours);
      batch.items.push(...own.items);
    });
  }
  if (!batch.plays.length) return;
  try {
    write(batch);
    for (const recorder of recorders) recorder.saved();
  } catch (error) {
    log.warn(L.player.listeningWriteFailed({ plays: batch.plays.length, error: messageOf(error) }));
  }
}

class ListeningRecorder {
  readonly guildId: string;
  readonly isPublic: (channelId: string) => boolean;
  readonly now: () => number;
  readonly writeBatch: (batch: listening.Batch) => void;
  readonly readPlay: (id: string) => PlayRecord | null;
  readonly readHours: (id: string) => HourRecord[];
  readonly recording: () => boolean;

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
  /** 채널을 모르는 동안 쌓인 재생 시간. 채널을 알게 된 첫 경계에서 그 채널의 행에 넣는다 */
  unplacedMs = 0;
  /** 재생을 닫을 원인을 미리 정해 둔 것(_skipFailed: 다음 곡을 여는 동안 옛 소리가 이어진다) */
  pendingEnd: string | null = null;
  resumeHint: ResumeHint | null = null;
  /** 마지막으로 넘긴 재생(기록을 다시 켜면 그 곡의 지금 위치부터 새 재생을 연다) */
  last: { pb: Handed; loop: string | null } | null = null;
  /** 쓰지 못한 행. 다음 쓰기에 함께 다시 쓴다 */
  unsaved = { plays: new Map<string, PlayRecord>(), hours: new Map<string, HourRecord>(), items: new Map<string, ItemRecord>() };

  constructor({ guildId, isPublic, recording = () => guildState(guildId).enabled, now = Date.now, write = listening.write, readPlay = listening.play, readHours = listening.hoursOf }: Deps) {
    this.guildId = guildId;
    this.isPublic = isPublic;
    this.recording = recording;
    this.now = now;
    this.writeBatch = write;
    this.readPlay = readPlay;
    this.readHours = readHours;
  }

  /** 지금 열린 재생의 id(세션 저장에 함께 들어간다). 없으면 null */
  get playId() {
    return this.open?.record.id ?? null;
  }

  /** 다음 기동, /join으로 이어 틀 재생. 넘긴 리소스가 같은 항목을 저장 위치에서 이어 틀 때만 그 재생을 다시 연다 */
  expectResume(hint: ResumeHint | null) {
    this.resumeHint = hint;
  }

  /**
   * 오디오 플레이어에 리소스를 넘겼다. 같은 곡을 이어 트는 것(위치 이동, 복구, 라이브 다시 열기)이면 같은 재생이고,
   * 아니면 열린 재생을 닫고 새 재생을 연다. loop: 지금 반복 모드, addedVia와 autoplay: 곡을 넣은 경로
   */
  handed(pb: Handed, { continued, liveReopen = false, loop = null }: { continued: boolean; liveReopen?: boolean; loop?: string | null }) {
    this.guard(() => {
      const at = this.now();
      this.tally(at);
      const same = this.open !== null && (continued || liveReopen) && this.open.track === pb.track;
      if (!same) {
        const closing = this.open !== null;
        if (closing) this.close(this.pendingEnd ?? "switched", this.positionMs(), at);
        this.open = this.recording() ? this.reopenOrStart(pb, continued, at, loop) : null;
        if (closing) this.flush();
      }
      this.pendingEnd = null;
      this.last = { pb, loop };
      this.resource = pb.resource;
      this.readMs = 0;
      this.spanFrom = pb.startOffsetMs;
      this.settledAt = at;
      if (this.open && pb.lengthMs) this.open.record.audioLengthMs = pb.lengthMs;
      ticking.add(this);
      armHourTimer(at);
    });
  }

  // 세션이 가리키던 재생을 다시 열거나 새 재생을 만든다
  reopenOrStart(pb: Handed, continued: boolean, at: number, loop: string | null): Open | null {
    const track = pb.track;
    const itemKey = itemKeyOf(track.audioUrl);
    if (!itemKey) return null;
    const hint = this.resumeHint;
    this.resumeHint = null;
    const item = itemOf(track, itemKey, at);
    const resumed = continued && hint && hint.itemKey === itemKey && pb.startOffsetMs > 0 ? this.reopen(hint.playId) : null;
    if (resumed) return { record: resumed, item, track, hours: new Map(this.readHours(resumed.id).map((h) => [`${h.hour}|${h.channelId}`, h])), heardBy: new Map(), sounded: true };
    return { record: this.newRecord(pb, item, at, loop), item, track, hours: new Map(), heardBy: new Map(), sounded: false };
  }

  // 저장해 둔 재생을 다시 연다. 다른 서버의 것이거나 없으면 null
  reopen(playId: string): PlayRecord | null {
    const record = this.readPlay(playId);
    if (!record || record.guildId !== this.guildId) return null;
    record.endedAt = null;
    record.endReason = null;
    return record;
  }

  newRecord(pb: Handed, item: ItemRecord, at: number, loop: string | null): PlayRecord {
    const track = pb.track;
    return {
      id: crypto.randomUUID(),
      guildId: this.guildId,
      itemKey: item.key,
      requestKey: requestKeyOf(track.requestKey),
      kind: item.kind,
      startedAt: at,
      endedAt: null,
      recordedFrom: at,
      playedMs: 0,
      heardMs: 0,
      audioLengthMs: pb.lengthMs,
      displayLengthMs: item.lengthMs,
      displayLengthSource: track.durationSource ?? null,
      endPositionMs: null,
      endReason: null,
      addedVia: track.addedVia ?? (track.autoplay ? "autoplay" : null),
      autoplayGenre: track.autoplayGenre ?? null,
      autoplaySource: track.autoplay ? (track.pickedFrom ?? null) : null,
      loopMode: loop,
      replayed: false,
      listeners: { ...blankListeners(), start: this.listeners.size, max: this.listeners.size },
      extra: track.requestMeta ? { request: { ...track.requestMeta } } : {},
    };
  }

  /** 지금 리소스의 곡 안 위치 */
  positionMs() {
    return this.spanFrom + this.readMs;
  }

  /** 마지막 경계 뒤의 증가분을 더한다(리소스가 멎었다) */
  settle() {
    this.guard(() => this.tally());
  }

  // 마지막 경계 뒤의 증가분을 더한다. 경계마다 부른다(듣는 사람이 바뀌기 전, 리소스를 바꾸기 전, 곡 끝, 정시)
  tally(at = this.now()) {
    const open = this.open;
    const res = this.resource;
    if (!open || !res) {
      // 기록이 꺼져 열린 재생이 없어도 위치는 따라간다(다시 켜면 지금 위치부터 연다)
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
    const record = open.record;
    if (!open.sounded) {
      // 첫 소리. 리소스를 넘긴 때가 아니라 소리가 처음 난 때를 시작으로 둔다
      open.sounded = true;
      record.startedAt = Math.max(record.startedAt, at - delta);
      record.recordedFrom = record.startedAt;
    }
    record.playedMs += delta;
    const people = this.listeners.size;
    if (people > 0) record.heardMs += delta;
    for (const id of this.listeners) open.heardBy.set(id, (open.heardBy.get(id) ?? 0) + delta);
    extendSpan((record.extra.heard ??= []), from, from + delta);

    if (this.channelId) {
      const hour = this.hourRow(open, hourOf(this.settledAt || at), this.channelId);
      hour.playedMs += delta + this.unplacedMs;
      this.unplacedMs = 0;
      if (people > 0) hour.heardMs += delta;
      hour.listenerMs += delta * people;
      if (people >= 2) hour.togetherMs += delta;
      this.unsaved.hours.set(`${hour.playId}|${hour.hour}|${hour.channelId}`, hour);
    } else {
      this.unplacedMs += delta;
    }
    this.settledAt = at;
  }

  // 그 정시, 그 채널의 행. 처음 만들 때 그 채널이 공개였는지 적는다
  hourRow(open: Open, hour: number, channelId: string) {
    const key = `${hour}|${channelId}`;
    let row = open.hours.get(key);
    if (!row) {
      row = { playId: open.record.id, hour, channelId, guildId: this.guildId, channelPublic: this.isPublic(channelId), playedMs: 0, heardMs: 0, listenerMs: 0, togetherMs: 0 };
      open.hours.set(key, row);
    }
    return row;
  }

  /** 봇의 음성 채널과 듣는 사람이 바뀌었을 수 있다. 바뀌기 전까지의 시간을 먼저 더한다. undetermined: 멤버 캐시에 없어 봇인지 모르는 사람 수 */
  observe(channelId: string | null, listenerIds: Iterable<string>, undetermined = 0) {
    this.guard(() => {
      this.tally();
      const next = new Set(listenerIds);
      const record = this.open?.record;
      if (record) {
        for (const id of next) if (!this.listeners.has(id)) record.listeners.joins++;
        for (const id of this.listeners) if (!next.has(id)) record.listeners.leaves++;
        record.listeners.max = Math.max(record.listeners.max, next.size);
        record.listeners.undetermined = Math.max(record.listeners.undetermined, undetermined);
      }
      this.channelId = channelId;
      this.listeners = next;
    });
  }

  /** 서버 기록을 껐다. 열린 재생과 쓰지 못한 행을 쓰지 않고 버린다 */
  discard() {
    this.guard(() => {
      this.tally();
      this.open = null;
      this.pendingEnd = null;
      this.resumeHint = null;
      this.unsaved.plays.clear();
      this.unsaved.hours.clear();
      this.unsaved.items.clear();
    });
  }

  /** 서버 기록을 다시 켰다. 곡이 재생 중이면 그 곡의 지금 위치부터 새 재생을 연다 */
  restart() {
    this.guard(() => {
      if (this.open || !this.last || !this.resource || !this.recording()) return;
      const at = this.now();
      this.tally(at);
      const { pb, loop } = this.last;
      const itemKey = itemKeyOf(pb.track.audioUrl);
      if (!itemKey) return;
      const item = itemOf(pb.track, itemKey, at);
      this.open = { record: this.newRecord(pb, item, at, loop), item, track: pb.track, hours: new Map(), heardBy: new Map(), sounded: false };
    });
  }

  /** SponsorBlock으로 곡 안의 from부터 to까지 건너뛰었다 */
  skipped(fromMs: number, toMs: number) {
    if (!this.open || toMs <= fromMs) return;
    (this.open.record.extra.skipped ??= []).push([Math.round(fromMs), Math.round(toMs)]);
  }

  /** /replay로 처음부터 다시 들었다(같은 재생) */
  markReplay() {
    if (this.open) this.open.record.replayed = true;
  }

  /** 그 곡을 틀지 못해 넘긴다. 열린 재생이 그 곡의 것이면 다음에 리소스가 바뀌거나 곡이 끝날 때 오류로 닫는다(그사이 옛 리소스가 내는 소리도 센다) */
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
    const record = open.record;
    record.endedAt = at;
    record.endReason = endKindOf(reason);
    record.endPositionMs = positionMs;
    record.listeners.end = this.listeners.size;
    this.stage(open);
    log.debug(L.player.listeningPlayClosed({ track: `"${logTitle(open.track.title)}" (${open.track.platform})`, playedSeconds: Math.round(record.playedMs / 1000), heardSeconds: Math.round(record.heardMs / 1000), maxListeners: record.listeners.max, over30s: record.listeners.over30s, end: record.endReason }));
  }

  // 열린 재생의 지금 값을 쓸 것에 넣는다
  stage(open: Open) {
    if (!open.sounded) return;
    open.record.listeners.over30s = Math.max(open.record.listeners.over30s, [...open.heardBy.values()].filter((ms) => ms > COUNTED_MS).length);
    this.unsaved.items.set(open.item.key, open.item);
    this.unsaved.plays.set(open.record.id, { ...open.record, listeners: { ...open.record.listeners }, extra: { ...open.record.extra } });
    for (const row of open.hours.values()) this.unsaved.hours.set(`${row.playId}|${row.hour}|${row.channelId}`, row);
  }

  /** 쓸 것. 열린 재생의 지금 값도 넣는다. 시간 행은 모두 소리가 난 재생의 것이라 그 재생도 함께 들어 있다(stage) */
  pending(): Required<listening.Batch> {
    if (this.open) this.stage(this.open);
    const { plays, hours, items } = this.unsaved;
    return { plays: [...plays.values()], hours: [...hours.values()], items: [...items.values()] };
  }

  /** 쓸 것을 썼다 */
  saved() {
    this.unsaved.plays.clear();
    this.unsaved.hours.clear();
    this.unsaved.items.clear();
    if (!this.open) ticking.delete(this);
  }

  // 쓸 것을 모두 쓴다. 실패하면 남겨 두고 다음에 다시 쓴다
  flush() {
    const batch = this.pending();
    if (!batch.plays.length) return;
    try {
      this.writeBatch(batch);
      this.saved();
    } catch (error) {
      log.warn(L.player.listeningWriteFailed({ plays: batch.plays.length, error: messageOf(error) }));
    }
  }

  /**
   * 플레이어를 버리거나 봇을 끈다. 지금 위치에서 닫는다. 세션이 재생 id를 들고 있으면 다음 기동, /join이 같은 재생을 다시 연다.
   * 세션 저장보다 뒤에 부른다(닫으면 재생 id가 비어 세션에 들어가지 않는다)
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

  // 기록 쪽 예외가 재생을 막지 않게
  guard(fn: () => void) {
    try {
      fn();
    } catch (error) {
      log.warn(L.player.listeningRecordFailed({ guild: this.guildId, error: messageOf(error) }));
    }
  }
}

/** 기동: 지난 실행이 열어 둔 채 남긴 재생을 마지막으로 쓴 값으로 닫는다. 세션 복원, /join이 이어 트는 재생은 그때 다시 연다. 실패해도 기동은 이어 간다 */
function closeLeftovers(at = Date.now()) {
  try {
    const leftover = listening.openPlays().map((p) => p.id);
    if (leftover.length) listening.closeOpen(leftover, at);
    if (leftover.length) log.info(L.player.listeningLeftoversClosed({ count: leftover.length }));
  } catch (error) {
    log.warn(L.player.listeningLeftoversFailed({ error: messageOf(error) }));
  }
}

export { ListeningRecorder, closeLeftovers, writeHour };
export type { Handed, ResumeHint };
