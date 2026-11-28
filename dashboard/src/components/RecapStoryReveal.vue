<!-- 리캡 이야기의 1위 곡 공개: 큰 앨범아트가 기울어 작게 있다가 튀어 자리 잡고, 동그라미에서 별 모양으로 바뀌고, 그 쪽에 머무는 동안 천천히 숨 쉰다.
     그 아래 곡 이름, 가수, 들은 횟수, 가장 많이 들은 날, 들은 시간 중 몫. 화면 색과 소리(먹먹함이 걷힌다)는 이 쪽부터 이 곡이다 -->
<template>
  <div class="flex flex-col gap-5">
    <p class="text-xl font-round font-medium"><StoryWords :text="S.reveal.title(period)" /></p>
    <div class="story-pop self-center" style="--i: 2">
      <ShapedArt big measure :src="card.entry.thumbnail" :shape="shape" :label="songName" class="story-breathe size-64 @sm/stage:size-80" />
    </div>
    <div class="story-rise min-w-0" style="--i: 4">
      <h2 class="text-5xl font-round font-semibold leading-tight text-balance line-clamp-3">{{ songName }}</h2>
      <p v-if="artists" class="mt-1 text-xl font-medium truncate">{{ artists }}</p>
    </div>
    <ul class="flex flex-wrap gap-2">
      <li v-for="(fact, i) in facts" :key="fact.icon" class="story-slide h-9 px-3 rounded-[1.125rem] bg-current/10 flex items-center gap-2 text-sm font-medium" :style="{ '--i': 5 + i }"><Icon :name="fact.icon" :size="18" />{{ fact.text }}</li>
    </ul>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import Icon from "./BaseIcon.vue";
import ShapedArt from "./ShapedArt.vue";
import StoryWords from "./StoryWords.vue";
import { formatDate, formatNumber } from "../utils/locale.ts";
import { heardText, percentText } from "../utils/stats-format.ts";
import type { ShapeName } from "../utils/recap-shapes.ts";
import type { RecapCard } from "../../../src/rules/listening-recap.ts";
import type { IconName } from "../icons.ts";
import { text } from "../text/index.ts";
const S = text.listeningRecap.story;
const C = text.listeningRecap.cards;

/** card: 1위 곡 카드, period: 짧은 기간 이름 */
const props = defineProps<{ card: Extract<RecapCard, { kind: "topSong" }>; period: string }>();

const songName = computed(() => text.bot.labels.songTitle(props.card.entry.title));
const artists = computed(() => (props.card.entry.confirmed ? props.card.entry.artists.join(", ") : props.card.entry.uploader) ?? "");

const DAY_MS = 86_400_000;
const facts = computed<{ icon: IconName; text: string }[]>(() => {
  const e = props.card.entry;
  const day = props.card.bestDay;
  return [{ icon: "play_arrow", text: `${S.reveal.plays(formatNumber(e.plays))}, ${heardText(e.heardMs)}` }, ...(day ? [{ icon: "event" as IconName, text: S.reveal.bestDay(formatDate(day.day * DAY_MS, { month: "long", day: "numeric", timeZone: "UTC" }), formatNumber(day.plays)) }] : []), { icon: "pie_chart", text: C.topSong.share(percentText(props.card.share)) }];
});

// 튀어 들어온 뒤 동그라미에서 터지는 별 모양으로 바뀐다
const shape = ref<ShapeName>("circle");
onMounted(() => setTimeout(() => (shape.value = "softBurst"), 420));
</script>
