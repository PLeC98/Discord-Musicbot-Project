<!-- 리캡 이야기의 표지. 뒤에는 그 기간 앨범아트의 벽이 천천히 위로 흐르고(1위 곡은 빼서 맞히기의 답이 새지 않게), 앞에는 큰 기간 글자, 누구의 리캡, 시작하기.
     아래에서 기간 종류(월간, 분기, 연간)와 기간을 고른다. 아직 열리지 않았으면 시작하기 자리에 열리기까지의 진행, 불러오는 중, 실패, 기록 꺼짐을 보여 준다.
     시작하기를 누르는 것이 소리를 켜는 사용자 동작이 된다 -->
<template>
  <div class="absolute inset-0 overflow-hidden">
    <!-- 앨범아트 벽. 위아래를 무대 색으로 덮어 글자가 그 위에서 읽히게 한다 -->
    <div v-if="wall.length" class="absolute inset-x-0 top-0 pointer-events-none" aria-hidden="true">
      <div class="story-wall grid grid-cols-3 gap-2 p-2 -rotate-6 scale-110 origin-top opacity-60">
        <ShapedArt v-for="(art, i) in wall" :key="i" :src="art" :shape="WALL_SHAPES[i % WALL_SHAPES.length]" class="w-full aspect-square" />
      </div>
    </div>
    <div class="absolute inset-0 bg-linear-to-b from-primary-container/30 via-primary-container/85 to-primary-container" aria-hidden="true"></div>

    <div class="relative h-full flex flex-col px-6 @sm/stage:px-8 pt-24 pb-6">
      <div class="flex-1 flex flex-col justify-end gap-3 pb-8">
        <p class="story-rise flex items-center gap-2 text-base font-medium" style="--i: 0">
          <img v-if="icon" :src="icon" alt="" class="size-7 rounded-[50%] object-cover" />
          {{ title }}
        </p>
        <h2 class="font-round font-semibold leading-none tracking-tight">
          <span v-if="yearLine" class="story-rise block text-2xl" style="--i: 1">{{ yearLine }}</span>
          <span class="story-pop block text-9xl" style="--i: 2">{{ bigLine }}</span>
        </h2>
        <p v-if="ongoing" class="story-rise text-sm" style="--i: 3">{{ H.ongoing }}</p>
      </div>

      <!-- 시작하기, 또는 열리기 전의 상태 -->
      <div class="story-rise min-h-28 flex flex-col justify-center gap-3" style="--i: 3" aria-live="polite">
        <div v-if="loading" class="flex items-center gap-3"><Icon name="progress_activity" :size="28" class="animate-spin" /></div>
        <template v-else-if="error">
          <p class="text-base font-medium">{{ error }}</p>
          <BaseButton variant="secondary" class="self-start" @click.stop="emit('retry')"><Icon name="refresh" :size="20" />{{ text.shell.retry }}</BaseButton>
        </template>
        <p v-else-if="state === 'off'" class="text-lg font-medium">{{ ST.off }}</p>
        <template v-else-if="state === 'closed'">
          <p class="text-lg font-medium">{{ ST.closed }}</p>
          <div class="h-2 rounded-xs bg-current/20 overflow-hidden" role="progressbar" :aria-label="ST.progress" :aria-valuenow="Math.round(progress * 100)" aria-valuemin="0" aria-valuemax="100">
            <div class="h-full w-full origin-left rounded-xs bg-current transition-transform spring" :style="{ transform: `scaleX(${entered ? progress : 0})` }"></div>
          </div>
          <p class="text-sm">{{ ST.need(need) }}</p>
        </template>
        <template v-else>
          <BaseButton variant="primary" size="lg" class="w-auto! self-start px-10" @click.stop="emit('start')"><Icon name="play_arrow" :size="24" />{{ S.start }}</BaseButton>
          <p class="text-sm">{{ S.length(pages, minutes) }}</p>
        </template>
      </div>

      <!-- 기간 고르기. 이 영역의 누름과 밀기는 쪽 넘김이 아니다 -->
      <div class="story-rise mt-4 flex flex-col gap-2 min-w-0" style="--i: 4" data-story-controls>
        <div class="flex gap-0.5 self-start" role="radiogroup" :aria-label="H.period">
          <button v-for="(one, i) in RECAP_KINDS" :key="one" type="button" role="radio" :aria-checked="kind === one" :class="kindClass(kind === one, i)" @click.stop="emit('kind', one)">{{ H.kinds[one] }}</button>
        </div>
        <!-- 무대는 밀기를 직접 받아 스크롤하는 줄을 두지 않는다: 기간은 앞뒤 버튼, 서버는 줄바꿈하는 칩 -->
        <div class="flex items-center gap-1">
          <button type="button" :class="iconButton(40, 'plain')" :disabled="at >= choices.length - 1" :aria-label="S.older" v-tooltip="S.older" @click.stop="step(1)"><Icon name="chevron_left" /></button>
          <span class="min-w-32 text-center text-base font-semibold nums" aria-live="polite">{{ periodName(period) }}</span>
          <button type="button" :class="iconButton(40, 'plain')" :disabled="at <= 0" :aria-label="S.newer" v-tooltip="S.newer" @click.stop="step(-1)"><Icon name="chevron_right" /></button>
        </div>
        <div v-if="guildOptions.length > 1" class="flex flex-wrap gap-2" role="radiogroup" :aria-label="S.cover.server">
          <button v-for="g in [{ value: null, label: S.cover.allServers }, ...guildOptions]" :key="g.value ?? ''" type="button" role="radio" :aria-checked="guildFilter === g.value" :class="[FILTER_CHIP, 'max-w-48', guildFilter === g.value ? 'bg-on-primary-container text-primary-container border-transparent' : 'border-current/30 text-current']" @click.stop="emit('guild', g.value)">
            <span class="truncate">{{ g.label }}</span>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import BaseButton from "./BaseButton.vue";
import Icon from "./BaseIcon.vue";
import ShapedArt from "./ShapedArt.vue";
import { FILTER_CHIP } from "../utils/filter-chip.ts";
import { iconButton } from "../utils/icon-button.ts";
import { segmentShape } from "../utils/segment.ts";
import { heardText } from "../utils/stats-format.ts";
import { periodName } from "../composables/recap-data.ts";
import { RECAP_KINDS, recapKey, type RecapPeriod } from "../../../src/rules/local-clock.ts";
import type { ShapeName } from "../../../src/rules/recap-shapes.ts";
import { text } from "../text/index.ts";
const S = text.listeningRecap.story;
const H = text.listeningRecap.head;
const ST = text.listeningRecap.states;

/**
 * period: 고른 기간, wall: 벽에 깔 앨범아트(1위 곡 빼고), icon: 서버 아이콘이나 아바타, title: 누구의 리캡, state: 열림 상태,
 * heardMs, needMs: 들은 시간과 열리기까지 더 들어야 하는 시간, pages: 쪽 수, entered: 쪽이 들어와 움직임을 시작했다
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
  pages: number;
  entered: boolean;
  kind: RecapPeriod["kind"];
  periodKey: string;
  choices: RecapPeriod[];
  guildFilter: string | null;
  guildOptions: { value: string; label: string }[];
}>();
/** start: 시작하기, retry: 다시 불러오기, kind, period, guild: 고른 것 */
const emit = defineEmits<{ start: []; retry: []; kind: [kind: RecapPeriod["kind"]]; period: [key: string]; guild: [id: string | null] }>();

const WALL_SHAPES: ShapeName[] = ["cookie9", "circle", "clover4", "puffy", "flower", "cookie12", "sunny"];

// 큰 글자: 월간은 "10월"(위에 2026년), 분기는 "4분기"(위에 2026년), 연간은 "2026"
const P = text.listeningRecap.periods;
const yearLine = computed(() => (props.period.kind === "year" ? "" : P.year(props.period.y)));
const bigLine = computed(() => (props.period.kind === "month" ? P.short.month(props.period.m) : props.period.kind === "quarter" ? P.short.quarter(props.period.q) : String(props.period.y)));
// 쪽마다 평균 8초로 잡은 길이(분)
const minutes = computed(() => Math.max(1, Math.round((props.pages * 8) / 60)));
const progress = computed(() => props.heardMs / Math.max(1, props.heardMs + props.needMs));
const need = computed(() => heardText(props.needMs));

// 고른 기간의 자리(0이 가장 최근). by가 1이면 더 옛날로
const at = computed(() => props.choices.findIndex((p) => recapKey(p) === props.periodKey));
function step(by: number) {
  const next = props.choices[at.value + by];
  if (next) emit("period", recapKey(next));
}

const kindClass = (active: boolean, i: number) => `tap state-layer shrink-0 h-8 px-3 flex items-center justify-center whitespace-nowrap text-xs font-medium cursor-pointer ${active ? "bg-on-primary-container text-primary-container" : "bg-current/10 text-current"} ${segmentShape(active, i, RECAP_KINDS.length, 32)}`;
</script>
