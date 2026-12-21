<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 그림 없는 곡, 가수의 레코드판. 홈의 띠마다 그 칸(주, 달)에 들은 만큼 밝고, 가운데 딱지는 기간의 모양이며 천천히 돈다(한 바퀴 9초).
     부모를 채우는 정사각 SVG다. 바탕(판 둘레)은 부모가 칠한다 -->
<template>
  <svg class="absolute inset-0 size-full" viewBox="0 0 100 100" aria-hidden="true">
    <g class="disc loop" :class="{ still }">
      <circle cx="50" cy="50" r="45" class="vinyl" />
      <circle v-for="(g, i) in grooves" :key="i" cx="50" cy="50" :r="g.r" class="groove" :style="{ opacity: g.o }" />
      <path :d="labelPath" class="label" transform="translate(33 33)" />
      <circle cx="50" cy="50" r="1.6" class="hole" />
    </g>
    <path d="M50 50 L22 14 A45 45 0 0 1 38 7 Z M50 50 L78 86 A45 45 0 0 1 62 93 Z" class="sheen" />
  </svg>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { pathOf, radiiOf, type ShapeName } from "../../../../src/rules/recap-shapes.ts";

/** weeks: 칸마다 들은 수(바깥이 기간의 처음, 없으면 고른 띠 하나), shape: 딱지 모양, still: 돌지 않는다 */
const props = defineProps<{ weeks?: number[]; shape: ShapeName; still?: boolean }>();
// 칸마다 띠 하나, 띠마다 홈 셋. 들은 칸은 밝고 안 들은 칸은 거의 보이지 않는다
const grooves = computed(() => {
  const bands = props.weeks?.length ? props.weeks : [1];
  const max = Math.max(1, ...bands);
  const step = (44 - 20) / bands.length;
  return bands.flatMap((v, i) => [0.2, 0.5, 0.8].map((k) => ({ r: 44 - step * (i + k), o: 0.12 + 0.6 * (v / max) })));
});
const labelPath = computed(() => pathOf(radiiOf(props.shape), 34));
</script>

<style scoped>
.vinyl {
  fill: #121212;
}
.groove {
  fill: none;
  stroke: #fff;
  stroke-width: 0.45;
}
.label {
  fill: var(--accent);
}
.hole {
  fill: var(--tile);
}
.sheen {
  fill: #fff;
  opacity: 0.07;
}
.disc {
  transform-origin: 50px 50px;
  animation: record-spin 9s linear infinite;
}
.disc.still {
  animation: none;
}
@keyframes record-spin {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .disc {
    animation: none;
  }
}
</style>
