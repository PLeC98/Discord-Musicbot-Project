// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * 재생 인코딩 스레드. 메인(media/encode-pool)이 보낸 20ms PCM 프레임(f32le)에 볼륨 게인과 리미터를 걸어(media/limiter) Opus 패킷으로 돌려준다.
 * 프레임마다 반드시 응답한다(패킷이든 오류든). 메인은 보낸 것과 받은 것으로 지연, 멈춤을 잰다.
 * 응답은 이벤트 루프 한 바퀴에 처리한 것을 모아 메시지 하나로 보낸다. 밀릴수록 배치가 커져 메인의 메시지 비용이 준다.
 * media/opus-encoder, media/limiter와 Node 내장만 import한다. logger를 import하면 이 스레드에 파일 출력이 없는 sink가 따로 생긴다(로그는 메인이 남긴다).
 *
 * 받는 것(parentPort): init, open, frame, close. 주는 것(init 때 받은 포트): ready, replies, load
 */
import { parentPort, type MessagePort } from "worker_threads";
import { PerformanceObserver } from "perf_hooks";
import { createOpusEncoder, loadOpus, type OpusEncoder } from "./opus-encoder.ts";
import { Limiter } from "./limiter.ts";
import { bug } from "../infra/bug.ts";

type ToWorker = { type: "init"; port: MessagePort; calibrateFrames: number } | { type: "open"; id: number } | { type: "frame"; id: number; seq: number; gain: number; press: boolean; pcm: ArrayBuffer } | { type: "close"; id: number };
// 프레임 하나의 답. packet이 없으면 error다.
// doneAt: 응답을 낸 때(timeOrigin + now, ms). 메인이 받기를 미룬 시간을 빼고 워커에서 걸린 시간을 잰다.
// startedAt, encodeMs: 인코딩을 시작한 때(timeOrigin + now)와 걸린 시간(ms). 메인이 응답 시간을 대기, 인코딩으로 나눠 본다. 인코딩 전에 난 오류에는 없다.
// fatal: 이 스레드의 WASM 모듈이 망가졌다(abort). 메인이 스레드를 바꾼다
type Reply = { id: number; seq: number; doneAt: number; startedAt?: number; encodeMs?: number; packet?: ArrayBuffer; error?: string; fatal?: boolean };
type FromWorker =
  | { type: "ready"; libopusVersion: string; frameUs: number }
  // 한 스트림의 응답은 보낸 순서대로 들어 있다
  | { type: "replies"; items: Reply[] }
  // 지난 보고 뒤로 인코딩에 쓴 시간과 스레드 CPU 시간(µs), 살아 있는 인코더 수, 이 스레드의 GC 횟수와 멈춘 시간의 합, 최대(ms)
  | { type: "load"; busyUs: number; cpuUs: number; encoders: number; gcCount: number; gcMs: number; gcMaxMs: number };

const FRAME_BYTES = 7680;
const LOAD_EVERY_MS = 1000;

type Frame = Extract<ToWorker, { type: "frame" }>;
// 인코더를 만드는 동안 온 프레임은 모아 두고, 만든 뒤 순서대로 처리한다(답의 순서가 보낸 순서와 같게)
// lastGain: 앞 프레임의 볼륨 게인. 프레임 안에서 이 게인에서 이 프레임의 게인으로 램프한다. 첫 프레임은 램프하지 않는다(1에서 시작하면 줄인 곡이 20ms 동안 크게 나간다)
type Stream = { encoder: OpusEncoder | null; waiting: Frame[]; closed: boolean; failed: string | null; limiter: Limiter; lastGain: number | null };

const streams = new Map<number, Stream>();
let reply: MessagePort | null = null;
let busyUs = 0;
let lastCpu = 0;
const gc = { count: 0, ms: 0, maxMs: 0 };

let pending: Reply[] = [];
let transfer: ArrayBuffer[] = [];

function send(message: FromWorker) {
  reply?.postMessage(message);
}

let firstAt = 0;

// 모아 둔 응답을 보낸다. 같은 바퀴에 처리한 메시지의 응답이 함께 간다.
// doneAt은 보낸 때로 찍는다(묶느라 늦춘 시간도 메인이 재는 응답 시간에 든다)
function flush() {
  if (!pending.length) return;
  const items = pending;
  const moved = transfer;
  pending = [];
  transfer = [];
  const at = doneAt();
  for (const item of items) item.doneAt = at;
  reply?.postMessage({ type: "replies", items } satisfies FromWorker, moved);
}

// 밀린 메시지를 한 바퀴에 다 처리하면 앞의 응답이 그만큼 늦게 나간다. 배치는 이만큼까지만 붙잡는다
const BATCH_MS = 0.25;
const BATCH_MAX = 16;

function answer(item: Reply) {
  if (!pending.length) {
    firstAt = performance.now();
    setImmediate(flush);
  }
  pending.push(item);
  if (item.packet) transfer.push(item.packet);
  if (pending.length >= BATCH_MAX || performance.now() - firstAt >= BATCH_MS) flush();
}

const doneAt = () => performance.timeOrigin + performance.now();

function errorOf(id: number, seq: number, error: unknown) {
  // WASM abort는 모듈 전체가 망가진 것이라 이 스레드의 다른 인코더도 믿을 수 없다.
  // WebAssembly.RuntimeError는 lib(es2024)에 타입이 없어 이름으로 본다
  const fatal = error instanceof Error && error.name === "RuntimeError";
  answer({ id, seq, doneAt: doneAt(), error: error instanceof Error ? error.message : String(error), fatal });
}

function encode(stream: Stream, frame: Frame) {
  if (stream.failed || !stream.encoder) return errorOf(frame.id, frame.seq, stream.failed === null ? bug("인코더가 없음") : new Error(stream.failed));
  const started = performance.now();
  const startedAt = performance.timeOrigin + started;
  try {
    if (frame.pcm.byteLength !== FRAME_BYTES) throw bug(`프레임 크기 ${frame.pcm.byteLength}B(${FRAME_BYTES}B여야 한다)`);
    const samples = new Float32Array(frame.pcm);
    stream.limiter.run(samples, stream.lastGain ?? frame.gain, frame.gain, frame.press);
    stream.lastGain = frame.gain;
    const packet = stream.encoder.encode(samples);
    // encode가 돌려준 것은 WASM 힙의 복사본이라 그 ArrayBuffer를 그대로 넘겨도 된다
    const owned = packet.byteOffset === 0 && packet.byteLength === packet.buffer.byteLength ? (packet.buffer as ArrayBuffer) : packet.buffer.slice(packet.byteOffset, packet.byteOffset + packet.byteLength);
    answer({ id: frame.id, seq: frame.seq, doneAt: doneAt(), startedAt, encodeMs: performance.now() - started, packet: owned as ArrayBuffer });
  } catch (error) {
    errorOf(frame.id, frame.seq, error);
  } finally {
    busyUs += (performance.now() - started) * 1000;
  }
}

function open(id: number) {
  const stream: Stream = { encoder: null, waiting: [], closed: false, failed: null, limiter: new Limiter(), lastGain: null };
  streams.set(id, stream);
  createOpusEncoder().then(
    (encoder) => {
      // 만드는 동안 닫혔으면 만든 것을 바로 해제한다
      if (stream.closed) return encoder.free();
      stream.encoder = encoder;
      for (const frame of stream.waiting.splice(0)) encode(stream, frame);
    },
    (error: unknown) => {
      stream.failed = error instanceof Error ? error.message : String(error);
      if (stream.closed) return;
      for (const frame of stream.waiting.splice(0)) errorOf(frame.id, frame.seq, error);
    },
  );
}

function frameIn(frame: Frame) {
  const stream = streams.get(frame.id);
  if (!stream) return errorOf(frame.id, frame.seq, bug("열리지 않은 스트림"));
  if (!stream.encoder && !stream.failed) return void stream.waiting.push(frame);
  encode(stream, frame);
}

function close(id: number) {
  const stream = streams.get(id);
  if (!stream) return;
  streams.delete(id);
  stream.closed = true;
  stream.waiting.length = 0;
  stream.encoder?.free();
  stream.encoder = null;
}

// 기동 시 한 번: 모듈을 불러 두고 프레임 하나를 처리하는 데 드는 시간을 잰다(메인이 처음 워커 수를 정하는 데 쓴다). 실제 프레임과 같은 처리를 거친다
async function init(port: MessagePort, calibrateFrames: number) {
  reply = port;
  const { libopusVersion } = await loadOpus();
  let frameUs = 0;
  if (calibrateFrames > 0) {
    const encoder = await createOpusEncoder();
    // 리미터를 켜고 피크를 줄이는 경우(가장 무거운 경로)로 잰다
    const limiter = new Limiter();
    const wave = new Float32Array(FRAME_BYTES / 4);
    for (let i = 0; i < wave.length; i++) wave[i] = Math.sin(i / 18.5);
    const pcm = new Float32Array(wave.length);
    encoder.encode(wave);
    const started = performance.now();
    for (let i = 0; i < calibrateFrames; i++) {
      pcm.set(wave);
      limiter.run(pcm, 1, 1, true);
      encoder.encode(pcm);
    }
    frameUs = ((performance.now() - started) * 1000) / calibrateFrames;
    encoder.free();
  }
  lastCpu = cpuNow();
  watchGc();
  send({ type: "ready", libopusVersion, frameUs });
  setInterval(() => {
    const cpu = cpuNow();
    const round = (ms: number) => Math.round(ms * 10) / 10;
    send({ type: "load", busyUs: Math.round(busyUs), cpuUs: Math.round(cpu - lastCpu), encoders: streams.size, gcCount: gc.count, gcMs: round(gc.ms), gcMaxMs: round(gc.maxMs) });
    busyUs = 0;
    lastCpu = cpu;
    Object.assign(gc, { count: 0, ms: 0, maxMs: 0 });
  }, LOAD_EVERY_MS).unref();
}

// GC 동안은 이 스레드가 프레임을 받아도 인코딩을 시작하지 못한다. 메인이 늦어진 초의 원인이 GC인지 판단하도록 1초씩 모아 보고한다
function watchGc() {
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      gc.count++;
      gc.ms += entry.duration;
      gc.maxMs = Math.max(gc.maxMs, entry.duration);
    }
  }).observe({ entryTypes: ["gc"] });
}

// 이 스레드가 실제로 CPU를 쓴 시간(µs). 실제 경과 시간(wall-clock)으로 재는 ELU는 코어를 다른 데 뺏긴 시간도 사용 중으로 센다
function cpuNow() {
  const used = process.threadCpuUsage();
  return used.user + used.system;
}

parentPort?.on("message", (message: ToWorker) => {
  switch (message.type) {
    case "init":
      init(message.port, message.calibrateFrames).catch((error: unknown) => {
        // 모듈을 불러오지 못했다. 스레드를 오류로 끝내 메인(Worker의 error)이 기동 실패로 받게 한다
        process.nextTick(() => {
          throw error;
        });
      });
      return;
    case "open":
      return open(message.id);
    case "frame":
      return frameIn(message);
    case "close":
      return close(message.id);
  }
});

export type { ToWorker, FromWorker, Reply };
