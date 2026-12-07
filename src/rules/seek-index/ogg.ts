// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// ogg(Opus, Vorbis): 페이지(page)의 granule로 보간 탐색한다. granule은 그 페이지에서 마지막으로 끝난 패킷의 끝 시각이라,
// 앞 페이지에서 이어지는 패킷이 없는 페이지(continued 아님)에서 시작한다.
// Opus는 시작 시각이 바로 앞 페이지의 granule이고 pre-skip을 빼지 않는다: 이어 붙인 스트림에서도 디코더가 처음 pre-skip만큼을 버려 그만큼 상쇄된다(ffmpeg 실측).
// Vorbis는 디코딩되는 첫 샘플을 패킷 길이로 계산한다. ffmpeg가 이어 붙인 Vorbis의 첫 프레임에 매기는 시각은 버전마다 달라 의존하지 않는다.
// 길이는 마지막 페이지의 granule(끝부분 요청 한 번). 논리 스트림이 둘 이상이면(이어 붙인 체인, 여러 스트림) 처음부터 받는다.

import { L } from "../../infra/log/text.ts";
import { fail, near, headTo, interpolate, nearByEstimate, pastEnd, sameBytes, startTarget, type Need, type Plan, type PlanContext, type Probe } from "./common.ts";
import type { LogText } from "../../infra/log/log-text.ts";

/** 페이지 하나의 최대 크기(헤더 27 + lacing 값 255 + 255 × 255) */
const MAX_PAGE = 65_307;
/** 헤더 페이지(Opus 태그, Vorbis 설정. 커버 이미지가 포함될 수 있다)의 상한 */
const MAX_HEADER_BYTES = 16 * 1024 * 1024;
const MAX_PROBES = 12;
const WINDOW_MS = 10_000;
/** 탐색 구간 하나의 크기. 가장 큰 페이지 둘이 들어간다(시작 시각은 앞 페이지의 granule이다) */
const PROBE_BYTES = 2 * MAX_PAGE + 1024;
/** 구간 하나에서 CRC가 맞지 않은 페이지 후보를 이만큼 확인하면 중단한다(조작한 파일이 페이지 헤더 패턴을 심어 시간을 끄는 것을 막는다) */
const MAX_CANDIDATES = 64;

type Page = { byte: number; size: number; granule: number; serial: number; continued: boolean; bos: boolean; eos: boolean; header: Buffer };

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n << 24;
  for (let k = 0; k < 8; k++) c = c & 0x80000000 ? (c << 1) ^ 0x04c11db7 : c << 1;
  return c >>> 0;
});

function crcOf(b: Buffer, from: number, to: number): number {
  let c = 0;
  for (let i = from; i < to; i++) {
    // CRC 필드(22 ~ 25)는 0으로 두고 계산한다
    const byte = i - from >= 22 && i - from < 26 ? 0 : b[i];
    c = ((c << 8) ^ CRC[((c >>> 24) ^ byte) & 0xff]) >>> 0;
  }
  return c;
}

/** i의 페이지. 페이지 전체가 b 안에 있고 CRC가 맞아야 한다. budget을 주면 CRC가 틀린 후보마다 하나씩 줄인다 */
function pageAt(b: Buffer, i: number, base: number, budget?: { left: number }): Page | null {
  if (i + 27 > b.length || b[i] !== 0x4f || b.toString("latin1", i, i + 4) !== "OggS" || b[i + 4] !== 0) return null;
  const segments = b[i + 26];
  if (i + 27 + segments > b.length) return null;
  let size = 27 + segments;
  for (let k = 0; k < segments; k++) size += b[i + 27 + k];
  if (i + size > b.length) return null;
  if (crcOf(b, i, i + size) !== b.readUInt32LE(i + 22)) {
    if (budget) budget.left--;
    return null;
  }
  const granule = b.readBigInt64LE(i + 6);
  // 안전한 정수를 넘는 granule은 끝나는 패킷이 없는 것(-1)처럼 다룬다(시각 계산에 쓰지 않는다)
  return { byte: base + i, size, granule: granule < 0n || granule > BigInt(Number.MAX_SAFE_INTEGER) ? -1 : Number(granule), serial: b.readUInt32LE(i + 14), continued: (b[i + 5] & 1) === 1, bos: (b[i + 5] & 2) === 2, eos: (b[i + 5] & 4) === 4, header: Buffer.from(b.subarray(i, i + 27)) };
}

/** i의 페이지를 다 읽으려면 b가 어디까지 있어야 하나. 페이지 헤더가 아니면 null */
function pageEnd(b: Buffer, i: number): number | null {
  if (i + 27 > b.length) return i + 27;
  if (b.toString("latin1", i, i + 4) !== "OggS") return null;
  const segments = b[i + 26];
  if (i + 27 + segments > b.length) return i + 27 + segments;
  let size = 27 + segments;
  for (let k = 0; k < segments; k++) size += b[i + 27 + k];
  return i + size;
}

/** 구간 안의 페이지들. 처음 맞는 페이지부터 이어지는 데까지 */
function pagesIn(b: Buffer, base: number): Page[] {
  const budget = { left: MAX_CANDIDATES };
  for (let i = 0; i + 27 <= b.length && budget.left > 0; i++) {
    let page = pageAt(b, i, base, budget);
    if (!page) continue;
    const out: Page[] = [];
    while (page) {
      out.push(page);
      page = pageAt(b, page.byte - base + page.size, base);
    }
    return out;
  }
  return [];
}

/** Vorbis 패킷 길이를 정하는 정보: 짧은 블록과 긴 블록의 크기(샘플 수), 모드별 긴 블록 사용 여부 */
type VorbisBlocks = { short: number; long: number; longModes: boolean[] };
/** blocks: Vorbis의 블록 정보. 헤더를 다 읽은 뒤 채운다 */
type Codec = { kind: "opus" | "vorbis"; rate: number; preSkip: number; serial: number; blocks: VorbisBlocks | null };

/** 첫 페이지(BOS)의 코덱. Opus는 48 kHz와 pre-skip, Vorbis는 식별 헤더의 샘플레이트 */
function codecOf(head: Buffer, page: Page): Codec | null {
  const body = 27 + head[26];
  if (!page.bos) return null;
  // 식별 헤더가 첫 페이지 안에 다 있어야 한다
  if (body + 19 <= page.size && head.toString("latin1", body, body + 8) === "OpusHead") return { kind: "opus", rate: 48_000, preSkip: head.readUInt16LE(body + 10), serial: page.serial, blocks: null };
  if (body + 30 <= page.size && head[body] === 1 && head.toString("latin1", body + 1, body + 7) === "vorbis") {
    const rate = head.readUInt32LE(body + 12);
    return rate > 0 && rate <= 768_000 ? { kind: "vorbis", rate, preSkip: 0, serial: page.serial, blocks: null } : null;
  }
  return null;
}

/** 헤더 페이지들([0, end))의 앞 패킷 3개 */
function headerPackets(head: Buffer, end: number): Buffer[] {
  const packets: Buffer[] = [];
  let parts: Buffer[] = [];
  for (let at = 0; at < end && packets.length < 3;) {
    const segments = head[at + 26];
    let from = at + 27 + segments;
    for (let k = 0; k < segments && packets.length < 3; k++) {
      const length = head[at + 27 + k];
      parts.push(head.subarray(from, from + length));
      from += length;
      if (length < 255) {
        packets.push(Buffer.concat(parts));
        parts = [];
      }
    }
    at = from;
  }
  return packets;
}

/** Vorbis 식별 헤더와 설정 헤더의 블록 정보. 읽을 수 없으면 null */
function vorbisBlocks(ident: Buffer, setup: Buffer): VorbisBlocks | null {
  if (ident.length < 30) return null;
  const shortBits = ident[28] & 0x0f;
  const longBits = ident[28] >> 4;
  if (shortBits < 6 || longBits > 13 || shortBits > longBits) return null;
  const longModes = longModesOf(setup);
  return longModes ? { short: 1 << shortBits, long: 1 << longBits, longModes } : null;
}

/** 설정 헤더의 모드별 긴 블록 사용 여부. 읽을 수 없으면 null */
function longModesOf(setup: Buffer): boolean[] | null {
  if (setup.length < 8 || setup[0] !== 5 || setup.toString("latin1", 1, 7) !== "vorbis") return null;
  // 비트는 바이트 안에서 낮은 쪽부터 쌓인다
  const bit = (i: number) => (setup[i >> 3] >> (i & 7)) & 1;
  const bits = (from: number, n: number) => {
    let v = 0;
    for (let k = 0; k < n; k++) v |= bit(from + k) << k;
    return v;
  };
  const first = 7 * 8;
  // framing 비트는 패킷 마지막 바이트에 있다(뒤는 바이트를 채우는 0)
  const lastByte = setup[setup.length - 1];
  if (!lastByte) return null;
  const framing = (setup.length - 1) * 8 + 31 - Math.clz32(lastByte);
  // 모드 표는 설정 헤더의 앞 필드를 다 파싱해야 위치를 알 수 있어, ffmpeg처럼 끝의 framing 비트에서 거꾸로 읽는다.
  // 모드 하나는 41비트(blockflag 1, windowtype 16, transformtype 16, mapping 8)이고 windowtype, transformtype은 0, mapping은 64 미만이다.
  // 그 앞 6비트(모드 수 - 1)가 맞는 곳 중 framing 비트에서 가장 먼 곳까지를 모드 표로 본다
  const flags: boolean[] = [];
  let longModes: boolean[] | null = null;
  for (let at = framing - 41; at - 6 >= first && flags.length < 64; at -= 41) {
    if (bits(at + 1, 16) !== 0 || bits(at + 17, 16) !== 0 || bits(at + 33, 8) > 63) break;
    flags.unshift(bit(at) === 1);
    if (bits(at - 6, 6) + 1 === flags.length) longModes = [...flags];
  }
  return longModes;
}

/** Vorbis 오디오 패킷의 블록 크기(첫 바이트의 모드로 정해진다). 오디오 패킷이 아니거나 없는 모드면 null */
function blockOf(blocks: VorbisBlocks, firstByte: number): number | null {
  if (firstByte & 1) return null;
  const mode = (firstByte >> 1) & ((1 << (32 - Math.clz32(blocks.longModes.length - 1))) - 1);
  if (mode >= blocks.longModes.length) return null;
  return blocks.longModes[mode] ? blocks.long : blocks.short;
}

/**
 * Vorbis 페이지(i, continued가 아님)부터 이어 붙인 스트림이 디코딩되는 첫 샘플의 위치. 모르면 null.
 * 디코더는 첫 패킷을 겹칠 앞 블록이 없어 버리고, 그 뒤 패킷마다 (앞 블록 + 이 블록) / 4 샘플을 낸다.
 * 그래서 페이지의 granule(마지막으로 끝난 패킷의 끝)에서 그 페이지의 두 번째 패킷부터 끝까지의 길이를 뺀다
 */
function vorbisStart(b: Buffer, i: number, granule: number, blocks: VorbisBlocks): number | null {
  const segments = b[i + 26];
  const sizes: number[] = [];
  let from = i + 27 + segments;
  let starting = true;
  for (let k = 0; k < segments; k++) {
    const length = b[i + 27 + k];
    if (starting) {
      const size = length > 0 ? blockOf(blocks, b[from]) : null;
      if (size === null) return null;
      sizes.push(size);
    }
    starting = length < 255;
    from += length;
  }
  // 다음 페이지로 이어지는 마지막 패킷은 이 페이지에서 끝나지 않는다
  if (!starting) sizes.pop();
  if (!sizes.length) return null;
  let after = 0;
  for (let k = 1; k < sizes.length; k++) after += (sizes[k - 1] + sizes[k]) / 4;
  return granule - after;
}

/** Vorbis면 헤더 페이지들([0, end))에서 블록 정보를 채운 코덱. 읽을 수 없으면 null */
function withBlocks(codec: Codec, head: Buffer, end: number): Codec | null {
  if (codec.kind !== "vorbis") return codec;
  const [ident, , setup] = headerPackets(head, end);
  const blocks = ident && setup ? vorbisBlocks(ident, setup) : null;
  return blocks ? { ...codec, blocks } : null;
}

/** 헤더 페이지(granule이 0: 헤더 패킷이 끝남, -1: 끝나는 패킷 없음)를 읽어 코덱과 오디오 시작 위치. 아니면 이유 */
function* headerOf(first: Buffer, ctx: PlanContext): Generator<Need, { codec: Codec; audioStart: number; header: Buffer } | LogText, Buffer> {
  let head = first;
  let codec: Codec | null = null;
  let pages = 0;
  for (let at = 0; ;) {
    const end = pageEnd(head, at);
    if (end === null) return L.player.oggHeaderBroken();
    if (end > head.length) {
      const more = yield* headTo(head, Math.max(end, head.length * 2), ctx.totalBytes, MAX_HEADER_BYTES);
      if (!more) return L.player.oggHeaderBroken();
      head = more;
      continue;
    }
    const page = pageAt(head, at, 0);
    if (!page) return L.player.oggHeaderBroken();
    if (at === 0) codec = codecOf(head, page);
    if (!codec) return L.player.oggCodecUnknown();
    if (page.serial !== codec.serial || (at > 0 && page.bos)) return L.player.oggNotSingleStream();
    if (page.granule > 0) {
      // 헤더 패킷(Opus는 OpusHead, OpusTags, Vorbis는 셋)이 첫 페이지 하나에 다 들 수는 없다
      const read = pages < 2 ? null : withBlocks(codec, head, at);
      return read ? { codec: read, audioStart: at, header: Buffer.from(head.subarray(0, at)) } : L.player.oggHeaderBroken();
    }
    at += page.size;
    pages++;
  }
}

/**
 * 구간의 페이지들 → 시작할 수 있는 페이지(continued가 아닌 페이지)와 범위를 좁힐 위치(페이지 끝의 granule).
 * 시작 시각은 Opus면 앞 페이지의 granule, Vorbis면 디코딩되는 첫 샘플. Vorbis의 마지막 페이지(EOS)는 granule이 끝을 자르는 값이라 시작으로 쓰지 않는다
 */
function probeOf(bytes: Buffer, base: number, codec: Codec): Probe {
  const pages = pagesIn(bytes, base);
  if (pages.some((p) => p.serial !== codec.serial)) return { starts: [], marks: [] };
  const { blocks } = codec;
  const startOf = (p: Page, k: number): number | null => {
    if (p.continued) return null;
    if (!blocks) return k > 0 && pages[k - 1].granule >= 0 ? pages[k - 1].granule : null;
    return p.granule >= 0 && !p.eos ? vorbisStart(bytes, p.byte - base, p.granule, blocks) : null;
  };
  const starts = pages.flatMap((p, k) => {
    const at = startOf(p, k);
    return at === null ? [] : [{ byte: p.byte, at, head: p.header }];
  });
  const marks = pages.filter((p) => p.granule >= 0).map((p) => ({ byte: p.byte + p.size, at: p.granule }));
  return { starts, marks };
}

function* planOgg(first: Buffer, ctx: PlanContext): Plan {
  const read = yield* headerOf(first, ctx);
  if (!("codec" in read)) return fail(read);
  const { codec, audioStart, header } = read;
  // 길이: 마지막 페이지의 granule
  const tailFrom = Math.max(audioStart, ctx.totalBytes - MAX_PAGE);
  const tail = yield { from: tailFrom, to: ctx.totalBytes };
  let last: Page | null = null;
  const budget = { left: MAX_CANDIDATES };
  for (let i = tail.length - 27; i >= 0 && !last && budget.left > 0; i--) last = pageAt(tail, i, tailFrom, budget);
  if (!last || last.granule < 0) return fail(L.player.oggNoLength());
  if (last.serial !== codec.serial) return fail(L.player.oggNotSingleStream());
  const durationMs = ((last.granule - codec.preSkip) / codec.rate) * 1000;
  if (pastEnd(ctx, durationMs)) return fail(L.player.seekPastEnd());
  if (nearByEstimate(ctx, durationMs, audioStart, ctx.totalBytes)) return near();
  const found = yield* interpolate({
    lo: { byte: audioStart, at: 0 },
    hi: { byte: ctx.totalBytes, at: last.granule },
    want: ((startTarget(ctx) ?? 0) / 1000) * codec.rate,
    window: (WINDOW_MS / 1000) * codec.rate,
    probeBytes: PROBE_BYTES,
    totalBytes: ctx.totalBytes,
    maxProbes: MAX_PROBES,
    read: (bytes, base) => probeOf(bytes, base, codec),
    empty: L.player.oggNoPage(),
  });
  if (!("head" in found)) return fail(found);
  return { ok: true, layout: { format: "ogg", head: header, zeros: 0, startByte: found.byte, endByte: ctx.totalBytes, startedAtMs: (found.at / codec.rate) * 1000, clock: codec.blocks ? "samples" : "stream", expectStart: sameBytes(found.head), durationMs } };
}

export { planOgg };
