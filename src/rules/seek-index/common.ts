// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 직접 링크 위치 이동 계획(seek-index/plan)의 형식들이 같이 쓰는 타입과 도구.

import { L } from "../../infra/log/text.ts";
import type { LogText } from "../../infra/log/log-text.ts";
import { PREROLL_MS } from "../container-index.ts";

/** 파일 안의 [from, to) 바이트. 받는 쪽은 정확히 그 바이트를 돌려준다(파일 끝을 넘는 구간은 내지 않는다) */
type Need = { from: number; to: number };
type Expect = { bytes: number; check(head: Buffer): boolean };
/**
 * 열 스트림: head를 먼저, 그 뒤 0을 zeros 바이트, 그 뒤 원본의 [startByte, endByte).
 * startedAtMs: 스트림의 첫 소리가 곡 안의 어디인가(ms, 소수). 남은 차이는 ffmpeg 출력 쪽 -ss.
 * format: 로그용 형식 이름. clock: 남은 차이를 잴 기준 시각(Clock)
 */
type Layout = { format: string; head: Buffer; zeros: number; startByte: number; endByte: number; startedAtMs: number; clock: Clock; expectStart: Expect | null; durationMs: number };
/**
 * ffmpeg가 이어 붙인 스트림에 매기는 시각과 startedAtMs의 관계.
 * source: 스트림이 곡의 원래 시각을 그대로 갖는다(mp4). 입력 앞 -ss로 startedAtMs까지 건너뛴다.
 * stream: ffmpeg가 읽은 스트림의 시작이 startedAtMs다.
 * samples: 디코딩된 첫 샘플이 startedAtMs다. ffmpeg가 매기는 시각을 버리고 샘플 수로 다시 매긴다(Vorbis)
 */
type Clock = "source" | "stream" | "samples";
/** near: 첫 두 청크 안이라 처음부터 받아도 같다(로그로 남길 일이 아니다) */
type Outcome = { ok: true; layout: Layout } | { ok: false; why: string | LogText; near?: boolean };
type Plan = Generator<Need, Outcome, Buffer>;
/** targetMs: 곡 안의 목표 위치. chunkBytes: 받기 청크 크기(이 둘 안이면 처음부터 받는다) */
type PlanContext = { totalBytes: number; targetMs: number; chunkBytes: number };

const fail = (why: string | LogText): Outcome => ({ ok: false, why });
const near = (): Outcome => ({ ok: false, why: L.player.seekNear(), near: true });

/** 받은 첫 바이트가 계획할 때 확인한 바이트와 같은가 */
function sameBytes(bytes: Buffer): Expect {
  const seen = Buffer.from(bytes);
  return { bytes: seen.length, check: (head) => head.length >= seen.length && head.subarray(0, seen.length).equals(seen) };
}

/** 받기 시작할 곡 안의 시각(ms): 목표보다 예열만큼 앞. 그 앞이 곡 처음이면 null(처음부터 받는다) */
function startTarget(ctx: PlanContext): number | null {
  const at = ctx.targetMs - PREROLL_MS;
  return at > 0 ? at : null;
}

/** 곡 길이와 오디오 구간으로 추정한 목표 바이트가 첫 두 청크 안인가(그러면 테이블, 탐색 요청을 하지 않는다) */
function nearByEstimate(ctx: PlanContext, durationMs: number, audioStart: number, audioEnd: number): boolean {
  return audioStart + (ctx.targetMs / durationMs) * (audioEnd - audioStart) < 2 * ctx.chunkBytes;
}

/** 목표가 곡 안인가. 아니면 이 경로로 열 이유가 없다 */
const pastEnd = (ctx: PlanContext, durationMs: number) => !(durationMs > 0) || ctx.targetMs >= durationMs;

/** 파일 앞부분을 to 바이트까지 늘려 받는다(파일 끝과 cap까지만). 더 늘릴 수 없으면 null */
function* headTo(head: Buffer, to: number, totalBytes: number, cap: number): Generator<Need, Buffer | null, Buffer> {
  const end = Math.min(to, totalBytes, cap);
  if (end <= head.length) return null;
  return yield { from: 0, to: end };
}

/** 파일 위치(byte)와 그 위치의 시각(at: 샘플, granule처럼 형식의 단위) */
type Mark = { byte: number; at: number };
/** 탐색 구간 하나를 읽은 것. starts: 시작할 수 있는 위치(at은 그 위치에서 시작하는 오디오의 시각, head는 그 위치의 첫 바이트), marks: 범위를 좁힐 위치 */
type Probe = { starts: Array<Mark & { head: Buffer }>; marks: Mark[] };
type Search = { lo: Mark; hi: Mark; want: number; window: number; probeBytes: number; totalBytes: number; maxProbes: number; read(bytes: Buffer, base: number): Probe; empty: LogText };

/** 구간에서 읽은 위치로 범위를 좁힌다. 좁히기만 한다(구간이 hi 너머까지 읽었거나 시각이 줄어드는 조작한 파일이라도) */
function narrowed(probe: Probe, o: { lo: Mark; hi: Mark; want: number; guess: number }): { lo: Mark; hi: Mark } {
  const below = probe.marks.filter((m) => m.at <= o.want).at(-1);
  const above = probe.marks.find((m) => m.at > o.want);
  const lo = below && below.byte > o.lo.byte && below.byte < o.hi.byte ? below : o.lo;
  // 구간의 첫 위치가 이미 목표 뒤면 그 앞 바이트(guess)까지가 목표 쪽이다
  const hiByte = above ? (above === probe.marks[0] ? o.guess : above.byte) : o.hi.byte;
  return { lo, hi: above && hiByte < o.hi.byte && hiByte > lo.byte ? { byte: hiByte, at: above.at } : o.hi };
}

/**
 * 보간 탐색: 시각이 want 이하이고 want - window 안인 시작 위치를 찾는다. lo, hi 사이를 시각 비례로 추정해 구간을 읽고 범위를 좁힌다.
 * 구간에 읽을 것이 없으면 empty, 범위가 좁혀지지 않거나 maxProbes를 넘으면 중단한다(이유를 돌려준다)
 */
function* interpolate(o: Search): Generator<Need, (Mark & { head: Buffer }) | LogText, Buffer> {
  let { lo, hi } = o;
  for (let n = 0; n < o.maxProbes && hi.at > lo.at && hi.byte > lo.byte; n++) {
    const aim = o.want - o.window / 2;
    const guess = Math.max(lo.byte, Math.min(hi.byte - 1, Math.floor(lo.byte + ((aim - lo.at) / (hi.at - lo.at)) * (hi.byte - lo.byte))));
    const probe = o.read(yield { from: guess, to: Math.min(o.totalBytes, guess + o.probeBytes) }, guess);
    if (!probe.marks.length) return o.empty;
    const start = probe.starts.filter((s) => s.at <= o.want).at(-1);
    if (start && start.at >= o.want - o.window) return start;
    const next = narrowed(probe, { lo, hi, want: o.want, guess });
    if (next.lo.byte === lo.byte && next.hi.byte === hi.byte) break;
    ({ lo, hi } = next);
  }
  return L.player.seekSearchStuck();
}

export { fail, near, sameBytes, startTarget, nearByEstimate, pastEnd, headTo, interpolate };
export type { Mark, Probe };
export type { Need, Expect, Layout, Clock, Outcome, Plan, PlanContext };
