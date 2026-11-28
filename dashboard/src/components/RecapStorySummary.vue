<!-- 리캡 이야기의 요약 쪽: 한 장으로 다시 보는 이번 기간. 1위 곡 그림을 크게 두고 그 옆과 아래에 들은 시간, 1위 곡, 1위 가수, 1위 방송, 성향이 칸마다 튀어나온다.
     공유 이미지(그리기 워커)와 같은 짜임이다 -->
<template>
  <div class="flex flex-col gap-5">
    <h2 class="text-4xl font-round font-semibold leading-tight" data-tease><StoryWords :text="S.summary(period)" /></h2>
    <div class="grid grid-cols-2 gap-3">
      <div class="story-pop col-span-2 flex items-center gap-4 rounded-2xl bg-current/10 p-4" style="--i: 2">
        <ShapedArt big :src="card.topSong?.thumbnail ?? null" shape="cookie12" class="size-24 shrink-0" />
        <div class="min-w-0">
          <p class="text-sm">{{ C.summary.heard }}</p>
          <p class="text-5xl font-round font-semibold leading-none nums">
            {{ heard.value }}<span class="ml-1 text-xl">{{ heard.unit }}</span>
          </p>
        </div>
      </div>
      <div v-for="(item, i) in items" :key="item.label" class="story-pop rounded-2xl bg-current/10 p-3 min-w-0 flex flex-col gap-1" :class="item.wide && 'col-span-2'" :style="{ '--i': 3 + i }">
        <p class="flex items-center gap-1 text-xs"><Icon :name="item.icon" :size="14" />{{ item.label }}</p>
        <p class="text-lg font-semibold leading-snug line-clamp-2">{{ item.value }}</p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import Icon from "./BaseIcon.vue";
import ShapedArt from "./ShapedArt.vue";
import StoryWords from "./StoryWords.vue";
import { heardParts } from "../utils/stats-format.ts";
import type { RecapCard } from "../../../src/rules/listening-recap.ts";
import type { IconName } from "../icons.ts";
import { text } from "../text/index.ts";
const S = text.listeningRecap.story;
const C = text.listeningRecap.cards;

/** card: 요약 카드, period: 짧은 기간 이름 */
const props = defineProps<{ card: Extract<RecapCard, { kind: "summary" }>; period: string }>();

const heard = computed(() => heardParts(props.card.heardMs));
type Item = { label: string; value: string; icon: IconName; wide?: boolean };
const items = computed<Item[]>(() => {
  const c = props.card;
  const out: Item[] = [];
  if (c.topSong) out.push({ label: C.summary.topSong, value: text.bot.labels.songTitle(c.topSong.title), icon: "music_note" });
  if (c.topArtist) out.push({ label: C.summary.topArtist, value: c.topArtist.title ?? "", icon: "person" });
  if (c.personality) out.push({ label: C.summary.personality, value: C.personality.names[c.personality] ?? c.personality, icon: "psychology" });
  if (c.topBroadcast) out.push({ label: C.summary.topBroadcast, value: text.bot.labels.songTitle(c.topBroadcast.title), icon: "sensors" });
  // 홀수면 마지막 칸을 넓게
  if (out.length % 2 === 1) (out[out.length - 1] as Item).wide = true;
  return out;
});
</script>
