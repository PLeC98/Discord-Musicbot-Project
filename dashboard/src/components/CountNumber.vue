<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 0에서 값까지 올라가는 숫자. run이 참이 되면 시작한다. 끝부분이 천천히 내려앉고(넘치지 않는다) 다 오르면 done.
     움직임 줄이기면 바로 끝 값. 자릿수가 바뀌어도 폭이 흔들리지 않게 고정폭 숫자(nums)를 쓴다 -->
<template>
  <span class="nums">{{ shown }}</span>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { formatNumber } from "../utils/locale.ts";

/** value: 끝 값, decimals: 소수 자리, ms: 오르는 시간, run: 참이면 시작 */
const props = withDefaults(defineProps<{ value: number; decimals?: number; ms?: number; run?: boolean }>(), { decimals: 0, ms: 900, run: true });
const emit = defineEmits<{ done: [] }>();

const now = ref(0);
let frame = 0;
const shown = computed(() => formatNumber(Number(now.value.toFixed(props.decimals))));

// ease-out cubic: 처음엔 빨리, 끝값에 가까워질수록 천천히
const easeOut = (t: number) => 1 - (1 - t) ** 3;

function start() {
  cancelAnimationFrame(frame);
  if (matchMedia("(prefers-reduced-motion: reduce)").matches || props.value === 0) {
    now.value = props.value;
    emit("done");
    return;
  }
  const begin = performance.now();
  const step = (t: number) => {
    const p = Math.min(1, (t - begin) / props.ms);
    now.value = props.value * easeOut(p);
    if (p < 1) frame = requestAnimationFrame(step);
    else emit("done");
  };
  frame = requestAnimationFrame(step);
}

watch(
  () => [props.run, props.value] as const,
  ([run]) => (run ? start() : (now.value = 0)),
  { immediate: true },
);
onBeforeUnmount(() => cancelAnimationFrame(frame));
</script>
