// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 위치를 옮길 때 받기 시작할 위치를 구한다: 파일 앞부분(헤더, 인덱스)을 받아 목표 앞의 키프레임 바이트를 찾는다.
//   seekStart   유튜브의 webm, m4a(rules/container-index). 곡 길이는 yt-dlp가 안다
//   seekDirect  직접 링크 파일(rules/seek-index). 형식의 계획이 달라는 구간을 Range로 받아 넘긴다(가드, If-Range는 호출부의 요청 함수가 맡는다)
// 결과가 없으면(가까운 위치, 인덱스 없음, 받지 못함) 호출부는 파일 처음부터 받는다.
// 여기서는 로그를 남기지 않고 이유를 돌려준다(여는 쪽이 한 번 남긴다).

import { readIndex, headerOf, startPoint, worthIndexing, FIRST_BYTES } from "../rules/container-index.ts";
import { planDirectSeek, planFromStart, type Layout, type Need } from "../rules/seek-index/plan.ts";
import { messageOf } from "../rules/error-kind.ts";
import { refusedStatus } from "./input-health.ts";
import type { RangeFetch } from "./chunked-stream.ts";
import type { LogText } from "../infra/log/log-text.ts";
import { L } from "../infra/log/text.ts";
import { logTextError } from "../infra/log/log-text.ts";

type SeekRequest = { url: string; headers: Record<string, string>; totalBytes: number; startMs: number; durationMs: number; chunkBytes: number };
type SeekStart = { header: Buffer; startByte: number; startedAtMs: number; expectStart: { bytes: number; check(head: Buffer): boolean } };
/**
 * near: 가까운 위치라 조회하지 않았다(남길 일이 아니다). slow: 헤더 요청이 한도를 넘었다(그만큼 늦어졌다). failed: 헤더를 받지 못했다(시간 초과와 다르다. 재생 입력이 warn으로 알린다).
 * refused: 주소가 4xx로 막혔다(그 상태 코드). 처음부터 받는 요청도 같은 주소, 같은 헤더라 똑같이 막힌다
 */
type SeekAnswer = { ok: true; start: SeekStart } | { ok: false; why: string | LogText; near?: boolean; slow?: boolean; failed?: boolean; refused?: number };
type SeekOptions = { fetchImpl?: RangeFetch; timeoutMs?: number; headBytes?: number };
/**
 * 직접 링크: head는 첫 응답에서 읽은 파일 앞부분, ifRange는 첫 응답의 검증값, fetchImpl은 가드를 거치는 Range 요청.
 * fromStart: 위치를 선택하지 않고 moov가 뒤에 있는 mp4를 처음부터 틀 스트림을 만든다(rules/seek-index의 planFromStart)
 */
type DirectSeekRequest = { url: string; head: Buffer; totalBytes: number; startMs: number; chunkBytes: number; ifRange: string; fetchImpl: RangeFetch; fromStart?: boolean };
type DirectSeekAnswer = { ok: true; layout: Layout } | { ok: false; why: string | LogText; near?: boolean; slow?: boolean; failed?: boolean };

/** 헤더, 인덱스를 처음 받는 양. 아주 긴 곡도 대개 이 안에 든다(넘으면 아래 횟수만큼 더 받는다) */
const HEAD_BYTES = 64 * 1024;
/** 인덱스가 처음 받은 양보다 길 때 더 받는 횟수 */
const MORE_HEAD_TRIES = 3;
/** 헤더 요청 전체(더 받는 것까지)의 한도. 보통 걸리는 시간보다 훨씬 길게 잡는다 */
const HEAD_TIMEOUT_MS = 3000;
/** 직접 링크 한 번 열기의 요청 수 상한(앞부분, 끝부분, 탐색 요청을 합쳐) */
const DIRECT_MAX_REQUESTS = 15;
/** 직접 링크 계획 한 번이 내는 구간 수의 상한(앞부분에서 바로 주는 것까지) */
const DIRECT_MAX_STEPS = 256;
/** 직접 링크 계획이 받는 바이트 합의 상한(mp4 moov 16MB와 그 앞뒤, 탐색 구간) */
const DIRECT_MAX_BYTES = 24 * 1024 * 1024;

/** 앞부분 [0, bytes)를 받는다. 206이 아니면 그 상태를 던진다 */
async function headOf(url: string, headers: Record<string, string>, bytes: number, fetchImpl: RangeFetch, signal: AbortSignal): Promise<Buffer> {
  const res = await fetchImpl(url, { headers: { ...headers, Range: `bytes=0-${bytes - 1}` }, signal });
  if (res.status !== 206 || !res.body) throw Object.assign(logTextError(L.player.headerHttpFailed({ status: res.status })), { status: res.status });
  const reader = res.body.getReader();
  const chunks: Buffer[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(Buffer.from(value));
    length += value.length;
    if (length >= bytes) break;
  }
  return Buffer.concat(chunks).subarray(0, bytes);
}

async function seekStart(request: SeekRequest, { fetchImpl = fetch as unknown as RangeFetch, timeoutMs = HEAD_TIMEOUT_MS, headBytes = HEAD_BYTES }: SeekOptions = {}): Promise<SeekAnswer> {
  const { url, headers, totalBytes, startMs, durationMs, chunkBytes } = request;
  if (!worthIndexing({ startMs, durationMs, totalBytes, chunkBytes })) return { ok: false, why: L.player.seekNear(), near: true };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(logTextError(L.player.headerRequestTimedOut({ seconds: timeoutMs / 1000 }))), timeoutMs);
  try {
    let head = await headOf(url, headers, Math.min(headBytes, totalBytes), fetchImpl, controller.signal);
    let read = readIndex(head, totalBytes);
    // 인덱스가 처음 받은 양보다 길다(아주 긴 곡). 모자란 만큼 더 받는다(몇 번까지)
    for (let more = 0; more < MORE_HEAD_TRIES && !read.ok && "need" in read; more++) {
      head = await headOf(url, headers, Math.min(read.need, totalBytes), fetchImpl, controller.signal);
      read = readIndex(head, totalBytes);
    }
    if (!read.ok) return { ok: false, why: "need" in read ? L.player.seekIndexBeyondHead() : read.why };
    const point = startPoint(read.index, { targetMs: startMs, durationMs, chunkBytes });
    if ("why" in point) return { ok: false, why: point.why };
    return { ok: true, start: { header: headerOf(head, read.index), startByte: point.byte, startedAtMs: point.startedAtMs, expectStart: { bytes: FIRST_BYTES[read.index.kind], check: point.expectStart } } };
  } catch (error) {
    if (controller.signal.aborted) return { ok: false, why: L.player.headerRequestTimedOut({ seconds: timeoutMs / 1000 }), slow: true };
    const refused = refusedStatus(error);
    if (refused) return { ok: false, why: messageOf(error), refused };
    return { ok: false, why: L.player.headerFetchFailed({ error: messageOf(error) }), failed: true };
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

/** [from, to)를 Range로 받는다. 206, 그 구간, 전체 크기, 본문 길이가 맞지 않으면 예외를 던진다 */
async function rangeOf(file: Pick<DirectSeekRequest, "url" | "totalBytes" | "ifRange" | "fetchImpl">, from: number, to: number, signal: AbortSignal): Promise<Buffer> {
  const { url, totalBytes, ifRange, fetchImpl } = file;
  // 다 읽으면 이 요청의 응답만 닫는다(전체 신호는 계획이 끝날 때 닫는다)
  const one = new AbortController();
  const stop = () => one.abort(signal.reason);
  signal.addEventListener("abort", stop, { once: true });
  try {
    return await readRange(await fetchImpl(url, { headers: { Range: `bytes=${from}-${to - 1}`, "If-Range": ifRange }, signal: one.signal }), from, to, totalBytes);
  } finally {
    signal.removeEventListener("abort", stop);
    one.abort();
  }
}

/** 받은 응답이 요청한 구간이면 그 바이트 */
async function readRange(res: Awaited<ReturnType<RangeFetch>>, from: number, to: number, totalBytes: number): Promise<Buffer> {
  const contentRange = res.headers.get?.("content-range") ?? "";
  const [, start, end, total] = /^bytes\s+(\d+)-(\d+)\/(\d+)$/i.exec(contentRange) ?? [];
  const bad = () => logTextError(L.player.seekRangeBad({ status: res.status, contentRange, bytes: 0 }));
  if (res.status !== 206 || !res.body || Number(start) !== from || Number(end) !== to - 1 || Number(total) !== totalBytes) throw bad();
  const reader = res.body.getReader();
  const chunks: Buffer[] = [];
  let length = 0;
  while (length < to - from) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(Buffer.from(value));
    length += value.length;
  }
  if (length < to - from) throw logTextError(L.player.seekRangeBad({ status: res.status, contentRange, bytes: length }));
  return Buffer.concat(chunks).subarray(0, to - from);
}

/**
 * 직접 링크 파일에서 받기 시작할 위치. 형식의 계획(rules/seek-index)이 달라는 구간을 받아 넘긴다.
 * 파일 앞부분은 이어 붙여 두고(앞에서부터 이어지는 구간은 모자란 만큼만 받는다), 요청 수, 바이트 합, 시간에 한도를 둔다.
 * 실패해도 던지지 않는다(호출부는 처음부터 받는다)
 */
async function seekDirect(request: DirectSeekRequest, { timeoutMs = HEAD_TIMEOUT_MS }: { timeoutMs?: number } = {}): Promise<DirectSeekAnswer> {
  const { totalBytes, startMs, chunkBytes } = request;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(logTextError(L.player.headerRequestTimedOut({ seconds: timeoutMs / 1000 }))), timeoutMs);
  let head = request.head.subarray(0, totalBytes);
  let requests = 0;
  let bytes = 0;
  let steps = 0;
  const fetchNeed = async ({ from, to: asked }: Need): Promise<Buffer | string | LogText> => {
    if (++steps > DIRECT_MAX_STEPS) return L.player.seekRequestsExceeded({ limit: DIRECT_MAX_STEPS });
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(asked) || from < 0 || asked <= from || from >= totalBytes) return L.player.seekRangeBad({ status: 0, contentRange: `${from}-${asked}`, bytes: 0 });
    const to = Math.min(asked, totalBytes);
    if (to <= head.length) return head.subarray(from, to);
    // 앞부분에 이어지면 모자란 만큼만 받아 앞부분을 늘린다
    const start = from <= head.length ? head.length : from;
    if (++requests > DIRECT_MAX_REQUESTS) return L.player.seekRequestsExceeded({ limit: DIRECT_MAX_REQUESTS });
    bytes += to - start;
    if (bytes > DIRECT_MAX_BYTES) return L.player.seekReadTooLarge({ bytes });
    const got = await rangeOf(request, start, to, controller.signal);
    if (start !== head.length) return got;
    head = Buffer.concat([head, got]);
    return head.subarray(from, to);
  };
  try {
    const ctx = { totalBytes, targetMs: startMs, chunkBytes };
    const plan = request.fromStart ? planFromStart(head, ctx) : planDirectSeek(head, ctx);
    for (let step = plan.next(); ;) {
      if (step.done) return step.value.ok ? { ok: true, layout: step.value.layout } : { ok: false, why: step.value.why, near: step.value.near };
      const got = await fetchNeed(step.value);
      if (!Buffer.isBuffer(got)) return { ok: false, why: got };
      step = plan.next(got);
    }
  } catch (error) {
    if (controller.signal.aborted) return { ok: false, why: L.player.headerRequestTimedOut({ seconds: timeoutMs / 1000 }), slow: true };
    return { ok: false, why: L.player.headerFetchFailed({ error: messageOf(error) }), failed: true };
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

export { seekStart, seekDirect, HEAD_TIMEOUT_MS, HEAD_BYTES };
export type { SeekRequest, SeekStart, SeekAnswer, SeekOptions, DirectSeekRequest, DirectSeekAnswer };
