<!-- 리캡 이야기의 표지. 위에는 그 기간 앨범아트의 벽이 천천히 위로 흐르고(1위 곡은 빼서 맞히기의 답이 새지 않게), 아래에 누구의 리캡, 큰 기간 글자, 시작하기.
     그 아래에서 기간 종류(월간, 분기, 연간, 이어 붙은 버튼 묶음)와 기간(누르면 기간 격자 판), 내 리캡이면 서버(누르면 찾기가 있는 서버 판)를 고른다.
     판은 무대 안 아래에서 올라오고, 판 안의 누름과 밀기는 무대의 넘김으로 가지 않는다. 판이 열려 있으면 부모에게 알린다(picking).
     아직 열리지 않았으면 시작하기 자리에 열리기까지의 진행, 불러오는 중, 실패, 기록 꺼짐을 보여 준다. 시작하기를 누르는 것이 소리를 켜는 사용자 동작이 된다 -->
<template>
  <div class="absolute inset-0 overflow-hidden">
    <!-- 앨범아트 벽. 아래로 갈수록 무대 색에 묻혀 글자가 그 위에서 읽힌다 -->
    <div v-if="wall.length" class="absolute inset-x-0 top-0 pointer-events-none" aria-hidden="true">
      <div class="story-wall grid grid-cols-3 gap-2 p-2 -rotate-6 scale-110 origin-top">
        <ShapedArt v-for="(art, i) in wall" :key="i" :src="art" :shape="WALL_SHAPES[i % WALL_SHAPES.length]" class="w-full aspect-square" />
      </div>
    </div>
    <div class="absolute inset-0 bg-linear-to-b from-transparent via-primary-container/80 via-55% to-primary-container" aria-hidden="true"></div>

    <div class="relative h-full flex flex-col px-6 @sm/stage:px-8 pt-20 pb-5">
      <div class="flex-1 flex flex-col justify-end gap-2 pb-6">
        <p class="story-rise flex items-center gap-2.5 text-base font-semibold" style="--i: 0">
          <img v-if="icon" :src="icon" alt="" class="size-10 rounded-[50%] object-cover ring-2 ring-on-primary-container/30" />
          {{ title }}
        </p>
        <h2 class="font-round font-semibold leading-none tracking-tight">
          <span v-if="yearLine" class="story-rise block text-2xl" style="--i: 1">{{ yearLine }}</span>
          <span class="story-pop block text-9xl" style="--i: 2">{{ bigLine }}</span>
        </h2>
        <p v-if="ongoing" class="story-rise text-sm" style="--i: 3">{{ H.ongoing }}</p>
      </div>

      <!-- 시작하기, 또는 열리기 전의 상태 -->
      <div class="story-rise flex flex-col justify-center gap-3 min-h-14" style="--i: 3" aria-live="polite">
        <div v-if="loading" class="flex items-center gap-3 h-14"><Icon name="progress_activity" :size="28" class="animate-spin" /></div>
        <template v-else-if="error">
          <p class="text-base font-medium">{{ error }}</p>
          <BaseButton variant="secondary" class="self-start" @click.stop="emit('retry')"><Icon name="refresh" :size="20" />{{ text.shell.retry }}</BaseButton>
        </template>
        <p v-else-if="state === 'off'" class="text-lg font-medium">{{ ST.off }}</p>
        <template v-else-if="state === 'closed'">
          <p class="text-lg font-medium">{{ ST.closed }}</p>
          <div class="h-2 rounded-full bg-current/20 overflow-hidden" role="progressbar" :aria-label="ST.progress" :aria-valuenow="Math.round(progress * 100)" aria-valuemin="0" aria-valuemax="100">
            <div class="h-full w-full origin-left rounded-full bg-current transition-transform spring" :style="{ transform: `scaleX(${entered ? progress : 0})` }"></div>
          </div>
          <p class="text-sm">{{ ST.need(need) }}</p>
        </template>
        <button v-else type="button" class="tap state-layer self-stretch @sm/stage:self-start h-14 px-10 rounded-full bg-on-primary-container text-primary-container flex items-center justify-center gap-2 text-base font-semibold cursor-pointer" @click.stop="emit('start')"><Icon name="play_arrow" :size="24" :fill="true" />{{ S.start }}</button>
      </div>

      <!-- 기간과 서버 고르기. 이 영역의 누름과 밀기는 쪽 넘김이 아니다 -->
      <div class="story-rise mt-4 flex flex-col gap-2 min-w-0" style="--i: 4" data-story-controls>
        <div class="flex items-center gap-2 min-w-0">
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
    </div>

    <!-- 고르기 판(무대 안 아래에서 올라온다) -->
    <Transition enter-from-class="opacity-0" leave-to-class="opacity-0" enter-active-class="transition-opacity effects" leave-active-class="transition-opacity effects">
      <div v-if="sheet" class="absolute inset-0 z-10 bg-black/40" data-story-controls @click.stop.self="closeSheet" @pointerdown.stop @pointermove.stop @pointerup.stop>
        <div class="absolute inset-x-0 bottom-0 h-[78%] flex flex-col gap-3 rounded-t-[2rem] bg-surface-container-high text-on-surface p-5 pb-6 sheet-rise" role="dialog" :aria-label="sheet === 'guild' ? S.cover.pickServer : S.cover.pickPeriod">
          <div class="flex items-center gap-2">
            <h3 class="flex-1 text-lg font-round font-semibold">{{ sheet === "guild" ? S.cover.pickServer : S.cover.pickPeriod }}</h3>
            <button type="button" :class="iconButton(40, 'plain')" :aria-label="S.close" @click.stop="closeSheet"><Icon name="close" /></button>
          </div>

          <template v-if="sheet === 'guild'">
            <label class="h-12 px-4 rounded-full bg-surface-container-highest flex items-center gap-2">
              <Icon name="search" :size="20" class="text-on-surface-variant" />
              <input v-model="query" type="search" class="flex-1 min-w-0 bg-transparent outline-none text-base" :placeholder="S.cover.search" />
            </label>
            <ul class="flex-1 min-h-0 overflow-y-auto touch-pan-y -mx-2" data-scroll>
              <li v-for="g in shownGuilds" :key="g.value ?? ''">
                <button type="button" class="tap state-layer w-full h-14 px-3 rounded-2xl flex items-center gap-3 text-left cursor-pointer" :class="guildFilter === g.value && 'bg-secondary-container text-on-secondary-container'" :aria-pressed="guildFilter === g.value" @click.stop="pickGuild(g.value)">
                  <img v-if="g.icon" :src="g.icon" alt="" class="size-9 rounded-[50%] object-cover shrink-0" />
                  <span v-else class="size-9 rounded-[50%] bg-surface-container-highest flex items-center justify-center shrink-0"><Icon :name="g.value ? 'dns' : 'apps'" :size="18" /></span>
                  <span class="flex-1 min-w-0 truncate text-base">{{ g.label }}</span>
                  <Icon v-if="guildFilter === g.value" name="check" :size="20" class="shrink-0" />
                </button>
              </li>
              <li v-if="!shownGuilds.length" class="px-3 py-6 text-sm text-on-surface-variant">{{ S.cover.noMatch }}</li>
            </ul>
          </template>

          <div v-else class="flex-1 min-h-0 overflow-y-auto touch-pan-y flex flex-col gap-4" data-scroll>
            <section v-for="group in periodGroups" :key="group.year" class="flex flex-col gap-2">
              <h4 v-if="kind !== 'year'" class="text-sm font-semibold text-on-surface-variant nums">{{ P.year(group.year) }}</h4>
              <div class="grid gap-1.5" :class="kind === 'month' ? 'grid-cols-4' : kind === 'quarter' ? 'grid-cols-4' : 'grid-cols-3'">
                <button v-for="one in group.items" :key="one.key" type="button" class="tap state-layer h-11 rounded-full text-sm font-medium nums cursor-pointer" :class="one.key === periodKey ? 'bg-primary text-on-primary' : 'bg-surface-container-highest'" @click.stop="pickPeriod(one.key)">{{ one.label }}</button>
              </div>
            </section>
          </div>
        </div>
      </div>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import BaseButton from "./BaseButton.vue";
import Icon from "./BaseIcon.vue";
import ShapedArt from "./ShapedArt.vue";
import { iconButton } from "../utils/icon-button.ts";
import { segmentShape } from "../utils/segment.ts";
import { heardText } from "../utils/stats-format.ts";
import { periodName } from "../composables/recap-data.ts";
import { useGuildsStore } from "../stores/guilds.ts";
import { RECAP_KINDS, recapKey, type RecapPeriod } from "../../../src/rules/local-clock.ts";
import type { ShapeName } from "../../../src/rules/recap-shapes.ts";
import { text } from "../text/index.ts";
const S = text.listeningRecap.story;
const H = text.listeningRecap.head;
const ST = text.listeningRecap.states;
const P = text.listeningRecap.periods;

/**
 * period: 고른 기간, wall: 벽에 깔 앨범아트(1위 곡 빼고), icon: 서버 아이콘이나 아바타, title: 누구의 리캡, state: 열림 상태,
 * heardMs, needMs: 들은 시간과 열리기까지 더 들어야 하는 시간, entered: 쪽이 들어와 움직임을 시작했다,
 * choices: 고를 수 있는 기간(최근 것부터), guildFilter, guildOptions: 내 리캡의 서버 고르기(null은 모든 서버)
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
}>();
/** start: 시작하기, retry: 다시 불러오기, kind, period, guild: 고른 것, picking: 고르기 판이 열렸다(true), 닫혔다(false) */
const emit = defineEmits<{ start: []; retry: []; kind: [kind: RecapPeriod["kind"]]; period: [key: string]; guild: [id: string | null]; picking: [open: boolean] }>();

const WALL_SHAPES: ShapeName[] = ["cookie9", "circle", "clover4", "puffy", "flower", "cookie12", "sunny"];
const guilds = useGuildsStore();

// 큰 글자: 월간은 "10월"(위에 2026년), 분기는 "4분기"(위에 2026년), 연간은 "2026"
const yearLine = computed(() => (props.period.kind === "year" ? "" : P.year(props.period.y)));
const bigLine = computed(() => (props.period.kind === "month" ? P.short.month(props.period.m) : props.period.kind === "quarter" ? P.short.quarter(props.period.q) : String(props.period.y)));
const progress = computed(() => props.heardMs / Math.max(1, props.heardMs + props.needMs));
const need = computed(() => heardText(props.needMs));

const kindClass = (active: boolean, i: number) => `tap state-layer shrink-0 h-10 px-3.5 flex items-center justify-center whitespace-nowrap text-sm font-medium cursor-pointer ${active ? "bg-on-primary-container text-primary-container" : "bg-current/12 text-current"} ${segmentShape(active, i, RECAP_KINDS.length, 40)}`;
const fieldClass = "tap state-layer min-w-0 h-10 px-4 rounded-full bg-current/12 flex items-center gap-2 text-sm font-semibold cursor-pointer";

// 고르기 판
const sheet = ref<"guild" | "period" | null>(null);
const query = ref("");
function openSheet(which: "guild" | "period") {
  sheet.value = which;
  query.value = "";
  emit("picking", true);
}
function closeSheet() {
  sheet.value = null;
  emit("picking", false);
}

// 서버: 모든 서버가 먼저, 찾는 글자가 든 이름만. 아이콘은 서버 목록에서
const iconOf = (id: string | null) => (id ? (guilds.guilds.find((g) => g.id === id)?.icon ?? null) : null);
const allGuilds = computed(() => [{ value: null as string | null, label: S.cover.allServers, icon: null as string | null }, ...props.guildOptions.map((g) => ({ value: g.value as string | null, label: g.label, icon: iconOf(g.value) }))]);
const shownGuilds = computed(() => {
  const q = query.value.trim().toLowerCase();
  return q ? allGuilds.value.filter((g) => g.label.toLowerCase().includes(q)) : allGuilds.value;
});
const picked = computed(() => allGuilds.value.find((g) => g.value === props.guildFilter) ?? allGuilds.value[0]!);
const pickedLabel = computed(() => picked.value.label);
const pickedIcon = computed(() => picked.value.icon);
function pickGuild(id: string | null) {
  emit("guild", id);
  closeSheet();
}

// 기간: 해마다 묶어 격자로(최근 해가 위)
const periodGroups = computed(() => {
  const groups = new Map<number, { key: string; label: string }[]>();
  for (const one of props.choices) {
    const label = one.kind === "month" ? P.short.month(one.m) : one.kind === "quarter" ? P.short.quarter(one.q) : String(one.y);
    const list = groups.get(one.y) ?? [];
    list.unshift({ key: recapKey(one), label });
    groups.set(one.y, list);
  }
  const years = [...groups.entries()].sort((a, b) => b[0] - a[0]).map(([year, items]) => ({ year, items }));
  return props.kind === "year" ? [{ year: 0, items: years.flatMap((y) => y.items) }] : years;
});
function pickPeriod(key: string) {
  emit("period", key);
  closeSheet();
}
</script>

<style scoped>
.sheet-rise {
  animation: sheet-rise 380ms var(--ease-spring);
}
@keyframes sheet-rise {
  from {
    transform: translateY(100%);
  }
}
@media (prefers-reduced-motion: reduce) {
  .sheet-rise {
    animation: none;
  }
}
</style>
