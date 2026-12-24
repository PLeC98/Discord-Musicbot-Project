<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 리캡 이야기의 표지. 위에는 그 기간 앨범 아트의 벽이 천천히 위로 흐르고(1위 곡은 빼서 맞히기의 답이 새지 않게), 아래에 누구의 리캡, 큰 기간 글자.
     그 아래 한 줄에서 기간 종류(월간, 분기, 연간, 이어 붙은 버튼 묶음)와 기간(누르면 기간 격자 레이어)을 고른다.
     맨 아래 줄은 자세히 보기, 시작하기(넓은 화면은 고르기를 스테이지 왼쪽 창이 맡는다).
     레이어는 스테이지 안 아래에서 올라오고, 레이어 안의 누름과 밀기는 스테이지의 넘김으로 가지 않는다. 레이어가 열려 있으면 부모에게 알린다(picking).
     아직 열리지 않았으면 시작하기 자리에 열리기까지의 진행, 불러오는 중, 실패를 보여 준다. 기록이 꺼져 있으면 고를 기간이 없어 고르기 자리에 꺼져 있다는 문장을 두고, 내 리캡이면 시작하기 자리에 설정 버튼을 둔다. 시작하기를 누르는 것이 소리를 켜는 사용자 동작이 된다 -->
<template>
  <div class="@container/stage absolute inset-0 overflow-hidden">
    <!-- 앨범 아트 벽. 아래로 갈수록 스테이지 색에 묻혀 글자가 그 위에서 읽힌다 -->
    <div v-if="wall.length" class="absolute inset-x-0 top-0 pointer-events-none" aria-hidden="true">
      <div class="story-wall grid grid-cols-3 gap-2 p-2 -rotate-6 scale-110 origin-top">
        <ShapedArt v-for="(art, i) in wall" :key="i" :src="art" :shape="WALL_SHAPES[i % WALL_SHAPES.length]" class="w-full aspect-square" />
      </div>
    </div>
    <div class="absolute inset-0 bg-linear-to-b from-transparent via-primary-container/80 via-55% to-primary-container" aria-hidden="true"></div>

    <div class="relative h-full flex px-6 @sm/stage:px-8 pb-5" :class="side ? 'flex-row items-end gap-8 pt-6' : 'flex-col pt-20'">
      <div ref="colEl" class="flex-1 min-w-0 flex flex-col justify-end gap-2 pb-6">
        <p class="story-rise flex items-center gap-3 text-base font-semibold" style="--i: 0">
          <img v-if="icon" :src="icon" alt="" class="size-10 rounded-[50%] object-cover ring-2 ring-on-primary-container/30" />
          {{ title }}
        </p>
        <h2 class="font-round font-semibold leading-none tracking-tight">
          <span v-if="yearLine" class="story-rise block text-2xl" style="--i: 1">{{ yearLine }}</span>
          <span ref="bigEl" class="story-pop block w-max whitespace-nowrap text-9xl" :style="{ '--i': 2, fontSize: fit < 1 ? `calc(var(--text-9xl) * ${fit})` : undefined }">{{ bigLine }}</span>
        </h2>
        <p v-if="ongoing" class="story-rise text-sm" style="--i: 3">{{ H.ongoing }}</p>
      </div>

      <!-- 낮은 스테이지에서는 고르기와 시작하기를 큰 글자의 오른쪽 칸에 둔다 -->
      <div :class="side ? 'w-80 shrink-0 flex flex-col' : 'contents'">
        <!-- 기간 고르기. 이 영역의 누름과 밀기는 페이지 넘김이 아니다. 넓은 화면은 스테이지 왼쪽 창이 맡는다 -->
        <p v-if="off" class="story-rise mb-4 text-lg font-medium" style="--i: 3">{{ ST.off }}</p>
        <div v-else-if="!wide" class="story-rise mb-4 flex flex-col gap-2 min-w-0" style="--i: 3" data-story-controls>
          <div class="flex flex-col gap-2 min-w-0">
            <div class="flex gap-0.5" role="radiogroup" :aria-label="H.period">
              <button v-for="(one, i) in RECAP_KINDS" :key="one" type="button" role="radio" :aria-checked="kind === one" :class="kindClass(kind === one, i)" @click.stop="emit('kind', one)">
                <span class="relative">{{ H.kinds[one] }}<span v-if="freshKinds.has(one)" :class="DOT" role="img" :aria-label="A.dot"></span></span>
              </button>
            </div>
            <button type="button" :class="fieldClass" :aria-label="S.cover.pickPeriod" @click.stop="openSheet">
              <span class="truncate nums">{{ periodName(period) }}</span><span class="relative flex shrink-0"><Icon name="expand_more" :size="18" /><span v-if="freshOther" :class="ICON_DOT" role="img" :aria-label="A.dot"></span></span>
            </button>
          </div>
        </div>

        <!-- 시작하기, 또는 열리기 전의 상태 -->
        <div class="story-rise flex flex-col justify-center gap-3 min-h-14" style="--i: 4" aria-live="polite">
          <div v-if="loading || !loadDone" class="flex items-center h-14"><LoadingIndicator v-if="loadShown" :size="48" tone="current" /></div>
          <template v-else-if="error">
            <p class="text-base font-medium">{{ error }}</p>
            <BaseButton variant="secondary" class="self-start" @click.stop="emit('retry')"><Icon name="refresh" :size="20" />{{ text.shell.retry }}</BaseButton>
          </template>
          <BaseButton v-else-if="off && mine" class="self-end" @click.stop="emit('settings')"><Icon name="settings" :size="20" />{{ ST.settings }}</BaseButton>
          <template v-else-if="state === 'closed'">
            <p class="text-lg font-medium">{{ ST.closed }}</p>
            <div class="h-2 rounded-full bg-on-surface/15 overflow-hidden" role="progressbar" :aria-label="ST.progress" :aria-valuenow="Math.round(progress * 100)" aria-valuemin="0" aria-valuemax="100">
              <div class="h-full w-full origin-left rounded-full bg-primary transition-transform spring" :style="{ transform: `scaleX(${entered ? progress : 0})` }"></div>
            </div>
            <p class="text-sm">{{ ST.need(need) }}</p>
          </template>
          <!-- 자세히 보기는 왼쪽, 시작하기는 오른쪽(열리기 전에는 시작하기 없이) -->
          <div v-if="!loading && loadDone && !error && state !== 'off'" class="flex items-center gap-2">
            <BaseButton variant="secondary" size="sm" @click.stop="emit('details')"><Icon name="bar_chart" :size="18" />{{ S.details }}</BaseButton>
            <BaseButton v-if="state === 'opened'" class="ml-auto" @click.stop="emit('start')"><Icon name="play_arrow" :size="20" :fill="true" />{{ S.start }}</BaseButton>
          </div>
        </div>
      </div>
    </div>

    <!-- 고르기 레이어(스테이지 안 아래에서 내용만큼 올라온다) -->
    <RecapPickSheet :open="sheet" :kind="kind" :period-key="periodKey" :choices="choices" :fresh="fresh" @close="closeSheet" @period="pickPeriod" />
  </div>
</template>

<script setup lang="ts">
import { useResizeObserver } from "@vueuse/core";
import { computed, ref } from "vue";
import BaseButton from "./BaseButton.vue";
import LoadingIndicator from "./LoadingIndicator.vue";
import { useDelayedBusy } from "../composables/delayed-busy.ts";
import RecapPickSheet from "./RecapPickSheet.vue";
import Icon from "./BaseIcon.vue";
import ShapedArt from "./ShapedArt.vue";
import { segment } from "../utils/segment.ts";
import { heardText } from "../utils/stats-format.ts";
import { periodName } from "../composables/recap-data.ts";
import { RECAP_KINDS, type RecapPeriod } from "../../../src/rules/local-clock.ts";
import type { ShapeName } from "../../../src/rules/recap-shapes.ts";
import { text } from "../text/index.ts";
const S = text.listeningRecap.story;
const H = text.listeningRecap.head;
const ST = text.listeningRecap.states;
const P = text.listeningRecap.periods;
const A = text.listeningRecap.announce;

/**
 * period: 고른 기간, wall: 벽에 깔 앨범 아트(1위 곡 빼고), icon: 서버 아이콘이나 아바타, title: 누구의 리캡, state: 열림 상태,
 * heardMs, needMs: 청취 시간과 열리기까지 더 들어야 하는 시간, entered: 페이지가 들어와 움직임을 시작했다,
 * choices: 고를 수 있는 기간(최근 것부터), wide: 넓은 화면(고르기는 스테이지 왼쪽 창에 있다), side: 낮고 가로가 긴 스테이지(고르기와 시작하기를 오른쪽 칸에), fresh: 점을 붙일 안 본 새 리캡의 기간 키,
 * mine: 내 리캡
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
  wide: boolean;
  side: boolean;
  fresh: ReadonlySet<string>;
  mine: boolean;
}>();
const { shown: loadShown, done: loadDone } = useDelayedBusy(() => props.loading);
/** start: 시작하기, retry: 다시 불러오기, details: 같은 기간의 통계로, settings: 내 청취 기록 설정으로, kind, period: 고른 것, picking: 고르기 레이어가 열렸다(true), 닫혔다(false) */
const emit = defineEmits<{ start: []; retry: []; details: []; settings: []; kind: [kind: RecapPeriod["kind"]]; period: [key: string]; picking: [open: boolean] }>();

const WALL_SHAPES: ShapeName[] = ["cookie9", "circle", "clover4", "puffy", "flower", "cookie12", "sunny"];

// 큰 글자: 월간은 "10월"(위에 2026년), 분기는 "4분기"(위에 2026년), 연간은 "2026"
const yearLine = computed(() => (props.period.kind === "year" ? "" : P.year(props.period.y)));
const bigLine = computed(() => (props.period.kind === "month" ? P.short.month(props.period.m) : props.period.kind === "quarter" ? P.short.quarter(props.period.q) : String(props.period.y)));
// 큰 글자는 언어마다 길이가 달라 칸 너비를 넘으면 그만큼 줄인다. 폭은 글자 크기에 비례해 지금 폭을 지금 배율로 나누면 줄이기 전 폭이다.
// offsetWidth를 쓴다(나타나는 움직임의 scale이 섞이지 않게)
const colEl = ref<HTMLElement | null>(null);
const bigEl = ref<HTMLElement | null>(null);
const fit = ref(1);
useResizeObserver([colEl, bigEl], () => {
  const col = colEl.value;
  const big = bigEl.value;
  if (!col || !big || !big.offsetWidth) return;
  const next = Math.min(1, col.clientWidth / (big.offsetWidth / fit.value));
  if (Math.abs(next - fit.value) > 0.005) fit.value = next;
});
const progress = computed(() => props.heardMs / Math.max(1, props.heardMs + props.needMs));
const need = computed(() => heardText(props.needMs));

// 번역하면 종류 이름과 기간 이름이 길어지므로 종류 버튼과 기간 단추는 한 줄씩 따로 둔다
const kindClass = (active: boolean, i: number) => `${segment(active, i, RECAP_KINDS.length)} flex-1 min-w-0`;
// 새 리캡 점: 종류 버튼은 글자의 오른쪽 위(글자를 밀지 않는다), 기간 단추는 고른 종류에 보고 있지 않은 새 리캡이 있으면 여는 화살표의 오른쪽 위
const DOT = "absolute top-0.25 -right-1.75 size-1.5 rounded-full bg-error pointer-events-none";
const ICON_DOT = "absolute -top-0.25 -right-0.25 size-1.5 rounded-full bg-error pointer-events-none";
const freshKinds = computed(() => new Set([...props.fresh].map((key) => key.split(":")[0])));
const freshOther = computed(() => [...props.fresh].some((key) => key.startsWith(`${props.kind}:`) && key !== props.periodKey));
// 기간을 고르는 버튼은 드롭다운의 누르는 부분(SelectPanel)과 같은 입력란 모양
const fieldClass = "tap state-layer min-w-0 h-10 pl-4 pr-3 flex items-center justify-between gap-2 bg-surface-container-highest rounded-(--r-inner) text-on-surface text-sm cursor-pointer";

// 기록이 꺼져 있다(불러온 뒤)
const off = computed(() => !props.loading && loadDone.value && !props.error && props.state === "off");

// 고르기 레이어
const sheet = ref<"period" | null>(null);
function openSheet() {
  sheet.value = "period";
  emit("picking", true);
}
function closeSheet() {
  sheet.value = null;
  emit("picking", false);
}

function pickPeriod(key: string) {
  emit("period", key);
  closeSheet();
}
</script>
