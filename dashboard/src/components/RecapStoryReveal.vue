<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 리캡 이야기 1위 곡 페이지의 공개(맞히기가 끝나면 그 자리에서 바뀐다): 큰 앨범 아트가 맞히기의 답 칸 자리(from)에서 자라 나오거나(없으면 기울어진 채 작게 있다가 튀어 오른다) 자리 잡고, 동그라미에서 별 모양으로 바뀌고, 그 페이지에 머무는 동안 천천히 숨 쉰다.
     그 아래 곡 이름, 가수, 들은 횟수, 가장 많이 들은 날, 청취 시간 중 비율. 화면 색과 소리(먹먹함이 걷힌다)는 이 페이지부터 이 곡이다 -->
<template>
  <div class="flex flex-col gap-5">
    <p class="text-xl font-round font-medium"><StoryWords :text="S.reveal.title(period)" /></p>
    <div ref="artBox" class="self-center origin-top-left" :class="!from && 'story-pop'" style="--i: 2">
      <ShapedArt big measure :src="card.entry.thumbnail" :shape="shape" :label="songName" :sleeve="songName" class="story-breathe size-64 @sm/stage:size-80" />
    </div>
    <div class="story-rise min-w-0" style="--i: 4">
      <h2 class="text-5xl font-round font-semibold leading-tight text-balance line-clamp-3">{{ songName }}</h2>
      <p v-if="artists" class="mt-1 text-xl font-medium truncate">{{ artists }}</p>
    </div>
    <ul class="flex flex-wrap gap-2">
      <li v-for="(fact, i) in facts" :key="fact.icon" class="story-slide h-9 px-3 rounded-[1.125rem] story-fill-10 flex items-center gap-2 text-sm font-medium" :style="{ '--i': 5 + i }"><Icon :name="fact.icon" :size="18" />{{ fact.text }}</li>
    </ul>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import Icon from "./BaseIcon.vue";
import ShapedArt from "./ShapedArt.vue";
import StoryWords from "./StoryWords.vue";
import { formatDate, formatNumber } from "../utils/locale.ts";
import { heardText, percentText } from "../utils/stats-format.ts";
import type { ShapeName } from "../../../src/rules/recap-shapes.ts";
import type { RecapCard } from "../../../src/rules/listening-recap.ts";
import type { IconName } from "../icons.ts";
import { text } from "../text/index.ts";
const S = text.listeningRecap.story;
const C = text.bot.recapCards.cards;

/** card: 1위 곡 카드, period: 짧은 기간 이름, from: 앨범 아트가 자라 나올 자리(맞히기의 답 칸, 화면 좌표) */
const props = defineProps<{ card: Extract<RecapCard, { kind: "topSong" }>; period: string; from: DOMRect | null }>();

const songName = computed(() => text.bot.labels.songTitle(props.card.entry.title));
const artists = computed(() => (props.card.entry.confirmed ? props.card.entry.artists.join(", ") : props.card.entry.uploader) ?? "");

const DAY_MS = 86_400_000;
const facts = computed<{ icon: IconName; text: string }[]>(() => {
  const e = props.card.entry;
  const day = props.card.bestDay;
  return [{ icon: "play_arrow", text: `${S.reveal.plays(formatNumber(e.plays))}, ${heardText(e.heardMs)}` }, ...(day ? [{ icon: "event" as IconName, text: S.reveal.bestDay(formatDate(day.day * DAY_MS, { month: "long", day: "numeric", timeZone: "UTC" }), formatNumber(day.plays)) }] : []), { icon: "pie_chart", text: C.topSong.share(percentText(props.card.share)) }];
});

// 답 칸에서 자라 나온 뒤(또는 튀어 들어온 뒤) 동그라미에서 터지는 별 모양으로 바뀐다
const shape = ref<ShapeName>("circle");
const artBox = ref<HTMLElement | null>(null);
/** 답 칸에서 제자리까지 자라는 시간(ms) */
const GROW_MS = 800;
let timer: ReturnType<typeof setTimeout> | undefined;
onMounted(() => {
  const el = artBox.value;
  const from = props.from;
  const grow = el && from && !matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (grow) {
    const to = el.getBoundingClientRect();
    const easing = getComputedStyle(document.documentElement).getPropertyValue("--ease-spring").trim() || "ease-out";
    try {
      // 낮은 스테이지에서 줄여 그린 페이지 안이면 화면 px를 페이지 안의 px로 바꾼다
      const k = to.width / (el.offsetWidth || to.width) || 1;
      el.animate([{ transform: `translate(${(from.left - to.left) / k}px, ${(from.top - to.top) / k}px) scale(${from.width / to.width})` }, { transform: "none" }], { duration: GROW_MS, easing });
    } catch {
      // linear() 이징을 지원하지 않는 브라우저는 자라 나오지 않고 제자리
    }
  }
  timer = setTimeout(() => (shape.value = "softBurst"), grow ? GROW_MS - 200 : 420);
});
onBeforeUnmount(() => clearTimeout(timer));
</script>
