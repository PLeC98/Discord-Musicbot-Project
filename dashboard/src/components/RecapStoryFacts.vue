<!-- 리캡 이야기의 사실 쪽들. bars(장르, 연대): 막대가 왼쪽부터 차례로 자란다. months: 달마다 1위 가수 열두 칸이 차례로 튀어나온다.
     personality: 성향마다 고유한 모양과 아이콘이 튀어 들어와 숨 쉬고, 이름, 풀이, 근거 숫자. day: 가장 붐빈 날과 시각, 그날의 곡.
     milestones: 넘은 기준값과 날짜. together: 함께 들은 시간이 자리마다 굴러가다 멈춘다. awards: 상마다 한 칸 -->
<template>
  <div class="flex flex-col gap-6">
    <!-- 장르, 연대 -->
    <template v-if="page.kind === 'bars'">
      <h2 class="text-4xl font-round font-semibold leading-tight text-balance" data-tease><StoryWords :text="barsHeadline" /></h2>
      <div class="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-3 text-base">
        <template v-for="(bar, i) in bars" :key="bar.key">
          <span class="story-rise max-w-32 truncate font-medium" :style="{ '--i': 3 + i }">{{ bar.label }}</span>
          <div class="h-3 rounded-xs bg-current/15 overflow-hidden" aria-hidden="true">
            <div class="story-grow h-full rounded-xs" :class="bar.muted ? 'bg-current/40' : 'bg-current'" :style="{ '--i': 3 + i, width: `${bar.share * 100}%` }"></div>
          </div>
          <span class="story-rise text-right nums font-semibold" :style="{ '--i': 3 + i }">{{ bar.text }}</span>
        </template>
      </div>
    </template>

    <!-- 달마다 1위 가수 -->
    <template v-else-if="page.kind === 'months'">
      <h2 class="text-4xl font-round font-semibold leading-tight" data-tease><StoryWords :text="S.months" /></h2>
      <div class="grid grid-cols-3 gap-2">
        <div v-for="(m, i) in page.card.months" :key="m.m" class="story-pop rounded-xl bg-current/10 px-3 py-2 min-w-0" :style="{ '--i': 2 + i }">
          <p class="text-xs">{{ C.artistMonths.month(m.m) }}</p>
          <p class="text-sm font-semibold truncate" :class="!m.artist && 'font-medium'">{{ m.artist ?? C.artistMonths.none }}</p>
        </div>
      </div>
    </template>

    <!-- 성향 -->
    <template v-else-if="page.kind === 'personality'">
      <p class="text-2xl font-round font-medium" data-tease><StoryWords :text="scope === 'guild' ? S.personality.guild(name) : S.personality.me" /></p>
      <div class="story-pop self-center relative size-56 @sm/stage:size-64" style="--i: 2">
        <svg viewBox="0 0 100 100" class="story-turn absolute inset-0 size-full fill-current opacity-15" aria-hidden="true"><path :d="typePath" /></svg>
        <div class="absolute inset-[18%] story-breathe">
          <svg viewBox="0 0 100 100" class="absolute inset-0 size-full fill-current" aria-hidden="true"><path :d="typePath" /></svg>
          <span class="absolute inset-0 flex items-center justify-center text-primary-container"><Icon :name="TYPE_ICON[page.card.type] ?? 'psychology'" :size="64" /></span>
        </div>
      </div>
      <h2 class="story-rise text-5xl font-round font-semibold leading-tight text-balance" style="--i: 4">{{ C.personality.names[page.card.type] ?? page.card.type }}</h2>
      <p class="story-rise text-lg" style="--i: 5">{{ C.personality.about[page.card.type] }}</p>
      <p v-if="evidence" class="story-rise self-start h-9 px-3 rounded-[1.125rem] bg-current/10 flex items-center gap-2 text-sm font-medium" style="--i: 6"><Icon name="insights" :size="18" />{{ evidence }}</p>
    </template>

    <!-- 가장 붐빈 날 -->
    <template v-else-if="page.kind === 'day'">
      <p class="text-2xl font-round font-medium" data-tease><StoryWords :text="S.day.pre" /></p>
      <p class="story-pop text-7xl font-round font-semibold leading-none origin-bottom-left" style="--i: 2">{{ dayText(page.card.day) }}</p>
      <p class="story-rise flex items-center gap-2 text-lg font-medium" style="--i: 3"><Icon name="schedule" :size="22" />{{ S.day.hour(page.card.hour) }}</p>
      <div v-if="page.card.song" class="story-slide flex items-center gap-4 min-w-0" style="--i: 5">
        <ShapedArt :src="page.card.song.thumbnail" shape="cookie12" class="size-20 shrink-0" />
        <div class="min-w-0">
          <p class="text-sm">{{ C.busiest.song }}</p>
          <p class="text-xl font-semibold truncate">{{ text.bot.labels.songTitle(page.card.song.title) }}</p>
        </div>
      </div>
    </template>

    <!-- 이정표 -->
    <template v-else-if="page.kind === 'milestones'">
      <h2 class="text-4xl font-round font-semibold leading-tight" data-tease><StoryWords :text="S.milestones(period)" /></h2>
      <ol class="flex flex-col gap-4">
        <li v-for="(m, i) in page.card.items" :key="m.what" class="story-slide flex items-center gap-4" :style="{ '--i': 3 + i }">
          <span class="size-14 shrink-0 rounded-[50%] bg-current/10 flex items-center justify-center"><Icon name="flag" :size="28" /></span>
          <div class="min-w-0">
            <p class="text-2xl font-round font-semibold">{{ C.milestones.what[m.what]?.(formatNumber(m.value)) ?? m.value }}</p>
            <p class="text-sm">{{ C.milestones.when(momentText(m.at)) }}</p>
          </div>
        </li>
      </ol>
    </template>

    <!-- 함께 들은 시간 -->
    <template v-else-if="page.kind === 'together'">
      <p class="text-2xl font-round font-medium" data-tease><StoryWords :text="S.together(period)" /></p>
      <p class="story-pop flex items-baseline gap-2 font-round font-semibold origin-bottom-left" style="--i: 3">
        <span class="text-9xl leading-none tracking-tight"><RollNumber :value="togetherValue.value" :decimals="togetherValue.decimals" :ms="1000" :run="active" /></span><span class="text-3xl">{{ togetherValue.unit }}</span>
      </p>
      <p class="story-rise flex items-center gap-2 text-lg font-medium" style="--i: 5"><Icon name="group" :size="22" />{{ C.together.share(percentText(page.card.share)) }}</p>
    </template>

    <!-- 상 -->
    <template v-else-if="page.kind === 'awards'">
      <h2 class="text-4xl font-round font-semibold leading-tight" data-tease><StoryWords :text="C.awards.titles[periodKind] ?? C.awards.title" /></h2>
      <ol class="flex flex-col gap-3">
        <li v-for="(a, i) in page.card.awards" :key="a.kind" class="story-pop rounded-2xl bg-current/10 p-3 flex items-center gap-3 min-w-0" :style="{ '--i': 2 + i * 2 }">
          <ShapedArt :src="a.entry.thumbnail" :shape="AWARD_SHAPES[i % AWARD_SHAPES.length]" class="size-16 shrink-0" />
          <div class="flex-1 min-w-0">
            <p class="flex items-center gap-1 text-xs font-semibold"><Icon name="emoji_events" :size="14" />{{ C.awards.names[a.kind] ?? a.kind }}</p>
            <p class="text-base font-semibold truncate">{{ text.bot.labels.songTitle(a.entry.title) }}</p>
            <p class="text-sm">{{ C.awards.value[a.kind]?.(formatNumber(a.value)) }}</p>
          </div>
        </li>
      </ol>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import RollNumber from "./RollNumber.vue";
import Icon from "./BaseIcon.vue";
import ShapedArt from "./ShapedArt.vue";
import StoryWords from "./StoryWords.vue";
import { formatDate, formatNumber } from "../utils/locale.ts";
import { percentText } from "../utils/stats-format.ts";
import { pathOf, radiiOf, type ShapeName } from "../utils/recap-shapes.ts";
import type { StoryPage } from "../utils/recap-story.ts";
import type { RecapPeriod } from "../../../src/rules/local-clock.ts";
import type { IconName } from "../icons.ts";
import { text } from "../text/index.ts";
const S = text.listeningRecap.story;
const C = text.listeningRecap.cards;

/**
 * page: 사실 쪽, scope: 서버 리캡이나 내 리캡, name: 서버 이름, period: 짧은 기간 이름, periodKind: 기간 종류(상의 제목),
 * timeZone: 리캡을 계산한 시간대(이정표의 날), active: 이 쪽이 보이는 중
 */
const props = defineProps<{ page: Extract<StoryPage, { kind: "bars" | "months" | "personality" | "day" | "milestones" | "together" | "awards" }>; scope: "guild" | "me"; name: string; period: string; periodKind: RecapPeriod["kind"]; timeZone: string; active: boolean }>();

const AWARD_SHAPES: ShapeName[] = ["cookie12", "flower", "clover4"];
/** 성향마다의 모양과 아이콘 */
const TYPE_SHAPE: Record<string, ShapeName> = { night: "puffy", repeat: "cookie12", discover: "softBurst", together: "flower", dj: "sunny", even: "circle" };
const TYPE_ICON: Record<string, IconName> = { night: "bedtime", repeat: "repeat", discover: "explore", together: "group", dj: "queue_music", even: "tune" };

const DAY_MS = 86_400_000;
// 현지 날짜의 일련번호(rules/local-clock의 day)를 날짜 글로
const dayText = (day: number) => formatDate(day * DAY_MS, { month: "long", day: "numeric", timeZone: "UTC" });
const momentText = (at: number) => formatDate(at, { month: "long", day: "numeric", timeZone: props.timeZone });

type Bar = { key: string; label: string; share: number; text: string; muted: boolean };
const bars = computed<Bar[]>(() => {
  const p = props.page;
  if (p.kind !== "bars") return [];
  const c = p.card;
  const known = c.shares.shares.filter((s) => s.heardMs > 0).map((s) => ({ key: s.key, label: c.kind === "genres" ? (text.listeningStats.facets.genres[s.key] ?? s.key) : text.listeningStats.facets.decade(s.key), ms: s.heardMs, muted: false }));
  // 무대에 들어가게 여섯 줄까지, 나머지는 알 수 없음과 함께 맨 아래에
  const list = [...known.slice(0, 6), ...(c.shares.unknownMs > 0 ? [{ key: "", label: text.listeningStats.facets.unknown, ms: c.shares.unknownMs, muted: true }] : [])];
  const total = [...known, ...(c.shares.unknownMs > 0 ? [{ ms: c.shares.unknownMs }] : [])].reduce((n, s) => n + s.ms, 0) || 1;
  const top = Math.max(1, ...list.map((s) => s.ms));
  return list.map((s) => ({ key: s.key, label: s.label, share: s.ms / top, text: percentText(s.ms / total), muted: s.muted }));
});
const barsHeadline = computed(() => {
  const p = props.page;
  const top = bars.value.find((b) => !b.muted)?.label ?? "";
  return p.kind === "bars" && p.card.kind === "genres" ? S.bars.genres(top) : S.bars.decades(top);
});

const typePath = computed(() => (props.page.kind === "personality" ? pathOf(radiiOf(TYPE_SHAPE[props.page.card.type] ?? "circle")) : ""));
const evidence = computed(() => {
  const p = props.page;
  if (p.kind !== "personality" || p.card.value === null || p.card.type === "even") return null;
  return C.personality.evidence[p.card.type]?.(percentText(p.card.value)) ?? null;
});

const HOUR = 3_600_000;
const togetherValue = computed(() => {
  const ms = props.page.kind === "together" ? props.page.card.togetherMs : 0;
  const h = ms / HOUR;
  if (h >= 1) return { value: h < 10 ? Math.round(h * 10) / 10 : Math.round(h), decimals: h < 10 ? 1 : 0, unit: text.listeningStats.units.hours };
  return { value: Math.round(ms / 60_000), decimals: 0, unit: text.listeningStats.units.minutes };
});
</script>
