<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 리캡 이야기의 달력. 들은 날은 그달의 모양으로 칠하고 크기는 그날의 양, 안 들은 날은 작은 점.
     칸은 날짜 차례로 하나씩 피어난다(보는 동안만). weeks: 한 주가 한 세로 줄인 잔디(분기, 연) -->
<template>
  <svg :viewBox="`0 0 ${(weeks ? columns : span) * CELL} ${(weeks ? 7 : rows) * CELL}`" class="block overflow-visible" aria-hidden="true">
    <g v-for="(v, i) in values" :key="i" :transform="`translate(${colOf(i) * CELL + CELL / 2} ${rowOf(i) * CELL + CELL / 2})`">
      <g class="bloom" :class="{ still }" :style="{ animationDelay: `${delay + i * pace}ms` }">
        <path v-if="v > 0" :d="shapeOf(v)" class="day-on" :transform="`rotate(${(i * 37) % 360}) translate(${-sizeOf(v) / 2} ${-sizeOf(v) / 2})`" />
        <circle v-else r="3" class="day-off" />
      </g>
    </g>
  </svg>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { pathOf, radiiOf, type ShapeName } from "../../../../src/rules/recap-shapes.ts";

/** values: 날마다 0 ~ 1(0 은 안 들은 날), first: 첫날의 요일(일요일 0), delay: 첫 칸이 피기까지(ms), cols: 한 줄 칸 수(7 이 아니면 요일을 맞추지 않는 띠), weeks: 주 잔디 */
const props = defineProps<{ values: number[]; first: number; shape: ShapeName; delay?: number; still?: boolean; cols?: number; weeks?: boolean }>();
const CELL = 40;
const span = computed(() => props.cols ?? 7);
const lead = computed(() => (span.value === 7 ? props.first : 0));
const rows = computed(() => Math.ceil((props.values.length + lead.value) / span.value));
const delay = computed(() => props.delay ?? 200);
const columns = computed(() => Math.ceil((props.values.length + props.first) / 7));
const colOf = (i: number) => (props.weeks ? Math.floor((i + props.first) / 7) : (i + lead.value) % span.value);
const rowOf = (i: number) => (props.weeks ? (i + props.first) % 7 : Math.floor((i + lead.value) / span.value));
// 피는 데 모두 1.4초 안(한 달은 칸마다 45ms)
const pace = computed(() => Math.min(45, 1400 / Math.max(1, props.values.length)));
// 크기는 넓이가 양에 비례하게(지름은 제곱근). 가장 작아도 칸의 40%
const radii = computed(() => radiiOf(props.shape));
const sizeOf = (v: number) => CELL * (0.4 + 0.56 * Math.sqrt(v));
const shapeOf = (v: number) => pathOf(radii.value, sizeOf(v));
</script>

<style scoped>
.day-on {
  fill: var(--day, var(--on-surface));
  transition: fill 300ms;
}
.day-off {
  fill: var(--day-off, var(--line));
}
.bloom {
  transform-box: fill-box;
  transform-origin: center;
  animation: stage-bloom 420ms cubic-bezier(0.34, 1.5, 0.64, 1) both;
}
.bloom.still {
  animation: none;
}
@keyframes stage-bloom {
  from {
    transform: scale(0);
  }
}
@media (prefers-reduced-motion: reduce) {
  .bloom {
    animation: none;
  }
}
</style>
