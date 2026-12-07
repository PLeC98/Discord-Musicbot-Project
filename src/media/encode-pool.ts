// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 재생 인코딩 워커 풀. 출력 스트림(media/opus-output)마다 세션을 열어 주고, 세션이 보낸 PCM 프레임을 워커(media/encode-worker)가 Opus 패킷으로 돌려준다.
//
// 세션이 인코더 자리를 든다. 워커가 죽거나 멈추면 세션을 다른 워커의 새 인코더에 옮겨 붙인다. 출력 스트림은 모른다.
// 프레임 버퍼는 사본 없이 워커로 넘긴다. 그래서 죽거나 멈춘 워커에 보낸 프레임은 되돌릴 수 없어 그 프레임을 무음 패킷으로 채운다.
// 워커를 늘려 옮길 때는 옛 워커의 응답을 다 받은 뒤 옮겨 잃는 것이 없다.
// 받기는 출력 스트림의 read() 안에서 호출하는 drain()(동기)이 먼저다. message 이벤트는 voice가 읽지 않을 때(처음, 일시정지)의 예비 길이다.
// 워커가 늦어지면 먼저 워커를 늘리고(늘리면 그 워커의 스트림이 옮겨 갈 때만), 아니면 그 워커의 큐 깊이(depth)를 올린다. 워커는 줄이지 않는다.
// import 만으로는 워커를 띄우지 않는다. 기동 시 start()가 첫 워커를 띄운다.

import os from "os";
import { cpuQuota } from "../infra/cpu-quota.ts";
import { Worker, MessageChannel, receiveMessageOnPort, type MessagePort } from "worker_threads";
import logger from "../infra/log/logger.ts";
import { codedError, messageOf } from "../rules/error-kind.ts";
import { errorText } from "../rules/text/index.ts";
import type { FromWorker, Reply, ToWorker } from "./encode-worker.ts";
import { sec } from "../infra/log/seconds.ts";
import { L } from "../infra/log/text.ts";
import { asText, logTextError, type LogText } from "../infra/log/log-text.ts";
const log = logger.child({ category: "player" });

const FRAME_MS = 20;
const START_DEPTH = 2;
const MAX_DEPTH = 8;
// 워커마다 메모리를 따로 쓰므로 코어 수만큼 늘리지 않는다. availableParallelism이 CPU quota를 못 보는 컨테이너에서도 상한이 된다
const MAX_WORKERS = 8;
const START_TIMEOUT_MS = 10_000;
// 가장 오래된 응답을 이만큼 못 받으면 멈춘 워커로 보고 내린다. voice의 한도(10초)보다 훨씬 짧다
const STALL_MS = 1000;
const STALL_CHECK_MS = 250;
const TICK_MS = 1000;
const CALIBRATE_FRAMES = 200;
// 기동 시 잰 프레임당 시간으로 워커 수를 미리 정할 때, 워커 하나를 이만큼만 채운다(주기의 여유)
const TARGET_BUSY = 0.5;
// 최근 이만큼 안에 프레임을 보낸 세션만 부하로 센다(일시정지한 세션은 비용이 없다). 아직 보내지 않은 세션은 곧 보낼 것으로 센다
const ACTIVE_MS = 1000;
// 큐 깊이를 내리기 전에 여유가 이어져야 하는 틱 수(3분)와 분당 바꾸는 횟수 상한
const CALM_TICKS = 180;
const DEPTH_CHANGES_PER_MIN = 4;
// 지연 경고: 최근 SLOW_WINDOW 틱의 지연 프레임이 활성 스트림마다 SLOW_FRAMES 개(100ms) 넘으면 warn, SLOW_CALM_TICKS 틱 내리 없으면 해소.
// 큐 깊이, 응답 시간이 아니라 지연 프레임(소리가 빈 프레임)으로 본다: CPU를 빼앗기면 응답 시간이 들쭉날쭉해 끊기는 동안에도 해소로 보인다
// 지연은 띄엄띄엄 한 틱에 몰려 온다. 몇 틱에 났는지가 아니라 양으로 보고, 해소는 몰려 오는 간격보다 길게 기다린다
const SLOW_FRAMES = 5;
const SLOW_WINDOW = 5;
const SLOW_CALM_TICKS = 30;
// 60초 안에 3번 죽으면 새 워커를 늦춘다. 같은 세션이 2번 크래시를 겪으면 그 세션만 실패시킨다(입력 하나가 워커를 잇달아 죽이는 경우)
const DEATH_WINDOW_MS = 60_000;
const DEATHS_TO_BACKOFF = 3;
const BACKOFF_MS = [60_000, 300_000, 1_800_000];
const BACKOFF_RESET_MS = 1_800_000;
const POISON_DEATHS = 2;

type SessionHooks = { onPacket(packet: Buffer): void; onError(error: Error): void };

/** 출력 스트림 하나의 인코더 자리. 보낸 프레임의 버퍼는 워커로 넘어가 비워진다(프레임마다 새 버퍼를 쓴다) */
type EncodeSession = {
  /** 큐 깊이: 미리 보내 둘 프레임 수(보낸 것 + 송출 대기 패킷). 바뀌면 다음 보내기부터 따른다 */
  readonly depth: number;
  /** gain: 곱할 게인(선형), press: 리미터 켜짐 여부(media/limiter) */
  send(frame: Buffer, gain: number, press?: boolean): void;
  /** 읽을 때 호출하는 동기 수신. 와 있는 응답을 이 자리에서 받는다 */
  drain(): void;
  /** 읽을 때 보낸 것은 있는데 받은 패킷이 없었다(워커가 늦다) */
  late(): void;
  /** 읽을 때 보낸 것도 보낼 프레임도 없었다(입력 PCM이 끊겼다). 원인을 판별하는 로그에만 쓴다 */
  underrun(): void;
  free(): void;
  /** 로그용: 붙어 있는 워커 번호와 가장 오래 응답을 기다리는 프레임의 나이(ms) */
  describe(): { worker: number | null; oldestMs: number | null };
};

// frame: 아직 워커에 보내지 않은 프레임(보내면 null). sentAt: 보낸 때(보내지 않았으면 0)
type Sent = { seq: number; frame: Buffer | null; gain: number; press: boolean; sentAt: number };
type Load = Extract<FromWorker, { type: "load" }>;
type Slot = { id: number; entry: Entry | null };

type Entry = {
  n: number;
  thread: Worker;
  port: MessagePort;
  ids: Set<number>;
  depth: number;
  rtt: number[];
  // 응답 시간을 나눈 것(ms): 보낸 뒤 워커가 인코딩을 시작하기까지, 인코딩에 걸린 시간, 그리고 응답 시간에 넣지 않는 메인이 받기까지 걸린 시간
  wait: number[];
  encode: number[];
  receive: number[];
  underrun: number;
  // 지난 틱의 응답 시간 p99(ms). 배정할 때 쓴다
  lastP99: number;
  late: number;
  // 지난 틱의 지연 프레임 수. 지연 경고에 지연 프레임이 가장 많은 워커의 CPU를 적는다
  lastLate: number;
  load: Load | null;
  // 그 앞의 보고. 보고는 워커의 1초라 틱의 1초와 어긋나, 상세의 GC는 두 보고(최근 2초)로 본다
  prevLoad: Load | null;
  calm: number;
  depthChanges: number[];
  gone: boolean;
};

const now = () => performance.timeOrigin + performance.now();

class Session implements EncodeSession {
  readonly sent: Sent[] = [];
  readonly deaths: number[] = [];
  // 옮겨 갈 워커. 옛 워커에 보낸 프레임의 응답을 다 받을 때까지 새 프레임은 들고 있는다
  moveTo: Entry | null = null;
  // 아직 보내지 않았으면 곧 보낼 세션으로 센다(스트림은 첫 프레임까지 1초를 넘기기도 해, 빼면 몰려 연 스트림이 한 워커에 쏠린다)
  lastSend = Infinity;
  freed = false;
  #seq = 0;

  readonly pool: EncodePool;
  readonly hooks: SessionHooks;
  readonly slot: Slot;

  constructor(pool: EncodePool, hooks: SessionHooks, slot: Slot) {
    this.pool = pool;
    this.hooks = hooks;
    this.slot = slot;
  }

  get depth() {
    return this.slot.entry?.depth ?? START_DEPTH;
  }

  send(frame: Buffer, gain: number, press = false) {
    if (this.freed) return;
    const item: Sent = { seq: this.#seq++, frame, gain, press, sentAt: 0 };
    this.sent.push(item);
    this.pool.hold(this);
    this.lastSend = now();
    if (this.slot.entry && !this.moveTo) post(this.slot.entry, this.slot.id, item);
  }

  drain() {
    if (this.slot.entry) this.pool.drain(this.slot.entry);
  }

  late() {
    if (this.slot.entry) this.slot.entry.late++;
    else this.pool.noteLate();
  }

  // 이동할 워커를 기다리는 동안의 언더런은 세지 않는다(워커별 로그에만 쓴다)
  underrun() {
    if (this.slot.entry) this.slot.entry.underrun++;
  }

  free() {
    this.pool.release(this);
  }

  describe() {
    const head = this.sent[0];
    return { worker: this.slot.entry?.n ?? null, oldestMs: head?.sentAt ? Math.round(now() - head.sentAt) : null };
  }
}

function post(entry: Entry, id: number, item: Sent) {
  const frame = item.frame;
  if (!frame) return;
  item.frame = null;
  item.sentAt = now();
  // 버퍼를 통째로 가진 프레임은 그대로 넘긴다. Buffer 풀 조각은 넘기면 풀 전체가 비워지므로 잘라 넘긴다
  const whole = frame.byteOffset === 0 && frame.byteLength === frame.buffer.byteLength;
  const pcm = (whole ? frame.buffer : frame.buffer.slice(frame.byteOffset, frame.byteOffset + frame.byteLength)) as ArrayBuffer;
  const message: ToWorker = { type: "frame", id, seq: item.seq, gain: item.gain, press: item.press, pcm };
  entry.thread.postMessage(message, [pcm]);
}

// voice가 쉼으로 보내는 Opus 무음 프레임
const silence = () => Buffer.from([0xf8, 0xff, 0xfe]);

const control = (entry: Entry, message: ToWorker) => entry.thread.postMessage(message);

/** 워커 수 상한: 남는 코어 수(하나는 메인 몫), CPU quota가 있으면 그 안, 최소 1 */
function workerLimit() {
  const quota = cpuQuota();
  const cores = Math.min(os.availableParallelism(), quota ?? Infinity);
  return { max: Math.min(Math.max(1, Math.floor(cores) - 1), MAX_WORKERS), quota };
}

type DepthAction = "grow" | "deepen" | "slow" | "shallow" | null;

/**
 * 워커 하나의 지난 틱으로 정한다. 보낸 프레임은 depth 번째 뒤 읽기에서 쓰이므로 응답이 (depth − 1) × 20ms 안에 와야 한다.
 * 그 80%를 넘으면 늘릴 수 있을 때 워커를 늘리고(CPU를 뺏기는 중이면 늘려도 경쟁만 커진다), 아니면 큐 깊이를 올리고, 상한이면 늦다고 알린다
 */
function decideDepth(s: { rttP99: number; depth: number; canGrow: boolean; contended: boolean; calm: number }): DepthAction {
  if (s.rttP99 > (s.depth - 1) * FRAME_MS * 0.8) {
    if (s.canGrow && !s.contended) return "grow";
    return s.depth < MAX_DEPTH ? "deepen" : "slow";
  }
  if (s.depth > START_DEPTH && s.calm >= CALM_TICKS) return "shallow";
  return null;
}

// 내릴 만큼 여유가 있는 틱인가(한 단계 낮은 큐 깊이의 임계값보다도 빠르다)
const isCalm = (rttP99: number, depth: number) => rttP99 < (depth - 2) * FRAME_MS * 0.8;

function p99(values: number[]) {
  if (!values.length) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.99))] ?? 0;
}

// 워커가 CPU를 기다리느라 늦는가: 인코딩에 걸린 실제 경과 시간(wall-clock)보다 실제로 쓴 CPU 시간이 훨씬 적다
const contendedOf = (load: Load | null) => !!load && load.busyUs > 200_000 && load.cpuUs < load.busyUs * 0.6;

// PC의 모든 코어를 합친 시간(ms)과 코어 수. 컨테이너 안에서는 호스트의 값이다
function machineCpu() {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const { times } of cpus) {
    idle += times.idle;
    total += times.user + times.nice + times.sys + times.idle + times.irq;
  }
  return { idle, total, cores: cpus.length };
}

type CpuMark = { at: number; idle: number; total: number; proc: number };
/** 두 시점 사이의 PC 전체 CPU와 이 프로세스의 CPU(%, 모든 코어를 합친 것의 비율). 잴 수 없으면 null */
function cpuBetween(from: CpuMark | null, to: CpuMark, cores: number) {
  if (!from || to.total <= from.total || to.at <= from.at) return null;
  const pc = 100 * (1 - (to.idle - from.idle) / (to.total - from.total));
  const bot = (100 * (to.proc - from.proc)) / 1000 / ((to.at - from.at) * cores);
  return { pc: Math.round(Math.min(100, Math.max(0, pc))), bot: Math.round(Math.min(100, Math.max(0, bot))) };
}

type PoolOptions = { workerUrl?: URL; maxWorkers?: number; stallMs?: number; calibrateFrames?: number };

class EncodePool {
  readonly #url: URL;
  readonly #stallMs: number;
  readonly #calibrateFrames: number;
  #max: number | null;
  #quota: number | null = null;
  #workers: Entry[] = [];
  #spawning = 0;
  #lastN = 0;
  #lastId = 0;
  #frameUs = 0;
  #libopusVersion: string | null = null;
  readonly #sessions = new Map<number, WeakRef<Session>>();
  // 응답을 기다리는 프레임이 있는 세션. 그동안은 강한 참조로 든다(진행 중인 I/O가 콜백을 살려 두듯).
  // 아무도 출력 스트림을 들지 않은 채 응답을 기다리면 GC가 출력 스트림과 기다리는 쪽을 함께 치운다
  readonly #busy = new Set<Session>();
  // 옮겨 갈 워커를 기다리는 세션(워커가 뜨는 중)
  readonly #homeless = new Set<number>();
  #deaths: number[] = [];
  #backoffUntil = 0;
  #backoffLevel = 0;
  #lastDeath = 0;
  #slowSince = 0;
  #slowLate = 0;
  #lateTicks: number[] = [];
  #slowCalm = 0;
  #timers: NodeJS.Timeout[] = [];
  #closing = false;
  #stats = { deaths: 0, late: 0 };
  // 상태 탭의 최근 15분: 지난 구간에서 가장 느린 워커의 응답 시간 p99(ms)
  #peakRtt = 0;
  // 지난 틱의 CPU 시점과 그 틱까지 1초의 PC 전체, 봇 CPU(상세에 담는다)
  #cpuMark: CpuMark | null = null;
  #cpu: { pc: number; bot: number } | null = null;

  // 해제하지 않은 채 GC 된 세션의 인코더를 워커에서 해제한다. 여기 닿았다면 리소스를 정리하지 않는 경로가 있다
  readonly #unreleased = new FinalizationRegistry<Slot>((slot) => {
    this.#sessions.delete(slot.id);
    this.#homeless.delete(slot.id);
    const entry = slot.entry;
    if (entry && !entry.gone) {
      entry.ids.delete(slot.id);
      control(entry, { type: "close", id: slot.id });
    }
    log.warn(L.player.encoderFreedByGc());
  });

  constructor({ workerUrl, maxWorkers, stallMs, calibrateFrames }: PoolOptions = {}) {
    this.#url = workerUrl ?? new URL("./encode-worker.ts", import.meta.url);
    this.#max = maxWorkers ?? null;
    this.#stallMs = stallMs ?? STALL_MS;
    this.#calibrateFrames = calibrateFrames ?? CALIBRATE_FRAMES;
  }

  /** 첫 워커를 띄우고 WASM을 불러 둔다. 기동 시 한 번 */
  async start() {
    if (!this.#workers.length) this.#adopt(await this.#spawn());
    return { libopusVersion: this.#libopusVersion ?? "", workers: this.#workers.length, max: this.#limit(), quota: this.#quota };
  }

  /** 새 재생을 받을 수 있는가. 못 받으면 ffmpeg를 띄우기 전에 거절한다 */
  available() {
    return !this.#closing && (this.#workers.length > 0 || this.#mayGrow());
  }

  open(hooks: SessionHooks): EncodeSession {
    const slot: Slot = { id: 0, entry: null };
    const session = new Session(this, hooks, slot);
    this.#unreleased.register(session, slot, session);
    this.#move(session);
    this.#growForLoad();
    return session;
  }

  /** 이 워커의 포트에 와 있는 응답을 모두 받는다. 출력 스트림마다 받는 도중 난 오류는 그 출력 스트림에서 그친다 */
  drain(entry: Entry) {
    for (let m = receiveMessageOnPort(entry.port); m; m = receiveMessageOnPort(entry.port)) this.#receive(entry, m.message as FromWorker);
  }

  hold(session: Session) {
    this.#busy.add(session);
  }

  /** 이동할 워커를 기다리는 세션의 지연(워커별로 세지 못한다) */
  noteLate() {
    this.#stats.late++;
  }

  release(session: Session) {
    if (session.freed) return;
    session.freed = true;
    session.sent.length = 0;
    this.#busy.delete(session);
    this.#unreleased.unregister(session);
    this.#unbind(session);
  }

  /** 상태 탭. late, deaths는 봇이 켜진 뒤의 합, 워커의 rttP99는 지난 1초, cpuPct는 코어 하나 기준 */
  stats() {
    return {
      max: this.#limit(),
      maxDepth: MAX_DEPTH,
      quota: this.#quota,
      sessions: this.#sessions.size,
      deaths: this.#stats.deaths,
      late: this.#stats.late,
      workers: this.#workers.map((e) => ({ n: e.n, streams: e.ids.size, depth: e.depth, rttP99: Math.round(e.lastP99 * 10) / 10, cpuPct: e.load ? Math.round(e.load.cpuUs / 10_000) : null })),
    };
  }

  /** 지난번 호출한 뒤 가장 느린 워커의 응답 시간 p99(ms). 호출하면 다시 센다(상태 탭의 구간마다) */
  takePeakRtt() {
    const peak = this.#peakRtt;
    this.#peakRtt = 0;
    return Math.round(peak * 10) / 10;
  }

  /** 워커를 모두 내린다. 정상 종료에서는 호출하지 않는다(프로세스 종료가 스레드를 함께 내린다) */
  async close() {
    this.#closing = true;
    for (const timer of this.#timers) clearInterval(timer);
    this.#timers = [];
    const workers = this.#workers;
    this.#workers = [];
    for (const entry of workers) entry.gone = true;
    await Promise.all(workers.map((e) => e.thread.terminate()));
  }

  #limit() {
    if (this.#max === null) {
      const { max, quota } = workerLimit();
      this.#max = max;
      this.#quota = quota;
    }
    return this.#max;
  }

  #mayGrow() {
    return !this.#closing && this.#workers.length + this.#spawning < this.#limit() && now() >= this.#backoffUntil;
  }

  // 워커 하나를 띄워 준비될 때까지 기다린다. 뜨다 죽거나 시간을 넘기면 실패
  #spawn(): Promise<Entry> {
    this.#spawning++;
    const thread = new Worker(this.#url);
    const { port1, port2 } = new MessageChannel();
    const entry: Entry = { n: ++this.#lastN, thread, port: port1, ids: new Set(), depth: START_DEPTH, rtt: [], wait: [], encode: [], receive: [], underrun: 0, lastP99: 0, late: 0, lastLate: 0, load: null, prevLoad: null, calm: 0, depthChanges: [], gone: false };
    return new Promise<Entry>((resolve, reject) => {
      let ready = false;
      const fail = (why: string | LogText) => {
        if (ready) return this.#died(entry, why);
        ready = true;
        clearTimeout(timer);
        entry.gone = true;
        port1.close();
        void thread.terminate();
        reject(logTextError(L.player.encodeWorkerSpawnFailed({ reason: why })));
      };
      const timer = setTimeout(() => fail(L.player.encodeWorkerStartTimedOut({ seconds: START_TIMEOUT_MS / 1000 })), START_TIMEOUT_MS);
      port1.on("message", (m: FromWorker) => {
        if (m.type !== "ready") return this.#receive(entry, m);
        ready = true;
        clearTimeout(timer);
        this.#libopusVersion ??= m.libopusVersion;
        if (m.frameUs > 0) this.#frameUs = m.frameUs;
        resolve(entry);
      });
      thread.on("error", (error) => fail(messageOf(error)));
      thread.on("exit", (code) => fail(L.player.encodeWorkerThreadExited({ code })));
      // 봇이 끝날 때 붙잡지 않는다. message를 들으면 다시 붙잡으므로 들은 뒤에 푼다
      port1.unref();
      thread.unref();
      const init: ToWorker = { type: "init", port: port2, calibrateFrames: this.#workers.length ? 0 : this.#calibrateFrames };
      thread.postMessage(init, [port2]);
    }).finally(() => this.#spawning--);
  }

  // 준비된 워커를 풀에 넣고, 기다리던 세션을 붙인다
  #adopt(entry: Entry) {
    // 준비된 뒤 풀에 넣기 전에 죽었다(크래시는 이미 셌다)
    if (entry.gone) return this.#rehome();
    this.#workers.push(entry);
    if (this.#workers.length > 1) log.info(L.player.encodeWorkerAdded({ count: this.#workers.length, limit: this.#limit() }));
    if (!this.#timers.length && !this.#closing) {
      this.#timers.push(setInterval(() => this.#checkStalls(), STALL_CHECK_MS).unref(), setInterval(() => this.#tick(), TICK_MS).unref());
    }
    for (const id of this.#homeless) {
      const session = this.#sessions.get(id)?.deref();
      this.#homeless.delete(id);
      if (session && !session.freed) this.#attach(session, entry);
    }
    this.#rebalance(entry);
    // 몰려 열리는 동안에는 하나씩 띄우므로, 뜰 때마다 더 필요한지 다시 본다
    this.#growForLoad();
  }

  // 새 워커로 리밸런싱한다: 활성 세션이 몫보다 많은 워커에서 옮겨 온다. 옮긴 세션은 새 인코더로 다시 시작한다(위치 이동 때와 같은 어긋남).
  // 와 있는 응답을 먼저 받는다. 응답을 기다리는 세션은 그 응답을 다 받은 뒤 옮긴다(#answer)
  #rebalance(fresh: Entry) {
    const others = this.#workers.filter((e) => e !== fresh);
    for (const entry of others) this.drain(entry);
    const lists = others.map((e) => this.#activeSessions(e).sort((a, b) => a.sent.length - b.sent.length));
    const total = lists.reduce((sum, list) => sum + list.length, this.#activeOf(fresh));
    const share = Math.floor(total / this.#workers.length);
    let taken = this.#activeOf(fresh);
    let moved = 0;
    for (const list of lists.sort((a, b) => b.length - a.length)) {
      for (let left = list.length; taken < share && left > share; left--) {
        const session = list[list.length - left] as Session;
        if (session.sent.length) session.moveTo = fresh;
        else this.#relocate(session, fresh);
        taken++;
        moved++;
      }
    }
    if (moved) log.debug(L.player.encodeStreamsMoved({ worker: fresh.n, count: moved }));
  }

  #relocate(session: Session, target: Entry) {
    session.moveTo = null;
    this.#unbind(session);
    if (target.gone) this.#move(session);
    else this.#attach(session, target);
  }

  #activeSessions(entry: Entry) {
    const since = now() - ACTIVE_MS;
    return [...entry.ids].map((id) => this.#sessions.get(id)?.deref()).filter((s): s is Session => !!s && !s.freed && s.lastSend >= since);
  }

  #grow() {
    if (!this.#mayGrow()) return false;
    this.#spawn().then(
      (entry) => (this.#closing ? void entry.thread.terminate() : this.#adopt(entry)),
      (error: unknown) => {
        log.warn(L.player.encodeWorkerStartFailed({ error: errorText(error) }));
        this.#noteDeath();
        this.#rehome();
      },
    );
    return true;
  }

  // 기동 시 잰 프레임당 시간으로 지금 활성 세션에 필요한 워커 수를 추산해 모자라면 늘린다(세션 복원 몰림)
  #growForLoad() {
    if (!this.#frameUs || this.#spawning) return;
    const active = this.#activeStreams();
    const wanted = Math.ceil((active * this.#frameUs) / (FRAME_MS * 1000 * TARGET_BUSY));
    if (wanted > this.#workers.length) this.#grow();
  }

  #activeStreams() {
    return this.#workers.reduce((sum, e) => sum + this.#activeOf(e), 0);
  }

  #activeOf(entry: Entry) {
    const since = now() - ACTIVE_MS;
    let active = 0;
    for (const id of entry.ids) if ((this.#sessions.get(id)?.deref()?.lastSend ?? 0) >= since) active++;
    return active;
  }

  // 가장 한가한 워커: 활성 세션이 적은 쪽, 같으면 지난 틱의 응답 시간이 짧은 쪽
  #pick(): Entry | null {
    let best: Entry | null = null;
    let bestScore = Infinity;
    for (const entry of this.#workers) {
      const score = this.#activeOf(entry) * 1000 + Math.min(entry.lastP99, 999);
      if (score < bestScore) {
        best = entry;
        bestScore = score;
      }
    }
    return best;
  }

  // 세션을 지금 가장 한가한 워커에 붙인다. 워커가 없으면 띄우는 동안 기다리고, 띄울 수도 없으면 실패
  #move(session: Session) {
    this.#unbind(session);
    const target = this.#pick();
    if (target) return this.#attach(session, target);
    this.#homeless.add(this.#rename(session));
    if (this.#spawning || this.#grow()) return;
    this.#homeless.delete(session.slot.id);
    // open() 안에서 바로 실패를 알리면 출력 스트림이 아직 만들어지는 중이다
    queueMicrotask(() => this.#fail(session, unavailable()));
  }

  // 붙일 때마다 새 id를 쓴다. 떠난 워커의 늦은 응답이 같은 id로 다시 들어오지 않게 한다
  #rename(session: Session) {
    this.#sessions.delete(session.slot.id);
    const id = ++this.#lastId;
    session.slot.id = id;
    this.#sessions.set(id, new WeakRef(session));
    return id;
  }

  #attach(session: Session, entry: Entry) {
    const id = this.#rename(session);
    session.slot.entry = entry;
    entry.ids.add(id);
    control(entry, { type: "open", id });
    for (const item of session.sent) post(entry, id, item);
  }

  #unbind(session: Session) {
    const { id, entry } = session.slot;
    this.#homeless.delete(id);
    if (session.freed) this.#sessions.delete(id);
    session.slot.entry = null;
    if (!entry) return;
    entry.ids.delete(id);
    if (!entry.gone) control(entry, { type: "close", id });
  }

  #receive(entry: Entry, m: FromWorker) {
    if (m.type === "load") {
      entry.prevLoad = entry.load;
      entry.load = m;
      return;
    }
    if (m.type !== "replies") return;
    const received = now();
    for (const item of m.items) {
      // 앞의 답(WASM 오류)으로 이 워커를 내렸다
      if (entry.gone) return;
      this.#reply(entry, item, received);
    }
  }

  #reply(entry: Entry, item: Reply, received: number) {
    const found = this.#sessions.get(item.id)?.deref();
    // 없으면 해제했거나 다른 워커로 옮긴 세션의 늦은 답이다. 해제할 때마다 생기므로 남기지 않는다
    const session = found && !found.freed && found.slot.entry === entry ? found : null;
    if (item.fatal) {
      // 어느 프레임에서 났는지 안다. 그 세션은 실패시키고, 이 크래시는 연속 크래시(백오프)에 세지 않는다
      if (session) this.#fail(session, logTextError(L.player.encodeWasmError({ error: item.error ?? "" })));
      return this.#died(entry, L.player.encodeWorkerWasmDown({ error: item.error ?? "" }), { known: !!session });
    }
    if (session) this.#answer(entry, session, item, received);
  }

  // 세션의 가장 오래된 프레임에 온 답
  #answer(entry: Entry, session: Session, item: Reply, received: number) {
    const head = session.sent[0];
    if (!head || head.seq !== item.seq) return this.#fail(session, logTextError(L.player.encodeReplyOutOfOrder({ expected: head?.seq ?? null, received: item.seq })));
    session.sent.shift();
    if (!session.sent.length) this.#busy.delete(session);
    // 메인이 받기를 미룬 시간은 빼고 워커가 걸린 시간을 본다. 스레드마다 시계 기준이 조금 다를 수 있어 받은 때를 넘지 않게 한다
    entry.rtt.push(Math.max(0, Math.min(received, item.doneAt) - head.sentAt));
    entry.receive.push(Math.max(0, received - item.doneAt));
    if (item.startedAt !== undefined && item.encodeMs !== undefined) {
      entry.wait.push(Math.max(0, item.startedAt - head.sentAt));
      entry.encode.push(item.encodeMs);
    }
    if (!item.packet) return this.#fail(session, item.error === undefined ? logTextError(L.player.encodeFailed()) : new Error(item.error));
    this.#deliver(session, Buffer.from(item.packet));
    // 이동하는 중이고 옛 워커에 보낸 것을 다 받았다
    const next = session.sent[0];
    if (session.moveTo && !session.freed && (!next || next.frame)) this.#relocate(session, session.moveTo);
  }

  #deliver(session: Session, packet: Buffer) {
    try {
      session.hooks.onPacket(packet);
    } catch (error) {
      this.#fail(session, error instanceof Error ? error : new Error(String(error)));
    }
  }

  // 죽거나 멈춘 워커에 보낸 프레임은 버퍼를 넘겨 되돌릴 수 없다. 그 프레임은 무음으로 채워 순서를 잇는다
  #dropPosted(session: Session) {
    for (let head = session.sent[0]; head && !head.frame && !session.freed; head = session.sent[0]) {
      session.sent.shift();
      this.#deliver(session, silence());
    }
    if (!session.sent.length) this.#busy.delete(session);
  }

  #fail(session: Session, error: Error) {
    if (session.freed) return;
    this.release(session);
    try {
      session.hooks.onError(error);
    } catch (thrown) {
      log.warn(L.player.encodeErrorHandlerFailed({ error: messageOf(thrown) }));
    }
  }

  // 멈춘 워커를 찾는다. 메인 루프가 밀렸을 수도 있으니 와 있는 답부터 받는다
  #checkStalls() {
    const at = now();
    for (const entry of this.#workers.slice()) {
      this.drain(entry);
      if (entry.gone) continue;
      let oldest = Infinity;
      for (const id of entry.ids) {
        const head = this.#sessions.get(id)?.deref()?.sent[0];
        if (head?.sentAt && head.sentAt < oldest) oldest = head.sentAt;
      }
      if (at - oldest > this.#stallMs) this.#died(entry, L.player.encodeWorkerUnresponsive({ seconds: sec(this.#stallMs) }));
    }
  }

  // 워커가 죽었거나 내렸다. 맡던 세션은 다른 워커로 옮긴다
  // known: 원인 세션을 이미 실패시켰다. 남은 세션에는 크래시를 세지 않는다
  #died(entry: Entry, why: string | LogText, { known = false } = {}) {
    if (entry.gone) return;
    entry.gone = true;
    this.#workers = this.#workers.filter((e) => e !== entry);
    entry.port.close();
    void entry.thread.terminate();
    if (this.#closing) return;
    const sessions = [...entry.ids].map((id) => this.#sessions.get(id)?.deref()).filter((s): s is Session => !!s && !s.freed);
    const at = now();
    // 이 세션이 붙어 있던 워커가 잇달아 죽었다: 그 입력이 워커를 죽이는 것으로 보고 그 세션만 실패시킨다
    const poisoned = sessions.filter((session) => {
      if (known) return false;
      session.deaths.splice(0, session.deaths.length, ...session.deaths.filter((t) => at - t < DEATH_WINDOW_MS), at);
      return session.deaths.length >= POISON_DEATHS;
    });
    const moved = sessions.length - poisoned.length;
    log.warn(L.player.encodeWorkerDied({ worker: entry.n, reason: why, outcomes: L.player.encodeWorkerOutcomes({ moved, poisoned: poisoned.length }) }));
    this.#stats.deaths++;
    if (!known) this.#noteDeath();
    this.#cancelMovesTo(entry);
    for (const session of sessions) {
      if (poisoned.includes(session)) {
        this.#fail(session, logTextError(L.player.encodeWorkerKeptDying()));
        continue;
      }
      session.moveTo = null;
      // 무음을 채우는 동안 출력 스트림이 보내는 프레임은 들고 있다가 새 워커에 보낸다
      this.#unbind(session);
      this.#dropPosted(session);
      if (!session.freed) this.#move(session);
    }
  }

  // 이 워커로 옮겨 오려던 세션은 지금 워커에 남는다. 들고 있던 프레임을 보낸다
  #cancelMovesTo(target: Entry) {
    for (const entry of this.#workers) {
      for (const id of entry.ids) {
        const session = this.#sessions.get(id)?.deref();
        if (session?.moveTo !== target) continue;
        session.moveTo = null;
        for (const item of session.sent) post(entry, id, item);
      }
    }
  }

  // 크래시를 센다. 잇달아 죽으면 새 워커를 늦춘다
  #noteDeath() {
    const at = now();
    if (at - this.#lastDeath > BACKOFF_RESET_MS) this.#backoffLevel = 0;
    this.#lastDeath = at;
    this.#deaths = [...this.#deaths.filter((t) => at - t < DEATH_WINDOW_MS), at];
    if (this.#deaths.length < DEATHS_TO_BACKOFF) return;
    const wait = BACKOFF_MS[Math.min(this.#backoffLevel, BACKOFF_MS.length - 1)] ?? 0;
    this.#backoffLevel++;
    this.#deaths = [];
    this.#backoffUntil = at + wait;
    const alive = this.#workers.length;
    log.error(L.player.encodeWorkerBackoff({ windowSeconds: DEATH_WINDOW_MS / 1000, deaths: DEATHS_TO_BACKOFF, minutes: wait / 60_000, alive }));
  }

  // 워커를 띄우지 못했을 때 기다리던 세션: 남은 워커가 있으면 그리로, 없으면 실패
  #rehome() {
    for (const id of [...this.#homeless]) {
      const session = this.#sessions.get(id)?.deref();
      this.#homeless.delete(id);
      if (!session || session.freed) continue;
      const target = this.#pick();
      if (target) this.#attach(session, target);
      else this.#fail(session, unavailable());
    }
  }

  // 1초마다 워커별로 응답 시간을 보고 늘리기, 큐 깊이를 정한다
  #tick() {
    const at = now();
    this.#sampleCpu(at);
    let late = 0;
    let worst: Entry | null = null;
    const details: LogText[] = [];
    for (const entry of this.#workers.slice()) {
      const { rttP99, entryLate, detail } = this.#closeSecond(entry);
      if (detail) details.push(detail);
      late += entryLate;
      if (entryLate > (worst?.lastLate ?? 0)) worst = entry;
      entry.lastLate = entryLate;
      this.#steer(entry, rttP99, at);
    }
    if (details.length) log.debug(L.player.encodeDetails({ details: details.map(asText).join(" | ") }));
    this.#noteSlow(late, worst);
  }

  #sampleCpu(at: number) {
    const { idle, total, cores } = machineCpu();
    const used = process.cpuUsage();
    const mark = { at, idle, total, proc: used.user + used.system };
    this.#cpu = cpuBetween(this.#cpuMark, mark, cores);
    this.#cpuMark = mark;
  }

  // 워커 하나의 지난 1초 응답 시간으로 늘리기, 큐 깊이를 정해 적용한다
  #steer(entry: Entry, rttP99: number, at: number) {
    entry.calm = isCalm(rttP99, entry.depth) ? entry.calm + 1 : 0;
    entry.depthChanges = entry.depthChanges.filter((t) => at - t < 60_000);
    const canGrow = this.#mayGrow() && !this.#spawning && this.#wouldShed(entry);
    const action = decideDepth({ rttP99, depth: entry.depth, canGrow, contended: contendedOf(entry.load), calm: entry.calm });
    if (action === "grow") return void this.#grow();
    // 띄우는 중인 워커가 있으면 큐 깊이를 올리지 않고 기다린다(뜨면 스트림을 나눠 받는다)
    if (action === "deepen" && this.#spawning) return;
    if ((action === "deepen" || action === "shallow") && entry.depthChanges.length < DEPTH_CHANGES_PER_MIN) {
      entry.depth += action === "deepen" ? 1 : -1;
      entry.depthChanges.push(at);
      entry.calm = 0;
      log.debug(L.player.encodeQueueDepth({ worker: entry.n, depth: entry.depth, rttP99Ms: rttP99.toFixed(1) }));
    }
  }

  // 워커 하나의 지난 1초를 닫는다: 응답 시간 p99와 지연 프레임 수를 돌려주고 다음 1초를 비운다.
  // 지연, 언더런이 있었거나 응답 시간이 임계값을 넘은 초면 상세 한 줄(끊김의 원인을 판별하는 debug)도 돌려준다
  #closeSecond(entry: Entry) {
    const rttP99 = p99(entry.rtt);
    const entryLate = entry.late;
    const detail = entryLate || entry.underrun || rttP99 > (entry.depth - 1) * FRAME_MS * 0.8 ? this.#detail(entry, rttP99, entryLate) : null;
    entry.lastP99 = rttP99;
    this.#peakRtt = Math.max(this.#peakRtt, rttP99);
    this.#stats.late += entryLate;
    entry.rtt = [];
    entry.wait = [];
    entry.encode = [];
    entry.receive = [];
    entry.late = 0;
    entry.underrun = 0;
    return { rttP99, entryLate, detail };
  }

  // 워커를 하나 늘리면 이 워커의 활성 세션이 새 워커로 이동하는가(#rebalance와 같은 몫). 옮길 것이 없으면 늘려도 이 워커는 그대로 늦다
  // (이 확인이 없으면 스트림 하나가 늦을 때 늘리기만 거듭해 상한까지 간다)
  #wouldShed(entry: Entry) {
    const share = Math.floor(this.#activeStreams() / (this.#workers.length + 1));
    return share >= 1 && this.#activeOf(entry) > share;
  }

  // 워커 하나의 지난 1초. 응답 시간은 대기(보낸 뒤 인코딩 시작까지) + 인코딩 + 배치로 묶느라 늦춘 시간이다. 메인이 받기까지는 응답 시간에 넣지 않는다
  #detail(entry: Entry, rttP99: number, late: number) {
    const ms = (values: number[]) => (values.length ? `${p99(values).toFixed(1)}ms` : "-");
    const max = entry.rtt.length ? Math.max(...entry.rtt) : 0;
    const cpu = entry.load ? `${Math.round(entry.load.cpuUs / 10_000)}%` : L.player.cpuUnknown();
    return L.player.encodeWorkerDetail({
      worker: entry.n,
      active: this.#activeOf(entry),
      streams: entry.ids.size,
      depth: entry.depth,
      limitMs: (entry.depth - 1) * FRAME_MS,
      cpu,
      late,
      underrun: entry.underrun,
      rttP99: rttP99.toFixed(1),
      maxMs: max.toFixed(1),
      wait: ms(entry.wait),
      encode: ms(entry.encode),
      receive: ms(entry.receive),
      gc: gcText(entry),
      machineCpu: this.#cpuText(),
    });
  }

  // 대기가 PC의 다른 작업 때문인지 판별한다. 컨테이너 안에서는 호스트 전체라 할당량을 함께 적는다
  #cpuText() {
    if (!this.#cpu) return L.player.machineCpuUnknown();
    return L.player.machineCpu({ pc: this.#cpu.pc, bot: this.#cpu.bot, quota: this.#quota === null ? null : Math.round(this.#quota * 10) / 10 });
  }

  // 지연 프레임이 이어지면 처음 한 줄 warn, 30초 동안 지연이 없으면 해소됐다고 한 줄 info. worst: 이번 틱에 지연 프레임이 가장 많은 워커
  #noteSlow(late: number, worst: Entry | null) {
    this.#lateTicks = [...this.#lateTicks.slice(1 - SLOW_WINDOW), late];
    if (this.#slowSince) {
      this.#slowLate += late;
      this.#slowCalm = late > 0 ? 0 : this.#slowCalm + 1;
    } else if (this.#lateTicks.reduce((sum, n) => sum + n, 0) >= Math.max(1, this.#activeStreams()) * SLOW_FRAMES) {
      this.#slowSince = now();
      this.#slowLate = late;
      this.#slowCalm = 0;
      const streams = this.#workers.reduce((sum, e) => sum + e.ids.size, 0);
      const cpu = worst?.load ? `${Math.round(worst.load.cpuUs / 10_000)}%` : L.player.cpuUnknown();
      log.warn(L.player.encodeLagging({ workers: this.#workers.length, limit: this.#limit(), streams, workerCpu: cpu }));
    }
    if (this.#slowSince && this.#slowCalm >= SLOW_CALM_TICKS) {
      log.info(L.player.encodeLagCleared({ seconds: Math.round((now() - this.#slowSince) / 1000), lateFrames: this.#slowLate }));
      this.#slowSince = 0;
      this.#slowLate = 0;
    }
  }
}

// 워커의 최근 두 보고(2초 안팎)의 GC. 대기가 GC 때문인지 판별한다
function gcText(entry: Entry) {
  const loads = [entry.prevLoad, entry.load].filter((l): l is Load => !!l);
  if (!loads.length) return L.player.workerGcUnknown();
  const count = loads.reduce((sum, l) => sum + l.gcCount, 0);
  const max = Math.max(...loads.map((l) => l.gcMaxMs));
  return count ? L.player.workerGc({ count, maxMs: max.toFixed(1) }) : L.player.workerGcNone();
}

const unavailable = () => codedError("encoder-unavailable", L.player.encoderUnavailable());

const encodePool = new EncodePool();

export { encodePool, EncodePool, decideDepth, workerLimit, cpuBetween, START_DEPTH, MAX_DEPTH };
export type { EncodeSession, SessionHooks };
