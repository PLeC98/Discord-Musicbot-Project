// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// ogg(Opus, Vorbis): 페이지(page)의 granule로 보간 탐색한다. granule은 그 페이지에서 마지막으로 끝난 패킷의 끝 시각이라,
// 앞 페이지에서 이어지는 패킷이 없는 페이지(continued 아님)에서 시작하고 시작 시각은 바로 앞 페이지의 granule이다.
// Opus도 pre-skip을 빼지 않는다: 이어 붙인 스트림에서도 디코더가 처음 pre-skip만큼을 버려 그만큼이 맞춰진다(ffmpeg 실측).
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

type Page = { byte: number; size: number; granule: number; serial: number; continued: boolean; bos: boolean; header: Buffer };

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
  return { byte: base + i, size, granule: granule < 0n || granule > BigInt(Number.MAX_SAFE_INTEGER) ? -1 : Number(granule), serial: b.readUInt32LE(i + 14), continued: (b[i + 5] & 1) === 1, bos: (b[i + 5] & 2) === 2, header: Buffer.from(b.subarray(i, i + 27)) };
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

type Codec = { rate: number; preSkip: number; serial: number };

/** 첫 페이지(BOS)의 코덱. Opus는 48 kHz와 pre-skip, Vorbis는 식별 헤더의 샘플레이트 */
function codecOf(head: Buffer, page: Page): Codec | null {
  const body = 27 + head[26];
  if (!page.bos) return null;
  // 식별 헤더가 첫 페이지 안에 다 있어야 한다
  if (body + 19 <= page.size && head.toString("latin1", body, body + 8) === "OpusHead") return { rate: 48_000, preSkip: head.readUInt16LE(body + 10), serial: page.serial };
  if (body + 30 <= page.size && head[body] === 1 && head.toString("latin1", body + 1, body + 7) === "vorbis") {
    const rate = head.readUInt32LE(body + 12);
    return rate > 0 && rate <= 768_000 ? { rate, preSkip: 0, serial: page.serial } : null;
  }
  return null;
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
      if (pages < 2) return L.player.oggHeaderBroken();
      return { codec, audioStart: at, header: Buffer.from(head.subarray(0, at)) };
    }
    at += page.size;
    pages++;
  }
}

/** 구간의 페이지들 → 시작할 수 있는 페이지(앞 페이지의 granule을 아는, continued가 아닌 페이지. 시각은 앞 페이지의 granule)와 범위를 좁힐 위치(페이지 끝의 granule) */
function probeOf(bytes: Buffer, base: number, serial: number): Probe {
  const pages = pagesIn(bytes, base);
  if (pages.some((p) => p.serial !== serial)) return { starts: [], marks: [] };
  const starts = pages.slice(1).flatMap((p, k) => (!p.continued && pages[k].granule >= 0 ? [{ byte: p.byte, at: pages[k].granule, head: p.header }] : []));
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
    read: (bytes, base) => probeOf(bytes, base, codec.serial),
    empty: L.player.oggNoPage(),
  });
  if (!("head" in found)) return fail(found);
  return { ok: true, layout: { format: "ogg", head: header, zeros: 0, startByte: found.byte, endByte: ctx.totalBytes, startedAtMs: (found.at / codec.rate) * 1000, inputSeek: false, expectStart: sameBytes(found.head), durationMs } };
}

export { planOgg };
