<!-- 리캡 카드 한 장. 카드의 값(rules/listening-recap)에 문장을 붙여 종류별로 그린다. 날짜는 리캡을 계산한 시간대의 날짜다.
     story면 이야기 모드의 한 장(크게, 빼기 버튼 없이), 아니면 장 구역의 카드 -->
<template>
  <section class="@container/card" :class="story ? 'flex flex-col gap-5 w-full' : 'pane rounded-(--r-window) p-(--pad-window) flex flex-col gap-3 min-w-0'" :aria-label="title">
    <header class="flex items-center gap-3 min-w-0">
      <span class="shrink-0 rounded-[50%] bg-secondary-container flex items-center justify-center" :class="story ? 'size-12' : 'size-9'"><Icon :name="icon" :size="story ? 24 : 20" class="text-on-secondary-container" /></span>
      <h3 class="font-semibold text-on-surface truncate" :class="story ? 'text-xl font-round' : 'text-base'">{{ title }}</h3>
    </header>

    <!-- 주인공 한 줄(1위 곡, 1위 가수): 큰 이미지와 이름 -->
    <div v-if="hero" class="flex items-center gap-4 min-w-0" :class="story && 'flex-col items-start'">
      <StatsArt :src="hero.thumbnail" :icon="hero.icon" :round="hero.round" :icon-size="story ? 48 : 28" :class="story ? 'size-40 @sm/story:size-56 shadow-lg' : 'size-20'" />
      <div class="min-w-0">
        <p class="font-round font-semibold text-on-surface" :class="story ? 'text-3xl' : 'text-xl truncate'" v-tooltip="hero.name">{{ hero.name }}</p>
        <p v-if="hero.sub" class="text-on-surface-variant truncate" :class="story ? 'text-base' : 'text-sm'">{{ hero.sub }}</p>
      </div>
    </div>

    <!-- 큰 숫자나 이름 하나 -->
    <div v-if="big" class="flex flex-col gap-1">
      <p class="flex items-baseline gap-1 flex-wrap">
        <span class="font-round font-semibold text-on-surface nums" :class="bigClass">{{ big.value }}</span>
        <span v-if="big.unit" class="text-on-surface-variant" :class="story ? 'text-xl' : 'text-base'">{{ big.unit }}</span>
      </p>
    </div>

    <!-- 근거와 비교 줄 -->
    <ul v-if="lines.length" class="flex flex-col gap-1">
      <li v-for="line in lines" :key="line.text" class="flex items-center gap-2 min-w-0" :class="story ? 'text-base' : 'text-sm'">
        <Icon v-if="line.icon" :name="line.icon" :size="story ? 20 : 18" :class="line.tone ?? 'text-on-surface-variant'" />
        <span class="min-w-0" :class="line.tone ?? 'text-on-surface-variant'">{{ line.text }}</span>
      </li>
    </ul>

    <!-- 목록(순위, 곡, 가수, 채널, 방송, 작품) -->
    <ol v-if="rows.length" class="flex flex-col" :class="story ? 'gap-2' : 'gap-1'">
      <li v-for="(row, i) in rows" :key="row.key" class="flex items-center gap-3 min-w-0" :class="story ? 'py-1' : 'py-1'">
        <span v-if="numbered" class="w-6 shrink-0 text-center font-round font-semibold nums" :class="i === 0 ? 'text-base text-primary' : 'text-sm text-on-surface-variant'">{{ i + 1 }}</span>
        <StatsArt :src="row.thumbnail" :icon="row.icon" :round="row.round" :class="story ? 'size-12' : 'size-10'" />
        <div class="flex-1 min-w-0">
          <p class="font-medium truncate" :class="story ? 'text-base' : 'text-sm'" v-tooltip="row.name">{{ row.name }}</p>
          <p v-if="row.sub" class="text-xs text-on-surface-variant truncate">{{ row.sub }}</p>
          <!-- 좁은 칸에서는 값이 이름을 밀어내지 않게 아래 줄로 -->
          <p v-if="row.value" class="@md/card:hidden text-xs text-on-surface-variant nums truncate">{{ row.value }}</p>
        </div>
        <span v-if="row.move" class="shrink-0 inline-flex items-center gap-0.5 text-xs font-medium nums" :class="row.move.tone" v-tooltip="row.move.tip" :aria-label="row.move.tip"><Icon :name="row.move.icon" :size="16" />{{ row.move.text }}</span>
        <span v-if="row.value" class="hidden @md/card:inline shrink-0 text-xs text-on-surface-variant nums text-right">{{ row.value }}</span>
        <button v-if="!story && canExclude && row.keys.length" type="button" :class="iconButton(32, 'quiet')" :aria-label="X.exclude(row.name)" v-tooltip="X.excludeTip" @click="emit('exclude', row.keys)"><Icon name="visibility_off" :size="18" /></button>
      </li>
    </ol>

    <!-- 막대 그래프(장르, 연대) -->
    <div v-if="bars.length" class="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2" :class="story ? 'text-sm' : 'text-xs'">
      <template v-for="bar in bars" :key="bar.key">
        <span class="max-w-32 truncate text-on-surface">{{ bar.label }}</span>
        <div class="h-2 rounded-xs bg-surface-container-highest overflow-hidden" aria-hidden="true">
          <div class="h-full rounded-xs" :class="bar.muted ? 'bg-on-surface-variant/40' : 'bg-primary/70'" :style="{ width: `${Math.min(1, bar.share) * 100}%` }"></div>
        </div>
        <span class="text-right text-on-surface-variant nums whitespace-nowrap">{{ bar.text }}</span>
      </template>
    </div>

    <!-- 월별 1위 가수 -->
    <div v-if="card.kind === 'artistMonths'" class="grid grid-cols-3 @md/card:grid-cols-4 gap-2">
      <div v-for="m in card.months" :key="m.m" class="rounded-(--r-inner) bg-surface-container-high px-3 py-2 min-w-0">
        <p class="text-2xs text-on-surface-variant">{{ T.artistMonths.month(m.m) }}</p>
        <p class="text-xs font-medium truncate" :class="m.artist ? 'text-on-surface' : 'text-on-surface-variant'" v-tooltip="m.artist ?? undefined">{{ m.artist ?? T.artistMonths.none }}</p>
      </div>
    </div>

    <!-- 1위 가수를 들은 날(한 해의 달력, 주마다 한 열) -->
    <div v-if="calendar" class="flex flex-col gap-1">
      <p class="text-xs text-on-surface-variant">{{ T.topArtist.calendar }}</p>
      <div class="overflow-x-auto">
        <div class="grid grid-flow-col grid-rows-7 gap-0.5 w-max" aria-hidden="true">
          <span v-for="cell in calendar" :key="cell.day" class="size-2.5 rounded-[2px]" :class="cell.on ? 'bg-primary' : cell.inYear ? 'bg-surface-container-highest' : 'bg-transparent'"></span>
        </div>
      </div>
    </div>

    <!-- 요약 카드 -->
    <dl v-if="card.kind === 'summary'" class="grid grid-cols-1 @sm/card:grid-cols-2 gap-3" :class="story && '@sm/story:grid-cols-2'">
      <div v-for="item in summary" :key="item.label" class="flex items-center gap-3 min-w-0 rounded-(--r-inner) bg-surface-container-high p-3">
        <StatsArt v-if="item.art !== undefined" :src="item.art" :icon="item.icon" :round="item.round" class="size-12" />
        <span v-else class="size-12 shrink-0 rounded-sm bg-secondary-container flex items-center justify-center"><Icon :name="item.icon" :size="24" class="text-on-secondary-container" /></span>
        <div class="min-w-0">
          <dt class="text-xs text-on-surface-variant">{{ item.label }}</dt>
          <dd class="text-sm font-semibold text-on-surface truncate" v-tooltip="item.value">{{ item.value }}</dd>
        </div>
      </div>
    </dl>

    <p v-if="note" class="text-xs text-on-surface-variant">{{ note }}</p>
  </section>
</template>

<script setup lang="ts">
import { computed } from "vue";
import Icon from "./BaseIcon.vue";
import StatsArt from "./StatsArt.vue";
import { formatDate, formatNumber } from "../utils/locale.ts";
import { iconButton } from "../utils/icon-button.ts";
import { heardParts, heardText, percentText } from "../utils/stats-format.ts";
import type { RecapCard, RecapEntry, RankedEntry } from "../../../src/rules/listening-recap.ts";
import type { RecapPeriod } from "../../../src/rules/local-clock.ts";
import type { IconName } from "../icons.ts";
import { text } from "../text/index.ts";
const T = text.listeningRecap.cards;
const X = text.listeningRecap.excluded;
const M = text.listeningRecap.move;
const R = text.listeningStats.ranking;

/**
 * card: 카드의 값, scope: 서버 리캡이나 내 리캡, periodKind: 리캡 기간의 종류(상 카드의 제목), before: 비교한 지난 기간의 이름(지난달, 작년 이맘때), timeZone: 리캡을 계산한 시간대(날짜 표시),
 * canExclude: 줄마다 리캡에서 빼기 버튼을 단다, story: 이야기 모드의 한 쪽으로 크게 그린다
 */
const props = defineProps<{ card: RecapCard; scope: "guild" | "me"; periodKind: RecapPeriod["kind"]; before: string; timeZone: string; canExclude?: boolean; story?: boolean }>();
/** exclude: 그 줄의 키를 리캡에서 뺀다 */
const emit = defineEmits<{ exclude: [keys: string[]] }>();

const DAY_MS = 86_400_000;
// 현지 날짜의 일련번호(rules/local-clock의 day)를 날짜 글로 바꾼다
const dayText = (day: number) => formatDate(day * DAY_MS, { month: "long", day: "numeric", timeZone: "UTC" });
const momentText = (at: number) => formatDate(at, { month: "long", day: "numeric", timeZone: props.timeZone });

const ICONS: Record<RecapCard["kind"], IconName> = {
  total: "headphones",
  topSong: "music_note",
  topArtist: "person",
  songs: "music_note",
  artists: "person",
  channels: "smart_display",
  broadcasts: "sensors",
  works: "movie",
  mine: "queue_music",
  autoplayFound: "autorenew",
  newSongs: "new_releases",
  newArtists: "new_releases",
  faded: "trending_down",
  genres: "library_music",
  decades: "history",
  personality: "psychology",
  milestones: "flag",
  together: "group",
  awards: "emoji_events",
  busiest: "local_fire_department",
  onlyOnce: "looks_one",
  artistMonths: "calendar_month",
  summary: "auto_awesome",
};
const icon = computed(() => ICONS[props.card.kind]);

// 상 카드의 제목은 기간에 따라(이달의 상, 올해의 상)
const title = computed(() => {
  if (props.card.kind === "awards") return T.awards.titles[props.periodKind] ?? T.awards.title;
  const titled = T[props.card.kind as keyof typeof T];
  return typeof titled === "string" ? titled : (titled as { title: string }).title;
});

const listIcon = (kind: RecapCard["kind"]): IconName => (kind === "artists" || kind === "newArtists" ? "person" : kind === "channels" ? "smart_display" : kind === "broadcasts" ? "sensors" : kind === "works" ? "movie" : "music_note");
const nameOf = (e: RecapEntry) => text.bot.labels.songTitle(e.title);
const subOf = (e: RecapEntry) => (e.confirmed ? e.artists.join(", ") : e.uploader);
const artistKind = (kind: RecapCard["kind"]) => kind === "artists" || kind === "newArtists";

type Move = { icon: IconName; text: string; tip: string; tone: string };
function moveOf(e: RankedEntry): Move | null {
  if (e.move === null) return null;
  if (e.move === "new") return { icon: "fiber_new", text: "", tip: M.new, tone: "text-tertiary" };
  if (e.move === 0) return { icon: "remove", text: "", tip: M.same, tone: "text-on-surface-variant" };
  return e.move > 0 ? { icon: "arrow_upward", text: String(e.move), tip: M.up(e.move), tone: "text-(--ok-ink)" } : { icon: "arrow_downward", text: String(-e.move), tip: M.down(-e.move), tone: "text-error" };
}

type Row = { key: string; name: string; sub: string | null; thumbnail: string | null; icon: IconName; round: boolean; value: string | null; keys: string[]; move: Move | null };
const playsOf = (e: RecapEntry) => `${R.plays(formatNumber(e.plays))} · ${heardText(e.heardMs)}`;
// 가수 줄은 뺄 수 없다(가수의 곡을 모두 빼는 것이 되어 저장할 키가 없다). value: 오른쪽 값, 주지 않으면 재생 수와 들은 시간
const entryRow = (e: RecapEntry, kind: RecapCard["kind"], value: string | null = playsOf(e)): Row => ({
  key: e.key,
  name: nameOf(e),
  // 채널 줄은 그 채널이 곧 이름이라 아랫줄이 없다
  sub: artistKind(kind) || kind === "channels" ? null : subOf(e),
  thumbnail: e.thumbnail,
  icon: listIcon(kind),
  round: artistKind(kind),
  value,
  keys: artistKind(kind) ? [] : e.keys,
  move: "move" in e ? moveOf(e as RankedEntry) : null,
});

const numbered = computed(() => ["songs", "artists", "channels", "broadcasts", "works"].includes(props.card.kind));

const rows = computed<Row[]>(() => {
  const c = props.card;
  if ("entries" in c && c.kind !== "faded") return (c.entries as RecapEntry[]).map((e) => entryRow(e, c.kind));
  if (c.kind === "faded") return c.entries.map((e) => ({ key: e.title, name: e.title, sub: null, thumbnail: null, icon: "person" as IconName, round: true, value: T.faded.rank(props.before, e.rank), keys: [], move: null }));
  if (c.kind === "awards") return c.awards.map((a) => ({ ...entryRow(a.entry, "songs", T.awards.value[a.kind]?.(formatNumber(a.value)) ?? null), key: a.kind, sub: T.awards.names[a.kind] ?? a.kind }));
  if (c.kind === "milestones") return c.items.map((m) => ({ key: m.what, name: T.milestones.what[m.what]?.(formatNumber(m.value)) ?? String(m.value), sub: T.milestones.when(momentText(m.at)), thumbnail: null, icon: "flag" as IconName, round: false, value: null, keys: [], move: null }));
  if (c.kind === "busiest" && c.song) return [entryRow(c.song, "songs", T.busiest.song)];
  if (c.kind === "total" && c.first) return [entryRow(c.first.entry, "songs", `${T.total.first} · ${momentText(c.first.at)}`)];
  return [];
});

const hero = computed(() => {
  const c = props.card;
  if (c.kind === "topSong") return { name: nameOf(c.entry), sub: subOf(c.entry), thumbnail: c.entry.thumbnail, icon: "music_note" as IconName, round: false };
  if (c.kind === "topArtist") return { name: c.entry.title ?? "", sub: null, thumbnail: c.entry.thumbnail, icon: "person" as IconName, round: true };
  return null;
});

/** word: 숫자가 아니라 글(성향 이름, 날짜)이라 작게 쓴다 */
type Big = { value: string; unit: string; word?: boolean };
const big = computed<Big | null>(() => {
  const c = props.card;
  if (c.kind === "total") return heardParts(c.heardMs);
  if (c.kind === "personality") return { value: T.personality.names[c.type] ?? c.type, unit: "", word: true };
  if (c.kind === "together") return heardParts(c.togetherMs);
  if (c.kind === "busiest") return { value: dayText(c.day), unit: "", word: true };
  if (c.kind === "onlyOnce") return { value: formatNumber(c.count), unit: T.onlyOnce.count("").trim() };
  return null;
});
const bigClass = computed(() => (big.value?.word ? (props.story ? "text-4xl" : "text-2xl") : props.story ? "text-7xl" : "text-5xl"));

type Line = { text: string; icon?: IconName; tone?: string };
// 지난 같은 기간과 비교한 한 줄. 5% 이내면 비슷하다고 쓴다
function compareLine(now: number, was: number): Line {
  const ratio = was > 0 ? now / was - 1 : 0;
  if (Math.abs(ratio) < 0.05) return { text: T.total.same(props.before), icon: "trending_flat" };
  return ratio > 0 ? { text: T.total.more(props.before, percentText(ratio)), icon: "trending_up", tone: "text-(--ok-ink)" } : { text: T.total.less(props.before, percentText(-ratio)), icon: "trending_down", tone: "text-on-surface-variant" };
}
const lines = computed<Line[]>(() => {
  const c = props.card;
  if (c.kind === "total") return [...(c.before ? [compareLine(c.heardMs, c.before.heardMs)] : []), { text: T.total.plays(formatNumber(c.plays)), icon: "play_arrow" }, { text: T.total.days(formatNumber(c.days)), icon: "calendar_month" }, { text: T.total.streak(formatNumber(c.longestStreak)), icon: "local_fire_department" }];
  if (c.kind === "topSong") return [{ text: T.topSong.share(percentText(c.share)), icon: "pie_chart" }, { text: `${R.plays(formatNumber(c.entry.plays))} · ${heardText(c.entry.heardMs)}`, icon: "play_arrow" }, ...(c.bestDay ? [{ text: T.topSong.bestDay(dayText(c.bestDay.day), formatNumber(c.bestDay.plays)), icon: "event" as IconName }] : [])];
  if (c.kind === "topArtist") return [{ text: T.topArtist.share(percentText(c.share)), icon: "pie_chart" }, { text: `${R.plays(formatNumber(c.entry.plays))} · ${heardText(c.entry.heardMs)}`, icon: "play_arrow" }, ...(c.topMonths ? [{ text: T.topArtist.months(formatNumber(c.topMonths)), icon: "emoji_events" as IconName }] : [])];
  if (c.kind === "personality") return [{ text: T.personality.about[c.type] ?? "" }, ...(c.value !== null && c.type !== "even" ? [{ text: T.personality.evidence[c.type]?.(percentText(c.value)) ?? "", icon: "insights" as IconName }] : [])];
  if (c.kind === "together") return [{ text: T.together.share(percentText(c.share)) }];
  if (c.kind === "busiest") return [{ text: T.busiest.hour(c.hour), icon: "schedule" }];
  return [];
});

type Bar = { key: string; label: string; share: number; text: string; muted?: boolean };
const bars = computed<Bar[]>(() => {
  const c = props.card;
  if (c.kind !== "genres" && c.kind !== "decades") return [];
  const known = c.shares.shares.filter((s) => s.heardMs > 0).map((s) => ({ key: s.key, label: c.kind === "genres" ? (text.listeningStats.facets.genres[s.key] ?? s.key) : text.listeningStats.facets.decade(s.key), ms: s.heardMs, muted: false }));
  const list = c.shares.unknownMs > 0 ? [...known, { key: "", label: text.listeningStats.facets.unknown, ms: c.shares.unknownMs, muted: true }] : known;
  const total = list.reduce((n, s) => n + s.ms, 0) || 1;
  const top = Math.max(1, ...list.map((s) => s.ms));
  return list.map((s) => ({ key: s.key, label: s.label, share: s.ms / top, text: percentText(s.ms / total), muted: s.muted }));
});

// 달력: 그해 1월 1일이 든 주의 월요일부터 12월 31일까지. 열은 주, 행은 월 ~ 일
const calendar = computed(() => {
  const c = props.card;
  if (c.kind !== "topArtist" || !c.calendar?.length) return null;
  const year = new Date((c.calendar[0] as number) * DAY_MS).getUTCFullYear();
  const first = Math.floor(Date.UTC(year, 0, 1) / DAY_MS);
  const last = Math.floor(Date.UTC(year, 11, 31) / DAY_MS);
  // 1970-01-01은 목요일(월요일이 0이면 3)
  const start = first - ((first + 3) % 7);
  const on = new Set(c.calendar);
  return Array.from({ length: last - start + 1 }, (_, i) => ({ day: start + i, on: on.has(start + i), inYear: start + i >= first }));
});

type SummaryItem = { label: string; value: string; icon: IconName; art?: string | null; round?: boolean };
const summary = computed<SummaryItem[]>(() => {
  const c = props.card;
  if (c.kind !== "summary") return [];
  const out: SummaryItem[] = [{ label: T.summary.heard, value: heardText(c.heardMs), icon: "headphones" }];
  if (c.topSong) out.push({ label: T.summary.topSong, value: nameOf(c.topSong), icon: "music_note", art: c.topSong.thumbnail });
  if (c.topArtist) out.push({ label: T.summary.topArtist, value: c.topArtist.title ?? "", icon: "person", art: c.topArtist.thumbnail, round: true });
  if (c.topBroadcast) out.push({ label: T.summary.topBroadcast, value: nameOf(c.topBroadcast), icon: "sensors", art: c.topBroadcast.thumbnail });
  if (c.personality) out.push({ label: T.summary.personality, value: T.personality.names[c.personality] ?? c.personality, icon: "psychology" });
  return out;
});

const note = computed(() => {
  const k = props.card.kind;
  return k === "autoplayFound" ? T.autoplayFound.note : k === "newSongs" ? T.newSongs.note : k === "newArtists" ? T.newArtists.note : null;
});
</script>
