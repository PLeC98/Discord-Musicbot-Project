<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 숫자가 굴러가다 멈추는 글 한 줄(날짜, 시각). 숫자 칸마다 몇 바퀴 돌다 왼쪽부터 차례로 제 숫자에 멈추고, 숫자가 아닌 글자는 그대로 있다.
     t: 박자 시계(ms), at: 구르기 시작하는 때. 끝 모습(t가 무한)이면 처음부터 멈춰 있다 -->
<template>
  <span class="inline-flex flex-wrap items-baseline nums leading-none" :aria-label="text">
    <template v-for="(c, i) in cells" :key="i">
      <span v-if="c.digit !== null" class="relative inline-block overflow-hidden align-baseline reel" aria-hidden="true">
        <span class="invisible">0</span>
        <span class="absolute left-0 top-0 flex flex-col" :style="{ transform: `translateY(${-place(c)}em)` }">
          <span v-for="n in c.stop + 1" :key="n" class="h-[1em]">{{ (n - 1) % 10 }}</span>
        </span>
      </span>
      <span v-else aria-hidden="true" :class="{ 'w-[0.3em]': c.ch === ' ' }">{{ c.ch === " " ? "" : c.ch }}</span>
    </template>
  </span>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { ROLL_MS, ROLL_STAGGER, span } from "./stage-time.ts";

const props = defineProps<{ text: string; t: number; at: number }>();

const cells = computed(() => {
  let k = 0;
  return [...props.text].map((ch) => {
    if (!/\d/.test(ch)) return { ch, digit: null, stop: 0, order: 0 };
    const order = k++;
    const digit = Number(ch);
    // 칸마다 두세 바퀴(같은 칸 수로 돌면 한 덩어리로 보인다)
    return { ch, digit, stop: (2 + (order % 2)) * 10 + digit, order };
  });
});
const easeOutCubic = (x: number) => 1 - (1 - x) ** 3;
function place(c: { stop: number; order: number }): number {
  return c.stop * easeOutCubic(span(props.t, props.at + c.order * ROLL_STAGGER, ROLL_MS));
}
</script>

<style scoped>
.reel {
  height: 1em;
  line-height: 1;
}
</style>
