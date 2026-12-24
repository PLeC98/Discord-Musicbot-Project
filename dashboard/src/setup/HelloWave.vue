<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 음성 파형의 막대들이 모여 글자가 되고, 글이 바뀌면 파형으로 풀렸다가 다음 글자로 모인다.
       leaving 이면 파형으로 풀리고, 갈 자리(into)가 생기면 그 자리의 로고(막대 다섯 개짜리 graphic_eq)로 모인다 -->
  <div class="relative w-full" aria-hidden="true">
    <canvas ref="canvas" class="absolute inset-0 size-full"></canvas>
    <span ref="inkA" class="hidden"></span>
    <span ref="inkB" class="hidden"></span>
  </div>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from "vue";
import { reducedMotion } from "../composables/frame-clock.ts";

/** into: 막대가 모일 로고 칸의 지금 자리. 아직 없으면 null 을 돌려준다 */
const props = defineProps<{ text: string; leaving: boolean; into: () => DOMRect | null }>();
/** landed: 막대가 로고 자리에 닿았다. 그 뒤에도 그 자리를 따라다닌다 */
const emit = defineEmits<{ landed: [] }>();

/** 막대 사이 간격(px, 좁은 화면과 넓은 화면)과 간격에서 막대가 차지하는 몫 */
const STEP = { small: 4, wide: 6 };
const FILL = 0.6;
/** 한 열에 둘 막대 수. 글자의 한 열이 끊기는 수보다 많아야 한다(한글 가로획이 많은 글자가 넷) */
const BARS = 6;
/** 글자로 모일 때의 스프링: M3E 공간 default(감쇠비 0.8, 강성 380) */
const GATHER = { stiff: 380, damp: 2 * 0.8 * Math.sqrt(380) };
/** 파형으로 풀릴 때와 파형을 따라갈 때: 넘치지 않고 느긋하게(감쇠비 1, 강성 150) */
const LOOSE = { stiff: 150, damp: 2 * Math.sqrt(150) };
/** 처음 파형으로 있는 시간, 풀린 뒤 파형으로 있는 시간, 왼쪽 열과 오른쪽 열의 시간 차, 다 모이고 매끈한 글자가 되기까지(ms) */
const FIRST_MS = 420;
const WAVE_MS = 260;
const SPREAD_MS = 380;
const SETTLE_MS = 420;
/** 매끈한 글자와 막대가 서로 바뀌는 시간, 그 가운데 풀리기 시작하는 때(ms). 막대가 드러난 뒤에 풀려야 튀지 않는다 */
const INK_MS = 260;
const LOOSEN_MS = 200;
/** 화면을 떠날 때: 매끈한 글자가 막대로 바뀌는 시간, 왼쪽 열과 오른쪽 열이 풀리는 시간 차, 파형으로 있다가 로고로 떠나기까지, 먼 열이 늦게 떠나는 시간(ms) */
const LEAVE = { ink: 110, spread: 130, wave: 200, trail: 90 };
/** 떠날 때 풀리는 스프링: 넘치지 않고 빠르게(감쇠비 1, 강성 600) */
const SNAP = { stiff: 600, damp: 2 * Math.sqrt(600) };
/** 로고로 모이는 스프링: 화면 전체가 바뀌는 움직임이라 M3E 공간 slow(감쇠비 0.8, 강성 200) */
const FLY = { ratio: 0.8, speed: Math.sqrt(200) };
/** 그 스프링이 목표에 처음 닿는 시간(ms) */
const FLY_MS = 300;
/** 그 스프링으로 떠난 지 ms 뒤에 얼마나 갔는지(0 → 1). 넘치면 좁은 로고 안에서 막대가 서로 겹치므로 닿으면 멈춘다. 식으로 셈해 프레임이 끊겨도, 열마다 떠나는 때가 달라도 매끈하다 */
function flown(ms: number): number {
  if (ms <= 0) return 0;
  if (ms >= FLY_MS) return 1;
  const { ratio, speed } = FLY;
  const t = ms / 1000;
  const turn = speed * Math.sqrt(1 - ratio * ratio);
  return 1 - Math.exp(-ratio * speed * t) * (Math.cos(turn * t) + ((ratio * speed) / turn) * Math.sin(turn * t));
}
/** graphic_eq(굵기 600)의 막대: 높이, 첫 막대의 가운데 x 와 사이, 두께(글리프 칸 24 기준). 글리프 칸은 로고 칸의 절반 크기로 가운데에 있다 */
const LOGO = [4.6, 13, 21, 13, 4.6];
const LOGO_GAP = 4;
const LOGO_THICK = 2.5;

type Bar = { top: number; bottom: number; vTop: number; vBottom: number };
type Run = readonly [number, number];
/** 한 글의 모양: 열마다 칠해진 구간, 매끈하게 그릴 자리 */
type Shape = { text: string; runs: Run[][]; font: string; x: number; y: number };

const canvas = ref<HTMLCanvasElement | null>(null);
const inkA = ref<HTMLElement | null>(null);
const inkB = ref<HTMLElement | null>(null);

let ctx: CanvasRenderingContext2D;
let width = 0;
let height = 0;
let step = STEP.wide;
let columns: Bar[][] = [];
/** 열마다 가운데 x. 로고로 떠나기 전까지는 제자리다 */
let xs: number[] = [];
/** 열마다 로고까지 얼마나 갔나, 로고에서 그 열이 될 막대의 위아래 */
let trips: { gone: number; top: number; bottom: number }[] = [];
/** 열마다 몇 번째로 남는 막대인가: 0 은 로고의 막대 다섯, 1 은 그 사이의 가운데, 그다음은 다시 그 사이. 좁아지면 큰 수부터 사라진다 */
let ranks: number[] = [];
/** 열이 로고의 막대 자리로 몇 번째인가(0 ~ 4, 사이는 소수) */
const slotOf = (i: number) => ((i + 0.5) / columns.length) * LOGO.length - 0.5;
/** 떠나기 시작한 때와 로고로 모이기 시작한 때. 0 이면 아직 */
let leftAt = 0;
let flyAt = 0;
let landed = false;
/** 화면에서 이 칸의 자리. 로고로 갈 때 캔버스를 화면 전체로 넓혀도 같은 자리에 그린다 */
let origin = { x: 0, y: 0 };
/** 풀리는 글과 모이는 글. 다음 글을 다 읽을 때까지 to 는 비어 있다 */
let from: Shape | null = null;
let to: Shape | null = null;
/** 왼쪽 끝 열이 풀리기 시작하는 때와 모이기 시작하는 때 */
let loosenAt = 0;
let gatherAt = 0;
/** 매끈한 글자의 진하기 */
let ink = 0;
let frame = 0;
let last = 0;
let gone = false;

function measure() {
  const el = canvas.value!;
  const ratio = Math.min(devicePixelRatio, 2);
  width = el.clientWidth;
  height = el.clientHeight;
  el.width = Math.round(width * ratio);
  el.height = Math.round(height * ratio);
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  step = width < 640 ? STEP.small : STEP.wide;
  thick = step * FILL;
  const flat = (): Bar => ({ top: height / 2, bottom: height / 2, vTop: 0, vBottom: 0 });
  columns = Array.from({ length: Math.ceil(width / step) }, () => Array.from({ length: BARS }, flat));
  xs = columns.map((_, i) => i * step + step / 2);
  trips = columns.map(() => ({ gone: 0, top: 0, bottom: 0 }));
  const cell = columns.length / LOGO.length;
  ranks = columns.map((_, i) => {
    let rank = 0;
    while (Math.abs(slotOf(i) * 2 ** rank - Math.round(slotOf(i) * 2 ** rank)) * (cell / 2 ** rank) > 0.5) rank++;
    return rank;
  });
}

/** 막대가 이 칸을 벗어나 로고까지 가도록 캔버스를 화면 전체로 넓힌다 */
function spread() {
  const el = canvas.value!;
  const box = el.getBoundingClientRect();
  const ratio = Math.min(devicePixelRatio, 2);
  origin = { x: box.left, y: box.top };
  el.style.position = "fixed";
  el.width = Math.round(innerWidth * ratio);
  el.height = Math.round(innerHeight * ratio);
  ctx.setTransform(ratio, 0, 0, ratio, origin.x * ratio, origin.y * ratio);
}

/** 글을 칸에 맞는 크기로 그려 보고 열마다 칠해진 구간을 읽는다 */
async function read(text: string): Promise<Shape | null> {
  const family = getComputedStyle(canvas.value!).fontFamily;
  const fontOf = (size: number) => `600 ${size}px ${family}`;
  // 나눠 받는 글꼴이라 그 글자의 조각이 와야 폭을 잴 수 있다
  await document.fonts.load(fontOf(100), text).catch(() => undefined);
  if (gone || text !== props.text) return null;
  const sheet = document.createElement("canvas");
  sheet.width = Math.max(1, Math.round(width));
  sheet.height = Math.max(1, Math.round(height));
  const paper = sheet.getContext("2d", { willReadFrequently: true })!;
  paper.font = fontOf(100);
  const size = Math.min(height * 0.62, ((width * 0.92) / Math.max(1, paper.measureText(text).width)) * 100);
  paper.font = fontOf(size);
  const box = paper.measureText(text);
  const x = (width - box.width) / 2;
  const y = (height + box.actualBoundingBoxAscent - box.actualBoundingBoxDescent) / 2;
  paper.fillText(text, x, y);
  const { data } = paper.getImageData(0, 0, sheet.width, sheet.height);
  const runs = columns.map((_, i) => {
    const px = Math.min(sheet.width - 1, Math.round(i * step + step / 2));
    const out: Run[] = [];
    let from = -1;
    for (let py = 0; py <= sheet.height; py++) {
      const on = py < sheet.height && data[(py * sheet.width + px) * 4 + 3] > 110;
      if (on && from < 0) from = py;
      if (!on && from >= 0) {
        out.push([from, py]);
        from = -1;
      }
    }
    return out.slice(0, BARS);
  });
  return { text, runs, font: paper.font, x, y };
}

/** 파형에서 그 열의 막대 높이. 가운데가 크고 양 끝으로 잦아든다 */
function waveAt(i: number, now: number): number {
  const u = i / columns.length;
  const t = now / 1000;
  const beat = 0.5 + 0.5 * Math.sin(u * 31 + t * 7.3) * Math.sin(u * 13 - t * 4.1);
  const swell = 0.6 + 0.4 * Math.sin(u * 5 - t * 2.2);
  return step * FILL + Math.sin(Math.PI * u) ** 1.6 * height * 0.7 * beat * swell;
}

/** 로고로 가며 좁아질 때 그 막대를 얼마나 남기나(0 ~ 1). 같은 순번끼리의 사이가 두께보다 넉넉해야 남아, 좁아져도 막대가 붙지 않는다 */
function kept(i: number): number {
  if (!ranks[i]) return 1;
  const [a, b] = [Math.max(0, i - 1), Math.min(xs.length - 1, i + 1)];
  const near = Math.abs(xs[b] - xs[a]) / (b - a);
  const gap = (near * columns.length) / LOGO.length / 2 ** ranks[i];
  return Math.max(0, Math.min(1, (gap / thick - 1.15) / 0.35));
}

function paint(now: number) {
  const el = canvas.value!;
  ctx.clearRect(-origin.x, -origin.y, el.width, el.height);
  // 로고에 가까워질수록 로고의 글리프 색으로
  const done = flyAt ? Math.min(1, Math.max(0, (now - flyAt) / 400)) : 0;
  inkA.value!.style.color = `color-mix(in oklab, var(--md-primary), var(--md-on-primary-container) ${done * 100}%)`;
  inkB.value!.style.color = `color-mix(in oklab, var(--md-tertiary), var(--md-on-primary-container) ${done * 100}%)`;
  const gradient = ctx.createLinearGradient(width * 0.1, 0, width * 0.9, 0);
  gradient.addColorStop(0, getComputedStyle(inkA.value!).color);
  gradient.addColorStop(1, getComputedStyle(inkB.value!).color);
  ctx.fillStyle = gradient;
  if (ink < 1) {
    ctx.globalAlpha = 1 - ink * ink;
    ctx.beginPath();
    columns.forEach((bars, i) => {
      const keep = flyAt ? kept(i) : 1;
      if (keep < 0.05) return;
      const trip = trips[i];
      for (const bar of bars) {
        const top = bar.top + (trip.top - bar.top) * trip.gone;
        const bottom = bar.bottom + (trip.bottom - bar.bottom) * trip.gone;
        const tall = (bottom - top) * keep;
        if (tall > 0.6) ctx.roundRect(xs[i] - thick / 2, (top + bottom - tall) / 2, thick, tall, Math.min(thick, tall) / 2);
      }
    });
    ctx.fill();
  }
  const shape = now > gatherAt ? to : from;
  if (ink > 0 && shape) {
    ctx.globalAlpha = ink;
    ctx.font = shape.font;
    ctx.fillText(shape.text, shape.x, shape.y);
  }
  ctx.globalAlpha = 1;
  last = now;
}

/** 두께는 가는 동안 로고 막대의 두께로 바뀐다 */
let thick = STEP.wide * FILL;

/** 막대마다 로고까지 간 만큼을 셈한다. 파형은 그동안에도 흐른다. 로고 칸도 움직이는 중일 수 있어 자리를 매번 읽는다 */
function fly(now: number, box: DOMRect) {
  const unit = box.width / 2 / 24;
  const [left, middle] = [box.left - origin.x + box.width / 4, box.top - origin.y + box.height / 2];
  const reach = Math.max(left, width - left);
  xs = xs.map((_, i) => {
    const home = i * step + step / 2;
    const slot = Math.max(0, Math.min(LOGO.length - 1, slotOf(i)));
    const [low, high] = [LOGO[Math.floor(slot)], LOGO[Math.ceil(slot)]];
    const half = ((low + (high - low) * (slot % 1)) * unit) / 2;
    const gone = flown(now - flyAt - (Math.abs(home - left) / reach) * LEAVE.trail);
    trips[i] = { gone, top: middle - half, bottom: middle + half };
    return home + (left + (slotOf(i) + 1) * LOGO_GAP * unit - home) * gone;
  });
  thick = step * FILL + (LOGO_THICK * unit - step * FILL) * flown(now - flyAt);
  if (landed || now < flyAt + LEAVE.trail + FLY_MS) return;
  landed = true;
  emit("landed");
}

function tick(now: number) {
  const seconds = Math.min(now - last, 40) / 1000;
  frame = requestAnimationFrame(tick);
  const box = leftAt && now > leftAt + LEAVE.wave ? props.into() : null;
  if (box?.width) {
    if (!flyAt) {
      flyAt = now;
      spread();
    }
    fly(now, box);
  }
  const settled = !leftAt && to !== null && now > gatherAt + SPREAD_MS + SETTLE_MS;
  ink = Math.max(0, Math.min(1, ink + ((settled ? 1 : -1) * seconds * 1000) / (leftAt ? LEAVE.ink : INK_MS)));
  columns.forEach((bars, i) => {
    const late = (i / columns.length) * (leftAt ? LEAVE.spread : SPREAD_MS);
    const shape = now > gatherAt + late ? to : now < loosenAt + late ? from : null;
    const { stiff, damp } = shape && shape === to ? GATHER : leftAt ? SNAP : LOOSE;
    const half = waveAt(i, now) / 2;
    const runs = shape?.runs[i] ?? [];
    bars.forEach((bar, j) => {
      const [top, bottom] = !shape ? [height / 2 - half, height / 2 + half] : runs.length ? runs[j % runs.length] : [height / 2, height / 2];
      bar.vTop += (stiff * (top - bar.top) - damp * bar.vTop) * seconds;
      bar.vBottom += (stiff * (bottom - bar.bottom) - damp * bar.vBottom) * seconds;
      bar.top += bar.vTop * seconds;
      bar.bottom += bar.vBottom * seconds;
    });
  });
  paint(now);
}

/** 글을 바꾼다. 모인 글자가 있으면 막대로 돌아간 뒤 왼쪽부터 풀리고, 파형으로 지나서 다음 글로 모인다 */
async function show(text: string) {
  const now = performance.now();
  if (to) {
    if (now > gatherAt + SPREAD_MS) {
      from = to;
      loosenAt = now + (ink > 0 ? LOOSEN_MS : 0);
      gatherAt = loosenAt + SPREAD_MS + WAVE_MS;
    } else if (now > gatherAt) {
      // 다 모이기 전에 바뀌었다. 덜 모인 열이 글자를 만들었다 풀리지 않게 모두 바로 푼다
      from = null;
      gatherAt = now + WAVE_MS;
    }
    to = null;
  }
  const next = await read(text);
  if (gone || leftAt || text !== props.text) return;
  to = next;
  // 글꼴이 늦게 왔으면 그때부터 왼쪽 열부터 모인다
  gatherAt = Math.max(gatherAt, performance.now());
  if (!reducedMotion.value) return;
  // 움직임 줄이기면 파형 없이 글자만 바꿔 그린다
  gatherAt = 0;
  from = null;
  ink = 1;
  paint(performance.now());
}

/** 떠난다: 지금 모양이 무엇이든 파형으로 풀고, 그 뒤는 로고 자리가 생기는 대로 tick 이 옮긴다 */
function leave() {
  if (reducedMotion.value) return emit("landed");
  const now = performance.now();
  leftAt = now;
  if (to && now > gatherAt + SPREAD_MS) from = to;
  else if (now > gatherAt) from = null;
  to = null;
  loosenAt = now + LEAVE.ink / 2;
  gatherAt = Infinity;
}
function run() {
  cancelAnimationFrame(frame);
  last = performance.now();
  if (reducedMotion.value) void show(props.text);
  else frame = requestAnimationFrame(tick);
}

let sized: ResizeObserver | null = null;
onMounted(() => {
  ctx = canvas.value!.getContext("2d")!;
  sized = new ResizeObserver(() => {
    if (leftAt) return;
    measure();
    from = to = null;
    void show(props.text);
  });
  sized.observe(canvas.value!);
  measure();
  gatherAt = performance.now() + FIRST_MS;
  run();
});
onUnmounted(() => {
  gone = true;
  sized?.disconnect();
  cancelAnimationFrame(frame);
});
watch(() => props.text, show);
watch(() => props.leaving, leave);
watch(reducedMotion, run);
</script>
