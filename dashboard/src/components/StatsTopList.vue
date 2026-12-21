<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 많이 들은 것의 순위(곡, 가수, 채널, 방송, 작품). 가수가 확인되지 않은 곡은 영상 제목과 올린 사람이 그대로 보인다 -->
<template>
  <BaseCard icon="emoji_events" :title="T.title">
    <div class="flex flex-col gap-3">
      <div class="flex flex-wrap items-center gap-2">
        <div class="flex gap-0.5 flex-auto @md/card:flex-none" role="radiogroup" :aria-label="T.title">
          <button v-for="(one, i) in TABS" :key="one" type="button" role="radio" :aria-checked="tab === one" :class="tabClass(tab === one, i)" @click="pick(one)">{{ T.tabs[one] }}</button>
        </div>
        <div class="flex gap-1 ml-auto">
          <button v-for="one in SORTS" :key="one" type="button" :aria-pressed="sort === one" :class="[FILTER_CHIP, sort === one ? FILTER_CHIP_ON : FILTER_CHIP_OFF]" @click="sort = one">{{ T.sort[one] }}</button>
        </div>
      </div>

      <p v-if="!rows.length" class="py-10 text-center text-sm text-on-surface-variant">{{ T.empty }}</p>
      <template v-else>
        <!-- 1위 -->
        <div class="flex items-center gap-4 rounded-(--r-inner) bg-primary-container/60 p-3 min-w-0">
          <StatsArt :src="rows[0].thumbnail" :icon="artIcon" :icon-size="40" :round="tab === 'artists'" class="size-20 @md/card:size-24" />
          <div class="flex-1 min-w-0">
            <span class="inline-flex items-center gap-1 h-6 px-2 rounded-xl bg-primary text-on-primary text-xs font-semibold"><Icon name="emoji_events" :size="14" fill />{{ T.rank(1) }}</span>
            <p class="mt-1.5 text-lg font-round font-semibold text-on-primary-container truncate">{{ rows[0].name }}</p>
            <p v-if="rows[0].sub" class="text-sm text-on-primary-container/80 truncate">{{ rows[0].sub }}</p>
            <p class="mt-1 text-xs text-on-primary-container/80 nums truncate">{{ rows[0].main }} · {{ rows[0].side }}</p>
          </div>
        </div>
        <div v-if="rows[0].songs.length">
          <BaseButton variant="text" size="sm" :aria-expanded="shown.has(rows[0].key)" @click="toggle(rows[0].key)"><Icon name="expand_more" :size="18" :class="shown.has(rows[0].key) && 'rotate-180'" class="transition-transform spring-fast" />{{ T.songsIn(formatNumber(rows[0].songs.length)) }}</BaseButton>
          <StatsInnerSongs v-if="shown.has(rows[0].key)" :songs="rows[0].songs" class="px-3" />
        </div>

        <ol class="flex flex-col">
          <li v-for="(row, i) in rest" :key="row.key" class="flex flex-col py-2 min-w-0">
            <div class="flex items-center gap-3 min-w-0">
              <span class="shrink-0 text-center font-round font-semibold nums whitespace-nowrap" :class="[wide ? 'w-9' : 'w-7', i < 2 ? 'text-base text-primary' : 'text-sm text-on-surface-variant']">{{ i + 2 }}</span>
              <StatsArt :src="row.thumbnail" :icon="artIcon" :round="tab === 'artists'" class="size-12" />
              <div class="flex-1 min-w-0">
                <p class="text-sm font-medium truncate" v-tooltip="row.name">{{ row.name }}</p>
                <p v-if="row.sub" class="text-xs text-on-surface-variant truncate">{{ row.sub }}</p>
                <div class="mt-1.5 h-1 rounded-xs bg-surface-container-highest overflow-hidden" aria-hidden="true">
                  <div class="h-full rounded-xs bg-primary/70" :style="{ width: `${row.share * 100}%` }"></div>
                </div>
              </div>
              <div class="shrink-0 text-right">
                <p class="text-sm font-semibold nums">{{ row.main }}</p>
                <p class="text-xs text-on-surface-variant nums">{{ row.side }}</p>
              </div>
            </div>
            <div v-if="row.songs.length" :class="wide ? 'pl-12' : 'pl-10'">
              <BaseButton variant="text" size="sm" :aria-expanded="shown.has(row.key)" @click="toggle(row.key)"><Icon name="expand_more" :size="18" :class="shown.has(row.key) && 'rotate-180'" class="transition-transform spring-fast" />{{ T.songsIn(formatNumber(row.songs.length)) }}</BaseButton>
              <StatsInnerSongs v-if="shown.has(row.key)" :songs="row.songs" />
            </div>
          </li>
        </ol>

        <div v-if="all.length > SHORT" class="flex justify-center">
          <BaseButton variant="text" size="sm" @click="open = !open"><Icon name="expand_more" :size="18" :class="open && 'rotate-180'" class="transition-transform spring-fast" />{{ open ? T.less : T.more }}</BaseButton>
        </div>
      </template>
    </div>
  </BaseCard>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import BaseCard from "./BaseCard.vue";
import BaseButton from "./BaseButton.vue";
import Icon from "./BaseIcon.vue";
import StatsArt from "./StatsArt.vue";
import StatsInnerSongs from "./StatsInnerSongs.vue";
import { segmentShape } from "../utils/segment.ts";
import { FILTER_CHIP, FILTER_CHIP_OFF, FILTER_CHIP_ON } from "../utils/filter-chip.ts";
import { formatNumber } from "../utils/locale.ts";
import { heardText } from "../utils/stats-format.ts";
import type { StatEntry, Stats } from "../../../src/rules/listening-stats.ts";
import type { IconName } from "../icons.ts";
import { text } from "../text/index.ts";
const T = text.listeningStats.ranking;

const props = defineProps<{ stats: Stats }>();

const TABS = ["songs", "artists", "channels", "broadcasts"] as const;
type Tab = (typeof TABS)[number];
const SORTS = ["plays", "time"] as const;
type Sort = (typeof SORTS)[number];
/** 접었을 때 보이는 줄 수(1위 포함) */
const SHORT = 10;

// 목록 탭: 이어 붙은 버튼 그룹(높이 32px)
const tabClass = (active: boolean, i: number) => `tap state-layer flex-auto h-8 px-3 flex items-center justify-center whitespace-nowrap text-xs font-medium cursor-pointer ${active ? "bg-secondary-container text-on-secondary-container" : "bg-surface-container-highest text-on-surface-variant"} ${segmentShape(active, i, TABS.length, 32)}`;

const tab = ref<Tab>("songs");
const sort = ref<Sort>("plays");
const open = ref(false);
// 들은 곡 목록을 펼친 방송 줄
const shown = ref(new Set<string>());
function toggle(key: string) {
  const next = new Set(shown.value);
  if (!next.delete(key)) next.add(key);
  shown.value = next;
}

function pick(one: Tab) {
  tab.value = one;
  sort.value = one === "channels" || one === "broadcasts" ? "time" : "plays";
  open.value = false;
  shown.value = new Set();
}

const ICONS: Record<Tab, IconName> = { songs: "music_note", artists: "person", channels: "smart_display", broadcasts: "sensors" };
const artIcon = computed(() => ICONS[tab.value]);

function namesOf(e: StatEntry): { name: string; sub: string | null } {
  const labels = text.bot.labels;
  if (tab.value === "artists") return { name: e.title ?? "", sub: null };
  if (tab.value === "channels") return { name: e.title ?? (e.platform === "direct" ? labels.platform("direct") : T.unknownUploader), sub: e.platform ? labels.platform(e.platform) : null };
  const title = labels.songTitle(e.title);
  if (tab.value === "broadcasts") return { name: title, sub: e.uploader ?? (e.platform ? labels.platform(e.platform) : null) };
  return { name: title, sub: e.confirmed ? e.artists.join(", ") : (e.uploader ?? T.unknownUploader) };
}

const all = computed(() => {
  const list = [...(props.stats[tab.value] ?? [])];
  if (sort.value === "time") list.sort((a, b) => b.heardMs - a.heardMs || b.plays - a.plays);
  else list.sort((a, b) => b.plays - a.plays || b.heardMs - a.heardMs);
  return list;
});

const rows = computed(() => {
  const shown = all.value.slice(0, open.value ? all.value.length : SHORT);
  const top = Math.max(1, sort.value === "time" ? (shown[0]?.heardMs ?? 1) : (shown[0]?.plays ?? 1));
  const byTime = tab.value === "channels" || tab.value === "broadcasts";
  return shown.map((e) => {
    const plays = T.plays(formatNumber(e.plays));
    const time = heardText(e.heardMs);
    const extra = byTime ? T.days(formatNumber(e.days)) : sort.value === "time" ? plays : time;
    return { key: e.key, thumbnail: e.thumbnail, songs: tab.value === "broadcasts" ? (e.songs ?? []) : [], ...namesOf(e), main: sort.value === "time" ? time : plays, side: byTime && sort.value === "plays" ? time : extra, share: (sort.value === "time" ? e.heardMs : e.plays) / top };
  });
});
const rest = computed(() => rows.value.slice(1));
// 순위가 세 자리(100위 이상)가 되면 순위 칸을 넓힌다. 줄마다 따로 넓히면 그 줄의 앨범 아트와 이름만 밀린다
const wide = computed(() => rows.value.length >= 100);
</script>
