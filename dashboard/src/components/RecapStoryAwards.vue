<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 리캡 이야기의 상 페이지. 첫 상은 스테이지 가운데에 크게: 가장 많은 사람이 함께 들은 곡이면 앨범 아트 둘레에 그때 함께 들은 사람 수만큼 빛이 하나씩 켜진다(가장 꽉 찬 방).
     나머지 상은 그 아래 한 줄씩 -->
<template>
  <div class="flex flex-col gap-6">
    <h2 class="text-4xl font-round font-semibold leading-tight" data-tease><StoryWords :text="text.listeningRecap.story.awards[periodKind] ?? C.awards.title" /></h2>
    <div v-if="main" class="flex flex-col items-center gap-3 text-center">
      <div class="relative size-48 @sm/stage:size-56">
        <span v-for="(dot, i) in ring" :key="i" class="award-dot absolute size-3 -ml-1.5 -mt-1.5 rounded-[50%] bg-current" :style="{ left: dot.x, top: dot.y, '--i': 4 + i * 0.5 }"></span>
        <div class="story-pop absolute inset-[14%]" style="--i: 2">
          <ShapedArt :src="main.entry.thumbnail" shape="cookie12" :sleeve="songName(main)" class="size-full" />
        </div>
      </div>
      <p class="story-rise flex items-center gap-1 text-sm font-semibold" style="--i: 3"><Icon name="emoji_events" :size="18" />{{ C.awards.names[main.kind] ?? main.kind }}</p>
      <p class="story-rise text-2xl font-semibold leading-snug line-clamp-2" style="--i: 4">{{ songName(main) }}</p>
      <p class="story-rise text-lg font-medium" style="--i: 5">{{ C.awards.value[main.kind]?.(formatNumber(main.value)) }}</p>
    </div>
    <ol class="flex flex-col gap-2">
      <li v-for="(a, i) in rest" :key="a.kind" class="story-slide rounded-2xl story-fill-10 p-3 flex items-center gap-3 min-w-0" :style="{ '--i': 8 + i }">
        <ShapedArt :src="a.entry.thumbnail" :shape="i % 2 ? 'flower' : 'clover4'" :sleeve="songName(a)" class="size-12 shrink-0" />
        <div class="flex-1 min-w-0">
          <p class="flex items-center gap-1 text-xs font-semibold"><Icon name="emoji_events" :size="14" />{{ C.awards.names[a.kind] ?? a.kind }}</p>
          <p class="text-base font-semibold truncate">{{ songName(a) }}</p>
          <p class="text-sm">{{ C.awards.value[a.kind]?.(formatNumber(a.value)) }}</p>
        </div>
      </li>
    </ol>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import Icon from "./BaseIcon.vue";
import ShapedArt from "./ShapedArt.vue";
import StoryWords from "./StoryWords.vue";
import { formatNumber } from "../utils/locale.ts";
import type { Award, RecapCard } from "../../../src/rules/listening-recap.ts";
import type { RecapPeriod } from "../../../src/rules/local-clock.ts";
import { text } from "../text/index.ts";
const C = text.bot.recapCards.cards;

/** card: 상 카드, periodKind: 기간 종류(상의 제목) */
const props = defineProps<{ card: Extract<RecapCard, { kind: "awards" }>; periodKind: RecapPeriod["kind"] }>();

/** 둘레 빛의 상한(그보다 많이 함께 들었으면 이 수만큼만 켠다) */
const RING_MAX = 24;

const main = computed(() => props.card.awards[0] ?? null);
const rest = computed(() => props.card.awards.slice(1));
const songName = (a: Award) => text.bot.labels.songTitle(a.entry.title);
// 함께 들은 사람 수만큼 둘레에 고르게(가장 많은 사람이 함께 들은 곡일 때만)
const ring = computed(() => {
  const a = main.value;
  if (a?.kind !== "crowd") return [];
  const n = Math.min(RING_MAX, a.value);
  return Array.from({ length: n }, (_, i) => {
    const turn = (i / n) * Math.PI * 2 - Math.PI / 2;
    return { x: `${50 + 47 * Math.cos(turn)}%`, y: `${50 + 47 * Math.sin(turn)}%` };
  });
});
</script>

<style scoped>
/* 둘레의 빛이 시계 방향으로 하나씩 켜진다 */
.award-dot {
  opacity: 0;
  transform: scale(0);
  transition:
    transform 360ms var(--ease-spring-fast) calc(var(--i, 0) * 80ms),
    opacity 200ms var(--ease-effects) calc(var(--i, 0) * 80ms);
}
[data-in] .award-dot {
  opacity: 1;
  transform: none;
}
@media (prefers-reduced-motion: reduce) {
  .award-dot {
    transition-duration: 1ms;
    transition-delay: 0s;
  }
}
</style>
