<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 리캡 이야기의 함께 들은 시간 페이지: 빛이 하나씩 켜지고 가까운 빛끼리 선으로 이어져 별자리가 된 뒤, 함께 들은 시간이 굴러가다 멈춘다.
     빛 하나는 함께 들은 한 시간이다(STARS_MAX에서 멈춘다). 사람을 나타내지 않는다 -->
<template>
  <div class="flex flex-col gap-6">
    <p class="text-2xl font-round font-medium" data-tease><StoryWords :text="S.together(period)" /></p>
    <svg viewBox="0 0 100 70" class="w-full" aria-hidden="true">
      <line v-for="(l, i) in lines" :key="`l${i}`" :x1="l.x1" :y1="l.y1" :x2="l.x2" :y2="l.y2" class="room-line stroke-current" stroke-width="0.35" pathLength="1" :style="{ '--i': l.at }" />
      <circle v-for="(s, i) in stars" :key="`s${i}`" :cx="s.x" :cy="s.y" :r="s.r" class="room-star fill-current" :style="{ '--i': i }" />
    </svg>
    <p class="story-pop flex items-baseline gap-2 font-round font-semibold origin-bottom-left" style="--i: 8">
      <span class="text-9xl leading-none tracking-tight"><RollNumber :value="amount.value" :decimals="amount.decimals" :ms="1000" :run="active" /></span><span class="text-3xl">{{ amount.unit }}</span>
    </p>
    <p class="story-rise flex items-center gap-2 text-lg font-medium" style="--i: 10"><Icon name="group" :size="20" />{{ C.together.share(percentText(card.share)) }}</p>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import Icon from "./BaseIcon.vue";
import RollNumber from "./RollNumber.vue";
import StoryWords from "./StoryWords.vue";
import { percentText } from "../utils/stats-format.ts";
import type { RecapCard } from "../../../src/rules/listening-recap.ts";
import { text } from "../text/index.ts";
const S = text.listeningRecap.story;
const C = text.bot.recapCards.cards;

/** card: 함께 들은 시간 카드, period: 짧은 기간 이름, active: 공개됐다 */
const props = defineProps<{ card: Extract<RecapCard, { kind: "together" }>; period: string; active: boolean }>();

const HOUR = 3_600_000;
/** 빛 수의 상한과 하한(빛 하나 = 한 시간) */
const STARS_MAX = 36;
const STARS_MIN = 6;

const amount = computed(() => {
  const h = props.card.togetherMs / HOUR;
  if (h >= 1) return { value: h < 10 ? Math.round(h * 10) / 10 : Math.round(h), decimals: h < 10 ? 1 : 0, unit: text.listeningStats.units.hours };
  return { value: Math.round(props.card.togetherMs / 60_000), decimals: 0, unit: text.listeningStats.units.minutes };
});

// 들은 시간마다 같은 배치가 나오는 난수(선형 합동)
function random(seed: number) {
  let s = seed % 2147483647 || 1;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}
const stars = computed(() => {
  const r = random(Math.round(props.card.togetherMs / 1000));
  const n = Math.max(STARS_MIN, Math.min(STARS_MAX, Math.round(props.card.togetherMs / HOUR)));
  return Array.from({ length: n }, () => ({ x: 4 + r() * 92, y: 4 + r() * 62, r: 0.7 + r() * 1.1 }));
});
// 빛마다 앞서 켜진 빛 중 가장 가까운 것과 잇는다(켜진 뒤에 그어진다)
const lines = computed(() =>
  stars.value.slice(1).map((s, i) => {
    const near = stars.value.slice(0, i + 1).reduce((best, o) => (Math.hypot(o.x - s.x, o.y - s.y) < Math.hypot(best.x - s.x, best.y - s.y) ? o : best));
    return { x1: near.x, y1: near.y, x2: s.x, y2: s.y, at: i + 1 };
  }),
);
</script>

<style scoped>
/* 빛이 하나씩 켜진다(살짝 커졌다가 제자리로), 선은 그 빛이 켜진 뒤 그어진다 */
.room-star {
  opacity: 0;
  transform-box: fill-box;
  transform-origin: center;
  transform: scale(0);
  transition:
    transform 420ms var(--ease-spring-fast) calc(var(--i, 0) * 45ms),
    opacity 200ms var(--ease-effects) calc(var(--i, 0) * 45ms);
}
[data-in] .room-star {
  opacity: 1;
  transform: none;
}
.room-line {
  stroke-dasharray: 1;
  stroke-dashoffset: 1;
  stroke-opacity: 0.5;
  transition: stroke-dashoffset 500ms var(--ease-smooth) calc(var(--i, 0) * 45ms + 250ms);
}
[data-in] .room-line {
  stroke-dashoffset: 0;
}
@media (prefers-reduced-motion: reduce) {
  .room-star,
  .room-line {
    transition-duration: 1ms;
    transition-delay: 0s;
  }
}
</style>
