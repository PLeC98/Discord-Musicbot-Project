// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 보통 mp4(fMP4 아님): moov의 테이블(stts, stsc, stsz, stco/co64, elst)로 목표 앞 오디오 샘플의 바이트 위치를 정확히 계산한다.
// mp4는 테이블이 파일 절대 위치를 가리켜 이어 붙이면 읽히지 않는다. 그래서 상자 헤더를 살리고 mdat의 건너뛴 앞부분을 0으로 채워 원래 위치를 지키고,
// ffmpeg가 입력 앞 -ss(선택한 샘플의 시각)로 그 샘플까지 읽어 건너뛴다. 목표 그대로 주면 AAC는 프레임 경계로 붙어 0 ~ 23ms 어긋난다(ffmpeg 실측).
// moov가 뒤에 있으면 파이프로 읽히지 않아 moov를 앞으로 옮기고 모든 트랙의 청크 위치에 옮긴 만큼 더한다(qt-faststart와 같은 일).
// fMP4(sidx, moof)는 인덱스 경로(seek-index/indexed)로 넘긴다.
// moov가 뒤에 있는 파일은 처음부터 틀 때도 moov 옮기기가 필요하다(planFaststart, faststartHead): 파이프로는 moov를 찾은 뒤 mdat으로 돌아갈 수 없다.

import { L } from "../../infra/log/text.ts";
import type { LogText } from "../../infra/log/log-text.ts";
import { fail, near, headTo, nearByEstimate, pastEnd, startTarget, type Need, type Outcome, type Plan, type PlanContext } from "./common.ts";
import { planIndexed } from "./indexed.ts";

/** 최상위 상자 수의 상한 */
const MAX_TOP_BOXES = 64;
/** moov의 상한(16MB. AAC 44.1 kHz는 한 시간에 약 0.6MB) */
const MAX_MOOV_BYTES = 16 * 1024 * 1024;
/** mdat 앞에서 그대로 두는 실제 바이트의 상한. ffmpeg의 형식 탐색이 mdat 첫 패킷을 디코딩해 0이면 오류를 남긴다 */
const MAX_KEEP_BYTES = 1024 * 1024;
/** 그대로 두는 mdat 앞부분의 최소. 샘플 경계까지 늘린다(샘플 중간에서 자르면 그 샘플이 깨진다) */
const KEEP_BYTES = 512;
/** 디코더 예열로 목표 샘플보다 앞에서 실제 바이트를 시작하는 샘플 수(AAC의 앞 패킷 하나) */
const ROLL = 1;

type Box = { type: string; start: number; data: number; end: number };
type Table = { at: number; count: number };
type Track = { audio: boolean; scale: number; duration: number; mediaStart: number | null; stts: Table | null; stsc: Table | null; stsz: { at: number; count: number; fixed: number } | null; stco: { at: number; count: number; wide: boolean } | null; locked: boolean };

/** b 안 at의 상자 헤더. 상자가 limit을 넘거나 깨졌으면 null. size 0은 limit까지 */
function boxAt(b: Buffer, at: number, limit: number): Box | null {
  if (at + 8 > b.length) return null;
  let size = b.readUInt32BE(at);
  let data = at + 8;
  if (size === 1) {
    if (at + 16 > b.length) return null;
    size = Number(b.readBigUInt64BE(at + 8));
    data = at + 16;
  } else if (size === 0) size = limit - at;
  if (size < data - at || at + size > limit || !Number.isSafeInteger(size)) return null;
  return { type: b.toString("latin1", at + 4, at + 8), start: at, data, end: at + size };
}

function* kids(b: Buffer, parent: Box): Generator<Box> {
  for (let at = parent.data; at + 8 <= parent.end;) {
    const box = boxAt(b, at, parent.end);
    if (!box) return;
    yield box;
    at = box.end;
  }
}
const kid = (b: Buffer, parent: Box, type: string) => {
  for (const box of kids(b, parent)) if (box.type === type) return box;
  return null;
};

/** full box(version, flags 4바이트)의 항목 테이블. 항목 수는 상자 크기로 다시 계산한다 */
function table(b: Box, buf: Buffer, entry: number, skip = 0): Table | null {
  const at = b.data + 4 + skip;
  if (at + 4 > b.end) return null;
  const count = buf.readUInt32BE(at);
  if (count > Math.floor((b.end - at - 4) / entry)) return null;
  return { at: at + 4, count };
}

/** mdhd의 시간 단위와 길이 */
function timeOf(b: Buffer, mdhd: Box): { scale: number; duration: number } | null {
  const wide = b[mdhd.data] === 1;
  if (mdhd.data + (wide ? 32 : 20) > mdhd.end) return null;
  return { scale: b.readUInt32BE(mdhd.data + (wide ? 20 : 12)), duration: wide ? Number(b.readBigUInt64BE(mdhd.data + 24)) : b.readUInt32BE(mdhd.data + 16) };
}

/** 편집 목록의 미디어 시작. 하나(media_time ≥ 0, 앞 priming을 건너뜀)이거나 없어야 시각을 그대로 안다. 아니면 null */
function mediaStartOf(b: Buffer, trak: Box): number | null {
  const elst = kid(b, kid(b, trak, "edts") ?? trak, "elst");
  if (!elst) return 0;
  const wide = b[elst.data] === 1;
  const t = table(elst, b, wide ? 20 : 12);
  if (!t || t.count !== 1) return null;
  const start = wide ? Number(b.readBigInt64BE(t.at + 8)) : b.readInt32BE(t.at + 4);
  // 재생 속도는 1(정수 1, 소수 0)이어야 한다
  const rate = b.readUInt32BE(t.at + (wide ? 16 : 8));
  return Number.isSafeInteger(start) && start >= 0 && rate === 0x00010000 ? start : null;
}

/** 샘플 크기 테이블. 모든 샘플이 같은 크기면 fixed에 그 크기(항목 없음) */
function stszOf(b: Buffer, box: Box | null): Track["stsz"] {
  if (!box || box.data + 8 > box.end) return null;
  const fixed = b.readUInt32BE(box.data + 4);
  const t = table(box, b, fixed ? 0 : 4, 4);
  return t && { ...t, fixed };
}

/** 청크 위치 테이블(stco는 32비트, co64는 64비트) */
function stcoOf(b: Buffer, box: Box | null): Track["stco"] {
  const wide = box?.type === "co64";
  const t = box && table(box, b, wide ? 8 : 4);
  return t && { ...t, wide };
}

/** 테이블 상자들. 없거나 항목 수가 상자보다 크면 그 필드가 null */
function tablesOf(b: Buffer, stbl: Box): Pick<Track, "stts" | "stsc" | "stsz" | "stco" | "locked"> {
  const box = (type: string) => kid(b, stbl, type);
  const stsd = box("stsd");
  const entry = stsd && stsd.data + 16 <= stsd.end ? b.toString("latin1", stsd.data + 12, stsd.data + 16) : "";
  const stts = box("stts");
  const stsc = box("stsc");
  return {
    stts: stts && table(stts, b, 8),
    stsc: stsc && table(stsc, b, 12),
    stsz: stszOf(b, box("stsz")),
    stco: stcoOf(b, box("stco") ?? box("co64")),
    // 암호화된 파일은 열지 않는다
    locked: entry === "enca" || entry === "drms",
  };
}

function trackOf(b: Buffer, trak: Box): Track | null {
  const mdia = kid(b, trak, "mdia");
  const mdhd = mdia && kid(b, mdia, "mdhd");
  const hdlr = mdia && kid(b, mdia, "hdlr");
  const stbl = mdia && kid(b, kid(b, mdia, "minf") ?? mdia, "stbl");
  const time = mdhd && timeOf(b, mdhd);
  if (!hdlr || !stbl || !time || hdlr.data + 12 > hdlr.end) return null;
  return { audio: b.toString("latin1", hdlr.data + 8, hdlr.data + 12) === "soun", ...time, mediaStart: mediaStartOf(b, trak), ...tablesOf(b, stbl) };
}

/** stts를 순회해 미디어 시각 want가 든 샘플과 그 샘플의 시각. 테이블 밖이면 null */
function sampleAtTime(b: Buffer, stts: Table, want: number): { sample: number; time: number } | null {
  let sample = 0;
  let time = 0;
  for (let k = 0; k < stts.count; k++) {
    const count = b.readUInt32BE(stts.at + k * 8);
    const delta = b.readUInt32BE(stts.at + k * 8 + 4);
    if (delta > 0 && time + count * delta > want) {
      const n = Math.floor((want - time) / delta);
      return { sample: sample + n, time: time + n * delta };
    }
    sample += count;
    time += count * delta;
    if (!Number.isSafeInteger(time)) return null;
  }
  return null;
}

/** 샘플 n이 든 청크와 그 청크의 첫 샘플. stsc의 첫 청크 번호는 1부터 늘어나야 한다 */
function chunkOf(b: Buffer, stsc: Table, chunks: number, n: number): { chunk: number; first: number } | null {
  let acc = 0;
  for (let k = 0; k < stsc.count; k++) {
    const fc = b.readUInt32BE(stsc.at + k * 12) - 1;
    const per = b.readUInt32BE(stsc.at + k * 12 + 4);
    const next = k + 1 < stsc.count ? b.readUInt32BE(stsc.at + (k + 1) * 12) - 1 : chunks;
    if (per === 0 || next <= fc || (k === 0 && fc !== 0) || next > chunks) return null;
    if (acc + (next - fc) * per > n) {
      const chunk = fc + Math.floor((n - acc) / per);
      return { chunk, first: acc + (chunk - fc) * per };
    }
    acc += (next - fc) * per;
  }
  return null;
}

const offsetOf = (b: Buffer, stco: NonNullable<Track["stco"]>, chunk: number) => (stco.wide ? Number(b.readBigUInt64BE(stco.at + chunk * 8)) : b.readUInt32BE(stco.at + chunk * 4));
const sizeOf = (b: Buffer, stsz: NonNullable<Track["stsz"]>, n: number) => stsz.fixed || b.readUInt32BE(stsz.at + n * 4);

/** 샘플 n의 파일 안 바이트 */
function byteOf(b: Buffer, t: Track, n: number): number | null {
  const stco = t.stco!;
  const stsz = t.stsz!;
  if (n >= stsz.count) return null;
  const where = chunkOf(b, t.stsc!, stco.count, n);
  if (!where || where.chunk >= stco.count) return null;
  let at = offsetOf(b, stco, where.chunk);
  // 모든 샘플이 같은 크기면 곱으로(조작한 표의 샘플 수가 수십억이어도 돌지 않는다). 아니면 표 항목 수가 상자 크기로 묶여 있다
  if (stsz.fixed) return at + (n - where.first) * stsz.fixed;
  for (let k = where.first; k < n; k++) at += sizeOf(b, stsz, k);
  return at;
}

/** 최상위 상자들. 앞부분 밖의 상자는 헤더만 읽는다. fMP4면 "fragmented" */
function* topBoxes(first: Buffer, totalBytes: number): Generator<Need, Box[] | "fragmented" | null, Buffer> {
  const top: Box[] = [];
  // 앞부분 밖은 4KB씩 읽어 이어지는 작은 상자(free 뒤의 mdat 등)의 헤더를 한 요청으로 본다
  let window = { from: 0, bytes: first };
  // 끝에 남은, 상자 헤더 크기도 안 되는 바이트는 무시한다
  for (let at = 0; totalBytes - at >= 8;) {
    if (top.length >= MAX_TOP_BOXES) return null;
    const want = Math.min(at + 16, totalBytes);
    if (at < window.from || want > window.from + window.bytes.length) window = { from: at, bytes: yield { from: at, to: Math.min(at + 4096, totalBytes) } };
    const bytes = window.bytes.subarray(at - window.from, want - window.from);
    const box = boxAt(bytes, 0, totalBytes - at);
    if (!box || (at === 0 && box.type !== "ftyp")) return null;
    if (box.type === "moof" || box.type === "sidx") return "fragmented";
    top.push({ type: box.type, start: at, data: at + (box.data - box.start), end: at + (box.end - box.start) });
    at += box.end - box.start;
  }
  return top;
}

/** 샘플 k의 ROLL개 앞 샘플(디코더 예열)의 바이트. 샘플 k가 그보다 뒤에 있어야 0으로 채운 구간에 들지 않는다. 아니면 null */
function rollByteOf(moov: Buffer, audio: Ready, k: number): number | null {
  const at = byteOf(moov, audio, Math.max(0, k - ROLL));
  const target = byteOf(moov, audio, k);
  return at !== null && target !== null && target >= at ? at : null;
}

type Start = { sampleAt: number; keepEnd: number; startedAtMs: number; durationMs: number };
/** 테이블이 다 있는 오디오 트랙 */
type Ready = Track & { mediaStart: number } & { [K in "stts" | "stsc" | "stsz" | "stco"]: NonNullable<Track[K]> };

/** 목표 앞 샘플(디코더 예열로 ROLL개 앞)의 바이트와 그대로 둘 mdat 앞부분의 끝(첫 오디오 청크의 앞 샘플들, 샘플 경계) */
function startOf(moov: Buffer, audio: Ready, mdat: Box, ctx: PlanContext): Start | Outcome {
  const { mediaStart } = audio;
  const durationMs = (audio.duration / audio.scale) * 1000;
  if (pastEnd(ctx, durationMs)) return fail(L.player.seekPastEnd());
  if (nearByEstimate(ctx, durationMs, mdat.data, mdat.end)) return near();
  const found = sampleAtTime(moov, audio.stts, ((startTarget(ctx) ?? 0) / 1000) * audio.scale + mediaStart);
  if (!found || found.sample >= audio.stsz.count) return fail(L.player.seekPastEnd());
  if (found.time < mediaStart) return near();
  const sampleAt = rollByteOf(moov, audio, found.sample);
  const firstChunk = offsetOf(moov, audio.stco, 0);
  let keepEnd = firstChunk;
  for (let n = 0; keepEnd - firstChunk < KEEP_BYTES && n < audio.stsz.count; n++) keepEnd += sizeOf(moov, audio.stsz, n);
  if (sampleAt === null || firstChunk < mdat.data || sampleAt >= mdat.end || keepEnd > mdat.end) return fail(L.player.mp4TableBroken());
  if (keepEnd - mdat.data > MAX_KEEP_BYTES) return fail(L.player.mp4Layout());
  if (sampleAt <= keepEnd) return near();
  return { sampleAt, keepEnd, startedAtMs: ((found.time - mediaStart) / audio.scale) * 1000, durationMs };
}

/** moov를 앞으로 옮긴 만큼(delta) 모든 트랙의 청크 위치에 더한다(moov를 고쳐 쓴다). 못 하면 이유 */
function relocate(moov: Buffer, tracks: Array<{ box: Box; track: Track | null }>, delta: number, totalBytes: number): LogText | null {
  for (const { box, track } of tracks) {
    if (!track?.stco) {
      if (kid(moov, box, "mdia")) return L.player.mp4TableBroken();
      continue;
    }
    const { stco } = track;
    for (let c = 0; c < stco.count; c++) {
      const offset = offsetOf(moov, stco, c);
      if (offset > totalBytes) return L.player.mp4TableBroken();
      const moved = offset + delta;
      if (moved < 0 || (!stco.wide && moved > 0xffffffff)) return L.player.mp4OffsetTooLarge();
      if (stco.wide) moov.writeBigUInt64BE(BigInt(moved), stco.at + c * 8);
      else moov.writeUInt32BE(moved, stco.at + c * 4);
    }
  }
  return null;
}

/** 오디오 트랙. 둘 이상이면 열지 않는다(ffmpeg 는 채널이 많은 쪽을 골라 이 표의 트랙과 다를 수 있다). 열 수 없으면 이유 */
function audioOf(tracks: Array<{ track: Track | null }>): Ready | LogText {
  const audios = tracks.filter((x) => x.track?.audio);
  if (audios.length > 1) return L.player.mp4ManyAudioTracks();
  const audio = audios[0]?.track;
  if (!audio || audio.locked) return L.player.mp4NoAudioTrack();
  const { mediaStart, stts, stsc, stsz, stco } = audio;
  if (mediaStart === null) return L.player.mp4EditList();
  if (!audio.scale || !stts || !stsc || !stsz || !stco?.count) return L.player.mp4TableBroken();
  return { ...audio, mediaStart, stts, stsc, stsz, stco };
}

/** 내보낼 헤더. moov가 앞이면 [0, keepEnd) 그대로, 뒤면 ftyp + moov(옮김) + mdat 헤더 + 실제 앞부분 */
function* headOf(first: Buffer, ctx: PlanContext, at: { ftyp: Box; moovBox: Box; mdat: Box; keepEnd: number }, moov: Buffer, tracks: Array<{ box: Box; track: Track | null }>): Generator<Need, Buffer | LogText, Buffer> {
  const { ftyp, moovBox, mdat, keepEnd } = at;
  if (moovBox.start < mdat.start) {
    const head = keepEnd <= first.length ? first : yield* headTo(first, keepEnd, ctx.totalBytes, keepEnd);
    return head ? Buffer.from(head.subarray(0, keepEnd)) : L.player.mp4TableBroken();
  }
  if (ftyp.end > first.length) return L.player.mp4BoxBroken();
  const lead = yield { from: mdat.start, to: keepEnd };
  const moved = relocate(moov, tracks, ftyp.end - ftyp.start + moov.length - mdat.start, ctx.totalBytes);
  return moved ?? Buffer.concat([first.subarray(ftyp.start, ftyp.end), moov, lead]);
}

function* planMp4(first: Buffer, ctx: PlanContext): Plan {
  const top = yield* topBoxes(first, ctx.totalBytes);
  if (top === "fragmented") return yield* planIndexed(first, ctx);
  if (!top) return fail(L.player.mp4BoxBroken());
  const moovBox = top.find((x) => x.type === "moov");
  const mdats = top.filter((x) => x.type === "mdat");
  if (!moovBox || mdats.length !== 1) return fail(L.player.mp4Layout());
  if (moovBox.end - moovBox.start > MAX_MOOV_BYTES) return fail(L.player.mp4MoovTooLarge());
  const mdat = mdats[0];
  const moov = Buffer.from(moovBox.end <= first.length ? first.subarray(moovBox.start, moovBox.end) : yield { from: moovBox.start, to: moovBox.end });
  const tracks = [...kids(moov, { type: "moov", start: 0, data: moovBox.data - moovBox.start, end: moov.length })].filter((x) => x.type === "trak").map((box) => ({ box, track: trackOf(moov, box) }));
  const audio = audioOf(tracks);
  if (!("stts" in audio)) return fail(audio);
  const start = startOf(moov, audio, mdat, ctx);
  if ("ok" in start) return start;
  const head = yield* headOf(first, ctx, { ftyp: top[0], moovBox, mdat, keepEnd: start.keepEnd }, moov, tracks);
  if (!Buffer.isBuffer(head)) return fail(head);
  return { ok: true, layout: { format: "mp4", head, zeros: start.sampleAt - start.keepEnd, startByte: start.sampleAt, endByte: mdat.end, startedAtMs: start.startedAtMs, inputSeek: true, expectStart: null, durationMs: start.durationMs } };
}

/** 앞부분만 보고 moov가 mdat 뒤에 있는 mp4인가. ftyp으로 시작하고 moov보다 mdat을 먼저 만나면 그 ftyp과 mdat. 아니거나 앞부분으로 알 수 없으면 null */
function moovAtEnd(head: Buffer, totalBytes: number): { ftyp: Box; mdat: Box } | null {
  let ftyp: Box | null = null;
  for (let at = 0, n = 0; at + 16 <= head.length && n < MAX_TOP_BOXES; n++) {
    const box = boxAt(head.subarray(at, at + 16), 0, totalBytes - at);
    if (!box || (at === 0 && box.type !== "ftyp")) return null;
    const placed = { type: box.type, start: at, data: at + (box.data - box.start), end: at + (box.end - box.start) };
    if (box.type === "ftyp") ftyp = placed;
    if (box.type === "moov" || box.type === "moof" || box.type === "sidx") return null;
    // mdat이 파일 끝까지면(크기 0) 뒤에 moov가 없다
    if (box.type === "mdat") return ftyp && placed.end < totalBytes ? { ftyp, mdat: placed } : null;
    at = placed.end;
  }
  return null;
}

/**
 * moov가 뒤에 있는 mp4를 처음부터 틀 헤더: ftyp + moov(앞으로 옮겨 모든 트랙의 청크 위치에 옮긴 만큼 더함) + mdat 헤더.
 * 그 뒤에 원본의 mdat 내용을 그대로 이으면 된다. 못 하면 이유
 */
function faststartHead(ftyp: Buffer, moovBytes: Buffer, mdatHead: Buffer, mdatStart: number, totalBytes: number): Buffer | LogText {
  const moov = Buffer.from(moovBytes);
  const box = boxAt(moov, 0, moov.length);
  if (!box || box.type !== "moov" || box.end !== moov.length) return L.player.mp4BoxBroken();
  const tracks = [...kids(moov, { type: "moov", start: 0, data: box.data, end: moov.length })].filter((x) => x.type === "trak").map((trak) => ({ box: trak, track: trackOf(moov, trak) }));
  if (!tracks.some((x) => x.track?.audio)) return L.player.mp4NoAudioTrack();
  const moved = relocate(moov, tracks, ftyp.length + moov.length - mdatStart, totalBytes);
  return moved ?? Buffer.concat([ftyp, moov, mdatHead]);
}

/** moov가 뒤에 있는 mp4를 처음부터: moov를 Range로 받아 앞으로 옮긴 헤더와 원본 mdat 내용. 시작 시각은 0(나머지는 출력 쪽 -ss) */
function* planFaststart(first: Buffer, ctx: PlanContext): Plan {
  const top = yield* topBoxes(first, ctx.totalBytes);
  if (top === "fragmented" || !top) return fail(L.player.mp4BoxBroken());
  const moovBox = top.find((x) => x.type === "moov");
  const mdats = top.filter((x) => x.type === "mdat");
  if (!moovBox || mdats.length !== 1 || moovBox.start < mdats[0].start) return fail(L.player.mp4Layout());
  if (moovBox.end - moovBox.start > MAX_MOOV_BYTES) return fail(L.player.mp4MoovTooLarge());
  const [ftyp, mdat] = [top[0], mdats[0]];
  if (ftyp.end > first.length) return fail(L.player.mp4BoxBroken());
  const moov = yield { from: moovBox.start, to: moovBox.end };
  const mdatHead = yield { from: mdat.start, to: mdat.data };
  const head = faststartHead(first.subarray(ftyp.start, ftyp.end), moov, mdatHead, mdat.start, ctx.totalBytes);
  if (!Buffer.isBuffer(head)) return fail(head);
  return { ok: true, layout: { format: "mp4", head, zeros: 0, startByte: mdat.data, endByte: mdat.end, startedAtMs: 0, inputSeek: false, expectStart: null, durationMs: 0 } };
}

export { planMp4, planFaststart, moovAtEnd, faststartHead };
