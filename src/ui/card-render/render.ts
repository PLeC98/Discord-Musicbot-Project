// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 봇이 그리는 이미지(/system 카드, /queue 썸네일 모자이크, 리캡 카드와 가로 리캡 이미지)를 워커 스레드에서 그린다. 워커는 그릴 때 띄우고, 마지막 그리기 뒤 IDLE_MS 동안 요청이 없으면 글꼴을 지우고 끝낸다.
// 그리기는 한 번에 하나씩 워커에 넘긴다. 상한을 넘기면 워커를 종료하고 그 그리기만 실패로 돌리며(뒤의 것은 새 워커가), 워커가 죽으면(캔버스 바이너리가 없는 플랫폼 등) 기다리던 것까지 실패로 돌린다.
// 종료한 워커는 글꼴을 지우지 못해 메모리가 남으므로, 기다릴 수 없는 호출부는 상한은 그대로 두고 결과를 기다리지 않는다

import { Worker } from "node:worker_threads";
import logger from "../../infra/log/logger.ts";
import { repeatingFailure } from "../../infra/repeating-failure.ts";
import { messageOf } from "../../rules/error-kind.ts";
import type { CardData } from "../system-card/draw.ts";
import type { MosaicData } from "../queue-mosaic/layout.ts";
import type { RecapCardData } from "../recap-card/draw.ts";
import { L } from "../../infra/log/text.ts";
import { logTextError, type LogText } from "../../infra/log/log-text.ts";

const log = logger.child({ category: "commands" });
const failing = (what: LogText) => repeatingFailure({ error: (line) => log.warn(line), info: (line) => log.info(line) }, what);

/** 그리는 작업. 워커가 kind로 선택한다 */
type Job = { kind: "system"; data: CardData } | { kind: "queue"; data: MosaicData } | { kind: "recap"; data: RecapCardData } | { kind: "recapWide"; data: RecapCardData };
const failures: Record<Job["kind"], ReturnType<typeof failing>> = { system: failing(L.commands.systemRenderLabel()), queue: failing(L.commands.queueRenderLabel()), recap: failing(L.commands.recapRenderLabel()), recapWide: failing(L.commands.recapRenderLabel()) };
const workerFailure = failing(L.commands.renderWorkerLabel());

/** 그리기 한 번의 시간 상한(ms, 워커에 넘긴 때부터). 처음 그리기에는 워커 띄우기, 모듈 로드, 글꼴 등록이 더해진다 */
const RENDER_TIMEOUT_MS = 15_000;
/** 마지막 그리기 뒤 이 시간 동안 요청이 없으면 워커를 끝낸다 */
const IDLE_MS = 60_000;
/** 종료를 요청한 워커가 이 시간 안에 자체적으로 끝나지 않으면 강제 종료한다 */
const CLOSE_GRACE_MS = 5_000;

type Options = { timeoutMs?: number; idleMs?: number };
type Entry = { id: number; job: Job; timeoutMs: number; idleMs: number; resolve: (images: Buffer[]) => void; reject: (error: Error) => void };
let thread: Worker | null = null;
// 워커에 넘긴 그리기(current, 하나)와 기다리는 그리기(waiting)
const waiting: Entry[] = [];
let current: { entry: Entry; timer: NodeJS.Timeout } | null = null;
let lastId = 0;
let idle: NodeJS.Timeout | null = null;

function spawn() {
  const one = new Worker(new URL("./render-worker.ts", import.meta.url));
  one.on("message", ({ id, images, error }: { id: number; images?: ArrayBuffer[]; error?: string }) => {
    if (thread !== one || current?.entry.id !== id) return;
    const { entry, timer } = current;
    current = null;
    clearTimeout(timer);
    if (images) {
      failures[entry.job.kind].ok();
      workerFailure.ok();
      entry.resolve(images.map((one) => Buffer.from(one)));
    } else {
      failures[entry.job.kind].fail(error || L.commands.renderCauseUnknown());
      entry.reject(error ? new Error(error) : logTextError(L.commands.renderFailed()));
    }
    next(entry.idleMs);
  });
  one.on("error", (error) => {
    workerFailure.fail(L.commands.renderWorkerStopped({ error: messageOf(error) }));
    stop(one, error);
  });
  one.on("exit", (code) => {
    if (thread === one) workerFailure.fail(L.commands.renderWorkerExitedCode({ code }));
    stop(one, logTextError(L.commands.renderWorkerExited({ code })));
  });
  one.unref(); // 봇이 끝날 때 붙잡지 않는다
  return one;
}

// 워커가 죽었다(캔버스 바이너리가 없는 플랫폼 등): 워커를 정리하고 그리는 중인 것과 기다리는 것을 모두 실패 처리한다. 다음 워커도 같은 까닭으로 죽을 것이라 기다리던 것을 넘기지 않는다
function stop(one: Worker, error: Error) {
  if (thread !== one) return;
  thread = null;
  clearIdle();
  const all = [...(current ? [current.entry] : []), ...waiting.splice(0)];
  if (current) clearTimeout(current.timer);
  current = null;
  for (const entry of all) entry.reject(error);
  void one.terminate();
}

function clearIdle() {
  if (idle) clearTimeout(idle);
  idle = null;
}

// 기다리는 작업을 워커에 넘긴다. 없으면 idleMs 뒤에 워커가 글꼴을 지우고 자체적으로 끝나게 한다. 새 그리기는 새 워커가 맡는다
function next(idleMs: number) {
  if (current) return;
  const entry = waiting.shift();
  if (!entry) return closeWhenIdle(idleMs);
  clearIdle();
  const worker = (thread ??= spawn());
  const timer = setTimeout(() => {
    if (current?.entry !== entry) return;
    current = null;
    // 걸린 그리기는 워커째 끝내야 멈춘다. 이 워커의 exit는 thread가 바뀐 뒤라 아무것도 실패시키지 않는다
    thread = null;
    void worker.terminate();
    failures[entry.job.kind].fail(L.commands.renderWorkerTimedOut({ seconds: entry.timeoutMs / 1000 }));
    entry.reject(logTextError(L.commands.renderTimedOut({ seconds: entry.timeoutMs / 1000 })));
    next(entry.idleMs);
  }, entry.timeoutMs);
  current = { entry, timer };
  worker.postMessage({ id: entry.id, job: entry.job });
}

function closeWhenIdle(idleMs: number) {
  clearIdle();
  if (current || waiting.length || !thread) return;
  const one = thread;
  idle = setTimeout(() => {
    idle = null;
    if (thread !== one || current || waiting.length) return;
    thread = null;
    one.postMessage({ close: true });
    setTimeout(() => void one.terminate(), CLOSE_GRACE_MS).unref();
  }, idleMs);
  idle.unref();
}

/** 작업 하나를 대기열에 넣고 이미지들을 작업마다 정한 순서로 돌려준다. 시간 상한(워커에 넘긴 때부터)을 넘기거나 워커가 죽으면 예외를 던진다 */
function render(job: Job, { timeoutMs = RENDER_TIMEOUT_MS, idleMs = IDLE_MS }: Options = {}): Promise<Buffer[]> {
  return new Promise<Buffer[]>((resolve, reject) => {
    waiting.push({ id: ++lastId, job, timeoutMs, idleMs, resolve, reject });
    next(idleMs);
  });
}

/** /system 이미지 둘(PNG) */
const renderSystemCards = (data: CardData, options?: Options) => render({ kind: "system", data }, options).then(([top, bottom]) => ({ top, bottom }));

/** /queue 썸네일 모자이크(WebP) */
const renderQueueMosaic = (data: MosaicData, options?: Options) => render({ kind: "queue", data }, options).then(([image]) => image);

/** 리캡 카드(JPEG) */
const renderRecapCard = (data: RecapCardData, options?: Options) => render({ kind: "recap", data }, options).then(([image]) => image);

/** 디스코드 /recap의 가로 리캡 이미지(JPEG): 위 이미지와 아래 목록 이미지(목록이 없으면 하나) */
const renderRecapWide = (data: RecapCardData, options?: Options) => render({ kind: "recapWide", data }, options);

/** 지금 워커가 떠 있는지(테스트용) */
const _running = () => thread !== null;

export { renderSystemCards, renderQueueMosaic, renderRecapCard, renderRecapWide, RENDER_TIMEOUT_MS, _running };
export type { Job };
