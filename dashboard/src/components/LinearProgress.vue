<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- M3 막대 진행 표시(두께 4). value가 있으면 그만큼(0 ~ 1) 채우고 끝에 정지점, 없으면 끊긴 두 토막이 지나간다. 표시와 트랙 사이 틈 4.
       칸 가장자리에 붙일 때는 쓰는 쪽이 자리를 정하고, 나타나고 사라짐은 <Transition name="fade"> 로 감싼다 -->
  <div ref="el" role="progressbar" :aria-label="label ?? text.common.loading" :aria-valuenow="value == null ? undefined : Math.round(value * 100)" :aria-valuemin="value == null ? undefined : 0" :aria-valuemax="value == null ? undefined : 100" class="h-1 w-full">
    <svg v-if="width > 0" :width="width" height="4" :viewBox="`0 0 ${width} 4`" aria-hidden="true" class="block text-primary">
      <rect v-for="(t, i) in bar.tracks" :key="`t${i}`" :x="t.x" y="0" :width="t.w" height="4" rx="2" class="fill-secondary-container" />
      <rect v-for="(a, i) in bar.actives" :key="`a${i}`" :x="a.x" y="0" :width="Math.max(a.w, 4)" height="4" rx="2" fill="currentColor" />
      <circle v-if="value != null && value < 1" :cx="width - 2" cy="2" r="2" fill="currentColor" />
    </svg>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { barsAt, layBar } from "../utils/linear-progress.ts";
import { reducedMotion, useFrameClock } from "../composables/frame-clock.ts";
import { text } from "../text/index.ts";

const props = defineProps<{ value?: number | null; label?: string }>();
const GAP = 4;

const el = ref<HTMLElement | null>(null);
const width = ref(0);
let resize: ResizeObserver | null = null;
onMounted(() => {
  resize = new ResizeObserver(([entry]) => (width.value = Math.round(entry?.contentRect.width ?? 0)));
  if (el.value) resize.observe(el.value);
});
onBeforeUnmount(() => resize?.disconnect());

// determinate 값이 바뀌면 SETTLE_MS 동안 따라간다(조각을 받을 때마다 튀지 않게). 움직임 줄이기면 바로 바뀐다
const SETTLE_MS = 500;
const settling = ref(false);
const from = ref(0);
const target = ref(0);
let since = 0;
const now = useFrameClock(
  el,
  computed(() => props.value == null || settling.value),
);
const born = performance.now();
const clamp = (v: number) => Math.min(1, Math.max(0, v));
target.value = clamp(props.value ?? 0);
const shown = computed(() => {
  if (!settling.value) return target.value;
  const t = clamp((now.value - since) / SETTLE_MS);
  return from.value + (target.value - from.value) * (1 - (1 - t) ** 3);
});
watch(
  () => props.value,
  (next, prev) => {
    const moving = next != null && prev != null && !reducedMotion.value;
    // shown은 아직 이전 목표로 계산한 위치다. 목표를 바꾸기 전에 읽는다
    from.value = shown.value;
    target.value = clamp(next ?? 0);
    since = performance.now();
    settling.value = moving;
  },
);
watch(now, (t) => {
  if (settling.value && t - since >= SETTLE_MS) settling.value = false;
});
// 움직임 줄이기면 가운데 한 토막으로 선다
const bar = computed(() => {
  if (props.value != null) return layBar([{ start: 0, end: shown.value }], width.value, GAP);
  return layBar(reducedMotion.value ? [{ start: 0.3, end: 0.7 }] : barsAt(now.value - born), width.value, GAP);
});
</script>
