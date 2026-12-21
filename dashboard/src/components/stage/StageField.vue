<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 리캡 이야기의 구멍(색 바탕) 안의 무늬. 장면의 뜻이 계열을 고르고, motif가 계열 안의 그리는 방식을 고른다. 모두 불투명하고 가장자리가 선명하다(흐린 빛, 유리, 결 없음).
     shape: 큰 M3 모양 둘이 천천히 돈다 / 화면을 넘는 모양 하나가 숨 쉬듯 커졌다 작아진다 / 작은 모양이 격자로 늘어서 비스듬히 흐른다.
     type: 그 장면의 실제 낱말이나 숫자가 화면 폭을 넘쳐 흐른다 / 아주 큰 외곽선 글자 한 줄로 흐른다.
     bands: 굵은 물결 띠 셋 / 끊어진 곧은 띠 셋이 흐른다 / 한 점을 둘러싼 굵은 동심 고리.
     stamps: 그달 모양 도장이 크기를 달리해 흩어져 천천히 돈다(절정용. 한 점에서 퍼지는 빛살은 욱일기를 떠올리게 해 쓰지 않는다).
     보는 동안만 움직이고(playing) 멈추면 선다. 무늬는 따로 나타나지 않고 바탕과 함께 밀려 들어온다(따로 서서히 나타나면 드래그하는 동안 멈춘 다음 장에 단색만 보인다) -->
<template>
  <svg class="absolute inset-0 size-full" :viewBox="`0 0 ${w} ${h}`" preserveAspectRatio="none" aria-hidden="true">
    <rect :width="w" :height="h" class="paint" style="fill: var(--field)" />
    <g v-if="family === 'shape' && style === 1" :class="{ paused: !playing }" class="motif">
      <g :transform="`translate(${anchor.x} ${anchor.y})`">
        <g class="breathe">
          <path :d="giantShape" :transform="`translate(${-giant / 2} ${-giant / 2})`" class="paint" style="fill: var(--motif)" />
        </g>
      </g>
    </g>
    <g v-else-if="family === 'shape' && style === 2" :class="{ paused: !playing }" class="motif">
      <g class="drift" :style="{ '--drift': `${-lattice.step}px`, '--drift-ms': '22s' }">
        <path v-for="(c, i) in lattice.cells" :key="i" :d="lattice.d" :transform="`translate(${c.x} ${c.y})`" class="paint" :style="{ fill: c.alt ? 'var(--motif-2)' : 'var(--motif)' }" />
      </g>
    </g>
    <g v-else-if="family === 'shape'" :class="{ paused: !playing }" class="motif">
      <g :transform="`translate(${anchor.x} ${anchor.y})`">
        <g class="spin" style="--spin: 90s">
          <path :d="bigShape" :transform="`translate(${-big / 2} ${-big / 2})`" class="paint" style="fill: var(--motif)" />
        </g>
      </g>
      <g :transform="`translate(${anchor2.x} ${anchor2.y})`">
        <g class="spin" style="--spin: 60s; animation-direction: reverse">
          <path :d="smallShape" :transform="`translate(${-small / 2} ${-small / 2})`" class="paint" style="fill: var(--motif-2)" />
        </g>
      </g>
    </g>
    <g v-else-if="family === 'type' && style % 2 === 1" :class="{ paused: !playing }" class="motif font-round paint" font-weight="900" style="fill: none; stroke: var(--motif)" stroke-width="4">
      <g class="drift loop" style="--drift: -25%; --drift-ms: 52s">
        <text :y="h * 0.66" :font-size="h * 0.46" letter-spacing="-6">{{ line }}</text>
      </g>
    </g>
    <g v-else-if="family === 'type'" :class="{ paused: !playing }" class="motif font-round paint" font-weight="800" style="fill: var(--motif)">
      <!-- 같은 낱말 넷을 이어 두고 한 벌 폭(묶음의 25%)만큼 흘려 이음매 없이 돈다 -->
      <g class="drift loop" style="--drift: -25%; --drift-ms: 38s">
        <text :y="h * 0.36" :font-size="h * 0.3" letter-spacing="-4">{{ line }}</text>
      </g>
      <g class="drift loop" style="--drift: -25%; --drift-ms: 46s; animation-direction: reverse; fill: var(--motif-2)">
        <text :y="h * 0.7" :font-size="h * 0.3" letter-spacing="-4">{{ line }}</text>
      </g>
    </g>
    <g v-else-if="family === 'bands' && style === 1" :class="{ paused: !playing }" class="motif">
      <g :transform="`rotate(${bandTilt} ${w / 2} ${h / 2})`">
        <g v-for="(b, i) in BANDS" :key="i" class="drift" :style="{ '--drift': `${-dash.period}px`, '--drift-ms': `${b.ms}s`, animationDirection: i === 1 ? 'reverse' : 'normal' }">
          <path :d="`M${-dash.period * 2},${h * b.y} H${w + dash.period * 2}`" fill="none" :style="{ stroke: i === 1 ? 'var(--motif-2)' : 'var(--motif)' }" class="paint" :stroke-width="b.thick" stroke-linecap="round" :stroke-dasharray="`${dash.on} ${dash.period - dash.on}`" :stroke-dashoffset="i * dash.period * 0.37" />
        </g>
      </g>
    </g>
    <g v-else-if="family === 'bands' && style === 2" :class="{ paused: !playing }" class="motif">
      <g :transform="`translate(${anchor.x} ${anchor.y})`">
        <g class="breathe">
          <circle v-for="(r, i) in rings" :key="i" :r="r.r" fill="none" :stroke-width="r.thick" class="paint" :style="{ stroke: i % 2 ? 'var(--motif-2)' : 'var(--motif)' }" />
        </g>
      </g>
    </g>
    <g v-else-if="family === 'bands'" :class="{ paused: !playing }" class="motif">
      <g :transform="`rotate(${bandTilt} ${w / 2} ${h / 2})`">
        <g v-for="(b, i) in BANDS" :key="i" class="drift" :style="{ '--drift': `${-wave}px`, '--drift-ms': `${b.ms}s` }">
          <path :d="ribbon(h * b.y)" fill="none" :style="{ stroke: i === 1 ? 'var(--motif-2)' : 'var(--motif)' }" class="paint" :stroke-width="b.thick" stroke-linecap="round" />
        </g>
      </g>
    </g>
    <g v-else-if="family === 'stamps'" :class="{ paused: !playing }" class="motif">
      <g v-for="(t, i) in stamps" :key="i" :transform="`translate(${t.x} ${t.y})`">
        <g class="spin" :style="{ '--spin': `${t.spin}s`, animationDirection: i % 2 ? 'reverse' : 'normal' }">
          <path :d="t.d" :transform="`translate(${-t.size / 2} ${-t.size / 2})`" :style="{ fill: i % 3 === 0 ? 'var(--motif-2)' : 'var(--motif)' }" />
        </g>
      </g>
    </g>
  </svg>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { pathOf, radiiOf, type ShapeName } from "../../../../src/rules/recap-shapes.ts";

export type Family = "shape" | "type" | "bands" | "stamps";
export type Comp = "bottom" | "side" | "top" | "left" | "right";
/** motif: 계열 안의 그리는 방식을 고르는 수(기간과 장면 차례에서 나온다. 계열마다 가진 방식 수로 나눈 나머지를 쓴다) */
const props = defineProps<{ w: number; h: number; family: Family; comp: Comp; shape: ShapeName; motif?: number; word: string; playing: boolean }>();
const style = computed(() => (props.motif ?? 0) % 3);

const line = computed(() => `${props.word}\u2003`.repeat(4));

// 무늬의 중심: 판의 맞은편 위쪽(글을 덮지 않는 쪽에 무게)
// 가로 화면(left, right)은 글 띠의 맞은편 위와 아래
const ANCHORS: Record<Comp, [number, number, number, number]> = {
  bottom: [0.78, 0.26, 0.12, 0.56],
  top: [0.28, 0.8, 0.9, 0.62],
  side: [0.22, 0.2, 0.86, 0.34],
  left: [0.8, 0.22, 0.5, 0.9],
  right: [0.2, 0.22, 0.5, 0.9],
};
const anchor = computed(() => ({ x: props.w * ANCHORS[props.comp][0], y: props.h * ANCHORS[props.comp][1] }));
const anchor2 = computed(() => ({ x: props.w * ANCHORS[props.comp][2], y: props.h * ANCHORS[props.comp][3] }));
// 크기는 짧은 변을 따른다: 가로 화면에서 모양이 화면을 덮지 않게
const big = computed(() => Math.min(props.w, props.h) * 0.86);
const small = computed(() => Math.min(props.w, props.h) * 0.42);
const bigShape = computed(() => pathOf(radiiOf(props.shape), big.value));
const smallShape = computed(() => pathOf(radiiOf(props.shape), small.value, 18));

// 넘치는 모양: 긴 변의 1.25배라 화면 밖으로 잘린다
const giant = computed(() => Math.max(props.w, props.h) * 1.25);
const giantShape = computed(() => pathOf(radiiOf(props.shape), giant.value));
// 격자: 칸(px)은 짧은 변의 22%, 모양은 그 62%. 홀수 줄은 반 칸 밀고, 한 칸만큼 흘러 이음매 없이 돈다
const lattice = computed(() => {
  const step = Math.min(props.w, props.h) * 0.22;
  const size = step * 0.62;
  const d = pathOf(radiiOf(props.shape), size);
  const cells: Array<{ x: number; y: number; alt: boolean }> = [];
  for (let r = -1; r * step < props.h + step; r++) for (let c = -1; c * step < props.w + step * 2; c++) cells.push({ x: c * step + (r % 2 ? step / 2 : 0) - size / 2, y: r * step - size / 2, alt: (r + c) % 3 === 0 });
  return { step, d, cells };
});
// 끊어진 띠: 한 마디(px)는 폭의 0.9배, 그중 70%가 띠
const dash = computed(() => ({ period: props.w * 0.9, on: props.w * 0.63 }));
// 동심 고리: 반지름은 짧은 변의 비율, 굵기는 물결 띠와 같은 셋을 돌려 쓴다
const rings = computed(() => {
  const unit = Math.min(props.w, props.h);
  return [0.22, 0.52, 0.86, 1.24].map((k, i) => ({ r: unit * k, thick: BANDS[i % BANDS.length]!.thick }));
});
// 물결 띠: 파장은 스테이지 폭, 화면을 넘어 두 파장 더 그려 흐르게 한다
const wave = computed(() => props.w * 0.9);
const BANDS = [
  { y: 0.18, thick: 70, ms: 24 },
  { y: 0.42, thick: 44, ms: 31 },
  { y: 0.66, thick: 92, ms: 27 },
];
const bandTilt = computed(() => ({ side: 62, top: 14, bottom: -14, left: -8, right: 8 })[props.comp]);
function ribbon(y: number): string {
  const amp = props.h * 0.045;
  const wl = wave.value;
  let d = `M${-wl * 2},${y}`;
  for (let x = -wl * 2; x < props.w + wl * 3; x += wl / 2) d += `q${wl / 4},${(Math.floor(x / (wl / 2)) % 2 === 0 ? -amp : amp) * 2} ${wl / 2},0`;
  return d;
}

// 도장: 자리는 화면 비율로 고정한 열넷(겹침이 적게 고른 값), 크기는 짧은 변의 12 ~ 34%
const STAMPS: Array<[number, number, number]> = [
  [0.12, 0.14, 0.3],
  [0.55, 0.08, 0.18],
  [0.9, 0.2, 0.34],
  [0.32, 0.3, 0.14],
  [0.72, 0.4, 0.22],
  [0.08, 0.48, 0.2],
  [0.45, 0.55, 0.3],
  [0.92, 0.62, 0.16],
  [0.22, 0.72, 0.26],
  [0.66, 0.78, 0.14],
  [0.05, 0.9, 0.16],
  [0.4, 0.94, 0.2],
  [0.85, 0.92, 0.3],
  [0.58, 0.24, 0.12],
];
const stamps = computed(() => {
  const unit = Math.min(props.w, props.h);
  const radii = radiiOf(props.shape);
  return STAMPS.map(([x, y, k], i) => {
    const size = unit * k;
    return { x: props.w * x, y: props.h * y, size, d: pathOf(radii, size, (i * 47) % 360), spin: 60 + ((i * 13) % 40) };
  });
});
</script>

<style scoped>
.motif {
  transform-box: view-box;
  transform-origin: 50% 50%;
}
.breathe {
  animation: stage-breathe 9s ease-in-out infinite alternate;
}
@keyframes stage-breathe {
  to {
    transform: scale(1.06);
  }
}
.spin {
  animation: stage-spin var(--spin) linear infinite;
}
.drift {
  animation: stage-drift var(--drift-ms) linear infinite;
}
.loop {
  transform-box: fill-box;
}
.paused .spin,
.paused .breathe,
.paused .drift {
  animation-play-state: paused;
}
@keyframes stage-spin {
  to {
    transform: rotate(360deg);
  }
}
@keyframes stage-drift {
  to {
    transform: translateX(var(--drift));
  }
}
@media (prefers-reduced-motion: reduce) {
  .spin,
  .breathe,
  .drift {
    animation: none;
  }
}
</style>
