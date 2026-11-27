<!-- 리캡 이야기 모드: 화면을 덮고 장 제목 쪽과 카드를 한 쪽씩 넘긴다. 위에 장마다 나뉜 진행 막대, 오른쪽 절반을 누르거나 → 키, 왼쪽으로 밀면 다음.
     저절로 넘기지 않는다(읽는 속도는 사람마다 다르다). 배경은 1위 곡 그림을 흐리게 깐다 -->
<template>
  <Teleport to="body">
    <Transition name="fade" appear>
      <div class="fixed inset-0 z-300 flex flex-col bg-surface text-on-surface" role="dialog" aria-modal="true" :aria-label="title" @keydown.right.prevent="go(1)" @keydown.left.prevent="go(-1)" @keydown.esc.prevent="emit('close')">
        <!-- 1위 곡 앨범아트를 흐리게 깔고 반투명 바탕을 얹는다 -->
        <div class="absolute inset-0 overflow-hidden" aria-hidden="true">
          <img v-if="art" :src="art" alt="" class="size-full object-cover scale-125 blur-3xl opacity-80" />
          <div class="absolute inset-0 bg-linear-to-b from-surface/50 via-surface/70 to-surface/90"></div>
        </div>

        <div class="relative flex flex-col flex-1 min-h-0 w-full max-w-xl mx-auto px-4 pt-3 pb-6 @container/story">
          <!-- 진행 막대: 장마다 한 칸, 현재 장은 그 장 안에서 채운 만큼 -->
          <div class="flex gap-1" aria-hidden="true">
            <span v-for="(seg, i) in segments" :key="i" class="h-1 flex-1 rounded-xs bg-on-surface/20 overflow-hidden">
              <span class="block h-full bg-on-surface" :style="{ width: `${seg * 100}%` }"></span>
            </span>
          </div>
          <div class="mt-3 flex items-center gap-2">
            <p class="flex-1 min-w-0 text-xs text-on-surface-variant truncate">{{ title }}</p>
            <span class="text-xs text-on-surface-variant nums" aria-live="polite">{{ S.page(index + 1, pages.length) }}</span>
            <button ref="closeButton" type="button" :class="iconButton(40, 'standard')" :aria-label="S.close" v-tooltip="S.close" @click="emit('close')"><Icon name="close" /></button>
          </div>

          <!-- 한 쪽. 오른쪽 절반을 누르면 다음, 왼쪽 절반은 이전 -->
          <div class="relative flex-1 min-h-0 mt-4" @click="tap" @pointerdown="swipeStart" @pointerup="swipeEnd">
            <Transition name="fade" mode="out-in">
              <div :key="index" class="absolute inset-0 overflow-y-auto flex flex-col justify-center">
                <div v-if="page?.chapter" class="flex flex-col gap-3">
                  <p class="text-sm font-semibold text-primary">{{ S.chapter(page.chapterNo) }}</p>
                  <h2 class="text-5xl font-round font-semibold">{{ C[page.chapter] ?? page.chapter }}</h2>
                </div>
                <RecapCardView v-else-if="page?.card" :card="page.card" :scope="scope" :period-kind="periodKind" :before="before" :time-zone="timeZone" story />
                <div v-if="index === pages.length - 1" class="mt-8 flex items-center gap-2 text-sm text-on-surface-variant"><Icon name="check_circle" :size="18" />{{ S.end }}</div>
              </div>
            </Transition>
          </div>

          <div class="mt-4 flex items-center justify-between gap-3">
            <BaseButton variant="ghost" :disabled="index === 0" @click="go(-1)"><Icon name="chevron_left" />{{ S.prev }}</BaseButton>
            <BaseButton v-if="index < pages.length - 1" variant="primary" @click="go(1)">{{ S.next }}<Icon name="chevron_right" /></BaseButton>
            <BaseButton v-else variant="primary" @click="emit('close')">{{ S.close }}</BaseButton>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from "vue";
import BaseButton from "./BaseButton.vue";
import Icon from "./BaseIcon.vue";
import RecapCardView from "./RecapCardView.vue";
import { iconButton } from "../utils/icon-button.ts";
import { useCloseLayer } from "../composables/close-layer.ts";
import type { RecapCard, RecapChapter } from "../../../src/rules/listening-recap.ts";
import type { RecapPeriod } from "../../../src/rules/local-clock.ts";
import { text } from "../text/index.ts";
const S = text.listeningRecap.story;
const C = text.listeningRecap.chapters;

/** chapters: 리캡의 장(받은 순서대로), periodKind: 리캡 기간의 종류, before: 비교한 지난 기간의 이름, title: 맨 위의 이름(기간), art: 배경 이미지 */
const props = defineProps<{ chapters: RecapChapter[]; scope: "guild" | "me"; periodKind: RecapPeriod["kind"]; before: string; timeZone: string; title: string; art: string | null }>();
const emit = defineEmits<{ close: [] }>();

/** 한 쪽: 장 제목 쪽이거나 카드 하나. at: 몇 번째 장(0부터), chapterNo: 보여 줄 장 번호 */
type Page = { at: number; chapter?: RecapChapter["kind"]; chapterNo: number; card?: RecapCard };
// 여는 장과 요약은 제목 쪽 없이 바로 카드로 시작한다. 장 번호는 제목이 있는 장만 센다(보드의 장 구역과 같은 번호)
const pages = computed<Page[]>(() => {
  let no = 0;
  return props.chapters.flatMap((c, at) => {
    const titled = c.kind !== "intro" && c.kind !== "outro";
    if (titled) no += 1;
    return [...(titled ? [{ at, chapter: c.kind, chapterNo: no }] : []), ...c.cards.map((card) => ({ at, card, chapterNo: no }))];
  });
});
const index = ref(0);
const page = computed(() => pages.value[index.value]);

// 진행 막대: 지난 장은 가득, 현재 장은 그 장의 몇 번째 쪽인지, 다음 장은 비움
const segments = computed(() =>
  props.chapters.map((_, at) => {
    const mine = pages.value.map((p, i) => ({ p, i })).filter(({ p }) => p.at === at);
    const now = page.value?.at ?? 0;
    if (at < now) return 1;
    if (at > now) return 0;
    return (mine.findIndex(({ i }) => i === index.value) + 1) / Math.max(1, mine.length);
  }),
);

const go = (step: number) => (index.value = Math.min(Math.max(0, index.value + step), pages.value.length - 1));

// 오른쪽 절반을 누르면 다음, 왼쪽 절반은 이전(텍스트를 선택했거나 버튼을 누른 경우는 빼고)
function tap(e: MouseEvent) {
  if ((e.target as HTMLElement).closest("button, a") || window.getSelection()?.toString()) return;
  const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
  go(e.clientX - box.left > box.width / 2 ? 1 : -1);
}

// 손가락으로 옆으로 밀면 넘긴다(40px 넘게)
let swipeX: number | null = null;
const swipeStart = (e: PointerEvent) => (swipeX = e.pointerType === "mouse" ? null : e.clientX);
function swipeEnd(e: PointerEvent) {
  if (swipeX === null) return;
  const dx = e.clientX - swipeX;
  swipeX = null;
  if (Math.abs(dx) > 40) go(dx < 0 ? 1 : -1);
}

// Esc와 기기의 뒤로 가기는 맨 위 레이어 하나만 닫는다(composables/close-layer)
useCloseLayer(ref(true), () => emit("close"));
const closeButton = ref<HTMLButtonElement | null>(null);
onMounted(() => void nextTick(() => closeButton.value?.focus()));
</script>
