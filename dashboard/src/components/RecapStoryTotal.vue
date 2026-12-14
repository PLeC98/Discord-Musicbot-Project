<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 리캡 이야기의 "청취 시간" 페이지: 낱말이 하나씩 올라오는 앞 문장(티저), 튀어 들어와 자리마다 굴러가다 멈추는 큰 숫자, 뒤 문장, 이전 같은 기간과 비교, 재생 수와 들은 날 수, 첫 곡.
     숫자가 다 멈추면 한 번 커졌다 돌아온다 -->
<template>
  <div class="flex flex-col gap-6">
    <p class="text-3xl font-round font-medium leading-snug text-balance" data-tease><StoryWords :text="before" /></p>
    <p class="story-pop flex items-baseline gap-2 flex-wrap origin-bottom-left" style="--i: 3">
      <span class="text-9xl font-round font-semibold leading-none tracking-tight inline-block origin-bottom-left transition-transform spring-fast" :class="landed && 'scale-105'"><RollNumber :value="value" :decimals="decimals" :ms="1000" :run="active" @done="land" /></span>
      <span class="text-3xl font-round font-semibold">{{ unit }}</span>
    </p>
    <p class="text-3xl font-round font-medium leading-snug"><StoryWords :text="after" :start="4" /></p>

    <p v-if="compare" class="story-rise flex items-center gap-2 text-lg font-medium" style="--i: 7"><Icon :name="compare.icon" :size="24" />{{ compare.text }}</p>

    <ul class="flex flex-wrap gap-2">
      <li v-for="(fact, i) in facts" :key="fact.icon" class="story-slide h-9 px-3 rounded-[1.125rem] story-fill-10 flex items-center gap-2 text-sm font-medium" :style="{ '--i': 8 + i }"><Icon :name="fact.icon" :size="18" />{{ fact.text }}</li>
    </ul>

    <div v-if="card.first" class="story-rise flex items-center gap-3 min-w-0" style="--i: 11">
      <ShapedArt :src="firstArt" shape="cookie9" class="size-14 shrink-0" />
      <div class="min-w-0">
        <p class="text-xs">{{ C.total.first }}</p>
        <p class="text-base font-semibold truncate">{{ songName(card.first.entry) }}</p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import Icon from "./BaseIcon.vue";
import RollNumber from "./RollNumber.vue";
import StoryWords from "./StoryWords.vue";
import ShapedArt from "./ShapedArt.vue";
import { formatNumber } from "../utils/locale.ts";
import { percentText } from "../utils/stats-format.ts";
import type { RecapCard, RecapEntry } from "../../../src/rules/listening-recap.ts";
import type { IconName } from "../icons.ts";
import { text } from "../text/index.ts";
const S = text.listeningRecap.story;
const C = text.bot.recapCards.cards;

/**
 * card: 청취 시간 카드, active: 이 페이지가 보이는 중(숫자를 올린다), period: 짧은 기간 이름, name: 서버 이름,
 * beforeName: 비교한 이전 기간의 이름, firstArt: 첫 곡 앨범 아트(1위 곡이면 공개 전이라 null)
 */
const props = defineProps<{ card: Extract<RecapCard, { kind: "total" }>; active: boolean; scope: "guild" | "me"; period: string; name: string; beforeName: string; firstArt: string | null }>();

const HOUR = 3_600_000;
// 한 시간 이상은 시간(10시간 미만은 소수 한 자리), 아니면 분
const hours = computed(() => props.card.heardMs / HOUR);
const value = computed(() => (hours.value >= 1 ? (hours.value < 10 ? Math.round(hours.value * 10) / 10 : Math.round(hours.value)) : Math.round(props.card.heardMs / 60_000)));
const decimals = computed(() => (hours.value >= 1 && hours.value < 10 ? 1 : 0));
const unit = computed(() => (hours.value >= 1 ? text.listeningStats.units.hours : text.listeningStats.units.minutes));

const before = computed(() => (props.scope === "guild" ? S.total.guild(props.period, props.name) : S.total.me(props.period)));
const after = computed(() => (props.scope === "guild" ? S.total.guildAfter : S.total.meAfter));

const compare = computed<{ icon: IconName; text: string } | null>(() => {
  const was = props.card.before?.heardMs;
  if (!was) return null;
  const ratio = props.card.heardMs / was - 1;
  if (Math.abs(ratio) < 0.05) return { icon: "trending_flat", text: C.total.same(props.beforeName) };
  return ratio > 0 ? { icon: "trending_up", text: C.total.more(props.beforeName, percentText(ratio)) } : { icon: "trending_down", text: C.total.less(props.beforeName, percentText(-ratio)) };
});

const facts = computed<{ icon: IconName; text: string }[]>(() => [{ icon: "play_arrow", text: C.total.plays(formatNumber(props.card.plays)) }, { icon: "calendar_month", text: C.total.days(formatNumber(props.card.days)) }, ...(props.card.longestStreak > 1 ? [{ icon: "local_fire_department" as IconName, text: C.total.streak(formatNumber(props.card.longestStreak)) }] : [])]);

const songName = (e: RecapEntry) => text.bot.labels.songTitle(e.title);

// 숫자가 다 멈추면 한 번 커졌다 돌아온다
const landed = ref(false);
function land() {
  landed.value = true;
  setTimeout(() => (landed.value = false), 180);
}
</script>
