<!-- 리캡 카드 한 장. 카드의 값(rules/listening-recap)에 문장을 붙여 종류별로 그린다. 날짜는 리캡을 계산한 시간대의 날짜다 -->
<template>
  <section class="pane rounded-(--r-window) p-(--pad-window) min-h-96 flex flex-col gap-4" tabindex="0" :aria-label="title">
    <header class="flex items-center gap-3">
      <span class="size-9 shrink-0 rounded-[50%] bg-secondary-container flex items-center justify-center"><Icon :name="icon" :size="20" class="text-on-secondary-container" /></span>
      <h2 class="text-lg font-semibold text-on-surface">{{ title }}</h2>
    </header>

    <!-- 큰 숫자 하나 -->
    <div v-if="big" class="flex flex-col gap-1 py-4">
      <p class="flex items-baseline gap-1">
        <span class="font-round font-semibold text-on-surface nums" :class="big.word ? 'text-3xl' : 'text-5xl'">{{ big.value }}</span>
        <span class="text-base text-on-surface-variant">{{ big.unit }}</span>
      </p>
      <p v-for="line in big.lines" :key="line" class="text-sm text-on-surface-variant">{{ line }}</p>
    </div>

    <!-- 순위 목록 -->
    <ol v-if="rows.length" class="flex flex-col gap-1">
      <li v-for="(row, i) in rows" :key="row.key" class="flex items-center gap-3 py-1.5 min-w-0">
        <span class="w-6 shrink-0 text-center font-round font-semibold nums" :class="i === 0 ? 'text-base text-primary' : 'text-sm text-on-surface-variant'">{{ i + 1 }}</span>
        <StatsArt :src="row.thumbnail" :icon="rowIcon" :round="card.kind === 'artists'" class="size-11" />
        <div class="flex-1 min-w-0">
          <p class="text-sm font-medium truncate" v-tooltip="row.name">{{ row.name }}</p>
          <p v-if="row.sub" class="text-xs text-on-surface-variant truncate">{{ row.sub }}</p>
        </div>
        <span class="shrink-0 text-xs text-on-surface-variant nums">{{ row.value }}</span>
        <button v-if="canExclude && row.keys.length" type="button" :class="iconButton(32, 'quiet')" :aria-label="X.exclude(row.name)" v-tooltip="X.excludeTip" @click="emit('exclude', row.keys)"><Icon name="visibility_off" :size="18" /></button>
      </li>
    </ol>

    <!-- 막대(장르, 연대, 성향 지표, 작년 비교) -->
    <div v-if="bars.length" class="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 text-xs">
      <template v-for="bar in bars" :key="bar.key">
        <span class="max-w-32 truncate text-on-surface">{{ bar.label }}</span>
        <div class="h-2 rounded-xs bg-surface-container-highest overflow-hidden" aria-hidden="true">
          <div class="h-full rounded-xs bg-primary/70" :style="{ width: `${Math.min(1, bar.share) * 100}%` }"></div>
        </div>
        <span class="text-right text-on-surface-variant nums whitespace-nowrap">{{ bar.text }}</span>
      </template>
    </div>

    <!-- 1위 가수를 들은 날(한 해의 달력, 주마다 한 열) -->
    <div v-if="calendar" class="overflow-x-auto">
      <div class="grid grid-flow-col grid-rows-7 gap-0.5 w-max" aria-hidden="true">
        <span v-for="cell in calendar" :key="cell.day" class="size-2.5 rounded-[2px]" :class="cell.on ? 'bg-primary' : cell.inYear ? 'bg-surface-container-highest' : 'bg-transparent'"></span>
      </div>
    </div>

    <p v-if="note" class="mt-auto text-xs text-on-surface-variant">{{ note }}</p>
  </section>
</template>

<script setup lang="ts">
import { computed } from "vue";
import Icon from "./BaseIcon.vue";
import StatsArt from "./StatsArt.vue";
import { formatDate, formatNumber } from "../utils/locale.ts";
import { iconButton } from "../utils/icon-button.ts";
import { heardParts, heardText, percentText } from "../utils/stats-format.ts";
import type { RecapCard, RecapEntry } from "../../../src/rules/listening-recap.ts";
import type { IconName } from "../icons.ts";
import { text } from "../text/index.ts";
const T = text.listeningRecap.cards;
const X = text.listeningRecap.excluded;
const R = text.listeningStats.ranking;

/** card: 카드의 값, timeZone: 리캡을 계산한 시간대(날짜 표시), heardMs: 그 리캡의 들은 시간, canExclude: 줄마다 리캡에서 빼기 버튼을 단다 */
const props = defineProps<{ card: RecapCard; scope: "guild" | "me"; timeZone: string; heardMs: number; canExclude?: boolean }>();
/** exclude: 그 줄의 키를 리캡에서 뺀다 */
const emit = defineEmits<{ exclude: [keys: string[]] }>();

const DAY_MS = 86_400_000;
// 현지 날짜의 일련번호(rules/local-clock의 day)를 날짜 글로 바꾼다
const dayText = (day: number, options: Intl.DateTimeFormatOptions = { month: "long", day: "numeric" }) => formatDate(day * DAY_MS, { ...options, timeZone: "UTC" });
const momentText = (at: number) => formatDate(at, { month: "long", day: "numeric", timeZone: props.timeZone });

const ICONS: Record<RecapCard["kind"], IconName> = {
  total: "headphones",
  songs: "music_note",
  artists: "person",
  channels: "smart_display",
  broadcasts: "sensors",
  works: "movie",
  skipped: "skip_next",
  mine: "queue_music",
  mineSkipped: "skip_next",
  autoplayFound: "autorenew",
  newSongs: "new_releases",
  genres: "library_music",
  decades: "history",
  share: "pie_chart",
  personality: "psychology",
  milestones: "flag",
  together: "group",
  busiest: "local_fire_department",
  onlyOnce: "looks_one",
  artistMonths: "calendar_month",
  calendar: "calendar_month",
  vsLastYear: "compare_arrows",
};
const icon = computed(() => ICONS[props.card.kind]);
const rowIcon = computed<IconName>(() => (props.card.kind === "artists" ? "person" : props.card.kind === "channels" ? "smart_display" : props.card.kind === "broadcasts" ? "sensors" : props.card.kind === "works" ? "movie" : "music_note"));

const title = computed(() => {
  const c = props.card;
  const titled = T[c.kind as keyof typeof T];
  return typeof titled === "string" ? titled : (titled as { title: string }).title;
});

const nameOf = (e: RecapEntry) => text.bot.labels.songTitle(e.title);
const subOf = (e: RecapEntry) => (e.confirmed ? e.artists.join(", ") : e.uploader);
// 가수 줄은 뺄 수 없다(가수의 곡을 모두 빼는 것이 되어 저장할 키가 없다)
const entryRow = (e: RecapEntry) => ({ key: e.key, name: nameOf(e), sub: props.card.kind === "artists" ? null : subOf(e), thumbnail: e.thumbnail, value: `${R.plays(formatNumber(e.plays))} · ${heardText(e.heardMs)}`, keys: props.card.kind === "artists" ? [] : e.keys });

type Row = { key: string; name: string; sub: string | null; thumbnail: string | null; value: string; keys: string[] };
const rows = computed<Row[]>(() => {
  const c = props.card;
  if ("entries" in c) return c.entries.map(entryRow);
  if (c.kind === "milestones") return [{ ...entryRow(c.first.entry), key: "first", value: `${T.milestones.first} · ${momentText(c.first.at)}` }, ...(c.hundredth ? [{ ...entryRow(c.hundredth.entry), key: "hundredth", value: `${T.milestones.hundredth} · ${momentText(c.hundredth.at)}` }] : [])];
  if (c.kind === "share") return [entryRow(c.entry)];
  if (c.kind === "busiest" && c.song) return [{ ...entryRow(c.song), value: T.busiest.song }];
  if (c.kind === "artistMonths") return c.months.map((m) => ({ key: String(m.m), name: m.artist ?? T.artistMonths.none, sub: null, thumbnail: null, value: T.artistMonths.month(m.m), keys: [] }));
  return [];
});

/** word: 숫자가 아니라 글(성향 이름, 날짜)이라 작게 쓴다 */
type Big = { value: string; unit: string; lines: string[]; word?: boolean };
const big = computed<Big | null>(() => {
  const c = props.card;
  if (c.kind === "total") {
    const h = heardParts(c.heardMs);
    return { value: h.value, unit: h.unit, lines: [T.total.days(formatNumber(c.days)), T.total.streak(formatNumber(c.longestStreak))] };
  }
  if (c.kind === "share") return { value: percentText(c.share), unit: T.share.unit, lines: [] };
  if (c.kind === "personality") return { value: T.personality.names[c.type] ?? c.type, unit: "", lines: [], word: true };
  if (c.kind === "together") {
    const h = heardParts(c.togetherMs);
    return { value: h.value, unit: h.unit, lines: [T.together.share(percentText(c.share))] };
  }
  if (c.kind === "busiest") return { value: dayText(c.day), unit: "", lines: [T.busiest.hour(c.hour)], word: true };
  if (c.kind === "onlyOnce") return { value: formatNumber(c.count), unit: T.onlyOnce.count(""), lines: [] };
  if (c.kind === "calendar") return { value: formatNumber(c.days.length), unit: text.listeningStats.units.days, lines: [T.calendar.days(c.artist, formatNumber(c.days.length))] };
  return null;
});

type Bar = { key: string; label: string; share: number; text: string };
const bars = computed<Bar[]>(() => {
  const c = props.card;
  if (c.kind === "genres" || c.kind === "decades") {
    const total = c.shares.shares.reduce((n, s) => n + s.heardMs, 0) || 1;
    const top = Math.max(1, ...c.shares.shares.map((s) => s.heardMs));
    return c.shares.shares.map((s) => ({ key: s.key, label: c.kind === "genres" ? (text.listeningStats.facets.genres[s.key] ?? s.key) : text.listeningStats.facets.decade(s.key), share: s.heardMs / top, text: percentText(s.heardMs / total) }));
  }
  if (c.kind === "personality") return Object.entries(c.metrics).map(([key, value]) => ({ key, label: T.personality.metrics[key] ?? key, share: value ?? 0, text: percentText(value ?? 0) }));
  if (c.kind === "vsLastYear") {
    const pairs: Array<[string, number, number, (n: number) => string]> = [
      [T.vsLastYear.heard, c.now.heardMs, c.before.heardMs, heardText],
      [T.vsLastYear.plays, c.now.plays, c.before.plays, (n) => formatNumber(n)],
      [T.vsLastYear.days, c.now.days, c.before.days, (n) => formatNumber(n)],
    ];
    return pairs.flatMap(([label, now, before, show]) => {
      const top = Math.max(1, now, before);
      return [
        { key: `${label}-now`, label: `${label} (${T.vsLastYear.now})`, share: now / top, text: show(now) },
        { key: `${label}-before`, label: `${label} (${T.vsLastYear.before})`, share: before / top, text: show(before) },
      ];
    });
  }
  return [];
});

// 달력: 그해 1월 1일이 든 주의 월요일부터 12월 31일까지. 열은 주, 행은 월 ~ 일
const calendar = computed(() => {
  const c = props.card;
  if (c.kind !== "calendar" || !c.days.length) return null;
  const year = new Date((c.days[0] as number) * DAY_MS).getUTCFullYear();
  const first = Math.floor(Date.UTC(year, 0, 1) / DAY_MS);
  const last = Math.floor(Date.UTC(year, 11, 31) / DAY_MS);
  // 1970-01-01은 목요일(월요일이 0이면 3)
  const start = first - ((first + 3) % 7);
  const on = new Set(c.days);
  return Array.from({ length: last - start + 1 }, (_, i) => ({ day: start + i, on: on.has(start + i), inYear: start + i >= first }));
});

const note = computed(() => (props.card.kind === "autoplayFound" ? T.autoplayFoundNote : null));
</script>
