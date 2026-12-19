<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- size: 바깥 상자(px, 24 ~ 240), 모양은 그 38/48. contained면 primary-container 동그라미 안에 on-primary-container(다른 내용 위에 얹을 때만).
       tone current는 둘레 글자 색을 따른다(버튼 안). label이 없으면 화면 읽기에서 빠진다(누른 버튼처럼 둘레가 이미 알리는 자리) -->
  <span ref="el" :role="label === null ? undefined : 'progressbar'" :aria-label="label === null ? undefined : (label ?? text.common.loading)" :aria-hidden="label === null || undefined" class="inline-flex shrink-0 items-center justify-center" :class="contained ? 'rounded-full bg-primary-container text-on-primary-container' : tone === 'primary' ? 'text-primary' : ''" :style="{ width: `${size}px`, height: `${size}px` }">
    <svg :width="size * ACTIVE_RATIO" :height="size * ACTIVE_RATIO" viewBox="0 0 100 100" aria-hidden="true"><path :d="path" fill="currentColor" /></svg>
  </span>
</template>

<script setup lang="ts">
// M3 Expressive 로딩 인디케이터: 모양 일곱을 바꾸며 돈다(utils/loading-shapes). 움직임 줄이기면 첫 모양으로 선다
import { computed, ref } from "vue";
import { ACTIVE_RATIO, STILL_PATH, loadingPathAt } from "../utils/loading-shapes.ts";
import { reducedMotion, useFrameClock } from "../composables/frame-clock.ts";
import { text } from "../text/index.ts";

withDefaults(defineProps<{ size?: number; contained?: boolean; tone?: "primary" | "current"; label?: string | null }>(), { size: 48, contained: false, tone: "primary", label: undefined });

const el = ref<HTMLElement | null>(null);
const born = performance.now();
const now = useFrameClock(el);
const path = computed(() => (reducedMotion.value ? STILL_PATH : loadingPathAt(Math.max(0, now.value - born))));
</script>
