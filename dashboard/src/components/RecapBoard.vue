<!-- 리캡 보드(서버 리캡, 내 리캡). 위는 머리 카드(기간 고르기, 들은 시간, 1위 곡과 가수, 이야기로 보기, 자세히 보기), 아래는 장마다 묶은 카드 구역.
     기간을 바꾸면 다시 불러오고 그동안 이전 값을 흐리게 둔다. 화면 색은 1위 곡의 그림에서 온다 -->
<template>
  <div class="flex flex-col gap-(--gap-in)">
    <BaseCard>
      <div class="flex flex-col gap-4">
        <div class="flex items-center gap-4 min-w-0">
          <StatsArt :src="heroArt" :icon="scope === 'me' ? 'headphones' : 'auto_awesome'" :icon-size="40" class="size-20 @2xl/card:size-28 rounded-md!" />
          <div class="min-w-0 flex-1">
            <p class="text-xs text-on-surface-variant truncate">{{ subtitle }}</p>
            <h1 class="text-2xl @2xl/card:text-3xl font-round font-semibold text-on-surface truncate">{{ scope === "me" ? T.head.mine : T.head.server }}</h1>
            <p class="mt-1 text-xs text-on-surface-variant">
              {{ periodName }}<span v-if="data?.ongoing"> ({{ T.head.ongoing }})</span>
            </p>
          </div>
        </div>

        <!-- 기간: 종류를 고르고 그 종류의 기간을 가로로 늘어놓는다 -->
        <div class="flex flex-col gap-2 min-w-0">
          <div class="flex gap-0.5" role="radiogroup" :aria-label="T.head.period">
            <button v-for="(one, i) in RECAP_KINDS" :key="one" type="button" role="radio" :aria-checked="kind === one" :class="kindClass(kind === one, i)" @click="pickKind(one)">{{ T.head.kinds[one] }}</button>
          </div>
          <div class="flex gap-2 overflow-x-auto -mx-1 px-1 pb-1" role="radiogroup" :aria-label="T.head.period">
            <button v-for="p in choices" :key="recapKey(p)" type="button" role="radio" :aria-checked="periodKey === recapKey(p)" :class="[FILTER_CHIP, 'shrink-0 whitespace-nowrap', periodKey === recapKey(p) ? FILTER_CHIP_ON : FILTER_CHIP_OFF]" @click="periodKey = recapKey(p)">
              {{ nameOf(p) }}
            </button>
          </div>
          <div v-if="scope === 'me' && guildOptions.length > 1" class="w-full @2xl/card:w-56">
            <SingleSelect :model-value="guildFilter ?? ''" :options="guildOptions" :empty-label="S.head.allServers" small @update:model-value="guildFilter = $event === '' ? null : String($event)" />
          </div>
        </div>

        <!-- 열린 리캡의 요약: 들은 시간, 1위 곡과 가수, 이야기로 보기, 자세히 보기 -->
        <div v-if="opened && summary" class="flex flex-col gap-4 @2xl/card:flex-row @2xl/card:items-end">
          <div class="flex-1 grid grid-cols-1 @md/card:grid-cols-3 gap-3 min-w-0">
            <div class="min-w-0">
              <p class="text-xs text-on-surface-variant">{{ C.summary.heard }}</p>
              <p class="flex items-baseline gap-1">
                <span class="text-4xl font-round font-semibold text-on-surface nums">{{ heard.value }}</span
                ><span class="text-sm text-on-surface-variant">{{ heard.unit }}</span>
              </p>
              <p v-if="compare" class="text-xs" :class="compare.tone">{{ compare.text }}</p>
            </div>
            <div v-if="summary.topSong" class="flex items-center gap-3 min-w-0">
              <StatsArt :src="summary.topSong.thumbnail" class="size-12" />
              <div class="min-w-0">
                <p class="text-xs text-on-surface-variant">{{ C.summary.topSong }}</p>
                <p class="text-sm font-semibold truncate" v-tooltip="songName(summary.topSong)">{{ songName(summary.topSong) }}</p>
              </div>
            </div>
            <div v-if="summary.topArtist" class="flex items-center gap-3 min-w-0">
              <StatsArt :src="summary.topArtist.thumbnail" icon="person" round class="size-12" />
              <div class="min-w-0">
                <p class="text-xs text-on-surface-variant">{{ C.summary.topArtist }}</p>
                <p class="text-sm font-semibold truncate" v-tooltip="summary.topArtist.title ?? undefined">{{ summary.topArtist.title }}</p>
              </div>
            </div>
          </div>
          <div class="flex gap-2 shrink-0">
            <BaseButton variant="secondary" size="md" @click="router.push(statsPath)">{{ T.head.details }}<Icon name="chevron_right" /></BaseButton>
            <BaseButton variant="primary" size="md" @click="storyOpen = true"><Icon name="auto_stories" />{{ T.head.story }}</BaseButton>
          </div>
        </div>
        <!-- 여는 장의 나머지(재생 수, 들은 날, 연속, 첫 곡). 보드는 여는 장과 요약 장을 따로 그리지 않는다 -->
        <ul v-if="opened && total" class="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-on-surface-variant">
          <li v-for="fact in facts" :key="fact.icon" class="flex items-center gap-1.5"><Icon :name="fact.icon" :size="18" />{{ fact.text }}</li>
          <li v-if="total.first" class="flex items-center gap-2 min-w-0">
            <StatsArt :src="total.first.entry.thumbnail" class="size-6 rounded-xs!" />
            <span class="min-w-0 truncate">{{ C.total.firstOf(songName(total.first.entry), dayOf(total.first.at)) }}</span>
          </li>
        </ul>
      </div>
    </BaseCard>

    <div v-if="!data && loading" class="flex items-center justify-center p-20"><Icon name="progress_activity" :size="40" class="animate-spin text-primary" /></div>

    <PageError v-else-if="!data && loadError" icon="cloud_off" :text="loadError" class="min-h-96">
      <BaseButton variant="secondary" @click="load()"><Icon name="refresh" :size="20" />{{ text.shell.retry }}</BaseButton>
    </PageError>

    <!-- 열리지 않은 리캡: 진행 막대와 더 들어야 하는 시간 -->
    <BaseCard v-else-if="data && !opened">
      <div class="flex flex-col items-center gap-3 py-12 text-center">
        <span class="size-20 rounded-[50%] bg-surface-container-highest flex items-center justify-center"><Icon name="hourglass_empty" :size="40" class="text-on-surface-variant" /></span>
        <p class="mt-2 text-base font-semibold text-on-surface">{{ data.recording ? T.states.closed : T.states.off }}</p>
        <template v-if="data.recording">
          <div class="w-full max-w-xs h-2 rounded-xs bg-surface-container-highest overflow-hidden" role="progressbar" :aria-label="T.states.progress" :aria-valuenow="Math.round(progress * 100)" aria-valuemin="0" aria-valuemax="100">
            <div class="h-full rounded-xs bg-primary" :style="{ width: `${progress * 100}%` }"></div>
          </div>
          <p class="text-sm text-on-surface-variant">{{ T.states.need(heardText(data.recap.needMs)) }}</p>
        </template>
      </div>
    </BaseCard>

    <!-- 장마다 묶은 카드 -->
    <div v-else-if="data" class="flex flex-col gap-6 transition-opacity effects" :class="loading && 'opacity-60'">
      <section v-for="(chapter, at) in sections" :key="chapter.kind" class="flex flex-col gap-(--gap-in)" :aria-label="T.chapters[chapter.kind]">
        <h2 class="px-1 flex items-baseline gap-2">
          <span class="text-xs font-semibold text-primary nums">{{ T.story.chapter(at + 1) }}</span>
          <span class="text-lg font-round font-semibold text-on-surface">{{ T.chapters[chapter.kind] }}</span>
        </h2>
        <div class="grid grid-cols-1 @3xl/desk:grid-cols-2 gap-(--gap-in) items-start">
          <RecapCardView v-for="(card, i) in chapter.cards" :key="`${chapter.kind}-${i}`" :card="card" :scope="scope" :period-kind="periodKind" :before="beforeName" :time-zone="data.timeZone" :can-exclude="data.canExclude" :class="wide(card) && '@3xl/desk:col-span-2'" @exclude="(keys) => change({ add: keys })" />
        </div>
      </section>
    </div>

    <!-- 리캡에서 뺀 것. 다시 넣을 수 있다 -->
    <BaseCard v-if="data && data.excluded.length" icon="visibility_off" :title="X.title">
      <p class="text-xs text-on-surface-variant">{{ X.note }}</p>
      <ul class="mt-2 flex flex-col">
        <li v-for="one in data.excluded" :key="one.key" class="flex items-center gap-3 py-1.5 min-w-0">
          <span class="flex-1 text-sm truncate" v-tooltip="one.title ?? one.key">{{ one.title ?? X.unknown }}</span>
          <BaseButton v-if="data.canExclude" variant="text" size="sm" @click="change({ remove: [one.key] })"><Icon name="undo" :size="18" />{{ X.restore }}</BaseButton>
        </li>
      </ul>
    </BaseCard>

    <RecapStory v-if="storyOpen && data && opened && storyPeriod" :chapters="chapters" :scope="scope" :period="storyPeriod" :before="beforeName" :time-zone="data.timeZone" :cover="cover" :name="guildName ?? ''" @close="storyOpen = false" @details="router.push(statsPath)" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useRouter } from "vue-router";
import axios from "axios";
import BaseCard from "./BaseCard.vue";
import BaseButton from "./BaseButton.vue";
import PageError from "./PageError.vue";
import Icon from "./BaseIcon.vue";
import SingleSelect from "./SingleSelect.vue";
import StatsArt from "./StatsArt.vue";
import RecapCardView from "./RecapCardView.vue";
import RecapStory from "./RecapStory.vue";
import { segmentShape } from "../utils/segment.ts";
import { FILTER_CHIP, FILTER_CHIP_OFF, FILTER_CHIP_ON } from "../utils/filter-chip.ts";
import { heardParts, heardText, percentText } from "../utils/stats-format.ts";
import { problemText } from "../utils/problem.ts";
import { formatDate, formatNumber } from "../utils/locale.ts";
import type { IconName } from "../icons.ts";
import { notifyProblem } from "../composables/toasts.ts";
import { NO_ART, releasePageArt, setPageArt } from "../theme/theme.ts";
import { RECAP_KINDS, parseRecap, recapBefore, recapKey, type RecapPeriod } from "../../../src/rules/local-clock.ts";
import { cardOf, type RecapCard, type RecapEntry } from "../../../src/rules/listening-recap.ts";
import type { GuildRecap, RecapExcludedReply } from "../../../src/dashboard/contract/guilds.ts";
import type { MyRecap } from "../../../src/dashboard/contract/identity.ts";
import { useGuildsStore } from "../stores/guilds.ts";
import { useUserStore } from "../stores/user.ts";
import { text } from "../text/index.ts";
const T = text.listeningRecap;
const C = text.listeningRecap.cards;
const X = text.listeningRecap.excluded;
const S = text.listeningStats;

/** scope: 서버 리캡(guild)이나 내 리캡(me), guildId: 서버 리캡의 서버, guildName: 머리 카드의 부제 */
const props = defineProps<{ scope: "guild" | "me"; guildId?: string; guildName?: string | null }>();
const router = useRouter();

type Kind = RecapPeriod["kind"];
/** 고를 수 있는 기간 수(이번 기간 포함) */
const CHOICES: Record<Kind, number> = { month: 13, quarter: 5, year: 3 };

// 기간의 이름
function nameOf(p: RecapPeriod): string {
  if (p.kind === "month") return T.periods.month(p.y, p.m);
  if (p.kind === "quarter") return T.periods.quarter(p.y, p.q);
  return T.periods.year(p.y);
}

// 브라우저의 날짜로 이번 기간을 정한다(경계는 봇 서버가 그 서버나 사용자의 시간대로 다시 정한다)
function currentOf(kind: Kind): RecapPeriod {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  if (kind === "month") return { kind, y, m };
  if (kind === "year") return { kind, y };
  return { kind, y, q: Math.ceil(m / 3) };
}

function choicesOf(kind: Kind): RecapPeriod[] {
  const out = [currentOf(kind)];
  while (out.length < CHOICES[kind]) out.push(recapBefore(out[out.length - 1] as RecapPeriod));
  return out;
}

const kind = ref<Kind>("month");
// 처음은 지난달(API의 기본값과 같다)
const periodKey = ref(recapKey(recapBefore(currentOf("month"))));
const guildFilter = ref<string | null>(null);
const choices = computed(() => choicesOf(kind.value));
const periodName = computed(() => {
  const p = parseRecap(periodKey.value);
  return p ? nameOf(p) : "";
});
const periodKind = computed<Kind>(() => parseRecap(periodKey.value)?.kind ?? kind.value);
// 비교한 지난 기간의 이름. 끝나지 않은 기간은 지난 기간의 같은 날까지와 비교한다
const beforeName = computed(() => (data.value?.ongoing ? T.beforeSoFar : T.before)[periodKind.value] ?? "");

const kindClass = (active: boolean, i: number) => `tap state-layer shrink-0 h-8 px-3 flex items-center justify-center whitespace-nowrap text-xs font-medium cursor-pointer ${active ? "bg-secondary-container text-on-secondary-container" : "bg-surface-container-highest text-on-surface-variant"} ${segmentShape(active, i, RECAP_KINDS.length, 32)}`;

// 종류를 바꾸면 그 종류의 가장 최근에 끝난 기간(연은 올해)
function pickKind(one: Kind) {
  kind.value = one;
  periodKey.value = recapKey(one === "year" ? currentOf(one) : recapBefore(currentOf(one)));
}

const data = ref<GuildRecap | MyRecap | null>(null);
const loading = ref(true);
const loadError = ref<string | null>(null);
const storyOpen = ref(false);
let asked = 0;

async function load() {
  const turn = ++asked;
  loading.value = true;
  try {
    const url = props.scope === "me" ? "/api/me/listening/recap" : `/api/guilds/${props.guildId ?? ""}/listening/recap`;
    const params = props.scope === "me" && guildFilter.value ? { period: periodKey.value, guild: guildFilter.value } : { period: periodKey.value };
    const reply = (await axios.get<GuildRecap | MyRecap>(url, { params })).data;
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
watch([periodKey, guildFilter], () => void load());
onMounted(() => void load());

// 뺄 키를 바꾸고 리캡을 다시 계산한다
async function change(body: { add?: string[]; remove?: string[] }) {
  const url = props.scope === "me" ? "/api/me/listening/recap/excluded" : `/api/guilds/${props.guildId ?? ""}/listening/recap/excluded`;
  try {
    await axios.put<RecapExcludedReply>(url, body);
    await load();
  } catch (e) {
    notifyProblem(e, X.saveFailed);
  }
}

const opened = computed(() => Boolean(data.value?.recording && data.value.recap.opened));
const chapters = computed(() => data.value?.recap.chapters ?? []);
// 보드의 장 구역. 여는 장과 요약 장은 머리 카드가 맡는다
const sections = computed(() => chapters.value.filter((c) => c.kind !== "intro" && c.kind !== "outro"));
const summary = computed(() => (data.value ? (cardOf(data.value.recap, "summary") ?? null) : null));
const total = computed(() => (data.value ? (cardOf(data.value.recap, "total") ?? null) : null));
const heard = computed(() => heardParts(summary.value?.heardMs ?? 0));
// 열리기까지 채운 비율(0 ~ 1)
const progress = computed(() => {
  const r = data.value?.recap;
  return r ? r.heardMs / Math.max(1, r.heardMs + r.needMs) : 0;
});
// 머리 카드의 지난 같은 기간 비교 한 줄
const compare = computed(() => {
  const c = total.value;
  if (!c?.before || !c.before.heardMs) return null;
  const ratio = c.heardMs / c.before.heardMs - 1;
  const when = beforeName.value;
  if (Math.abs(ratio) < 0.05) return { text: C.total.same(when), tone: "text-on-surface-variant" };
  return ratio > 0 ? { text: C.total.more(when, percentText(ratio)), tone: "text-(--ok-ink)" } : { text: C.total.less(when, percentText(-ratio)), tone: "text-on-surface-variant" };
});
const facts = computed<{ icon: IconName; text: string }[]>(() => {
  const c = total.value;
  if (!c) return [];
  return [
    { icon: "play_arrow", text: C.total.plays(formatNumber(c.plays)) },
    { icon: "calendar_month", text: C.total.days(formatNumber(c.days)) },
    { icon: "local_fire_department", text: C.total.streak(formatNumber(c.longestStreak)) },
  ];
});
const dayOf = (at: number) => formatDate(at, { month: "long", day: "numeric", timeZone: data.value?.timeZone });
// 넓은 카드(달력, 월별 1위, 요약)는 두 칸을 차지한다
const wide = (card: RecapCard) => card.kind === "artistMonths" || card.kind === "summary" || (card.kind === "topArtist" && Boolean(card.calendar));
const songName = (e: RecapEntry) => text.bot.labels.songTitle(e.title);

// 화면 색은 1위 곡(없으면 1위 방송)의 이미지에서 뽑는다
const heroArt = computed(() => summary.value?.topSong?.thumbnail ?? summary.value?.topBroadcast?.thumbnail ?? null);
const artOwner = Symbol("recap");
watch(heroArt, (url) => setPageArt(artOwner, url ?? NO_ART), { immediate: true });
onUnmounted(() => releasePageArt(artOwner));

// 이야기의 기간과 표지 그림(서버 아이콘, 내 리캡은 아바타)
const storyPeriod = computed(() => parseRecap(periodKey.value));
const guilds = useGuildsStore();
const user = useUserStore();
const cover = computed(() => (props.scope === "me" ? user.avatarUrl : (guilds.guilds.find((g) => g.id === props.guildId)?.icon ?? null)));

// 자세히 보기: 같은 범위의 통계 화면
const statsPath = computed(() => (props.scope === "me" ? "/me/stats" : `/servers/${props.guildId ?? ""}/stats`));
const subtitle = computed(() => (props.scope === "me" ? (guildOptions.value.find((one) => one.value === guildFilter.value)?.label ?? S.head.allServers) : (props.guildName ?? "")));
const guildOptions = computed(() => (data.value && "guilds" in data.value ? data.value.guilds.map((g) => ({ value: g.id, label: g.name ?? S.head.unknownServer })) : []));
</script>
