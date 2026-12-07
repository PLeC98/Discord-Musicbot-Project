// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 음원 파일 앞부분의 인덱스(webm Cues, mp4 sidx)로 시간 → 바이트를 안다. 보는 것은 바이트뿐이다(통신 없음).
// 위치를 옮길 때 파일 처음이 아니라 목표 앞의 키프레임(webm 클러스터, mp4 세그먼트)부터 받으려고 쓴다(media/seek-start).
//   webm  EBML → Segment → Info(TimecodeScale), Tracks(오디오 트랙 번호), 첫 클러스터 앞의 Cues. 위치는 Segment 데이터 시작 기준(RFC 9559 §16)
//   mp4   ftyp → moov(여기까지가 헤더) → sidx(version 0, 1, 세그먼트마다 크기, 길이). 세그먼트 시작은 sidx 다음 바이트 + first_offset
// 인덱스가 이상하면(값이 빠짐, 시각이나 바이트가 줄어듦, 파일 밖, 계층형 sidx 등) 없음을 반환한다. 호출부는 그때 파일 처음부터 받는다.

import { L } from "../infra/log/text.ts";
import type { LogText } from "../infra/log/log-text.ts";

type Kind = "webm" | "mp4";
/** 키프레임 하나: 곡 안의 시각(ms)과 파일 안의 바이트. raw는 webm 클러스터의 Timestamp와 비교할 원래 값 */
type Point = { ms: number; byte: number; raw: number };
/** durationMs: 파일이 적은 곡 길이(webm Info의 Duration, mp4는 sidx의 끝). 없으면 null */
type ContainerIndex = { kind: Kind; headerEnd: number; points: Point[]; segment: { at: number; width: number } | null; durationMs: number | null };
/** 인덱스를 읽은 결과: 인덱스, 더 받아야 함(앞에서부터 need 바이트), 인덱스 없음(why에 원인) */
type Read = { ok: true; index: ContainerIndex } | { ok: false; need: number } | { ok: false; why: string | LogText };
type StartPoint = { byte: number; startedAtMs: number; expectStart(bytes: Buffer): boolean };

/** 받은 첫 바이트를 확인하는 데 드는 양(webm: 클러스터 ID, 크기, Timestamp, mp4: 상자 헤더) */
const FIRST_BYTES: Record<Kind, number> = { webm: 32, mp4: 8 };
/** 디코더가 앞 소리 없이 시작하면 처음 수십 ms가 다르다(Opus). 목표보다 이만큼 넘게 앞선 키프레임에서 시작한다 */
const PREROLL_MS = 1000;
/** 인덱스를 받으러 갈 때 앞부분 크기의 상한(4MB) */
const MAX_HEAD_BYTES = 4 * 1024 * 1024;
/** 마지막 키프레임이 곡 길이보다 이만큼 앞이거나 이만큼 뒤면 시간 축을 잘못 읽은 것이다 */
const LAST_POINT_EARLY_MS = 60_000;
const LAST_POINT_LATE_MS = 1000;

const none = (why: string | LogText): Read => ({ ok: false, why });
const need = (bytes: number): Read => (bytes > MAX_HEAD_BYTES ? none(L.player.indexTooLong({ bytes })) : { ok: false, need: bytes });
/** 더 받을 양: 모자란 요소의 끝에 다음 요소 분량(4KB)을 더하고, 적어도 지금의 두 배(요소를 하나씩 알아내며 여러 번 오가지 않게) */
const more = (buf: Buffer, end: number) => Math.max(end + 4096, buf.length * 2);

// ── EBML(webm) ──

const ID = { EBML: 0x1a45dfa3, Segment: 0x18538067, Info: 0x1549a966, TimecodeScale: 0x2ad7b1, Duration: 0x4489, Tracks: 0x1654ae6b, TrackEntry: 0xae, TrackNumber: 0xd7, TrackType: 0x83, Cues: 0x1c53bb6b, CuePoint: 0xbb, CueTime: 0xb3, CueTrackPositions: 0xb7, CueTrack: 0xf7, CueClusterPosition: 0xf1, Cluster: 0x1f43b675, Timestamp: 0xe7 };

/** 가변 길이 정수. keepMarker면 길이 표시 비트를 남긴다(ID). 모든 비트가 1이면 크기 모름(Infinity). 버퍼가 모자라면 null */
function vint(buf: Buffer, at: number, keepMarker: boolean): { value: number; width: number } | null {
  if (at >= buf.length) return null;
  const first = buf[at];
  let width = 1;
  while (width <= 8 && !(first & (0x80 >> (width - 1)))) width++;
  if (width > 8 || at + width > buf.length) return null;
  let value = keepMarker ? first : first & (0xff >> width);
  let allOnes = value === 0xff >> width;
  for (let i = 1; i < width; i++) {
    value = value * 256 + buf[at + i];
    allOnes &&= buf[at + i] === 0xff;
  }
  return { value: !keepMarker && allOnes ? Infinity : value, width };
}

type Element = { id: number; start: number; data: number; size: number; end: number; sizeWidth: number };

function elementAt(buf: Buffer, at: number): Element | null {
  const id = vint(buf, at, true);
  const size = id && vint(buf, at + id.width, false);
  if (!id || !size) return null;
  const data = at + id.width + size.width;
  return { id: id.value, start: at, data, size: size.value, end: data + size.value, sizeWidth: size.width };
}

function uintAt(buf: Buffer, at: number, size: number): number {
  let value = 0;
  for (let i = 0; i < size; i++) value = value * 256 + buf[at + i];
  return value;
}

/** 다 받은 요소의 자식들 */
function* childrenOf(buf: Buffer, parent: Element): Generator<Element> {
  for (let at = parent.data; at < parent.end;) {
    const el = elementAt(buf, at);
    if (!el || !Number.isFinite(el.size) || el.end > parent.end) return;
    yield el;
    at = el.end;
  }
}

/** 자식 하나의 부호 없는 정수 값. 없으면 null */
function childUint(buf: Buffer, parent: Element, id: number): number | null {
  for (const el of childrenOf(buf, parent)) if (el.id === id) return uintAt(buf, el.data, el.size);
  return null;
}

/** 자식 하나의 실수 값(4, 8바이트). 없으면 null */
function childFloat(buf: Buffer, parent: Element, id: number): number | null {
  for (const el of childrenOf(buf, parent)) {
    if (el.id !== id) continue;
    if (el.size === 4) return buf.readFloatBE(el.data);
    if (el.size === 8) return buf.readDoubleBE(el.data);
  }
  return null;
}

/** 오디오 트랙 번호(Tracks의 TrackType 2). 모르면 null */
function audioTrackOf(buf: Buffer, tracks: Element): number | null {
  for (const entry of childrenOf(buf, tracks)) {
    if (entry.id === ID.TrackEntry && childUint(buf, entry, ID.TrackType) === 2) return childUint(buf, entry, ID.TrackNumber);
  }
  return null;
}

/** CuePoint 하나 → 시각(원래 값)과 Segment 기준 위치. 값이 빠졌으면 null(그 항목만 버린다) */
function cueOf(buf: Buffer, point: Element, audioTrack: number | null): { time: number; position: number } | null {
  const time = childUint(buf, point, ID.CueTime);
  let position: number | null = null;
  for (const el of childrenOf(buf, point)) {
    if (el.id !== ID.CueTrackPositions) continue;
    const at = childUint(buf, el, ID.CueClusterPosition);
    const track = childUint(buf, el, ID.CueTrack);
    // 오디오 트랙의 것, 없으면 첫 것
    if (at !== null && (position === null || (audioTrack !== null && track === audioTrack))) position = at;
  }
  return time === null || position === null ? null : { time, position };
}

type WebmParts = { segment: Element; scale: number; duration: number | null; audioTrack: number | null; cues: Element | null; firstCluster: number };

/** Segment의 자식을 첫 클러스터까지 훑는다. 앞부분이 모자라면 더 받아야 할 양 */
function webmParts(buf: Buffer): WebmParts | Read {
  const ebml = elementAt(buf, 0);
  if (!ebml || ebml.id !== ID.EBML || !Number.isFinite(ebml.size)) return none(L.player.notEbml());
  const segment = elementAt(buf, ebml.end);
  if (!segment || segment.id !== ID.Segment) return none(L.player.noSegment());
  let scale = 1_000_000;
  let duration: number | null = null;
  let audioTrack: number | null = null;
  let cues: Element | null = null;
  for (let at = segment.data; ;) {
    const el = elementAt(buf, at);
    if (!el) return need(more(buf, at));
    if (el.id === ID.Cluster) return { segment, scale, duration, audioTrack, cues, firstCluster: el.start };
    if (!Number.isFinite(el.size)) return none(L.player.unsizedBeforeCluster());
    if (el.end > buf.length) return need(more(buf, el.end));
    if (el.id === ID.Info) {
      scale = childUint(buf, el, ID.TimecodeScale) ?? scale;
      duration = childFloat(buf, el, ID.Duration);
    }
    if (el.id === ID.Tracks) audioTrack = audioTrackOf(buf, el);
    if (el.id === ID.Cues) cues = el;
    at = el.end;
  }
}

function readWebm(buf: Buffer, totalBytes: number): Read {
  const parts = webmParts(buf);
  if ("ok" in parts) return parts;
  const { segment, scale, duration, audioTrack, cues, firstCluster } = parts;
  if (!cues) return none(L.player.noCuesBeforeCluster());
  if (!(scale > 0)) return none(L.player.zeroTimecodeScale());
  const points: Point[] = [];
  const seen = new Set<number>();
  for (const el of childrenOf(buf, cues)) {
    const cue = el.id === ID.CuePoint ? cueOf(buf, el, audioTrack) : null;
    // 같은 클러스터 자리가 겹치면 앞의 것
    if (!cue || seen.has(segment.data + cue.position)) continue;
    seen.add(segment.data + cue.position);
    points.push({ ms: (cue.time * scale) / 1e6, byte: segment.data + cue.position, raw: cue.time });
  }
  const durationMs = duration !== null && duration > 0 && Number.isFinite(duration) ? (duration * scale) / 1e6 : null;
  return checked({ kind: "webm", headerEnd: firstCluster, points, segment: { at: segment.start, width: segment.sizeWidth }, durationMs }, totalBytes);
}

// ── ISO BMFF(mp4) ──

type Box = { type: string; start: number; data: number; end: number };

function boxAt(buf: Buffer, at: number): Box | null {
  if (at + 8 > buf.length) return null;
  let size = buf.readUInt32BE(at);
  let header = 8;
  if (size === 1) {
    if (at + 16 > buf.length) return null;
    size = Number(buf.readBigUInt64BE(at + 8));
    header = 16;
  }
  if (size < header) return null;
  return { type: buf.toString("latin1", at + 4, at + 8), start: at, data: at + header, end: at + size };
}

/** sidx → 세그먼트의 시작 바이트, 시각. 계층형(reference_type 1), 값이 이상하면 원인 */
function sidxPoints(buf: Buffer, sidx: Box): Point[] | string | LogText {
  const version = buf[sidx.data];
  if (version > 1) return `sidx version ${version}`;
  const timescale = buf.readUInt32BE(sidx.data + 8);
  if (timescale === 0) return L.player.sidxZeroTimescale();
  let at = sidx.data + 12;
  const wide = version === 1;
  let time = wide ? Number(buf.readBigUInt64BE(at)) : buf.readUInt32BE(at);
  let byte = sidx.end + (wide ? Number(buf.readBigUInt64BE(at + 8)) : buf.readUInt32BE(at + 4));
  at += wide ? 16 : 8;
  const count = buf.readUInt16BE(at + 2);
  at += 4;
  if (count === 0) return L.player.sidxNoEntries();
  if (at + count * 12 > sidx.end) return L.player.sidxOverBox();
  const points: Point[] = [];
  for (let i = 0; i < count; i++, at += 12) {
    const word = buf.readUInt32BE(at);
    if (word & 0x80000000) return L.player.sidxHierarchical();
    points.push({ ms: (time / timescale) * 1000, byte, raw: time });
    byte += word & 0x7fffffff;
    time += buf.readUInt32BE(at + 4);
    if (!Number.isSafeInteger(byte) || !Number.isSafeInteger(time)) return L.player.sidxOverflow();
  }
  points.push({ ms: (time / timescale) * 1000, byte, raw: time }); // 마지막 세그먼트의 끝(검사에만 쓴다)
  return points;
}

function readMp4(buf: Buffer, totalBytes: number): Read {
  let moovEnd: number | null = null;
  for (let at = 0; ;) {
    const box = boxAt(buf, at);
    if (!box) return at + 16 > buf.length ? need(more(buf, at)) : none(L.player.boxBroken());
    if (at === 0 && box.type !== "ftyp") return none(L.player.notFtyp());
    if (box.type === "moof" || box.type === "mdat") return none(L.player.sidxAfterSegment());
    if (box.end > buf.length) return need(more(buf, box.end));
    if (box.type === "moov") moovEnd = box.end;
    if (box.type === "sidx") {
      if (moovEnd === null) return none(L.player.sidxAfterMoov());
      const points = sidxPoints(buf, box);
      if (!Array.isArray(points)) return none(points);
      const end = points.pop()!;
      if (end.byte > totalBytes) return none(L.player.sidxPastFile());
      return checked({ kind: "mp4", headerEnd: moovEnd, points, segment: null, durationMs: end.ms }, totalBytes);
    }
    at = box.end;
  }
}

// ── 함께 ──

/** 시각, 바이트가 늘어나기만 하고 모두 [헤더 끝, 파일 끝) 안인가 */
function checked(index: ContainerIndex, totalBytes: number): Read {
  const { points, headerEnd } = index;
  if (points.length === 0) return none(L.player.indexEmpty());
  for (const [i, p] of points.entries()) {
    if (p.byte < headerEnd || p.byte >= totalBytes) return none(L.player.indexPointPastFile({ byte: p.byte }));
    if (i > 0 && (p.ms <= points[i - 1].ms || p.byte <= points[i - 1].byte)) return none(L.player.indexNotIncreasing());
  }
  return { ok: true, index };
}

/** 파일 앞부분(head)의 인덱스. totalBytes는 파일 전체 크기 */
function readIndex(head: Buffer, totalBytes: number): Read {
  if (head.length >= 4 && head.readUInt32BE(0) === ID.EBML) return readWebm(head, totalBytes);
  if (head.length >= 8 && head.toString("latin1", 4, 8) === "ftyp") return readMp4(head, totalBytes);
  return none(L.player.notWebmOrMp4());
}

/** 헤더로 넣을 바이트. webm은 Segment 크기를 같은 너비의 크기 모름으로 바꾼다(중간을 건너뛰고 넣어도 디먹서가 크기를 따지지 않게) */
function headerOf(head: Buffer, index: ContainerIndex): Buffer {
  const header = Buffer.from(head.subarray(0, index.headerEnd));
  if (index.segment) {
    const at = index.segment.at + 4; // Segment ID는 4바이트
    const { width } = index.segment;
    // 길이 표시 비트 하나와 나머지가 모두 1(EBML의 크기 모름)
    header[at] = (0x100 >> width) | (0xff >> width);
    for (let i = 1; i < width; i++) header[at + i] = 0xff;
  }
  return header;
}

/** 받은 첫 바이트가 그 키프레임의 자리인가. webm은 클러스터와 그 Timestamp, mp4는 moof 상자 */
function startCheck(kind: Kind, point: Point): (bytes: Buffer) => boolean {
  if (kind === "mp4") return (bytes) => bytes.length >= 8 && bytes.toString("latin1", 4, 8) === "moof";
  return (bytes) => {
    const cluster = elementAt(bytes, 0);
    if (!cluster || cluster.id !== ID.Cluster) return false;
    const stamp = elementAt(bytes, cluster.data);
    return !!stamp && stamp.id === ID.Timestamp && stamp.end <= bytes.length && uintAt(bytes, stamp.data, stamp.size) === point.raw;
  };
}

/**
 * 목표 위치에서 받기 시작할 키프레임. 목표보다 PREROLL_MS 넘게 앞선 마지막 것이다. 없으면 이유를 돌려준다(호출부는 파일 처음부터 받는다).
 * 그 바이트가 첫 청크 안이면 처음부터 받는 것과 다르지 않다. 마지막 키프레임이 곡 길이와 크게 다르면 시간 축을 잘못 읽은 것이다
 */
function startPoint(index: ContainerIndex, { targetMs, durationMs, chunkBytes }: { targetMs: number; durationMs: number; chunkBytes: number }): StartPoint | { why: LogText } {
  const last = index.points.at(-1)!;
  if (!(durationMs > 0) || last.ms < durationMs - LAST_POINT_EARLY_MS || last.ms > durationMs + LAST_POINT_LATE_MS) return { why: L.player.lastKeyframeOff({ keyframeMs: Math.round(last.ms), durationMs: Math.round(durationMs) }) };
  const point = index.points.filter((p) => p.ms <= targetMs - PREROLL_MS).at(-1);
  if (!point) return { why: L.player.noKeyframeBefore() };
  if (point.byte < chunkBytes) return { why: L.player.keyframeInFirstChunk() };
  return { byte: point.byte, startedAtMs: Math.round(point.ms), expectStart: startCheck(index.kind, point) };
}

/** 헤더를 받으러 갈 만한가(받기 전에). 목표 바이트를 평균 비트레이트로 추산해 첫 청크 둘 안이면 처음부터 받아도 차이가 없다 */
function worthIndexing({ startMs, durationMs, totalBytes, chunkBytes }: { startMs: number; durationMs: number; totalBytes: number; chunkBytes: number }): boolean {
  if (!(startMs > 0) || !(durationMs > 0) || !(totalBytes > 0)) return false;
  return (startMs / durationMs) * totalBytes >= 2 * chunkBytes;
}

export { readIndex, headerOf, startPoint, worthIndexing, FIRST_BYTES, PREROLL_MS, MAX_HEAD_BYTES };
export type { ContainerIndex, Point, Read, StartPoint, Kind };
