<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 리캡 이야기의 가장 많이 모여서 들은 날 페이지: 24시간 시계판이 그려지고 바늘이 가장 많이 모인 시각으로 돌아가 멈추며 그 시각의 칸이 켜진다. 그 아래 큰 날짜와 시각, 모인 사람 수, 그날 가장 오래 함께 들은 곡.
     시각 숫자는 배경색 테두리를 둘러 켜진 칸 위에 걸려도 배경 위처럼 읽힌다 -->
<template>
  <div class="flex flex-col gap-5">
    <p class="text-2xl font-round font-medium" data-tease><StoryWords :text="S.day.pre" /></p>
    <svg viewBox="0 0 100 100" class="story-pop self-center size-56 @sm/stage:size-64" style="--i: 1" aria-hidden="true">
      <circle cx="50" cy="50" r="46" class="fill-current" fill-opacity="0.1" />
      <path :d="wedge" class="fill-current clock-lit" />
      <line v-for="t in TICKS" :key="t" x1="50" :y1="t % 6 === 0 ? 7 : 9" x2="50" y2="12" class="stroke-current" :stroke-width="t % 6 === 0 ? 1.6 : 0.8" stroke-linecap="round" :transform="`rotate(${t * 15} 50 50)`" />
      <text v-for="h in [0, 6, 12, 18]" :key="h" :x="50 + 30 * Math.sin((h * Math.PI) / 12)" :y="50 - 30 * Math.cos((h * Math.PI) / 12)" text-anchor="middle" dominant-baseline="central" class="fill-current stroke-primary-container font-semibold" stroke-width="2.4" paint-order="stroke" stroke-linejoin="round" font-size="7">{{ h }}</text>
      <g class="clock-hand" :style="{ '--turn': `${card.hour * 15 + 7.5 + 360}deg` }">
        <line x1="50" y1="50" x2="50" y2="16" class="stroke-current" stroke-width="2.6" stroke-linecap="round" />
      </g>
      <circle cx="50" cy="50" r="3.5" class="fill-current" />
    </svg>
    <p class="story-pop text-6xl font-round font-semibold leading-none origin-bottom-left" style="--i: 4">{{ dayText }}</p>
    <p class="story-rise flex items-center gap-2 text-lg font-medium" style="--i: 5"><Icon name="schedule" :size="20" />{{ S.day.hour(card.hour, formatNumber(card.people)) }}</p>
    <div v-if="card.song" class="story-slide flex items-center gap-4 min-w-0" style="--i: 7">
      <ShapedArt :src="card.song.thumbnail" shape="cookie12" :sleeve="songName" class="size-20 shrink-0" />
      <div class="min-w-0">
        <p class="text-sm">{{ C.busiest.song }}</p>
        <p class="text-xl font-semibold truncate">{{ songName }}</p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import Icon from "./BaseIcon.vue";
import ShapedArt from "./ShapedArt.vue";
import StoryWords from "./StoryWords.vue";
import { formatDate, formatNumber } from "../utils/locale.ts";
import type { RecapCard } from "../../../src/rules/listening-recap.ts";
import { text } from "../text/index.ts";
const S = text.listeningRecap.story;
const C = text.bot.recapCards.cards;

/** card: 가장 많이 모여서 들은 날 카드 */
const props = defineProps<{ card: Extract<RecapCard, { kind: "busiest" }> }>();

/** 시계판의 눈금(시) */
const TICKS = Array.from({ length: 24 }, (_, i) => i);
const DAY_MS = 86_400_000;
// 현지 날짜의 일련번호(rules/local-clock의 day)를 날짜 문자열로
const dayText = computed(() => formatDate(props.card.day * DAY_MS, { month: "long", day: "numeric", timeZone: "UTC" }));
const songName = computed(() => (props.card.song ? text.bot.labels.songTitle(props.card.song.title) : ""));

// 가장 많이 모인 시각의 칸(한 시간 = 15도 부채꼴)
const wedge = computed(() => {
  const at = (deg: number) => [50 + 46 * Math.sin((deg * Math.PI) / 180), 50 - 46 * Math.cos((deg * Math.PI) / 180)].map((n) => n.toFixed(2)).join(" ");
  const from = props.card.hour * 15;
  return `M 50 50 L ${at(from)} A 46 46 0 0 1 ${at(from + 15)} Z`;
});
</script>

<style scoped>
/* 바늘: 한 바퀴 넘게 돌아 그 시각의 가운데에 멈춘다 */
.clock-hand {
  transform-origin: 50px 50px;
  transform: rotate(0deg);
  transition: transform 1500ms cubic-bezier(0.2, 0.9, 0.25, 1.04) 300ms;
}
[data-in] .clock-hand {
  transform: rotate(var(--turn));
}
/* 그 시각의 칸은 바늘이 닿을 즈음 켜진다 */
.clock-lit {
  fill-opacity: 0;
  transition: fill-opacity 400ms var(--ease-effects) 1500ms;
}
[data-in] .clock-lit {
  fill-opacity: 0.35;
}
@media (prefers-reduced-motion: reduce) {
  .clock-hand,
  .clock-lit {
    transition-duration: 1ms;
    transition-delay: 0s;
  }
}
</style>
