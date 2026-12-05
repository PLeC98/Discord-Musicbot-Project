<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 리캡 이야기의 월별 1위 가수 페이지(연간): 열두 달 칸이 1월부터 차례로 뒤집히며 그 달의 1위 가수가 나온다. 한 해의 1위 가수인 달은 색을 뒤집어 두드러진다 -->
<template>
  <div class="flex flex-col gap-6">
    <h2 class="text-4xl font-round font-semibold leading-tight" data-tease><StoryWords :text="S.months" /></h2>
    <ol class="grid grid-cols-3 gap-2 perspective-[40rem]">
      <li v-for="(m, i) in card.months" :key="m.m" class="month-flip rounded-xl px-3 py-2 min-w-0" :class="m.artist && m.artist === top ? 'bg-on-primary-container text-primary-container' : 'story-fill-10'" :style="{ '--i': 2 + i }">
        <p class="text-xs">{{ C.artistMonths.month(m.m) }}</p>
        <p class="text-sm font-semibold truncate" :class="!m.artist && 'font-medium'">{{ m.artist ?? C.artistMonths.none }}</p>
      </li>
    </ol>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import StoryWords from "./StoryWords.vue";
import type { RecapCard } from "../../../src/rules/listening-recap.ts";
import { text } from "../text/index.ts";
const S = text.listeningRecap.story;
const C = text.bot.recapCards.cards;

/** card: 월별 1위 가수 카드 */
const props = defineProps<{ card: Extract<RecapCard, { kind: "artistMonths" }> }>();

// 가장 많은 달에 1위였던 가수
const top = computed(() => {
  const counts = new Map<string, number>();
  for (const m of props.card.months) if (m.artist) counts.set(m.artist, (counts.get(m.artist) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
});
</script>

<style scoped>
/* 칸이 위쪽 모서리를 축으로 뒤집혀 내려온다 */
.month-flip {
  opacity: 0;
  transform-origin: top;
  transform: rotateX(-90deg);
  transition:
    transform 520ms var(--ease-spring) calc(var(--i, 0) * 70ms),
    opacity 200ms var(--ease-effects) calc(var(--i, 0) * 70ms);
}
[data-in] .month-flip {
  opacity: 1;
  transform: none;
}
@media (prefers-reduced-motion: reduce) {
  .month-flip {
    transition-duration: 1ms;
    transition-delay: 0s;
  }
}
</style>
