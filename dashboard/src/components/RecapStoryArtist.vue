<!-- 리캡 이야기의 1위 가수 쪽: "10월의 가수는" 뒤에 큰 둥근 그림이 튀어 들어와 꽃 모양으로 바뀌고 숨 쉰다. 이름, 들은 시간 중 몫, 들은 횟수.
     연간이면 1위였던 달 수와 그 가수를 들은 날의 달력(주마다 한 열)이 이어진다 -->
<template>
  <div class="flex flex-col gap-5">
    <p class="text-2xl font-round font-medium" data-tease><StoryWords :text="S.artist.pre(period)" /></p>
    <div class="story-pop self-center" style="--i: 2">
      <ShapedArt big measure :src="card.entry.thumbnail" :shape="shape" icon="person" :icon-size="64" :label="name" :sleeve="name" class="story-breathe size-60 @sm/stage:size-72" />
    </div>
    <h2 class="story-rise text-6xl font-round font-semibold leading-tight text-balance line-clamp-2" style="--i: 4">{{ name }}</h2>
    <ul class="flex flex-wrap gap-2">
      <li v-for="(fact, i) in facts" :key="fact.icon" class="story-slide h-9 px-3 rounded-[1.125rem] bg-current/10 flex items-center gap-2 text-sm font-medium" :style="{ '--i': 5 + i }"><Icon :name="fact.icon" :size="18" />{{ fact.text }}</li>
    </ul>
    <div v-if="calendar" class="story-rise overflow-hidden" style="--i: 8" aria-hidden="true">
      <div class="grid grid-flow-col grid-rows-7 gap-0.5 w-max max-w-full">
        <span v-for="cell in calendar" :key="cell.day" class="size-1.5 @sm/stage:size-2 rounded-[1px]" :class="cell.on ? 'bg-current' : cell.inYear ? 'bg-current/15' : 'bg-transparent'"></span>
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
import type { ShapeName } from "../utils/recap-shapes.ts";
import type { RecapCard } from "../../../src/rules/listening-recap.ts";
import type { IconName } from "../icons.ts";
import { text } from "../text/index.ts";
const S = text.listeningRecap.story;
const C = text.listeningRecap.cards;
const R = text.listeningStats.ranking;

/** card: 1위 가수 카드, period: 짧은 기간 이름, active: 공개됐다(그림이 들어온 뒤 꽃 모양으로 바뀐다) */
const props = defineProps<{ card: Extract<RecapCard, { kind: "topArtist" }>; period: string; active: boolean }>();

const name = computed(() => props.card.entry.title ?? "");
const facts = computed<{ icon: IconName; text: string }[]>(() => [{ icon: "pie_chart", text: C.topArtist.share(percentText(props.card.share)) }, { icon: "play_arrow", text: `${R.plays(formatNumber(props.card.entry.plays))}, ${heardText(props.card.entry.heardMs)}` }, ...(props.card.topMonths ? [{ icon: "emoji_events" as IconName, text: C.topArtist.months(formatNumber(props.card.topMonths)) }] : [])]);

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

const shape = ref<ShapeName>("circle");
let timer: ReturnType<typeof setTimeout> | undefined;
watch(
  () => props.active,
  (on) => {
    clearTimeout(timer);
    if (on) timer = setTimeout(() => (shape.value = "flower"), 420);
    else shape.value = "circle";
  },
  { immediate: true },
);
onBeforeUnmount(() => clearTimeout(timer));
</script>
