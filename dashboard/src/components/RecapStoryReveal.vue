<!-- 리캡 이야기의 1위 곡 공개: 앨범아트가 기울어 작게 있다가 튀어 자리 잡고 모양이 동그라미에서 터지는 별로 바뀐다.
     그 아래 곡 이름, 가수, 들은 횟수, 가장 많이 들은 날, 들은 시간 중 몫. 화면 색은 이 쪽부터 이 곡의 앨범아트에서 온다 -->
<template>
  <div class="flex flex-col gap-5">
    <p class="story-rise text-xl font-round font-medium opacity-85" style="--i: 0">{{ S.reveal.title(period) }}</p>
    <ShapedArt measure :src="card.entry.thumbnail" :shape="shape" :label="songName" class="story-pop size-64 @sm/stage:size-72 self-center" style="--i: 1" />
    <div class="story-rise min-w-0" style="--i: 2">
      <h2 class="text-4xl font-round font-semibold leading-tight text-balance line-clamp-3">{{ songName }}</h2>
      <p v-if="artists" class="mt-1 text-xl font-medium opacity-80 truncate">{{ artists }}</p>
    </div>
    <ul class="story-rise flex flex-wrap gap-2" style="--i: 3">
      <li v-for="fact in facts" :key="fact.icon" class="h-9 px-3 rounded-[1.125rem] bg-current/10 flex items-center gap-2 text-sm font-medium"><Icon :name="fact.icon" :size="18" />{{ fact.text }}</li>
    </ul>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import Icon from "./BaseIcon.vue";
import ShapedArt from "./ShapedArt.vue";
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
