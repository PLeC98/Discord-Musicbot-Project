<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 청취 통계 보드(서버 통계, 내 통계). 기간은 지금에서 거슬러 센 것(이번 주 등)이나 리캡과 같은 월, 분기, 연(기간 고르기 창).
     기간이나 서버를 바꾸면 다시 불러오고, 그동안 이전 값을 흐리게 둔다 -->
<template>
  <div class="flex flex-col gap-(--gap-in)">
    <!-- 헤더 카드 -->
    <BaseCard>
      <div class="flex flex-col gap-4 @2xl/card:flex-row @2xl/card:items-end">
        <div class="flex items-center gap-4 min-w-0 flex-1">
          <StatsArt :src="heroArt" :icon="scope === 'me' ? 'headphones' : 'bar_chart'" :icon-size="40" class="size-20 @2xl/card:size-28 rounded-md!" />
          <div class="min-w-0">
            <p class="text-xs text-on-surface-variant truncate">{{ subtitle }}</p>
            <h1 class="text-2xl @2xl/card:text-3xl font-round font-semibold text-on-surface truncate">{{ scope === "me" ? T.head.mine : T.head.server }}</h1>
            <p class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-on-surface-variant">
              <span class="inline-flex items-center gap-1"><Icon name="today" :size="14" />{{ rangeText }}</span>
              <span v-if="data" class="inline-flex items-center gap-1"><Icon name="language" :size="14" />{{ T.head.timeZone(zoneName(data.timeZone)) }}</span>
            </p>
          </div>
        </div>
        <div v-if="!data || data.recording" class="flex flex-col gap-2 @2xl/card:items-end min-w-0">
          <div class="flex gap-0.5 overflow-x-auto -mx-1 px-1" role="radiogroup" :aria-label="T.head.mine">
            <button v-for="(one, i) in PERIODS" :key="one" type="button" role="radio" :aria-checked="period === one" :class="periodClass(period === one, i)" @click="period = one">{{ T.periods[one] }}</button>
          </div>
          <div class="flex flex-wrap gap-2 @2xl/card:justify-end">
            <BaseButton :variant="fixed ? 'secondary' : 'ghost'" size="sm" :disabled="!choices.length" @click="openPicker"><Icon name="calendar_month" :size="18" />{{ fixed ? periodName(fixed) : T.head.pickPeriod }}</BaseButton>
            <BaseButton variant="secondary" size="sm" @click="router.push(recapPath)"><Icon name="music_history" :size="18" />{{ text.listeningRecap.head.open }}</BaseButton>
          </div>
          <div v-if="scope === 'me' && guildOptions.length > 1" class="w-full @2xl/card:w-56">
            <SingleSelect :model-value="guildFilter ?? ''" :options="guildOptions" :empty-label="T.head.allServers" small @update:model-value="guildFilter = $event === '' ? null : String($event)" />
          </div>
        </div>
      </div>
    </BaseCard>

    <!-- 처음 읽는 동안: 숫자 칸 넷, 요약 줄 셋, 순위와 요일 카드의 뼈대 -->
    <div v-if="(!data && loading) || !firstDone" class="flex flex-col gap-(--gap-in)" role="progressbar" :aria-label="text.common.loading">
      <template v-if="firstShown">
        <div class="grid grid-cols-2 @4xl/desk:grid-cols-4 gap-(--gap-in)">
          <div v-for="i in 4" :key="i" class="pane rounded-(--r-window) p-(--pad-window) flex flex-col gap-2">
            <span class="bone h-3 w-20 rounded-full" :style="{ '--i': i - 1 }"></span>
            <span class="bone h-9 w-24 rounded-full" :style="{ '--i': i - 0.5 }"></span>
            <span class="bone h-3 w-28 rounded-full" :style="{ '--i': i }"></span>
          </div>
        </div>
        <div class="grid grid-cols-1 @3xl/desk:grid-cols-3 gap-(--gap-in)">
          <div v-for="i in 3" :key="i" class="pane rounded-(--r-window) p-3 flex items-center gap-3">
            <span class="bone size-12 shrink-0 rounded-sm" :style="{ '--i': i + 1 }"></span>
            <span class="flex-1 flex flex-col gap-1.5">
              <span class="bone h-3 w-20 rounded-full" :style="{ '--i': i + 1.5 }"></span>
              <span class="bone h-3.5 w-32 rounded-full" :style="{ '--i': i + 2 }"></span>
            </span>
          </div>
        </div>
        <div class="grid grid-cols-1 @5xl/desk:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] gap-(--gap-in) items-start">
          <BaseCard icon="emoji_events" :title="T.ranking.title">
            <div class="flex flex-col gap-3">
              <div class="flex items-center gap-1">
                <span v-for="c in 4" :key="c" class="bone h-8 w-12 rounded-full" :style="{ '--i': 3 + c * 0.3 }"></span>
                <span class="bone h-8 w-24 ml-auto rounded-full" style="--i: 4"></span>
              </div>
              <span class="bone h-31 rounded-(--r-inner)" style="--i: 4"></span>
              <div v-for="i in 4" :key="i" class="flex items-center gap-3 h-14">
                <span class="bone size-12 shrink-0 rounded-sm ml-8" :style="{ '--i': 4 + i }"></span>
                <span class="flex-1 flex flex-col gap-1.5">
                  <span class="bone h-3.5 w-1/3 rounded-full" :style="{ '--i': 4.5 + i }"></span>
                  <span class="bone h-3 w-1/5 rounded-full" :style="{ '--i': 5 + i }"></span>
                </span>
              </div>
            </div>
          </BaseCard>
          <BaseCard icon="schedule" :title="T.clock.title">
            <span class="bone h-48 rounded-(--r-inner)" style="--i: 5"></span>
          </BaseCard>
        </div>
      </template>
    </div>

    <PageError v-else-if="!data && loadError" icon="cloud_off" :text="loadError" class="min-h-96">
      <BaseButton variant="secondary" @click="load"><Icon name="refresh" :size="20" />{{ text.shell.retry }}</BaseButton>
    </PageError>

    <!-- 기록이 꺼져 있다 -->
    <BaseCard v-else-if="data && !data.recording">
      <div class="flex flex-col items-center gap-2 py-12 text-center">
        <span class="size-20 rounded-[50%] bg-surface-container-highest flex items-center justify-center"><Icon name="headset_off" :size="40" class="text-on-surface-variant" /></span>
        <p class="mt-2 text-base font-semibold text-on-surface">{{ scope === "me" ? T.states.meOff : T.states.guildOff }}</p>
        <p class="text-sm text-on-surface-variant">{{ scope === "me" ? T.states.meOffSub : T.states.guildOffSub }}</p>
      </div>
    </BaseCard>

    <div v-else-if="data" class="flex flex-col gap-(--gap-in) transition-opacity effects" :class="loading && 'opacity-60'">
      <!-- 큰 숫자 넷 -->
      <div v-if="!empty" class="grid grid-cols-2 @4xl/desk:grid-cols-4 gap-(--gap-in)">
        <div v-for="tile in tiles" :key="tile.label" class="pane rounded-(--r-window) p-(--pad-window) min-w-0 flex flex-col gap-1" v-tooltip="tile.note">
          <p class="flex items-center gap-1.5 text-xs text-on-surface-variant"><Icon :name="tile.icon" :size="16" />{{ tile.label }}</p>
          <p class="flex items-baseline gap-1 min-w-0">
            <span class="text-3xl @md/desk:text-4xl font-round font-semibold text-on-surface nums truncate">{{ tile.value }}</span>
            <span class="text-sm text-on-surface-variant">{{ tile.unit }}</span>
          </p>
          <p class="text-xs text-on-surface-variant nums truncate">{{ tile.sub }}</p>
        </div>
      </div>

      <BaseCard v-if="empty">
        <div class="flex flex-col items-center gap-2 py-12 text-center">
          <span class="size-20 rounded-[50%] bg-surface-container-highest flex items-center justify-center"><Icon name="music_off" :size="40" class="text-on-surface-variant" /></span>
          <p class="mt-2 text-sm text-on-surface-variant">{{ T.states.empty }}</p>
        </div>
      </BaseCard>

      <template v-else>
        <!-- 요약 줄 -->
        <div class="grid grid-cols-1 @3xl/desk:grid-cols-3 gap-(--gap-in)">
          <div v-for="one in highlights" :key="one.label" class="pane rounded-(--r-window) p-3 flex items-center gap-3 min-w-0">
            <StatsArt v-if="one.art !== undefined" :src="one.art" :icon="one.icon" :round="one.round" class="size-12" />
            <span v-else class="size-12 shrink-0 rounded-sm bg-secondary-container flex items-center justify-center"><Icon :name="one.icon" :size="24" class="text-on-secondary-container" /></span>
            <div class="min-w-0">
              <p class="text-xs text-on-surface-variant">{{ one.label }}</p>
              <p class="text-sm font-semibold text-on-surface truncate" v-tooltip="one.value">{{ one.value }}</p>
            </div>
          </div>
        </div>

        <!-- 순위 | 요일과 시간, 출처와 종류 -->
        <div class="grid grid-cols-1 @5xl/desk:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] gap-(--gap-in) items-start">
          <StatsTopList :key="`${period}|${guildFilter}`" :stats="data.stats" />
          <!-- 1열 배치일 때는 두 카드를 나란히(요일과 시간 카드가 한 줄을 다 차지하지 않게) -->
          <div class="grid grid-cols-1 @3xl/desk:grid-cols-2 @5xl/desk:grid-cols-1 gap-(--gap-in) items-start min-w-0">
            <StatsHeatmap :week-hours="data.stats.weekHours" />
            <StatsShares :sources="data.stats.sources" :kinds="data.stats.kinds" :autoplay-ms="data.stats.autoplayMs" :heard-ms="data.stats.summary.heardMs" />
          </div>
        </div>

        <!-- 장르, 연대 -->
        <div v-if="data.stats.genres || data.stats.decades" class="grid grid-cols-1 gap-(--gap-in) items-start" :class="data.stats.genres && data.stats.decades && '@3xl/desk:grid-cols-2'">
          <StatsFacet v-if="data.stats.genres" icon="library_music" :title="T.facets.genresTitle" :facet="data.stats.genres" :label="genreLabel" />
          <StatsFacet v-if="data.stats.decades" icon="history" :title="T.facets.decadesTitle" :facet="data.stats.decades" :label="T.facets.decade" />
        </div>

        <!-- 끝까지 들은 곡, 내가 넣은 곡 -->
        <div class="grid grid-cols-1 gap-(--gap-in)" :class="scope === 'me' ? '@3xl/desk:grid-cols-2' : ''">
          <StatsRankCard icon="check_circle" :title="T.extras.completed" :note="T.extras.completedNote" :empty="T.extras.empty" :rows="completedRows" />
          <StatsRankCard v-if="scope === 'me'" icon="queue_music" :title="T.extras.mine" :empty="T.extras.empty" :rows="mineRows" />
        </div>

        <p v-if="scope === 'guild'" class="px-1 text-xs text-on-surface-variant">{{ T.head.visibleOnly }}</p>
      </template>
    </div>

    <!-- 월, 분기, 연 고르기(리캡의 기간 고르기와 같다) -->
    <BaseDialog :open="picking" width="sm" :aria-label="T.head.pickPeriod" @close="picking = false">
      <h3 class="text-xl font-round font-semibold mb-4">{{ T.head.pickPeriod }}</h3>
      <RecapPeriodPicker kinds :kind="pickKind" :period-key="period" :choices="kindChoices" @kind="pickKind = $event" @period="pickPeriod" />
    </BaseDialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import axios from "axios";
import { useRouter } from "vue-router";
import BaseCard from "./BaseCard.vue";
import BaseButton from "./BaseButton.vue";
import PageError from "./PageError.vue";
import { useDelayedBusy } from "../composables/delayed-busy.ts";
import Icon from "./BaseIcon.vue";
import SingleSelect from "./SingleSelect.vue";
import BaseDialog from "./BaseDialog.vue";
import RecapPeriodPicker from "./RecapPeriodPicker.vue";
import { periodName } from "../composables/recap-data.ts";
import StatsArt from "./StatsArt.vue";
import StatsTopList from "./StatsTopList.vue";
import StatsHeatmap from "./StatsHeatmap.vue";
import StatsShares from "./StatsShares.vue";
import StatsFacet from "./StatsFacet.vue";
import StatsRankCard from "./StatsRankCard.vue";
import { segmentShape } from "../utils/segment.ts";
import { formatDate, formatNumber } from "../utils/locale.ts";
import { zoneName } from "../utils/time-zones.ts";
import { heardParts, heardText, percentText } from "../utils/stats-format.ts";
import { problemText } from "../utils/problem.ts";
import { notifyProblem } from "../composables/toasts.ts";
import { NO_ART, releasePageArt, setPageArt } from "../theme/theme.ts";
import { PERIODS, isPeriod, parseRecap, recapKey, type RecapPeriod } from "../../../src/rules/local-clock.ts";
import type { StatEntry } from "../../../src/rules/listening-stats.ts";
import type { GuildStats } from "../../../src/dashboard/contract/guilds.ts";
import type { MyStats } from "../../../src/dashboard/contract/identity.ts";
import type { IconName } from "../icons.ts";
import { text } from "../text/index.ts";
const T = text.listeningStats;

/** scope: 서버 통계(guild)나 내 통계(me), guildId: 서버 통계의 서버, guildName: 헤더 카드의 부제, initialPeriod: 처음 볼 기간의 키(리캡의 자세히 보기, 틀리면 최근 4주) */
const props = defineProps<{ scope: "guild" | "me"; guildId?: string; guildName?: string | null; initialPeriod?: string | null }>();

const router = useRouter();
// 기간의 키: Period 이름이나 리캡 기간 키(month:2026-11 등)
const period = ref<string>(props.initialPeriod && (isPeriod(props.initialPeriod) || parseRecap(props.initialPeriod)) ? props.initialPeriod : "weeks4");
// 고른 월, 분기, 연(지금에서 거슬러 센 기간이면 null)
const fixed = computed<RecapPeriod | null>(() => parseRecap(period.value));
// 기록이 있어 고를 수 있는 월, 분기, 연(최근 것부터)
const choices = computed(() =>
  (data.value?.available ?? [])
    .map((key) => parseRecap(key))
    .filter((p): p is RecapPeriod => p !== null)
    .sort((a, b) => (recapKey(a) < recapKey(b) ? 1 : -1)),
);
// 기간 고르기 창. 종류는 지금 고른 기간의 것부터
const picking = ref(false);
const pickKind = ref<RecapPeriod["kind"]>("month");
const kindChoices = computed(() => choices.value.filter((p) => p.kind === pickKind.value));
function openPicker() {
  pickKind.value = fixed.value?.kind ?? "month";
  picking.value = true;
}
function pickPeriod(key: string) {
  period.value = key;
  picking.value = false;
}
// 리캡 버튼: 고른 월, 분기, 연이면 그 기간의 리캡
const recapPath = computed(() => `${props.scope === "me" ? "/me/recap" : `/servers/${props.guildId ?? ""}/recap`}${fixed.value ? `?period=${period.value}` : ""}`);
const guildFilter = ref<string | null>(null);
const data = ref<GuildStats | MyStats | null>(null);
const loading = ref(true);
const { shown: firstShown, done: firstDone } = useDelayedBusy(() => !data.value && loading.value);
const loadError = ref<string | null>(null);
// 가장 늦게 보낸 요청만 받는다(기간을 빨리 바꾸면 이전 응답이 늦게 올 수 있다)
let asked = 0;

async function load() {
  const turn = ++asked;
  loading.value = true;
  try {
    const url = props.scope === "me" ? "/api/me/listening/stats" : `/api/guilds/${props.guildId ?? ""}/listening/stats`;
    const params = props.scope === "me" && guildFilter.value ? { period: period.value, guild: guildFilter.value } : { period: period.value };
    const reply = (await axios.get<GuildStats | MyStats>(url, { params })).data;
    if (turn !== asked) return;
    data.value = reply;
    loadError.value = null;
  } catch (e) {
    if (turn !== asked) return;
    if (data.value) notifyProblem(e, T.states.loadFailed);
    else loadError.value = problemText(e, T.states.loadFailed);
  } finally {
    if (turn === asked) loading.value = false;
  }
}
watch([period, guildFilter], () => void load());
onMounted(() => void load());

// 기간 버튼: 이어 붙은 버튼 그룹(높이 32px)
const periodClass = (active: boolean, i: number) => `tap state-layer shrink-0 h-8 px-3 flex items-center justify-center whitespace-nowrap text-xs font-medium cursor-pointer ${active ? "bg-secondary-container text-on-secondary-container" : "bg-surface-container-highest text-on-surface-variant"} ${segmentShape(active, i, PERIODS.length, 32)}`;

const stats = computed(() => data.value?.stats ?? null);
const empty = computed(() => !stats.value || (stats.value.summary.heardMs === 0 && stats.value.summary.plays === 0));

// 화면 색은 1위 곡(없으면 1위 방송)의 이미지에서 뽑는다
const heroArt = computed(() => stats.value?.songs[0]?.thumbnail ?? stats.value?.broadcasts[0]?.thumbnail ?? null);
const artOwner = Symbol("stats");
watch(heroArt, (url) => setPageArt(artOwner, url ?? NO_ART), { immediate: true });
onUnmounted(() => releasePageArt(artOwner));

const subtitle = computed(() => (props.scope === "me" ? (guildOptions.value.find((one) => one.value === guildFilter.value)?.label ?? T.head.allServers) : (props.guildName ?? "")));

const rangeText = computed(() => {
  if (fixed.value) return data.value && data.value.to === null ? T.head.soFar(periodName(fixed.value)) : periodName(fixed.value);
  const preset = isPeriod(period.value) ? period.value : "weeks4";
  const from = data.value?.from;
  if (!from) return T.periods[preset];
  const sameYear = new Date(from).getFullYear() === new Date().getFullYear();
  return T.head.since(T.periods[preset], formatDate(from, sameYear ? { month: "long", day: "numeric" } : { year: "numeric", month: "long", day: "numeric" }));
});

const guildOptions = computed(() => (data.value && "guilds" in data.value ? data.value.guilds.map((g) => ({ value: g.id, label: g.name ?? T.head.unknownServer })) : []));

type Tile = { icon: IconName; label: string; value: string; unit: string; sub: string; note?: string };
const tiles = computed<Tile[]>(() => {
  const s = stats.value?.summary;
  if (!s) return [];
  const heard = heardParts(s.heardMs);
  const together = heardParts(s.togetherMs);
  const days = Math.max(1, s.days);
  const out: Tile[] = [
    { icon: "headphones", label: T.tiles.heard, value: heard.value, unit: heard.unit, sub: T.tiles.perDay(heardText(s.heardMs / days)) },
    { icon: "play_arrow", label: T.tiles.plays, value: formatNumber(s.plays), unit: T.units.times, sub: T.tiles.playsPerDay(formatNumber(Math.round((s.plays / days) * 10) / 10)), note: T.tiles.playsNote },
    { icon: "group", label: T.tiles.together, value: together.value, unit: together.unit, sub: T.tiles.togetherShare(percentText(s.heardMs ? s.togetherMs / s.heardMs : 0)) },
  ];
  if (props.scope === "me") out.push({ icon: "local_fire_department", label: T.tiles.days, value: formatNumber(s.days), unit: T.units.days, sub: T.tiles.streak(formatNumber(s.longestStreak)) });
  else out.push({ icon: "person", label: T.tiles.listeners, value: formatNumber(Math.round((s.avgListeners ?? 0) * 10) / 10), unit: T.units.people, sub: T.tiles.listenersSub });
  return out;
});

const genreLabel = (key: string) => text.bot.recapCard.genres[key] ?? key;

const songName = (e: StatEntry) => text.bot.labels.songTitle(e.title);
const songSub = (e: StatEntry) => (e.confirmed ? e.artists.join(", ") : e.uploader);

const highlights = computed(() => {
  const s = stats.value;
  if (!s) return [];
  const song = s.songs[0];
  const artist = s.artists[0];
  const channel = s.channels[0];
  const peakAt = s.weekHours.reduce((best, ms, i) => (ms > (s.weekHours[best] ?? 0) ? i : best), 0);
  const out: Array<{ label: string; value: string; icon: IconName; art?: string | null; round?: boolean }> = [];
  if (song) out.push({ label: T.highlights.topSong, value: [songName(song), songSub(song)].filter(Boolean).join(" - "), icon: "music_note", art: song.thumbnail });
  if (artist) out.push({ label: T.highlights.topArtist, value: artist.title ?? "", icon: "person", art: artist.thumbnail, round: true });
  else if (channel) out.push({ label: T.highlights.topChannel, value: channel.title ?? text.bot.labels.platform(channel.platform), icon: "smart_display", art: channel.thumbnail });
  if (s.weekHours[peakAt]) out.push({ label: T.highlights.peak, value: T.highlights.peakValue(T.clock.weekdays[Math.floor(peakAt / 24)], peakAt % 24), icon: "schedule" });
  return out;
});

const completedRows = computed(() => (stats.value?.completed ?? []).map((e) => ({ key: e.key, name: songName(e), sub: songSub(e), thumbnail: e.thumbnail, value: T.extras.completedValue(percentText(e.rate), e.completedPlays) })));
const mineRows = computed(() => (stats.value?.mine ?? []).map((e) => ({ key: e.key, name: songName(e), sub: songSub(e), thumbnail: e.thumbnail, value: T.ranking.plays(formatNumber(e.plays)) })));
</script>
