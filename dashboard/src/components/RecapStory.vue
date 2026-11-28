<!-- 리캡 이야기 모드: 화면을 덮는 무대에서 표지, 장 제목, 카드를 한 쪽씩 보여 준다(쪽 목록은 utils/recap-story).
     휴대폰은 화면 전체, 넓은 화면은 가운데 9:16 무대이고 무대 밖은 그 쪽 그림으로 만든 배경화면. 쪽마다 그 쪽 그림에서 화면 색을 뽑는다.
     쪽은 저절로 넘어가고(쪽 종류마다 길이), 누르고 있으면 멈추고, 멈춤 버튼으로 자동 넘김을 끄면 그 브라우저에 기억한다.
     왼쪽 1/3 을 누르면 이전, 나머지는 다음, 옆으로 밀기, ← → Space. 진행 막대의 장 칸을 누르면 그 장으로.
     색을 옮기는 동안 넘김을 끄는 전역 규칙에서 빠진다(data-shift-keep): 무대 안의 움직임은 transform, opacity로만 하고 색에는 넘김을 걸지 않는다 -->
<template>
  <Teleport to="body">
    <Transition name="fade" appear>
      <div ref="root" class="fixed inset-0 z-300 flex items-center justify-center outline-none" data-shift-keep role="dialog" aria-modal="true" :aria-label="title" tabindex="-1" @keydown="onKey">
        <AppWallpaper />
        <div class="absolute inset-0 bg-black/40" aria-hidden="true"></div>

        <section class="relative w-full h-full md:w-auto md:h-[min(100dvh-3rem,60rem)] md:aspect-[9/16] md:rounded-2xl overflow-hidden @container/stage select-none touch-pan-y" :data-paused="paused || undefined" @pointerdown="down" @pointerup="up" @pointercancel="cancel">
          <!-- 바탕: 쪽의 색 역할마다 한 장씩 깔고 투명도로 바꾼다(색 자체에 넘김을 걸지 않는다) -->
          <div v-for="t in TONES" :key="t" class="absolute inset-0 transition-opacity effects-slow" :class="[BG[t], page.tone === t ? 'opacity-100' : 'opacity-0']" aria-hidden="true"></div>

          <Transition leave-active-class="transition-opacity effects-fast" leave-to-class="opacity-0">
            <div :key="index" class="absolute inset-0 overflow-hidden" :class="FG[page.tone]" :data-in="entered || undefined">
              <svg viewBox="0 0 100 100" class="story-turn absolute -top-24 -right-28 size-96 opacity-10 pointer-events-none" :style="{ '--story-ms': `${page.ms ?? 20000}ms` }" aria-hidden="true"><path :d="decoPath" fill="currentColor" /></svg>

              <div class="relative h-full overflow-y-auto px-6 @sm/stage:px-8 pt-24 pb-24 flex flex-col justify-center">
                <RecapStoryCover v-if="page.kind === 'cover'" :art="arts[index] ?? null" :scope="scope" :title="title" :period-name="periodName" :pages="pages.length" @start="start" />
                <div v-else-if="page.kind === 'chapter'" class="flex flex-col gap-3">
                  <p class="story-rise text-lg font-semibold opacity-80" style="--i: 0">{{ S.chapter(page.no) }}</p>
                  <h2 class="story-rise text-6xl font-round font-semibold leading-tight text-balance" style="--i: 1">{{ C[page.title] ?? page.title }}</h2>
                </div>
                <RecapStoryTotal v-else-if="page.kind === 'total'" :card="page.card" :active="entered" :scope="scope" :period="shortName" :name="name" :before-name="before" :first-art="arts[index] ?? null" />
                <RecapStoryQuiz v-else-if="page.kind === 'quiz'" :options="page.options" :answer="page.answer" :question="scope === 'guild' ? S.quiz.guild(shortName, name) : S.quiz.me(shortName)" @next="go(1)" />
                <RecapStoryReveal v-else-if="page.kind === 'reveal'" :card="page.card" :period="shortName" />
                <div v-else-if="page.kind === 'card'" class="story-rise" style="--i: 0">
                  <RecapCardView :card="page.card" :scope="scope" :period-kind="period.kind" :before="before" :time-zone="timeZone" story />
                </div>
                <div v-else class="flex flex-col items-center text-center gap-6">
                  <span class="story-pop size-20 rounded-[50%] bg-current/15 flex items-center justify-center" style="--i: 0"><Icon name="check_circle" :size="40" /></span>
                  <h2 class="story-rise text-4xl font-round font-semibold" style="--i: 1">{{ S.end }}</h2>
                  <div class="story-rise flex flex-wrap justify-center gap-2" style="--i: 2">
                    <BaseButton variant="secondary" @click.stop="restart"><Icon name="replay" />{{ S.replay }}</BaseButton>
                    <BaseButton variant="secondary" @click.stop="emit('details')">{{ S.details }}<Icon name="chevron_right" /></BaseButton>
                    <BaseButton variant="primary" @click.stop="emit('close')">{{ S.close }}</BaseButton>
                  </div>
                </div>
              </div>
            </div>
          </Transition>

          <!-- 위: 장마다 나뉜 진행 막대와 조작. 표지에서는 막대를 비워 둔다 -->
          <header class="absolute top-0 inset-x-0 px-4 pt-3" :class="FG[page.tone]">
            <div class="flex gap-1">
              <button v-for="seg in segments" :key="seg.chapter" type="button" class="tap flex-1 h-1 rounded-xs bg-current/25 overflow-hidden cursor-pointer" :aria-label="S.jump(seg.name)" v-tooltip="seg.name" @click.stop="jump(seg.chapter)">
                <span class="block h-full w-full origin-left bg-current" :style="{ transform: `scaleX(${seg.fill})` }"></span>
              </button>
            </div>
            <div class="mt-2 flex items-center gap-1">
              <p class="flex-1 min-w-0 text-xs font-medium opacity-80 truncate">
                <template v-if="page.kind !== 'cover'">{{ title }} {{ periodName }}</template>
              </p>
              <button v-if="page.kind !== 'cover' && page.ms !== null" type="button" :class="iconButton(40, 'plain')" :aria-label="autoOff ? S.autoOn : S.autoOff" v-tooltip="autoOff ? S.autoOn : S.autoOff" @click.stop="toggleAuto"><Icon :name="autoOff ? 'play_arrow' : 'pause'" /></button>
              <button type="button" :class="iconButton(40, 'plain')" :aria-label="S.close" v-tooltip="S.close" @click.stop="emit('close')"><Icon name="close" /></button>
            </div>
          </header>

          <!-- 아래: 이전, 쪽 번호, 다음 -->
          <footer v-if="page.kind !== 'cover'" class="absolute bottom-0 inset-x-0 px-4 pb-4 flex items-center justify-between" :class="FG[page.tone]">
            <button type="button" :class="iconButton(40, 'plain')" :disabled="index <= 1" :aria-label="S.prev" v-tooltip="S.prev" @click.stop="go(-1)"><Icon name="chevron_left" /></button>
            <span class="text-xs font-medium opacity-70 nums" aria-live="polite">{{ S.page(index, pages.length - 1) }}</span>
            <button type="button" :class="iconButton(40, 'plain')" :disabled="index >= pages.length - 1" :aria-label="S.next" v-tooltip="S.next" @click.stop="go(1)"><Icon name="chevron_right" /></button>
          </footer>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import AppWallpaper from "./AppWallpaper.vue";
import BaseButton from "./BaseButton.vue";
import Icon from "./BaseIcon.vue";
import RecapCardView from "./RecapCardView.vue";
import RecapStoryCover from "./RecapStoryCover.vue";
import RecapStoryQuiz from "./RecapStoryQuiz.vue";
import RecapStoryReveal from "./RecapStoryReveal.vue";
import RecapStoryTotal from "./RecapStoryTotal.vue";
import { iconButton } from "../utils/icon-button.ts";
import { pageArts, storyPages, type StoryTone } from "../utils/recap-story.ts";
import { pathOf, radiiOf, type ShapeName } from "../utils/recap-shapes.ts";
import { readStored, writeStored } from "../utils/storage.ts";
import { useCloseLayer } from "../composables/close-layer.ts";
import { useStoryClock } from "../composables/story-clock.ts";
import { NO_ART, releasePageArt, setPageArt } from "../theme/theme.ts";
import type { RecapChapter } from "../../../src/rules/listening-recap.ts";
import type { RecapPeriod } from "../../../src/rules/local-clock.ts";
import { text } from "../text/index.ts";
const S = text.listeningRecap.story;
const C = text.listeningRecap.chapters;
const P = text.listeningRecap.periods;

/**
 * chapters: 리캡의 장(받은 차례대로), scope: 서버 리캡이나 내 리캡, period: 리캡 기간, before: 비교한 지난 기간의 이름,
 * timeZone: 리캡을 계산한 시간대, cover: 표지 그림(서버 아이콘, 아바타), name: 서버 이름(내 리캡은 빈 문자열)
 */
const props = defineProps<{ chapters: RecapChapter[]; scope: "guild" | "me"; period: RecapPeriod; before: string; timeZone: string; cover: string | null; name: string }>();
/** close: 닫기, details: 같은 기간의 통계로 */
const emit = defineEmits<{ close: []; details: [] }>();

const TONES: StoryTone[] = ["primary", "secondary", "tertiary"];
const BG: Record<StoryTone, string> = { primary: "bg-primary-container", secondary: "bg-secondary-container", tertiary: "bg-tertiary-container" };
const FG: Record<StoryTone, string> = { primary: "text-on-primary-container", secondary: "text-on-secondary-container", tertiary: "text-on-tertiary-container" };
const DECO: ShapeName[] = ["flower", "cookie9", "clover4", "softBurst", "sunny", "puffy"];

const periodName = computed(() => (props.period.kind === "month" ? P.month(props.period.y, props.period.m) : props.period.kind === "quarter" ? P.quarter(props.period.y, props.period.q) : P.year(props.period.y)));
const shortName = computed(() => (props.period.kind === "month" ? P.short.month(props.period.m) : props.period.kind === "quarter" ? P.short.quarter(props.period.q) : P.short.year(props.period.y)));
const title = computed(() => (props.scope === "me" ? S.cover.me : S.cover.guild(props.name)));

// 보기 차례는 기간마다 같게(다시 열어도 답의 자리가 같다)
const seed = computed(() => props.period.y * 100 + (props.period.kind === "month" ? props.period.m : props.period.kind === "quarter" ? props.period.q : 0));
const pages = computed(() => storyPages(props.chapters, props.cover, seed.value));
const arts = computed(() => pageArts(pages.value));
const index = ref(0);
const page = computed(() => pages.value[index.value] ?? pages.value[0]!);
const decoPath = computed(() => pathOf(radiiOf(DECO[index.value % DECO.length] as ShapeName)));

// 쪽 안 요소는 쪽이 붙은 다음 프레임에 들어오기 시작한다(처음 상태가 한 번 그려져야 CSS 넘김이 돈다)
const entered = ref(false);
watch(
  index,
  () => {
    entered.value = false;
    requestAnimationFrame(() => requestAnimationFrame(() => (entered.value = true)));
  },
  { immediate: true },
);

// 자동 넘김: 쪽 길이가 있고, 멈추지 않았고, 누르고 있지 않을 때
const AUTO_KEY = "recap:story-auto";
const autoOff = ref(readStored(AUTO_KEY) === "off");
const holding = ref(false);
const paused = computed(() => autoOff.value || holding.value || page.value.ms === null);
const duration = computed(() => page.value.ms);
const { progress } = useStoryClock(duration, paused, index, () => go(1));

function toggleAuto() {
  autoOff.value = !autoOff.value;
  writeStored(AUTO_KEY, autoOff.value ? "off" : "on");
}

const go = (step: number) => (index.value = Math.min(Math.max(0, index.value + step), pages.value.length - 1));
const start = () => go(1);
const restart = () => (index.value = 1);
function jump(chapter: number) {
  const at = pages.value.findIndex((p) => p.chapter === chapter);
  if (at >= 0) index.value = at;
}

// 진행 막대: 장마다 한 칸. 지난 장은 가득, 지금 장은 그 장에서의 쪽 위치와 머문 시간만큼, 다음 장은 비움
const segments = computed(() => {
  const order = [...new Set(pages.value.map((p) => p.chapter).filter((c): c is number => c !== null))];
  const now = page.value.chapter;
  const nowAt = now === null ? (index.value === 0 ? -1 : order.length) : order.indexOf(now);
  return order.map((chapter, at) => {
    const mine = pages.value.map((p, i) => ({ p, i })).filter(({ p }) => p.chapter === chapter);
    const kind = props.chapters[chapter]?.kind ?? "intro";
    const name = C[kind] ?? kind;
    if (at < nowAt) return { chapter, name, fill: 1 };
    if (at > nowAt) return { chapter, name, fill: 0 };
    const pos = mine.findIndex(({ i }) => i === index.value);
    return { chapter, name, fill: (pos + (page.value.ms ? progress.value : 0)) / Math.max(1, mine.length) };
  });
});

// 누르고 있으면 멈춤(200ms), 짧게 누르면 왼쪽 1/3은 이전, 나머지는 다음. 손가락으로 40px 넘게 밀면 넘김
const HOLD_MS = 200;
const SWIPE_PX = 40;
let press: { x: number; mouse: boolean } | null = null;
let holdTimer: ReturnType<typeof setTimeout> | undefined;
function down(e: PointerEvent) {
  if ((e.target as HTMLElement).closest("button, a")) return;
  press = { x: e.clientX, mouse: e.pointerType === "mouse" };
  holdTimer = setTimeout(() => (holding.value = true), HOLD_MS);
}
function up(e: PointerEvent) {
  clearTimeout(holdTimer);
  const was = press;
  press = null;
  if (holding.value) {
    holding.value = false;
    return;
  }
  if (!was || window.getSelection()?.toString()) return;
  const dx = e.clientX - was.x;
  if (!was.mouse && Math.abs(dx) > SWIPE_PX) return go(dx < 0 ? 1 : -1);
  if (page.value.kind === "cover") return start();
  const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
  go(e.clientX - box.left < box.width / 3 ? -1 : 1);
}
function cancel() {
  clearTimeout(holdTimer);
  press = null;
  holding.value = false;
}

function onKey(e: KeyboardEvent) {
  if ((e.target as HTMLElement).closest("button") && (e.key === " " || e.key === "Enter")) return;
  if (e.key === "ArrowRight" || e.key === " ") go(1);
  else if (e.key === "ArrowLeft") go(-1);
  else return;
  e.preventDefault();
}

// 화면 색: 쪽마다 그 쪽 그림에서(없으면 운영자 색). 닫으면 부른 화면의 색으로 돌려준다
const artOwner = Symbol("recap-story");
watch(
  () => arts.value[index.value],
  (art) => setPageArt(artOwner, art ?? NO_ART),
  { immediate: true },
);
onUnmounted(() => releasePageArt(artOwner));

// 닫기는 Esc, 기기의 뒤로 모두 맨 위 판 하나만(composables/close-layer)
useCloseLayer(ref(true), () => emit("close"));
// 처음 초점은 무대 전체에: 버튼에 있으면 Space가 그 버튼을 누른다
const root = ref<HTMLElement | null>(null);
onMounted(() => void nextTick(() => root.value?.focus()));
</script>
