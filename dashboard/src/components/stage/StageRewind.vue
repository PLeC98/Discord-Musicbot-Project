<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 리캡 이야기의 되감기: 여는 예고의 구멍(box)에서 그 기간에 들은 곡 그림들이 세로 줄로 거꾸로 흘러간다. 테두리 면 아래에 깔린다.
     run까지 빨라지고, 날짜가 구르는 동안(land까지) 가장 빠르고, 날짜가 멈추면 느려져 REWIND_STOP_MS 뒤에 선다.
     설 때 가운데 줄의 가운데 칸이 첫 곡(pick)이고, 나머지가 어두워지며 첫 곡이 떠오른다. 빠를수록 흐려진다.
     박자 시계(t)만 따르므로 끝 모습(t가 무한)은 첫 곡에 선 모습, 멈춘 장(t가 0)은 처음 모습이다.
     landed: 첫 곡이 떠오른 칸(스테이지 좌표, 모서리 반지름 r). 결과 박자의 판이 이 칸에서 자라 나온다. 첫 곡의 칸은 class chosen 이다 -->
<template>
  <div class="absolute overflow-hidden rewind" :style="{ left: `${box.x - PAD}px`, top: `${box.y - PAD}px`, width: `${W}px`, height: `${H}px`, opacity: shown }" aria-hidden="true">
    <div class="absolute inset-0" :style="{ filter: blur > 0.3 ? `blur(${blur.toFixed(1)}px)` : undefined }">
      <div v-for="(c, i) in columns" :key="i" class="absolute top-0" :style="{ left: `${c.x}px`, width: `${cell}px`, height: `${H}px` }">
        <img v-for="tile in c.tiles" :key="tile.k" :src="tile.src" alt="" draggable="false" decoding="async" class="absolute left-0 size-full object-cover" :class="{ chosen: tile.mine }" :style="{ top: `${tile.y}px`, height: `${cell}px`, borderRadius: `${radius}px` }" />
      </div>
    </div>
    <div class="absolute inset-0 tint"></div>
    <template v-if="picked > 0">
      <div class="absolute inset-0 bg-black" :style="{ opacity: 0.5 * picked }"></div>
      <img :src="pick" alt="" draggable="false" class="absolute object-cover chosen lifted" :style="{ left: `${target.x}px`, top: `${target.y}px`, width: `${cell}px`, height: `${cell}px`, borderRadius: `${radius}px`, transform: `scale(${1 + (LIFT - 1) * easeOut(picked)})` }" />
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, watch } from "vue";
import { artOf } from "./stage-art.ts";
import type { Box } from "./stage-layout.ts";
import { seeded } from "./stage-search.ts";
import { REWIND_STOP_MS, easeOut, span } from "./stage-time.ts";

/** pick: 서는 칸의 그림(첫 곡), run: 가장 빨라지는 때(ms), land: 느려지기 시작하는 때(ms) */
const props = defineProps<{ arts: string[]; pick: string; box: Box; seed: number; t: number; run: number; land: number }>();
const emit = defineEmits<{ landed: [at: Box & { r: number }] }>();
// 결과 박자의 판이 고해상도 그림을 기다리느라 늦게 자라지 않게 미리 받아 둔다
void artOf(props.pick);

/** 구멍 둘레로 더 덮는 폭(px). 테두리가 자리 잡는 동안 구멍이 조금 넓어져도 바탕이 비치지 않게 */
const PAD = 40;
const GAP = 10;
/** 줄마다 다른 빠르기 배율. 같으면 한 장의 판이 미끄러지는 것처럼 보인다 */
const PACE = [1, 0.78, 1.18, 0.9, 1.08];

const W = computed(() => props.box.w + 2 * PAD);
const H = computed(() => props.box.h + 2 * PAD);
// 가운데 줄이 구멍 가운데에 오게 홀수
const cols = computed(() => (W.value > 560 ? 5 : 3) + 2 * (props.seed % 2));
const mid = computed(() => Math.floor(cols.value / 2));
const cell = computed(() => (W.value - GAP * (cols.value + 1)) / cols.value);
const radius = computed(() => [14, 22, 10][props.seed % 3]!);
/** 가장 빠를 때(px/ms): 구멍 높이를 0.26초 만에 지나간다 */
const fast = computed(() => H.value / 260);

// 흘러간 거리(px)와 빠르기(px/ms). run까지 고르게 빨라지고, land까지 그대로, 그 뒤 REWIND_STOP_MS 동안 고르게 느려져 선다
function travel(t: number): { at: number; speed: number } {
  const v = fast.value;
  const a = Math.max(1, props.run);
  const e = Math.max(a, props.land);
  const S = REWIND_STOP_MS;
  if (t <= 0) return { at: 0, speed: 0 };
  if (t < a) return { at: (v * t * t) / (2 * a), speed: (v * t) / a };
  if (t < e) return { at: (v * a) / 2 + v * (t - a), speed: v };
  const u = Math.min(1, (t - e) / S);
  return { at: (v * a) / 2 + v * (e - a) + v * S * (u - (u * u) / 2), speed: v * (1 - u) };
}
const stopAt = computed(() => Math.max(1, props.run, props.land) + REWIND_STOP_MS);
const motion = computed(() => travel(Number.isFinite(props.t) ? props.t : stopAt.value));
const end = computed(() => travel(stopAt.value).at);
const blur = computed(() => Math.min(6, motion.value.speed * 2.4));
const shown = computed(() => (Number.isFinite(props.t) ? 0.35 + 0.65 * span(props.t, 0, 320) : 1));
/** 선 뒤 첫 곡이 떠오르는 정도(0 → 1) */
const picked = computed(() => (Number.isFinite(props.t) ? span(props.t, stopAt.value, 320) : 1));
/** 떠오른 첫 곡의 배율 */
const LIFT = 1.12;

// 줄마다 그림 차례를 섞고 처음 자리를 엇갈리게 둔다. 거꾸로 흐르니 그림은 아래로 내려간다.
// 가운데 줄은 선 때 한 칸이 구멍 가운데에 오도록 처음 자리를 맞추고, 그 칸(k)에 첫 곡을 넣는다
const order = computed(() => {
  const n = props.arts.length;
  return Array.from({ length: cols.value }, (_, c) => {
    const rnd = seeded(props.seed * 31 + c * 7 + 1);
    const idx = Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [idx[i], idx[j]] = [idx[j]!, idx[i]!];
    }
    return { idx, phase: rnd() };
  });
});
const step = computed(() => cell.value + GAP);
const mod = (x: number, n: number) => ((x % n) + n) % n;
const centre = computed(() => H.value / 2 - cell.value / 2);
const offset = (c: number, phase: number) => (c === mid.value ? mod(centre.value - end.value * PACE[c % PACE.length]!, step.value) : phase * step.value);
const target = computed(() => {
  const c = mid.value;
  const done = end.value * PACE[c % PACE.length]! + offset(c, 0);
  const whole = Math.floor(done / step.value);
  const row = Math.round((centre.value - (done - whole * step.value)) / step.value) + 1;
  return { k: row - whole, x: GAP + c * step.value, y: centre.value };
});
watch(
  () => picked.value > 0,
  (up) => {
    if (!up) return;
    const side = cell.value * LIFT;
    const grow = (side - cell.value) / 2;
    emit("landed", { x: props.box.x - PAD + target.value.x - grow, y: props.box.y - PAD + target.value.y - grow, w: side, h: side, r: radius.value * LIFT });
  },
  { immediate: true },
);
const columns = computed(() => {
  const rows = Math.ceil(H.value / step.value) + 2;
  return order.value.map(({ idx, phase }, c) => {
    const moved = motion.value.at * PACE[c % PACE.length]! + offset(c, phase);
    const whole = Math.floor(moved / step.value);
    const part = moved - whole * step.value;
    const tiles = Array.from({ length: rows }, (_, r) => {
      const k = r - whole;
      const mine = c === mid.value && k === target.value.k;
      return { k, mine, src: mine ? props.pick : props.arts[idx[mod(-k, idx.length)]!]!, y: (r - 1) * step.value + part };
    });
    return { x: GAP + c * step.value, tiles };
  });
});
</script>

<style scoped>
.lifted {
  box-shadow:
    0 0 0 2px rgb(255 255 255 / 0.9),
    0 12px 32px rgb(0 0 0 / 0.45);
}
/* 그림 위에 바탕색을 옅게 덮고 위아래를 바탕색에 녹여 구멍의 색과 한 덩어리로 보이게 한다 */
.tint {
  background: linear-gradient(var(--field), transparent 22%, transparent 78%, var(--field)), color-mix(in oklab, var(--field) 30%, transparent);
}
</style>
