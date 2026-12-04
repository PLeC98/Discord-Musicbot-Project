// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// flac(고정 블록): 프레임 헤더의 프레임 번호 × 블록 크기가 곧 시작 샘플이다(RFC 9639 §9.1.5). 프레임을 보간 탐색으로 찾는다.
// SEEKTABLE은 보지 않는다(ffmpeg가 만든 flac에는 없고, 있어도 시각은 프레임 헤더에서 다시 읽어야 한다).
// 프레임은 헤더 CRC-8과 다음 프레임까지의 CRC-16이 맞고 다음 프레임 번호가 하나 큰 것만 믿는다. 내보내는 헤더는 STREAMINFO 하나(앨범 아트 같은 큰 블록은 받지 않는다).

import { L } from "../../infra/log/text.ts";
import { fail, near, interpolate, nearByEstimate, pastEnd, sameBytes, startTarget, type Need, type Plan, type PlanContext } from "./common.ts";

/** 메타데이터 블록 수의 상한 */
const MAX_BLOCKS = 64;
/** 탐색 요청의 상한 */
const MAX_PROBES = 12;
/** 목표 앞 이 시간(ms) 안의 프레임이면 탐색을 멈춘다(더 받는 양은 이만큼이고 출력 쪽 -ss가 처리한다) */
const WINDOW_MS = 10_000;
/** 탐색 구간 하나의 크기(바이트). 프레임 둘이 들게 STREAMINFO의 최대 프레임 크기에 맞춘다 */
const MIN_PROBE_BYTES = 64 * 1024;
const MAX_PROBE_BYTES = 1024 * 1024;
/** 구간 하나에서 이어지지 않은 헤더 후보를 이만큼 확인하면 중단한다(조작한 파일이 헤더 패턴을 심어 시간을 끄는 것을 막는다) */
const MAX_CANDIDATES = 64;
/** 계획 하나가 프레임을 찾는 데 쓰는 일의 상한(헤더를 보는 위치 수 + CRC-16을 계산하는 바이트 수). 넘으면 처음부터 받는다 */
const MAX_WORK = 64 * 1024 * 1024;
/** 다음 프레임 하나를 찾을 때 CRC-16을 계산해 보는 횟수 */
const MAX_CRC_TRIES = 4;

type Info = { block: number; rate: number; channels: number; total: number; maxFrame: number; raw: Buffer };
type Frame = { byte: number; sample: number; header: Buffer };

const CRC8 = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 0x80 ? ((c << 1) ^ 0x07) & 0xff : (c << 1) & 0xff;
  return c;
});
const CRC16 = Array.from({ length: 256 }, (_, n) => {
  let c = n << 8;
  for (let k = 0; k < 8; k++) c = c & 0x8000 ? ((c << 1) ^ 0x8005) & 0xffff : (c << 1) & 0xffff;
  return c;
});
const crc8 = (b: Buffer, from: number, to: number) => {
  let c = 0;
  for (let i = from; i < to; i++) c = CRC8[c ^ b[i]];
  return c;
};
const crc16 = (b: Buffer, from: number, to: number) => {
  let c = 0;
  for (let i = from; i < to; i++) c = ((c << 8) & 0xffff) ^ CRC16[(c >> 8) ^ b[i]];
  return c;
};

function streamInfo(b: Buffer, at: number): Info | null {
  const d = at + 4;
  const min = b.readUInt16BE(d);
  const max = b.readUInt16BE(d + 2);
  const maxFrame = b.readUIntBE(d + 7, 3);
  const rate = (b.readUInt32BE(d + 10) >>> 12) & 0xfffff;
  const channels = ((b[d + 12] >> 1) & 7) + 1;
  const total = (b[d + 13] & 0x0f) * 2 ** 32 + b.readUInt32BE(d + 14);
  if (min !== max || min < 16 || !rate || !total) return null;
  return { block: min, rate, channels, total, maxFrame, raw: Buffer.from(b.subarray(at + 4, at + 4 + 34)) };
}

/** 블록 크기 코드(헤더 셋째 바이트 상위 4비트) → 블록 크기. 6, 7은 헤더 뒤의 값을 읽는다 */
function blockOf(code: number, b: Buffer, at: number): number | null {
  if (code === 1) return 192;
  if (code >= 2 && code <= 5) return 576 << (code - 2);
  if (code === 6) return b[at] + 1;
  if (code === 7) return b.readUInt16BE(at) + 1;
  if (code >= 8) return 256 << (code - 8);
  return null;
}

/** UTF-8 형식 정수(프레임 번호). 값과 바이트 수, 깨졌으면 null */
function codedNumber(b: Buffer, at: number): { value: number; length: number } | null {
  const x = b[at];
  const length = x < 0x80 ? 1 : (x & 0xe0) === 0xc0 ? 2 : (x & 0xf0) === 0xe0 ? 3 : (x & 0xf8) === 0xf0 ? 4 : (x & 0xfc) === 0xf8 ? 5 : (x & 0xfe) === 0xfc ? 6 : 0;
  if (!length) return null;
  let value = length === 1 ? x : x & (0xff >> (length + 1));
  for (let k = 1; k < length; k++) {
    if ((b[at + k] & 0xc0) !== 0x80) return null;
    value = value * 64 + (b[at + k] & 0x3f);
  }
  return { value, length };
}

/** 헤더의 코드가 유효한 값인가(샘플레이트 15, 채널 11 ~ 15, 비트 수 3은 예약, 예약 비트는 0) */
const codesValid = (b: Buffer, i: number) => (b[i + 2] & 0x0f) !== 15 && b[i + 3] >> 4 <= 10 && !(b[i + 3] & 1) && ((b[i + 3] >> 1) & 7) !== 3;
/** 프레임 번호 뒤에 붙는 블록 크기, 샘플레이트 바이트 수 */
const extraBytes = (bsCode: number, srCode: number) => (bsCode === 6 ? 1 : bsCode === 7 ? 2 : 0) + (srCode === 12 ? 1 : srCode === 13 || srCode === 14 ? 2 : 0);

/** i의 프레임 헤더. 고정 블록, 같은 채널 수, 같은 블록 크기, CRC-8이 맞아야 한다. 프레임 번호와 헤더 길이 */
function headerAt(b: Buffer, i: number, info: Info): { number: number; length: number } | null {
  if (i + 16 > b.length || b[i] !== 0xff || b[i + 1] !== 0xf8 || !codesValid(b, i)) return null;
  const number = codedNumber(b, i + 4);
  if (!number) return null;
  const bsCode = b[i + 2] >> 4;
  const block = blockOf(bsCode, b, i + 4 + number.length);
  const end = i + 4 + number.length + extraBytes(bsCode, b[i + 2] & 0x0f);
  if (end >= b.length || crc8(b, i, end) !== b[end]) return null;
  // 마지막 프레임만 짧을 수 있다
  const sizeOk = block === info.block || (block !== null && number.value === Math.floor((info.total - 1) / info.block));
  const chCode = b[i + 3] >> 4;
  return (chCode < 8 ? chCode + 1 : 2) === info.channels && sizeOk ? { number: number.value, length: end + 1 - i } : null;
}

/** 프레임 하나의 크기 상한(STREAMINFO의 최대 프레임 크기, 없으면 압축하지 않은 크기). 다음 프레임을 이 안에서만 찾는다 */
const frameLimit = (info: Info) => Math.min(MAX_PROBE_BYTES, info.maxFrame || info.block * info.channels * 4 + 64);

/** from부터 프레임 번호가 number + 1이고 at부터 그 앞까지 CRC-16이 맞는 다음 프레임 */
function nextFrame(b: Buffer, at: number, from: number, number: number, ctx: { info: Info; work: { left: number } }) {
  const { info, work } = ctx;
  let tries = 0;
  for (let j = from; j < Math.min(b.length, at + frameLimit(info) + 16) && tries < MAX_CRC_TRIES && work.left > 0; j++) {
    work.left--;
    const head = headerAt(b, j, info);
    if (!head || head.number !== number + 1) continue;
    work.left -= j - at;
    if (crc16(b, at, j - 2) === b.readUInt16BE(j - 2)) return { at: j, head };
    tries++;
  }
  return null;
}

/** 구간 안의 프레임들. 다음 프레임 헤더(번호 + 1)와 그 사이의 CRC-16이 맞는 것만, 앞에서부터 이어지는 데까지 */
function framesIn(b: Buffer, base: number, ctx: { info: Info; work: { left: number } }): Frame[] {
  const { info, work } = ctx;
  let candidates = 0;
  for (let i = 0; i < b.length && candidates < MAX_CANDIDATES && work.left > 0; i++) {
    work.left--;
    const out: Frame[] = [];
    let at = i;
    let head = headerAt(b, at, info);
    if (head) candidates++;
    while (head) {
      const next = nextFrame(b, at, at + head.length + 2, head.number, ctx);
      if (!next) break;
      out.push({ byte: base + at, sample: head.number * info.block, header: Buffer.from(b.subarray(at, at + head.length)) });
      ({ at, head } = next);
    }
    if (out.length) return out;
  }
  return [];
}

/** 메타데이터 블록을 건너뛰어 첫 프레임 위치를 찾는다. 먼 블록(앨범 아트 등)은 헤더 4바이트만 읽는다 */
function* audioStartOf(head: Buffer, totalBytes: number): Generator<Need, number | null, Buffer> {
  // 앞부분 밖은 4KB씩 읽어 이어지는 작은 블록의 헤더를 한 요청으로 본다
  let window = { from: 0, bytes: head };
  let at = 4;
  for (let n = 0; n < MAX_BLOCKS && at + 4 <= totalBytes; n++) {
    if (at + 4 > window.from + window.bytes.length) window = { from: at, bytes: yield { from: at, to: Math.min(at + 4096, totalBytes) } };
    const h = window.bytes.subarray(at - window.from, at - window.from + 4);
    at += 4 + h.readUIntBE(1, 3);
    if (h[0] & 0x80) return at < totalBytes ? at : null;
  }
  return null;
}

function* planFlac(head: Buffer, ctx: PlanContext): Plan {
  // 첫 블록은 STREAMINFO다
  if (head.length < 4 + 4 + 34 || (head[4] & 0x7f) !== 0 || head.readUIntBE(5, 3) !== 34) return fail(L.player.flacStreamInfoBad());
  const info = streamInfo(head, 4);
  if (!info) return fail(L.player.flacNotFixedBlock());
  const audioStart = yield* audioStartOf(head, ctx.totalBytes);
  if (audioStart === null) return fail(L.player.flacStreamInfoBad());
  const durationMs = (info.total / info.rate) * 1000;
  if (pastEnd(ctx, durationMs)) return fail(L.player.seekPastEnd());
  if (nearByEstimate(ctx, durationMs, audioStart, ctx.totalBytes)) return near();
  const work = { left: MAX_WORK };
  const found = yield* interpolate({
    lo: { byte: audioStart, at: 0 },
    hi: { byte: ctx.totalBytes, at: info.total },
    want: Math.floor(((startTarget(ctx) ?? 0) / 1000) * info.rate),
    window: Math.floor((WINDOW_MS / 1000) * info.rate),
    probeBytes: Math.min(MAX_PROBE_BYTES, Math.max(MIN_PROBE_BYTES, 2 * frameLimit(info) + 64)),
    totalBytes: ctx.totalBytes,
    maxProbes: MAX_PROBES,
    read: (bytes, base) => {
      const frames = framesIn(bytes, base, { info, work }).map((f) => ({ byte: f.byte, at: f.sample, head: f.header }));
      return { starts: frames, marks: frames };
    },
    empty: L.player.flacNoFrame(),
  });
  if (!("head" in found)) return fail(found);
  return { ok: true, layout: { format: "flac", head: headerOf(info), zeros: 0, startByte: found.byte, endByte: ctx.totalBytes, startedAtMs: (found.at / info.rate) * 1000, inputSeek: false, expectStart: sameBytes(found.head), durationMs } };
}

/** 내보낼 헤더: fLaC와 마지막 블록 플래그를 설정한 STREAMINFO 하나 */
function headerOf(info: Info): Buffer {
  return Buffer.concat([Buffer.from("fLaC", "latin1"), Buffer.from([0x80, 0, 0, 34]), info.raw]);
}

export { planFlac };
