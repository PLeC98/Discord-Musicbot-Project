// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 리캡 이야기 모드의 소리를 한곳에서 맡는다. 페이지와 조작은 뜻(이어 틀기, 엇갈려 바꾸기, 들어 보기, 공개, 조용히)만 알리고 재생은 여기서 한다.
// 소리 길: 곡마다 게인 → 공통 거르개(저역 통과) → 공통 게인(밀어 두기, 음소거) → 분석기 → 스피커. 합성음은 거르개를 거치지 않고 분석기 뒤로 간다(그림이 합성음에 흔들리지 않게).
// 30초 구간은 끝나기 전에 처음부터 엇갈려 다시 튼다(한 장면에 오래 머물러도 소리가 끊기지 않는다).
// 브라우저는 사용자 동작 안에서만 소리를 시작하게 하니, 처음 누르거나 미는 모든 길에서 unlock을 호출한다. 아직 받지 못한 구간은 조용히 넘어간다.
// 휠은 그런 동작으로 치지 않아 휠로 시작하면 소리 상자가 멈춘 채 열린다(blocked). 그동안은 문서 어디든 다음 누르기나 키 입력에서 다시 연다

import { ref, type Ref } from "vue";
import { readStored, writeStored } from "../utils/storage.ts";

/** 페이지 사이, 페이지 안에서 바꿀 때 엇갈리는 길이(초). 같은 힘 곡선(cos, sin)이라 겹치는 동안 소리가 꺼지거나 커지지 않는다 */
const PAGE_FADE_SEC = 0.8;
const AUDITION_FADE_SEC = 0.3;
/** 공개 전 정적(초)과 공개 곡이 들어올 때의 짧은 페이드(딸깍 소리를 막을 만큼) */
const REVEAL_SILENCE_SEC = 0.16;
const REVEAL_IN_SEC = 0.04;
/** 공개 직전 나가는 곡이 빠지는 길이(초) */
const WITHDRAW_SEC = 0.28;
/** 밀어 둘 때(창이 열림) 줄이는 크기와 거르개 높이(Hz) */
const DUCK_GAIN = 0.32;
const DUCK_HZ = 900;
/** 페이지를 끝까지 끌었을 때의 거르개 높이(Hz). 놓으면 OPEN_HZ 로 돌아온다 */
const DRAG_LOW_HZ = 1200;
const OPEN_HZ = 20000;
/** 붙잡아 둘 때(첫 곡 공개 전) 거르개 높이(Hz)와 크기. 문 너머에서 들리듯 저역만 남는다 */
const HOLD_HZ = 380;
const HOLD_GAIN = 0.6;
/** 붙잡은 곡을 터뜨릴 때 거르개가 다 열리기까지(초) */
const DROP_SEC = 0.32;
const MUTE_SEC = 0.25;
/** 구간 끝과 다시 튼 처음이 엇갈리는 길이(초) */
const LOOP_SEC = 1.5;
const SOUND_KEY = "recap:story-sound";

/** loop: 같은 구간을 다시 틀 타이머, at: 소리 시계로 튼 때(초) */
type Voice = { url: string; buffer: AudioBuffer; source: AudioBufferSourceNode; gain: GainNode; loop: number; at: number };

// 이야기 하나의 소리 상태. 소리 상자(ctx)와 그 길은 unlock이 처음 만들고 close가 걷는다
type Director = {
  muted: Ref<boolean>;
  chose: Ref<boolean>;
  playing: Ref<string | null>;
  blocked: Ref<boolean>;
  wokeAt: number;
  ctx: AudioContext | null;
  filter: BiquadFilterNode | null;
  bus: GainNode | null;
  master: GainNode | null;
  analyser: AnalyserNode | null;
  now: Voice | null;
  wanted: string | null;
  /** 요청마다 오르는 번호. 늦게 받은 구간이 더 새 요청을 덮지 않게 한다 */
  ticket: number;
  ducked: boolean;
  held: boolean;
  dragShare: number;
  /** 받아서 풀어 둔 구간(주소별). keep이 고른 것만 남는다 */
  buffers: Map<string, Promise<AudioBuffer | null>>;
  /** 울리고 있거나 소리가 줄어드는 중인 구간 */
  voices: Set<Voice>;
  /** 저역 크기의 최근 평균 */
  floor: number;
  bins: Uint8Array<ArrayBuffer>;
  noise: AudioBuffer | null;
  /** 막힘을 푸는 사용자 동작의 처리기(붙이고 뗄 때 같은 함수여야 한다) */
  wake: () => void;
};

/** startMuted: 저장된 선택이 없을 때 꺼진 채로 시작한다(봇과 같은 음성 채널에서 곡이 흐르는 중) */
export function useStoryDirector(startMuted: boolean) {
  const stored = readStored(SOUND_KEY);
  const d: Director = {
    muted: ref(stored ? stored === "off" : startMuted),
    chose: ref(Boolean(stored)),
    playing: ref<string | null>(null),
    blocked: ref(false),
    wokeAt: -Infinity,
    ctx: null,
    filter: null,
    bus: null,
    master: null,
    analyser: null,
    now: null,
    wanted: null,
    ticket: 0,
    ducked: false,
    held: false,
    dragShare: 0,
    buffers: new Map(),
    voices: new Set(),
    floor: 0,
    bins: new Uint8Array(128),
    noise: null,
    wake: () => wake(d),
  };
  return {
    /** 시험용: 지금 거르개 높이(Hz)와 공통 크기 */
    level: () => ({ hz: Math.round(d.filter?.frequency.value ?? 0), gain: Number((d.bus?.gain.value ?? 0).toFixed(2)), state: d.ctx?.state ?? "none" }),
    muted: d.muted,
    /** 사용자가 소리를 켜거나 끈 적이 있다(이 기기에 남은 선택 포함). 아니면 muted 는 startMuted 가 정한 것이다 */
    chose: d.chose,
    /** 지금 재생 중인(또는 들어오는 중인) 구간의 주소 */
    playing: d.playing,
    /** 소리 상자를 열었지만 브라우저가 아직 막고 있다(휠로 시작해 사용자 동작이 없었다) */
    blocked: d.blocked,
    /** 막힘이 방금(600ms 안) 풀렸다. 소리 버튼을 눌러 풀린 것이면 그 누름은 끄기가 아니다 */
    justWoke: () => performance.now() - d.wokeAt < 600,
    unlock: () => unlock(d),
    play: (url: string | null | undefined, opts: { fade?: number; restart?: boolean } = {}) => play(d, url, opts),
    /** 페이지 안에서 다른 곡을 들어 본다(짧게 엇갈린다) */
    audition: (url: string | null | undefined) => play(d, url, { fade: AUDITION_FADE_SEC }),
    reveal: (url: string | null | undefined) => reveal(d, url),
    /** 다음에 쓸 구간을 미리 받아 둔다(소리 상자를 연 뒤에만, 디코딩에 상자가 든다) */
    prefetch: (url: string | null | undefined) => {
      if (url && d.ctx) void load(d, url);
    },
    /**
     * urls와 재생 중이거나 받는 중인 구간만 남기고 나머지는 버린다. 버린 곡을 다시 틀면 브라우저 캐시에서 다시 받아 푼다.
     * 30초 구간 하나를 풀면 10MB 남짓이라, 이야기 끝까지 다 들고 있으면 메모리가 커져 저사양 휴대폰에서 다른 앱에 다녀오는 동안 탭이 정리될 수 있다
     */
    keep: (urls: Array<string | null | undefined>) => keep(d, urls),
    duck: (on: boolean) => duck(d, on),
    hold: (on: boolean) => hold(d, on),
    drop: () => drop(d),
    dragTo: (share: number) => dragTo(d, share),
    setMuted: (off: boolean) => setMuted(d, off),
    bass: () => bass(d),
    tick: (speed: number) => tick(d, speed),
    snap: () => burst(d, 1500, 0.9, 0.06, 0.12),
    focus: () => focus(d),
    close: () => close(d),
    wanted: () => d.wanted,
  };
}

function unlock(d: Director) {
  if (!d.ctx && !openGraph(d)) return;
  const ctx = d.ctx!;
  const done = () => settle(d);
  if (ctx.state === "suspended") void ctx.resume().then(done, done);
  settle(d);
}

// 소리 길을 만든다. 브라우저에 소리 상자가 없으면 false
function openGraph(d: Director): boolean {
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return false;
  const ctx = (d.ctx = new Ctor());
  const filter = (d.filter = ctx.createBiquadFilter());
  filter.type = "lowpass";
  filter.frequency.value = OPEN_HZ;
  filter.Q.value = 0.7;
  const bus = (d.bus = ctx.createGain());
  const master = (d.master = ctx.createGain());
  master.gain.value = d.muted.value ? 0 : 1;
  const analyser = (d.analyser = ctx.createAnalyser());
  analyser.fftSize = 256;
  analyser.smoothingTimeConstant = 0.6;
  filter.connect(bus).connect(master).connect(analyser).connect(ctx.destination);
  // AudioContext를 만들기 전에 정해 둔 붙잡기, 끌기 상태도 처음부터 반영한다
  const start = target(d);
  filter.frequency.value = start.hz;
  bus.gain.value = start.gain;
  return true;
}

// 막힘을 살핀다. 막혀 있으면 다음 사용자 동작을 기다리고, 풀리면 지금 곡만 처음부터 다시 튼다(막힌 동안 쌓인 엇갈림이 한꺼번에 울리지 않게)
const WAKE_EVENTS = ["pointerdown", "keydown", "touchend"] as const;
function wake(d: Director) {
  const done = () => settle(d);
  if (d.ctx?.state === "suspended") void d.ctx.resume().then(done, done);
}
function listen(d: Director, on: boolean) {
  for (const e of WAKE_EVENTS) (on ? window.addEventListener : window.removeEventListener)(e, d.wake, true);
}
function settle(d: Director) {
  const was = d.blocked.value;
  d.blocked.value = d.ctx !== null && d.ctx.state !== "running";
  listen(d, d.blocked.value);
  if (!was || d.blocked.value || !d.ctx) return;
  d.wokeAt = performance.now();
  for (const v of d.voices) if (v !== d.now) stopNow(d, v);
  if (d.now) {
    const voice = d.now;
    d.now = startVoice(d, voice.url, voice.buffer, 0.12);
    stopNow(d, voice);
  }
}

function load(d: Director, url: string): Promise<AudioBuffer | null> {
  let got = d.buffers.get(url);
  if (!got) {
    got = fetch(url, { credentials: "same-origin" })
      .then((res) => (res.ok ? res.arrayBuffer() : null))
      .then((bytes) => (bytes && d.ctx ? d.ctx.decodeAudioData(bytes) : null))
      .catch(() => null);
    d.buffers.set(url, got);
  }
  return got;
}

// 같은 힘 곡선. up 이면 0 → 1(sin), 아니면 지금 값 → 0(cos)
function curve(from: number, up: boolean): Float32Array<ArrayBuffer> {
  const n = 32;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    out[i] = up ? Math.sin((t * Math.PI) / 2) : from * Math.cos((t * Math.PI) / 2);
  }
  return out;
}

function stopNow(d: Director, voice: Voice) {
  clearTimeout(voice.loop);
  d.voices.delete(voice);
  try {
    voice.source.stop();
  } catch {
    // 이미 멎은 구간
  }
}

function fadeOut(d: Director, voice: Voice, sec: number) {
  if (!d.ctx) return;
  const t = d.ctx.currentTime;
  clearTimeout(voice.loop);
  const g = voice.gain.gain;
  const from = g.value;
  g.cancelScheduledValues(t);
  g.setValueAtTime(from, t);
  if (sec > 0.01) g.setValueCurveAtTime(curve(from, false), t, sec);
  else g.linearRampToValueAtTime(0, t + 0.01);
  try {
    voice.source.stop(t + sec + 0.05);
  } catch {
    // 이미 멎은 구간
  }
}

function startVoice(d: Director, url: string, buffer: AudioBuffer, inSec: number, at = 0): Voice | null {
  const { ctx, filter } = d;
  if (!ctx || !filter) return null;
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  const gain = ctx.createGain();
  const t = ctx.currentTime + at;
  gain.gain.setValueAtTime(0, ctx.currentTime);
  if (inSec > 0.06) gain.gain.setValueCurveAtTime(curve(0, true), t, inSec);
  else gain.gain.linearRampToValueAtTime(1, t + Math.max(0.01, inSec));
  source.connect(gain).connect(filter);
  source.start(t);
  const voice: Voice = { url, buffer, source, gain, loop: 0, at: t };
  d.voices.add(voice);
  arm(d, voice);
  source.onended = () => {
    d.voices.delete(voice);
    if (d.now === voice) {
      d.now = null;
      d.playing.value = null;
    }
  };
  return voice;
}

// 다시 트는 때는 소리 시계로 잰다(스테이지 시계를 늦춰도, 소리 상자가 멈춰 있어도 소리가 실제로 흐른 만큼만 센다)
function arm(d: Director, voice: Voice) {
  if (!d.ctx) return;
  const left = voice.at + voice.buffer.duration - LOOP_SEC - d.ctx.currentTime;
  voice.loop = window.setTimeout(
    () => {
      if (d.now !== voice || !d.ctx) return;
      if (d.ctx.state !== "running" || d.ctx.currentTime < voice.at + voice.buffer.duration - LOOP_SEC - 0.05) return arm(d, voice);
      d.now = startVoice(d, voice.url, voice.buffer, LOOP_SEC);
      fadeOut(d, voice, LOOP_SEC);
    },
    Math.max(0.25, left) * 1000,
  );
}

/**
 * url 의 구간으로 바꾼다(null 이면 조용히). 같은 구간이 재생 중이면 이어서 튼다.
 * fade: 엇갈리는 길이(초, 기본은 페이지 사이). restart: 같은 구간이어도 처음부터
 */
async function play(d: Director, url: string | null | undefined, opts: { fade?: number; restart?: boolean }) {
  const mine = ++d.ticket;
  d.wanted = url ?? null;
  if (!d.ctx) return;
  if (d.now && d.now.url === url && !opts.restart) return;
  const fade = opts.fade ?? PAGE_FADE_SEC;
  if (!url) {
    if (d.now) fadeOut(d, d.now, fade);
    d.now = null;
    d.playing.value = null;
    return;
  }
  // 새 구간을 받는 동안 지금 곡은 그대로 흐른다(빈 소리가 끼지 않게)
  const buffer = await load(d, url);
  if (mine !== d.ticket || !buffer || !d.ctx) return;
  if (d.now) fadeOut(d, d.now, fade);
  d.now = startVoice(d, url, buffer, fade);
  d.playing.value = url;
}

/**
 * 공개: 지금 곡이 빠지고, 정적 뒤에 url 이 바로 제 크기로 들어온다.
 * 반환: 공개 곡이 울리기 시작할 때까지의 시간(ms, 화면이 같은 순간에 열리게)
 */
async function reveal(d: Director, url: string | null | undefined): Promise<number> {
  const mine = ++d.ticket;
  d.wanted = url ?? null;
  if (!d.ctx || !d.filter) return (WITHDRAW_SEC + REVEAL_SILENCE_SEC) * 1000;
  const t = d.ctx.currentTime;
  if (d.now) {
    fadeOut(d, d.now, WITHDRAW_SEC);
    d.now = null;
    d.playing.value = null;
  }
  const buffer = url ? await load(d, url) : null;
  if (mine !== d.ticket || !d.ctx || !d.filter) return 0;
  const wait = Math.max(0, t + WITHDRAW_SEC + REVEAL_SILENCE_SEC - d.ctx.currentTime);
  // 정적 동안 거르개를 연다(공개 곡은 처음부터 모든 대역)
  d.filter.frequency.setValueAtTime(OPEN_HZ, d.ctx.currentTime + wait - 0.01);
  if (buffer && url) {
    d.now = startVoice(d, url, buffer, REVEAL_IN_SEC, wait);
    d.playing.value = url;
  }
  return wait * 1000;
}

// 거르개의 목표: 붙잡았거나 창이 열렸거나 끄는 중이면 그중 가장 낮은 높이로 맞추고, 크기는 모두 곱한다
function target(d: Director): { hz: number; gain: number } {
  const dragHz = OPEN_HZ * Math.pow(DRAG_LOW_HZ / OPEN_HZ, d.dragShare);
  return { hz: Math.min(dragHz, d.ducked ? DUCK_HZ : OPEN_HZ, d.held ? HOLD_HZ : OPEN_HZ), gain: (d.ducked ? DUCK_GAIN : 1) * (d.held ? HOLD_GAIN : 1) };
}
function applyFilter(d: Director, sec: number) {
  const { ctx, filter, bus } = d;
  if (!ctx || !filter || !bus) return;
  const t = ctx.currentTime;
  const { hz, gain } = target(d);
  filter.frequency.cancelScheduledValues(t);
  filter.frequency.setValueAtTime(filter.frequency.value, t);
  filter.frequency.setTargetAtTime(hz, t, sec / 3);
  bus.gain.cancelScheduledValues(t);
  bus.gain.setValueAtTime(bus.gain.value, t);
  bus.gain.setTargetAtTime(gain, t, sec / 3);
}

/** 첫 곡을 공개 전까지 먹먹하게 붙잡아 둔다(곡은 그대로 흐른다) */
function hold(d: Director, on: boolean) {
  if (d.held === on) return;
  d.held = on;
  applyFilter(d, 0.35);
}

/** 붙잡은 곡을 공개와 함께 터뜨린다: 거르개가 지수 곡선으로 확 열리고 크기가 오르며 낮은 쿵 소리가 한 번 울린다. 붙잡지 않았으면 아무것도 하지 않는다 */
function drop(d: Director) {
  if (!d.held) return;
  d.held = false;
  const { ctx, filter, bus } = d;
  if (!ctx || !filter || !bus) return;
  const t = ctx.currentTime;
  const { hz, gain } = target(d);
  filter.frequency.cancelScheduledValues(t);
  filter.frequency.setValueAtTime(Math.max(20, filter.frequency.value), t);
  filter.frequency.exponentialRampToValueAtTime(hz, t + DROP_SEC);
  bus.gain.cancelScheduledValues(t);
  bus.gain.setValueAtTime(bus.gain.value, t);
  bus.gain.linearRampToValueAtTime(gain, t + DROP_SEC * 0.5);
  thump(d);
}
// 공개의 쿵: 60Hz에서 40Hz로 내려가는 사인파가 짧게 울리고 사라진다
function thump(d: Director) {
  const { ctx } = d;
  if (!ctx || d.muted.value) return;
  const osc = ctx.createOscillator();
  osc.type = "sine";
  const g = ctx.createGain();
  const t = ctx.currentTime;
  osc.frequency.setValueAtTime(62, t);
  osc.frequency.exponentialRampToValueAtTime(40, t + 0.3);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(0.32, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.38);
  osc.connect(g).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + 0.4);
}

/** 창(공유, 순위, 고르기)이 열린 동안 소리를 밀어 둔다 */
function duck(d: Director, on: boolean) {
  if (d.ducked === on) return;
  d.ducked = on;
  applyFilter(d, 0.18);
}

/** 페이지를 끄는 동안의 거르개. share: 끈 길이를 넘김 문턱으로 나눈 값(0 ~ 1) */
function dragTo(d: Director, share: number) {
  d.dragShare = Math.min(1, Math.max(0, share));
  applyFilter(d, d.dragShare === 0 ? 0.35 : 0.05);
}

function setMuted(d: Director, off: boolean) {
  d.muted.value = off;
  d.chose.value = true;
  writeStored(SOUND_KEY, off ? "off" : "on");
  const { ctx, master } = d;
  if (!ctx || !master) return;
  const t = ctx.currentTime;
  master.gain.cancelScheduledValues(t);
  master.gain.setValueAtTime(master.gain.value, t);
  master.gain.linearRampToValueAtTime(off ? 0 : 1, t + MUTE_SEC);
}

// 저역(약 90 ~ 400Hz)의 크기. 곡마다 크기가 달라 최근 평균과 비교한 값(0 ~ 1)으로 낸다
function bass(d: Director): number {
  if (!d.analyser || !d.now || d.muted.value) return 0;
  d.analyser.getByteFrequencyData(d.bins);
  let sum = 0;
  for (let i = 1; i <= 5; i++) sum += d.bins[i] ?? 0;
  const level = sum / (5 * 255);
  d.floor = d.floor * 0.97 + level * 0.03;
  return Math.min(1, Math.max(0, (level - d.floor * 0.85) / 0.25));
}

// 합성음: 절취선이 끊기는 소리(짧은 잡음 터짐)와 딸깍. 음소거면 내지 않는다
function noiseBuffer(d: Director): AudioBuffer | null {
  const { ctx } = d;
  if (!ctx) return null;
  if (!d.noise) {
    d.noise = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.2), ctx.sampleRate);
    const data = d.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  return d.noise;
}
function burst(d: Director, hz: number, q: number, sec: number, level: number) {
  const { ctx } = d;
  if (!ctx || !d.master || d.muted.value) return;
  const buf = noiseBuffer(d);
  if (!buf) return;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const band = ctx.createBiquadFilter();
  band.type = "bandpass";
  band.frequency.value = hz;
  band.Q.value = q;
  const g = ctx.createGain();
  const t = ctx.currentTime;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(level, t + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, t + sec);
  src.connect(band).connect(g).connect(ctx.destination);
  src.start(t, Math.random() * 0.1);
  src.stop(t + sec + 0.02);
}
/** 절취선 한 칸이 끊길 때. speed: 뜯는 빠르기(0 ~ 1) */
function tick(d: Director, speed: number) {
  burst(d, 2600 + Math.random() * 1800 + speed * 1200, 1.6, 0.014 + Math.random() * 0.012, 0.05 + speed * 0.06);
}
/** 요약 카드의 초점이 맞았을 때: 짧고 높은 삑 두 번 */
function focus(d: Director) {
  const { ctx } = d;
  if (!ctx || d.muted.value) return;
  for (const after of [0, 0.085]) {
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.value = 2350;
    const g = ctx.createGain();
    const t = ctx.currentTime + after;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.045, t + 0.004);
    g.gain.setValueAtTime(0.045, t + 0.035);
    g.gain.linearRampToValueAtTime(0, t + 0.045);
    osc.connect(g).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.05);
  }
}

function keep(d: Director, urls: Array<string | null | undefined>) {
  const wanted = new Set(urls.filter((url): url is string => Boolean(url)));
  if (d.wanted) wanted.add(d.wanted);
  for (const voice of d.voices) wanted.add(voice.url);
  for (const url of d.buffers.keys()) if (!wanted.has(url)) d.buffers.delete(url);
}

function close(d: Director) {
  const closing = d.ctx;
  d.ticket++;
  if (d.now) fadeOut(d, d.now, 0.7);
  d.now = null;
  d.wanted = null;
  d.playing.value = null;
  d.ctx = null;
  d.held = false;
  d.filter = d.bus = d.master = d.analyser = null;
  d.noise = null;
  d.voices.clear();
  d.blocked.value = false;
  listen(d, false);
  if (closing) setTimeout(() => void closing.close().catch(() => undefined), 800);
}
