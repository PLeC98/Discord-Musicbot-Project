// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 위치를 옮길 때 받기 시작할 위치를 구한다: 파일 앞부분(헤더, 인덱스)을 받아 목표 앞의 키프레임 바이트를 찾는다(rules/container-index).
// 청크 스트림으로 받는 유튜브의 webm, m4a가 쓴다. 결과가 없으면(가까운 위치, 인덱스 없음, 받지 못함) 호출부는 파일 처음부터 받는다.
// 여기서는 로그를 남기지 않고 이유를 돌려준다(여는 쪽이 한 번 남긴다).

import { readIndex, headerOf, startPoint, worthIndexing, FIRST_BYTES } from "../rules/container-index.ts";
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

/** 헤더, 인덱스를 처음 받는 양. 아주 긴 곡도 대개 이 안에 든다(넘으면 아래 횟수만큼 더 받는다) */
const HEAD_BYTES = 64 * 1024;
/** 인덱스가 처음 받은 양보다 길 때 더 받는 횟수 */
const MORE_HEAD_TRIES = 3;
/** 헤더 요청 전체(더 받는 것까지)의 한도. 보통 걸리는 시간보다 훨씬 길게 잡는다 */
const HEAD_TIMEOUT_MS = 3000;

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

export { seekStart, HEAD_TIMEOUT_MS };
export type { SeekRequest, SeekStart, SeekAnswer, SeekOptions };
