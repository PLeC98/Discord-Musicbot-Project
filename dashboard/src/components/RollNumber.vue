<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 자리마다 굴러가다 멈추는 숫자(슬롯머신). run이 참이 되면 자리마다 0 ~ 9 띠가 몇 바퀴 돌고 왼쪽 자리부터 차례로 멈춘다.
     도는 동안은 블러 처리되고 멈추며 선명해진다. 쉼표, 소수점 같은 숫자 아닌 글자는 그대로 있다. 다 멈추면 done.
     움직임 줄이기 설정이면 바로 끝 값. 고정폭 숫자(nums)라 자리 폭이 흔들리지 않는다 -->
<template>
  <span class="nums inline-flex" :aria-label="text" role="img">
    <template v-for="(cell, i) in cells" :key="i">
      <span v-if="cell.digit === null" aria-hidden="true">{{ cell.char }}</span>
      <span v-else class="roll-col" aria-hidden="true">
        <span class="roll-strip" :class="run && 'roll-run'" :style="{ '--to': cell.digit + SPINS * 10, '--ms': `${ms + cell.order * STAGGER_MS}ms` }">
          <span v-for="n in STRIP" :key="n">{{ (n - 1) % 10 }}</span>
        </span>
      </span>
    </template>
  </span>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, watch } from "vue";
import { formatNumber } from "../utils/locale.ts";

/** value: 끝 값, decimals: 소수 자리, ms: 첫 자리가 멈출 때까지의 시간, run: 참이면 돌기 시작 */
const props = withDefaults(defineProps<{ value: number; decimals?: number; ms?: number; run?: boolean }>(), { decimals: 0, ms: 900, run: true });
const emit = defineEmits<{ done: [] }>();

/** 멈추기 전에 도는 바퀴 수 */
const SPINS = 2;
/** 띠의 칸 수(바퀴 수 + 끝 바퀴) */
const STRIP = (SPINS + 1) * 10;
/** 자리마다 늦게 멈추는 만큼(ms) */
const STAGGER_MS = 120;

const text = computed(() => formatNumber(Number(props.value.toFixed(props.decimals))));
const cells = computed(() => {
  let order = 0;
  return [...text.value].map((char) => (/\d/.test(char) ? { char, digit: Number(char), order: order++ } : { char, digit: null, order: 0 }));
});

let timer: ReturnType<typeof setTimeout> | undefined;
watch(
  () => props.run,
  (run) => {
    clearTimeout(timer);
    if (!run) return;
    const digits = cells.value.filter((c) => c.digit !== null).length;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    timer = setTimeout(() => emit("done"), reduced ? 0 : props.ms + Math.max(0, digits - 1) * STAGGER_MS);
  },
  { immediate: true },
);
onBeforeUnmount(() => clearTimeout(timer));
</script>

<style scoped>
/* 한 자리: 한 칸 높이(1.15em)만 보이는 창 */
.roll-col {
  display: inline-block;
  height: 1.15em;
  line-height: 1.15;
  overflow: hidden;
}
.roll-strip {
  display: flex;
  flex-direction: column;
  transform: translateY(0);
}
/* 끝에서 아주 조금 넘쳤다 제자리(딱 맞아 들어가는 느낌) */
.roll-run {
  transform: translateY(calc(var(--to) * -1.15em));
  transition: transform var(--ms) cubic-bezier(0.12, 0.8, 0.3, 1.015);
  animation: roll-blur var(--ms) linear;
}
@keyframes roll-blur {
  from {
    filter: blur(3px);
  }
  70% {
    filter: blur(1.5px);
  }
  to {
    filter: blur(0);
  }
}
@media (prefers-reduced-motion: reduce) {
  .roll-run {
    transition: none;
    animation: none;
  }
}
</style>
