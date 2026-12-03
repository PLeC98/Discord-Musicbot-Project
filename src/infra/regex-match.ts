// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 격자 필터(캐시 DB, 청취 기록 표)의 정규식을 워커 스레드에서 검사한다. 중첩 반복을 막아도 (\w+\s?)+$ 같은 패턴은 백트래킹이 끝없이 늘어날 수 있어
// 음악 재생과 같은 이벤트 루프에서 돌리지 않는다. 제한 시간은 작업이 시작된 때부터 재고, 넘기면 스레드를 종료하고 대기 중인 작업은 새 스레드에서 이어 간다.
// 실패도 결과로 돌려준다(로그 문구를 import하지 않아 조회 워커 안에서도 쓴다. 로그는 호출한 쪽이 남긴다)

import { Worker } from "worker_threads";

/** 정규식 검사 한 번의 제한 시간이다 */
const MATCH_TIMEOUT_MS = 1000;

/**
 * timeout은 시간 초과나 값이 너무 길어 난 RangeError(둘 다 입력 탓), aborted는 실행 전에 취소해 큐에서 뺀 작업이다.
 * failed는 스레드 실패다(detail: 스레드가 보낸 오류 메시지, 스레드가 끝났으면 exited, 응답이 비었으면 empty)
 */
type MatchResult = { kind: "hits"; hits: number[] } | { kind: "timeout" } | { kind: "aborted" } | { kind: "failed"; detail: string };
type Job = { id: number; sources: string[]; rows: Array<Array<string | null>>; timeoutMs: number; resolve: (result: MatchResult) => void };
let thread: Worker | null = null;
const queue: Job[] = [];
let running: { job: Job; timer: NodeJS.Timeout } | null = null;
let lastId = 0;

function spawn() {
  const one = new Worker(new URL("./regex-match-worker.ts", import.meta.url));
  one.on("message", ({ id, hits, tooLarge, error }: { id: number; hits?: number[]; tooLarge?: boolean; error?: string }) => {
    if (thread !== one || running?.job.id !== id) return;
    const { job } = finish();
    if (hits) job.resolve({ kind: "hits", hits });
    else if (tooLarge) job.resolve({ kind: "timeout" });
    else job.resolve({ kind: "failed", detail: error ?? "empty" });
    next();
  });
  one.on("error", (error) => stop(one, error.message));
  one.on("exit", () => stop(one, "exited"));
  one.unref(); // 봇이 끝날 때 붙잡지 않는다
  return one;
}

function finish() {
  const done = running!;
  clearTimeout(done.timer);
  running = null;
  return done;
}

function next() {
  if (running) return;
  const job = queue.shift();
  if (!job) return;
  const worker = (thread ??= spawn());
  running = { job, timer: setTimeout(() => stop(worker, null), job.timeoutMs) };
  worker.postMessage({ id: job.id, sources: job.sources, rows: job.rows });
}

// 실행 중이던 작업은 detail이 null이면 시간 초과, 아니면 실패로 끝낸다. 대기 중인 작업은 새 스레드에서 이어 간다
function stop(one: Worker, detail: string | null) {
  if (thread !== one) return;
  thread = null;
  void one.terminate();
  if (running) {
    const { job } = finish();
    job.resolve(detail === null ? { kind: "timeout" } : { kind: "failed", detail });
  }
  next();
}

/**
 * rows의 각 행에서 sources 순서의 값이 모든 정규식(대소문자 무시)에 맞는 행의 인덱스를 돌려준다. 빈 값은 맞지 않는다.
 * signal이 취소되면 대기 중인 작업만 빼고 aborted로 끝낸다. 실행 중인 작업은 제한 시간 안에 끝나므로 그대로 둔다
 */
function matchRegexes(sources: string[], rows: Array<Array<string | null>>, { timeoutMs = MATCH_TIMEOUT_MS, signal }: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<MatchResult> {
  if (signal?.aborted) return Promise.resolve({ kind: "aborted" });
  return new Promise((resolve) => {
    const job: Job = { id: ++lastId, sources, rows, timeoutMs, resolve };
    queue.push(job);
    signal?.addEventListener(
      "abort",
      () => {
        const at = queue.indexOf(job);
        if (at < 0) return;
        queue.splice(at, 1);
        resolve({ kind: "aborted" });
      },
      { once: true },
    );
    next();
  });
}

export { matchRegexes, MATCH_TIMEOUT_MS };
export type { MatchResult };
