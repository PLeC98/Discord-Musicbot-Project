// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// mp3 CBR(Info 태그가 있는 Layer III, MPEG-1, 2, 2.5): 프레임 크기가 평균의 내림, 올림 둘뿐이라 바이트로 프레임 번호를 계산할 수 있다.
// 시작 시각 = (프레임 번호 × 프레임 샘플 수 − 버림) / 샘플레이트. 버림은 ffmpeg가 파일 처음에서 버리는 양(LAME 태그의 지연 + 529, mp3dec.c)이다.
// ffmpeg는 인코더 이름이 LAME, Lavf, Lavc일 때만 지연을 읽으므로 그 셋만 받는다. VBR(Xing)의 TOC는 추정값뿐이라 처음부터 받는다.
// 내보내는 스트림은 선택한 프레임부터의 프레임들뿐이다(ID3, Info 프레임 없이. 끝 패딩을 버리지 않아 끝이 몇 ms 길다).

import { L } from "../../infra/log/text.ts";
import type { LogText } from "../../infra/log/log-text.ts";
import { fail, near, nearByEstimate, pastEnd, sameBytes, startTarget, type Plan, type PlanContext } from "./common.ts";

const BR1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const BR2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const RATES: Record<number, number[]> = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };
/** ffmpeg 디코더가 자체적으로 더하는 지연(샘플) */
const DECODER_DELAY = 529;
const KNOWN_ENCODERS = new Set(["LAME", "Lavf", "Lavc"]);
/** 첫 프레임(Info)과 그다음 프레임 헤더를 읽는 양 */
const FIRST_BYTES = 4096;
/** 추정한 위치 앞뒤로 프레임 경계를 찾는 구간 */
const PROBE_BYTES = 192 * 1024;
/** 프레임 경계로 믿으려면 이만큼 이어져야 한다(패딩이 고르게 퍼졌는지도 이만큼 본다) */
const CHAIN = 64;

type Frame = { size: number; bitrate: number; rate: number; spf: number; side: number; reservoir: number; key: number };

/** at의 Layer III 프레임 헤더. key는 같은 스트림인지 볼 값(버전, 레이어, 샘플레이트, 비트레이트) */
function frameAt(b: Buffer, at: number): Frame | null {
  if (at + 4 > b.length || b[at] !== 0xff || (b[at + 1] & 0xe0) !== 0xe0 || ((b[at + 1] >> 1) & 3) !== 1) return null;
  const version = (b[at + 1] >> 3) & 3;
  if (version === 1) return null;
  const lsf = version !== 3;
  const bitrate = (lsf ? BR2 : BR1)[b[at + 2] >> 4];
  const rate = RATES[version][(b[at + 2] >> 2) & 3];
  if (!bitrate || !rate) return null;
  const spf = lsf ? 576 : 1152;
  const mono = b[at + 3] >> 6 === 3;
  return { size: Math.floor((spf * 125 * bitrate) / rate) + ((b[at + 2] >> 1) & 1), bitrate, rate, spf, side: lsf ? (mono ? 9 : 17) : mono ? 17 : 32, reservoir: lsf ? 255 : 511, key: ((b[at + 1] & 0xfe) << 8) | (b[at + 2] & 0xfc) };
}

/** ID3v2를 건너뛴 첫 프레임 위치 */
function audioStartOf(head: Buffer): number {
  if (head.toString("latin1", 0, 3) !== "ID3") return 0;
  return 10 + ((head[6] & 0x7f) << 21) + ((head[7] & 0x7f) << 14) + ((head[8] & 0x7f) << 7) + (head[9] & 0x7f) + (head[5] & 0x10 ? 10 : 0);
}

type Info = { tag: Frame; frames: number; bytes: number; drop: number };

/** 첫 프레임의 Info 태그와 LAME 태그. CBR이 아니거나 ffmpeg가 지연을 읽지 않는 인코더면 그 이유 */
function infoOf(front: Buffer): Info | LogText {
  const tag = frameAt(front, 0);
  if (!tag) return L.player.mp3NoInfo();
  let p = 4 + tag.side;
  const kind = front.toString("latin1", p, p + 4);
  if (kind === "Xing") return L.player.mp3Vbr();
  const flags = front.readUInt32BE(p + 4);
  if (kind !== "Info" || (flags & 3) !== 3) return L.player.mp3NoInfo();
  const frames = front.readUInt32BE(p + 8);
  const bytes = front.readUInt32BE(p + 12);
  p += 16 + (flags & 4 ? 100 : 0) + (flags & 8 ? 4 : 0);
  // LAME 태그: 인코더 이름 9바이트, ... 지연(12비트)과 끝 패딩(12비트)이 21바이트째부터
  if (p + 24 > tag.size || !KNOWN_ENCODERS.has(front.toString("latin1", p, p + 4))) return L.player.mp3EncoderUnknown();
  return { tag, frames, bytes, drop: ((front[p + 21] << 4) | (front[p + 22] >> 4)) + DECODER_DELAY };
}

/**
 * i부터 같은 헤더의 프레임이 CHAIN개 이어지고, 프레임마다 시작 위치가 (번호 × 평균 크기)와 1바이트 안인가.
 * LAME 은 패딩을 고르게 퍼뜨려 모든 프레임이 이 안에 든다. 패딩이 한쪽에 몰린 파일은 반올림한 번호가 한 프레임 어긋날 수 있어 받지 않는다
 */
function chained(window: Buffer, i: number, k: number, cbr: { firstAudio: number; from: number; one: Frame; avg: number }): boolean {
  const { firstAudio, from, one, avg } = cbr;
  let at = i;
  for (let n = 0; n < CHAIN; n++) {
    const f = frameAt(window, at);
    if (!f || f.key !== one.key || Math.abs(from + at - (firstAudio + (k + n) * avg)) >= 1) return false;
    at += f.size;
  }
  return true;
}

/** 구간 안에서 추정한 위치에 가장 가까운 프레임 경계와 그 프레임 번호(위치를 평균 크기로 나눈 반올림이 맞는 것만) */
function boundaryNear(window: Buffer, from: number, estimate: number, cbr: { firstAudio: number; one: Frame; avg: number }): { at: number; k: number } | null {
  const { firstAudio, one, avg } = cbr;
  let best: { at: number; k: number } | null = null;
  for (let i = 0; i < window.length; i++) {
    const k = Math.round((from + i - firstAudio) / avg);
    if (Math.abs(from + i - (firstAudio + k * avg)) >= 1 || !chained(window, i, k, { firstAudio, from, one, avg })) continue;
    // 추정한 위치보다 뒤는 선택하지 않는다(목표를 지나칠 수 있다)
    if (from + i <= estimate && (!best || from + i > best.at)) best = { at: from + i, k };
  }
  return best;
}

function* planMp3(head: Buffer, ctx: PlanContext): Plan {
  const audioStart = audioStartOf(head);
  if (audioStart + FIRST_BYTES > ctx.totalBytes) return fail(L.player.mp3NoInfo());
  const front = audioStart + FIRST_BYTES <= head.length ? head.subarray(audioStart, audioStart + FIRST_BYTES) : yield { from: audioStart, to: audioStart + FIRST_BYTES };
  const info = infoOf(front);
  if (!("tag" in info)) return fail(info);
  const { tag, frames, bytes, drop } = info;
  const one = frameAt(front, tag.size);
  // 버전, 레이어, 샘플레이트가 Info 프레임과 같아야 한다(비트레이트는 다를 수 있다)
  if (!one || (one.key & 0xff0c) !== (tag.key & 0xff0c) || !frames) return fail(L.player.mp3NoInfo());
  // 평균 프레임 크기는 첫 오디오 프레임의 비트레이트로(Info 프레임은 태그를 넣으려고 다른 비트레이트로 쓰일 수 있다)
  const avg = (one.spf * 125 * one.bitrate) / one.rate;
  // 바이트 수가 프레임 수와 맞고 파일 안이어야 한다(잘린 파일은 길이를 믿을 수 없다)
  if (Math.abs(bytes - (tag.size + frames * avg)) > avg || audioStart + bytes > ctx.totalBytes) return fail(L.player.mp3InfoMismatch());
  const firstAudio = audioStart + tag.size;
  const audioEnd = audioStart + bytes;
  const durationMs = ((frames * one.spf - drop) / one.rate) * 1000;
  if (pastEnd(ctx, durationMs)) return fail(L.player.seekPastEnd());
  if (nearByEstimate(ctx, durationMs, firstAudio, audioEnd)) return near();

  // 목표 앞, bit reservoir를 덮는 프레임 수만큼 더 앞의 프레임(프레임마다 헤더와 side info를 뺀 main data만 reservoir를 채운다)
  const back = Math.max(2, Math.ceil(one.reservoir / Math.max(1, Math.floor(avg) - 4 - one.side)));
  const index = Math.floor((((startTarget(ctx) ?? 0) / 1000) * one.rate + drop) / one.spf) - back;
  if (index <= 0) return near();
  const estimate = firstAudio + index * avg;
  const from = Math.max(firstAudio, Math.floor(estimate - PROBE_BYTES / 2));
  const window = yield { from, to: Math.min(audioEnd, from + PROBE_BYTES) };
  const best = boundaryNear(window, from, estimate, { firstAudio, one, avg });
  if (!best) return fail(L.player.mp3NoFrame());
  const startedAtMs = ((best.k * one.spf - drop) / one.rate) * 1000;
  if (startedAtMs < 0) return near();
  const header = window.subarray(best.at - from, best.at - from + 4);
  return { ok: true, layout: { format: "mp3", head: Buffer.alloc(0), zeros: 0, startByte: best.at, endByte: audioEnd, startedAtMs, inputSeek: false, expectStart: sameBytes(header), durationMs } };
}

export { planMp3 };
