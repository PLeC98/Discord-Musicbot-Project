<!-- 리캡 이야기의 표지. 위에는 그 기간 앨범아트의 벽이 천천히 위로 흐르고(1위 곡은 빼서 맞히기의 답이 새지 않게), 아래에 누구의 리캡, 큰 기간 글자.
     그 아래 한 줄에서 기간 종류(월간, 분기, 연간, 이어 붙은 버튼 묶음)와 기간(누르면 기간 격자 판)을, 내 리캡이면 다음 줄에서 서버(누르면 찾기가 있는 서버 판)를 고른다.
     맨 아래 줄은 공유 설정(내 리캡), 자세히 보기, 시작하기(넓은 화면은 고르기를 스테이지 왼쪽 창이 맡고 아래는 시작하기만).
     판은 스테이지 안 아래에서 올라오고, 판 안의 누름과 밀기는 스테이지의 넘김으로 가지 않는다. 판이 열려 있으면 부모에게 알린다(picking).
     아직 열리지 않았으면 시작하기 자리에 열리기까지의 진행, 불러오는 중, 실패, 기록 꺼짐을 보여 준다. 시작하기를 누르는 것이 소리를 켜는 사용자 동작이 된다 -->
<template>
  <div class="absolute inset-0 overflow-hidden">
    <!-- 앨범아트 벽. 아래로 갈수록 스테이지 색에 묻혀 글자가 그 위에서 읽힌다 -->
    <div v-if="wall.length" class="absolute inset-x-0 top-0 pointer-events-none" aria-hidden="true">
      <div class="story-wall grid grid-cols-3 gap-2 p-2 -rotate-6 scale-110 origin-top">
        <ShapedArt v-for="(art, i) in wall" :key="i" :src="art" :shape="WALL_SHAPES[i % WALL_SHAPES.length]" class="w-full aspect-square" />
      </div>
    </div>
    <div class="absolute inset-0 bg-linear-to-b from-transparent via-primary-container/80 via-55% to-primary-container" aria-hidden="true"></div>

    <div class="relative h-full flex flex-col px-6 @sm/stage:px-8 pt-20 pb-5">
      <div class="flex-1 flex flex-col justify-end gap-2 pb-6">
        <p class="story-rise flex items-center gap-3 text-base font-semibold" style="--i: 0">
          <img v-if="icon" :src="icon" alt="" class="size-10 rounded-[50%] object-cover ring-2 ring-on-primary-container/30" />
          {{ title }}
        </p>
        <h2 class="font-round font-semibold leading-none tracking-tight">
          <span v-if="yearLine" class="story-rise block text-2xl" style="--i: 1">{{ yearLine }}</span>
          <span class="story-pop block text-9xl" style="--i: 2">{{ bigLine }}</span>
        </h2>
        <p v-if="ongoing" class="story-rise text-sm" style="--i: 3">{{ H.ongoing }}</p>
      </div>

      <!-- 기간과 서버 고르기. 이 영역의 누름과 밀기는 페이지 넘김이 아니다. 넓은 화면은 스테이지 왼쪽 창이 맡는다 -->
      <div v-if="!wide" class="story-rise mb-4 flex flex-col gap-2 min-w-0" style="--i: 3" data-story-controls>
        <div class="flex items-center justify-between gap-2 min-w-0">
          <div class="flex gap-0.5 shrink-0" role="radiogroup" :aria-label="H.period">
            <button v-for="(one, i) in RECAP_KINDS" :key="one" type="button" role="radio" :aria-checked="kind === one" :class="kindClass(kind === one, i)" @click.stop="emit('kind', one)">{{ H.kinds[one] }}</button>
          </div>
          <button type="button" :class="fieldClass" :aria-label="S.cover.pickPeriod" @click.stop="openSheet('period')">
            <span class="truncate nums">{{ periodName(period) }}</span
            ><Icon name="expand_more" :size="18" class="shrink-0" />
          </button>
        </div>
        <button v-if="guildOptions.length > 1" type="button" :class="[fieldClass, 'self-start max-w-full']" :aria-label="S.cover.pickServer" @click.stop="openSheet('guild')">
          <img v-if="pickedIcon" :src="pickedIcon" alt="" class="size-6 rounded-[50%] object-cover shrink-0" />
          <Icon v-else name="dns" :size="18" class="shrink-0" />
          <span class="truncate">{{ pickedLabel }}</span
          ><Icon name="expand_more" :size="18" class="shrink-0" />
        </button>
      </div>

      <!-- 시작하기, 또는 열리기 전의 상태 -->
      <div class="story-rise flex flex-col justify-center gap-3 min-h-14" style="--i: 4" aria-live="polite">
        <div v-if="loading" class="flex items-center gap-3 h-14"><Icon name="progress_activity" :size="24" class="animate-spin" /></div>
        <template v-else-if="error">
          <p class="text-base font-medium">{{ error }}</p>
          <BaseButton variant="secondary" class="self-start" @click.stop="emit('retry')"><Icon name="refresh" :size="20" />{{ text.shell.retry }}</BaseButton>
        </template>
        <p v-else-if="state === 'off'" class="text-lg font-medium">{{ ST.off }}</p>
        <template v-else-if="state === 'closed'">
          <p class="text-lg font-medium">{{ ST.closed }}</p>
          <div class="h-2 rounded-full bg-on-surface/15 overflow-hidden" role="progressbar" :aria-label="ST.progress" :aria-valuenow="Math.round(progress * 100)" aria-valuemin="0" aria-valuemax="100">
            <div class="h-full w-full origin-left rounded-full bg-primary transition-transform spring" :style="{ transform: `scaleX(${entered ? progress : 0})` }"></div>
          </div>
          <p class="text-sm">{{ ST.need(need) }}</p>
        </template>
        <!-- 좁은 화면: 공유 설정(내 리캡), 자세히 보기, 시작하기를 한 줄에(열리기 전에는 시작하기 없이). 넓은 화면은 시작하기만 -->
        <div v-if="!wide && !loading && !error && state !== 'off'" class="flex items-center gap-2">
          <BaseButton v-if="mine" variant="secondary" size="sm" @click.stop="emit('shareSettings')"><Icon name="share" :size="18" />{{ S.cover.shareSettings }}</BaseButton>
          <BaseButton variant="secondary" size="sm" @click.stop="emit('details')"><Icon name="bar_chart" :size="18" />{{ S.details }}</BaseButton>
          <BaseButton v-if="state === 'opened'" class="ml-auto" @click.stop="emit('start')"><Icon name="play_arrow" :size="20" :fill="true" />{{ S.start }}</BaseButton>
        </div>
        <BaseButton v-else-if="wide && !loading && !error && state === 'opened'" size="lg" class="@sm/stage:w-auto! @sm/stage:self-start @sm/stage:px-10" @click.stop="emit('start')"><Icon name="play_arrow" :size="24" :fill="true" />{{ S.start }}</BaseButton>
      </div>
    </div>

    <!-- 고르기 판(스테이지 안 아래에서 내용만큼 올라온다) -->
    <RecapPickSheet :open="sheet" :kind="kind" :period-key="periodKey" :choices="choices" :guild-filter="guildFilter" :guild-options="guildOptions" @close="closeSheet" @period="pickPeriod" @guild="pickGuild" />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import BaseButton from "./BaseButton.vue";
import RecapPickSheet from "./RecapPickSheet.vue";
import Icon from "./BaseIcon.vue";
import ShapedArt from "./ShapedArt.vue";
import { segment } from "../utils/segment.ts";
import { heardText } from "../utils/stats-format.ts";
import { periodName } from "../composables/recap-data.ts";
import { useGuildsStore } from "../stores/guilds.ts";
import { RECAP_KINDS, type RecapPeriod } from "../../../src/rules/local-clock.ts";
import type { ShapeName } from "../../../src/rules/recap-shapes.ts";
import { text } from "../text/index.ts";
const S = text.listeningRecap.story;
const H = text.listeningRecap.head;
const ST = text.listeningRecap.states;
const P = text.listeningRecap.periods;

/**
 * period: 고른 기간, wall: 벽에 깔 앨범아트(1위 곡 빼고), icon: 서버 아이콘이나 아바타, title: 누구의 리캡, state: 열림 상태,
 * heardMs, needMs: 청취 시간과 열리기까지 더 들어야 하는 시간, entered: 페이지가 들어와 움직임을 시작했다,
 * choices: 고를 수 있는 기간(최근 것부터), guildFilter, guildOptions: 내 리캡의 서버 고르기(null은 모든 서버), wide: 넓은 화면(고르기는 스테이지 왼쪽 창에 있다), mine: 내 리캡
 */
const props = defineProps<{
  period: RecapPeriod;
  ongoing: boolean;
  wall: string[];
  icon: string | null;
  title: string;
  state: "opened" | "closed" | "off";
  loading: boolean;
  error: string | null;
  heardMs: number;
  needMs: number;
  entered: boolean;
  kind: RecapPeriod["kind"];
  periodKey: string;
  choices: RecapPeriod[];
  guildFilter: string | null;
  guildOptions: { value: string; label: string }[];
  wide: boolean;
  mine: boolean;
}>();
/** start: 시작하기, retry: 다시 불러오기, details: 같은 기간의 통계로, shareSettings: 내 리캡의 공유 설정, kind, period, guild: 고른 것, picking: 고르기 판이 열렸다(true), 닫혔다(false) */
const emit = defineEmits<{ start: []; retry: []; details: []; shareSettings: []; kind: [kind: RecapPeriod["kind"]]; period: [key: string]; guild: [id: string | null]; picking: [open: boolean] }>();

const WALL_SHAPES: ShapeName[] = ["cookie9", "circle", "clover4", "puffy", "flower", "cookie12", "sunny"];
const guilds = useGuildsStore();

// 큰 글자: 월간은 "10월"(위에 2026년), 분기는 "4분기"(위에 2026년), 연간은 "2026"
const yearLine = computed(() => (props.period.kind === "year" ? "" : P.year(props.period.y)));
const bigLine = computed(() => (props.period.kind === "month" ? P.short.month(props.period.m) : props.period.kind === "quarter" ? P.short.quarter(props.period.q) : String(props.period.y)));
const progress = computed(() => props.heardMs / Math.max(1, props.heardMs + props.needMs));
const need = computed(() => heardText(props.needMs));

const kindClass = (active: boolean, i: number) => `${segment(active, i, RECAP_KINDS.length)} flex-none`;
// 기간, 서버를 고르는 버튼은 드롭다운의 누르는 부분(SelectPanel)과 같은 입력란 모양
const fieldClass = "tap state-layer min-w-0 h-10 pl-4 pr-3 flex items-center justify-between gap-2 bg-surface-container-highest rounded-(--r-inner) text-on-surface text-sm cursor-pointer";

// 고르기 판
const sheet = ref<"guild" | "period" | null>(null);
function openSheet(which: "guild" | "period") {
  sheet.value = which;
  emit("picking", true);
}
function closeSheet() {
  sheet.value = null;
  emit("picking", false);
}

// 고른 서버의 이름과 아이콘(스테이지 안 고르기 버튼). 아이콘은 서버 목록에서
const iconOf = (id: string | null) => (id ? (guilds.guilds.find((g) => g.id === id)?.icon ?? null) : null);
const allGuilds = computed(() => [{ value: null as string | null, label: S.cover.allServers, icon: null as string | null }, ...props.guildOptions.map((g) => ({ value: g.value as string | null, label: g.label, icon: iconOf(g.value) }))]);
const picked = computed(() => allGuilds.value.find((g) => g.value === props.guildFilter) ?? allGuilds.value[0]!);
const pickedLabel = computed(() => picked.value.label);
const pickedIcon = computed(() => picked.value.icon);
function pickGuild(id: string | null) {
  emit("guild", id);
  closeSheet();
}

function pickPeriod(key: string) {
  emit("period", key);
  closeSheet();
}
</script>
