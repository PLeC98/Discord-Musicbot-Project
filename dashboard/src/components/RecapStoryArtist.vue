<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 리캡 이야기의 1위 가수 페이지. 티저에는 "10월의 가수는" 아래 상위 가수들이 거품으로 하나씩 떠올라 둥실거리고(1위도 그중 하나로 작게),
     공개되면 나머지 거품은 바깥으로 흩어지고 1위 거품만 스테이지 가운데에서 크게 부풀어 꽃 모양으로 바뀐다. 이어 이름, 청취 시간에서 차지한 비중, 들은 횟수.
     상위 가수 카드가 붙어 있으면(ranks) 2위부터 한 줄씩 나오고, 연간이면 1위였던 달 수와 그 가수를 들은 날의 달력(주마다 한 열)이 이어진다 -->
<template>
  <div class="flex flex-col gap-4">
    <p class="text-2xl font-round font-medium" data-tease><StoryWords :text="S.artist.pre(period)" /></p>
    <!-- 2위부터의 목록이 붙으면 이미지, 이름을 한 단계 줄여 낮은 스테이지(페이지 안 높이 760px)에서도 위아래 여백이 남게 한다 -->
    <div class="relative self-center" :class="rest.length ? 'size-52 @sm/stage:size-60' : 'size-60 @sm/stage:size-72'" data-tease>
      <span v-for="(b, i) in bubbles" :key="b.key" class="artist-fly absolute" :style="b.style">
        <span class="artist-pop block size-full" :style="{ '--i': i + 2 }">
          <ShapedArt :src="b.thumbnail" shape="circle" icon="person" :icon-size="28" :sleeve="b.title" class="size-full" />
        </span>
      </span>
      <span class="artist-top absolute inset-0">
        <span class="artist-pop block size-full" style="--i: 1">
          <ShapedArt big measure :src="card.entry.thumbnail" :shape="shape" icon="person" :icon-size="64" :label="name" :sleeve="name" class="story-breathe size-full" />
        </span>
      </span>
    </div>
    <h2 class="story-rise font-round font-semibold leading-tight text-balance line-clamp-2" :class="rest.length ? 'text-5xl' : 'text-6xl'" style="--i: 4">{{ name }}</h2>
    <ul class="flex flex-wrap gap-2">
      <li v-for="(fact, i) in facts" :key="fact.icon" class="story-slide h-9 px-3 rounded-[1.125rem] story-fill-10 flex items-center gap-2 text-sm font-medium" :style="{ '--i': 5 + i }"><Icon :name="fact.icon" :size="18" />{{ fact.text }}</li>
    </ul>
    <ol v-if="rest.length" class="flex flex-col gap-1.5">
      <li v-for="(e, i) in rest" :key="e.key" class="story-slide flex items-center gap-3 min-w-0" :style="{ '--i': 8 + i }">
        <span class="w-5 shrink-0 text-center font-round font-semibold nums">{{ i + 2 }}</span>
        <ShapedArt :src="e.thumbnail" shape="circle" icon="person" :icon-size="18" :sleeve="e.title ?? ''" class="size-8 shrink-0" />
        <span class="flex-1 min-w-0 text-base font-semibold truncate">{{ e.title }}</span>
        <span v-if="e.move !== null && e.move !== 0" class="shrink-0 inline-flex items-center text-sm font-semibold nums" :aria-label="e.move === 'new' ? M.new : e.move > 0 ? M.up(e.move) : M.down(-e.move)"><Icon :name="e.move === 'new' ? 'fiber_new' : e.move > 0 ? 'arrow_upward' : 'arrow_downward'" :size="16" />{{ e.move === "new" ? "" : Math.abs(e.move) }}</span>
      </li>
    </ol>
    <div v-if="calendar" class="story-rise overflow-hidden" style="--i: 8" aria-hidden="true">
      <div class="grid grid-flow-col grid-rows-7 gap-0.5 w-max max-w-full">
        <span v-for="cell in calendar" :key="cell.day" class="size-1.5 @sm/stage:size-2 rounded-[1px]" :class="cell.on ? 'bg-current' : cell.inYear ? 'story-fill-15' : 'bg-transparent'"></span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import Icon from "./BaseIcon.vue";
import ShapedArt from "./ShapedArt.vue";
import StoryWords from "./StoryWords.vue";
import { formatNumber } from "../utils/locale.ts";
import { heardText, percentText } from "../utils/stats-format.ts";
import type { ShapeName } from "../../../src/rules/recap-shapes.ts";
import type { CardOf, RecapCard, RecapEntry } from "../../../src/rules/listening-recap.ts";
import type { IconName } from "../icons.ts";
import { text } from "../text/index.ts";
const S = text.listeningRecap.story;
const C = text.bot.recapCards.cards;
const R = text.listeningStats.ranking;
const M = text.bot.recapCards.move;

/** card: 1위 가수 카드, others: 티저에 함께 띄울 다른 상위 가수, ranks: 붙은 상위 가수 카드(2위부터 보인다), period: 짧은 기간 이름, active: 공개됐다 */
const props = defineProps<{ card: Extract<RecapCard, { kind: "topArtist" }>; others: RecapEntry[]; ranks?: CardOf<"artists">; period: string; active: boolean }>();

/** 공개 뒤 보이는 2위부터의 줄 수 */
const REST_ROWS = 4;
const rest = computed(() => (props.ranks?.entries ?? []).filter((e) => e.key !== props.card.entry.key).slice(0, REST_ROWS));

const name = computed(() => props.card.entry.title ?? "");
const facts = computed<{ icon: IconName; text: string }[]>(() => [{ icon: "pie_chart", text: C.topArtist.share(percentText(props.card.share)) }, { icon: "play_arrow", text: `${R.plays(formatNumber(props.card.entry.plays))}, ${heardText(props.card.entry.heardMs)}` }, ...(props.card.topMonths ? [{ icon: "emoji_events" as IconName, text: C.topArtist.months(formatNumber(props.card.topMonths)) }] : [])]);

/** 다른 가수 거품의 자리(상자에 대한 %, 왼쪽 위)와 크기. 가운데의 1위 거품(티저에는 42%)을 둘러싼다 */
const SPOTS = [
  { x: -6, y: -2, size: 32 },
  { x: 70, y: -8, size: 28 },
  { x: -10, y: 64, size: 28 },
  { x: 72, y: 60, size: 32 },
  { x: 34, y: -22, size: 24 },
];
const bubbles = computed(() =>
  props.others.slice(0, SPOTS.length).map((e, i) => {
    const spot = SPOTS[i] as (typeof SPOTS)[number];
    // 흩어지는 방향: 상자 가운데에서 그 거품 쪽으로
    const dx = spot.x + spot.size / 2 - 50;
    const dy = spot.y + spot.size / 2 - 50;
    return { key: e.key, title: e.title ?? "", thumbnail: e.thumbnail, style: { left: `${spot.x}%`, top: `${spot.y}%`, width: `${spot.size}%`, height: `${spot.size}%`, "--fx": `${dx * 6}%`, "--fy": `${dy * 6}%` } };
  }),
);

// 달력: 그해 1월 1일이 든 주의 월요일부터 12월 31일까지. 열은 주, 행은 월 ~ 일
const DAY_MS = 86_400_000;
const calendar = computed(() => {
  const days = props.card.calendar;
  if (!days?.length) return null;
  const year = new Date((days[0] as number) * DAY_MS).getUTCFullYear();
  const first = Math.floor(Date.UTC(year, 0, 1) / DAY_MS);
  const last = Math.floor(Date.UTC(year, 11, 31) / DAY_MS);
  // 1970-01-01은 목요일(월요일이 0이면 3)
  const start = first - ((first + 3) % 7);
  const on = new Set(days);
  return Array.from({ length: last - start + 1 }, (_, i) => ({ day: start + i, on: on.has(start + i), inYear: start + i >= first }));
});

// 부풀어 오른 뒤 동그라미에서 꽃 모양으로
const shape = ref<ShapeName>("circle");
let timer: ReturnType<typeof setTimeout> | undefined;
watch(
  () => props.active,
  (on) => {
    clearTimeout(timer);
    if (on) timer = setTimeout(() => (shape.value = "flower"), 520);
    else shape.value = "circle";
  },
  { immediate: true },
);
onBeforeUnmount(() => clearTimeout(timer));
</script>

<style scoped>
/* 거품이 하나씩 떠오른다(티저가 시작될 때). 떠오른 뒤 둥실거린다(두 번 오가고 멈춘다) */
.artist-pop {
  scale: 0;
  opacity: 0;
}
[data-tease-in] .artist-pop {
  animation:
    artist-pop 520ms var(--ease-spring-fast) calc(var(--i) * 110ms) forwards,
    artist-bob 1400ms var(--ease-smooth) calc(var(--i) * 110ms + 520ms) 2 alternate;
}
@keyframes artist-pop {
  to {
    scale: 1;
    opacity: 1;
  }
}
@keyframes artist-bob {
  to {
    translate: 0 -6%;
  }
}
/* 1위 거품: 티저에는 작게 가운데, 공개되면 상자를 채운다 */
.artist-top {
  transform: scale(0.42);
  transition: transform 750ms var(--ease-spring);
}
[data-in] .artist-top {
  transform: none;
}
/* 다른 거품: 공개되면 바깥으로 날아가며 작아져 사라진다 */
.artist-fly {
  transition:
    transform 600ms var(--ease-accelerate),
    opacity 400ms var(--ease-effects) 150ms;
}
[data-in] .artist-fly {
  transform: translate(var(--fx), var(--fy)) scale(0.3);
  opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
  [data-tease-in] .artist-pop {
    animation: none;
    scale: 1;
    opacity: 1;
  }
  .artist-top,
  .artist-fly {
    transition-duration: 1ms;
  }
}
</style>
