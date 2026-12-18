<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 리캡 이야기의 요약 페이지: 간직할 카드 묶음. 티저 동안은 머리 문장만 스테이지 가운데에 있고, 이어 뷰파인더가 머리 문장 위(스테이지 가운데)에서 초점을 찾아 맞추면
     조리개 날개가 스테이지를 덮었다가(셔터), 다시 열릴 때 플래시와 함께 카드 묶음(SummaryDeck: 결산, 1위 셋, 정체성)이 있다.
     카드 아래 줄에 부모가 넣는 공유 버튼(share 슬롯, 카드가 보인 뒤 ready)과
     마지막 페이지면(last) 다음 할 일(같은 기간의 통계, 다시 보기) -->
<template>
  <!-- 옆 조작이 있는 화면에는 위 막대 아래 머리줄이 없어 위 여백이 좁다. 카드 묶음의 넘침(--bleed)은 이 좌우 여백과 같다 -->
  <div ref="rootEl" class="absolute inset-0 flex flex-col gap-3 px-4 pb-4 @sm/stage:px-6" :class="wide ? 'pt-12' : 'pt-20 [@media(max-height:44rem)]:pt-16'">
    <h2 class="summary-tease pointer-events-none absolute inset-x-6 top-1/2 -translate-y-1/2 text-center text-2xl font-round font-semibold leading-tight" :class="{ gone: closed }" data-tease><StoryWords :text="S.summary(period)" /></h2>
    <SummaryDeck ref="deckEl" v-model:active="front" class="summary-deck flex-1 [--bleed:1rem] @sm/stage:[--bleed:1.5rem]" :class="{ shown: opened }" :count="cards.length" @size="cardSize = $event">
      <template #card="{ index }">
        <SummaryCardView v-if="cards[index]" :card="cards[index]" :seed="seeds[index] ?? 0" :recap="recap" :scope="scope" :name="name" :recap-period="recapPeriod" :ongoing="ongoing" :scheme="scheme" :card-style="cardStyle" :brand="brand" :brand-art="brandArt" :habit="habit" :play="opened" />
      </template>
    </SummaryDeck>
    <div class="story-rise flex flex-col gap-2" style="--i: 21" data-story-controls>
      <!-- 공유 버튼이 나타나도 줄 높이가 바뀌지 않게 버튼 높이(48px)를 잡아 둔다 -->
      <div class="relative min-h-12 flex flex-wrap items-center justify-center gap-2">
        <BaseButton v-if="last" variant="text" size="sm" @click.stop="emit('details')"><Icon name="bar_chart" :size="18" />{{ S.details }}</BaseButton>
        <slot name="share" :ready="opened" />
        <BaseButton v-if="last" variant="text" size="sm" @click.stop="emit('replay')"><Icon name="replay" :size="18" />{{ S.replay }}</BaseButton>
      </div>
    </div>
    <!-- 조리개 날개 여섯 장: 스테이지 전체를 덮는다. 저마다 제 방향으로만 미끄러져 들어오고 나간다(돌지 않는다) -->
    <div ref="irisEl" class="iris pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true"><i v-for="k in 6" :key="k"></i></div>
    <!-- 뷰파인더: 카드 한 장 크기의 네 모서리와 가운데 초점 틀을 스테이지 가운데(머리 문장 위)에 둔다. 초점이 맞으면 색이 바뀐다 -->
    <div class="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2" :style="{ width: `${cardSize.w}px`, height: `${cardSize.h}px` }" aria-hidden="true">
      <div ref="finderEl" class="finder absolute -inset-2" :class="{ locked }"><i v-for="c in CORNERS" :key="c" :class="c"></i></div>
      <div ref="reticleEl" class="reticle absolute left-1/2 top-1/2" :class="{ locked }"></div>
    </div>
    <div ref="flashEl" class="flash pointer-events-none absolute inset-0" aria-hidden="true"></div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from "vue";
import BaseButton from "./BaseButton.vue";
import Icon from "./BaseIcon.vue";
import StoryWords from "./StoryWords.vue";
import SummaryCardView from "./summary/SummaryCardView.vue";
import { useSummarySeeds } from "../utils/summary-seeds.ts";
import type { CardStyle } from "../../../src/rules/recap-look.ts";
import type { Recap } from "../../../src/rules/listening-recap.ts";
import type { RecapPeriod } from "../../../src/rules/local-clock.ts";
import type { StoryScheme } from "../../../src/rules/palette.ts";
import { text } from "../text/index.ts";
import { stageAfter } from "./stage/stage-time.ts";
import SummaryDeck from "./summary/SummaryDeck.vue";
import { summaryCards } from "../utils/summary-cards.ts";
import type { RecapExtras } from "../../../src/rules/recap-extras.ts";
const S = text.listeningRecap.story;

/**
 * recap: 리캡, scope, name: 서버 리캡인지와 서버 이름, period: 짧은 기간 이름(머리 문장), recapPeriod: 기간, ongoing: 아직 끝나지 않은 기간,
 * scheme: 리캡의 색 체계 변형, brand: 카드의 서명(봇 이름), brandArt: 서명 옆 봇 아바타, last: 마지막 페이지(끝을 겸한다),
 * wide: 옆 조작(창이나 아이콘 줄)이 있는 화면(위 막대 아래 머리줄이 없다),
 * shot: 티저가 끝나 카드를 찍을 때(참이 되면 한 번 찍는다), still: 동작 줄이기(찍는 움직임 없이 카드가 바로 보인다),
 * extras: 리캡에 덧붙인 집계(1위 장르의 대표 곡, 음악 나이, 들은 곡 수), face: 정체성 카드의 프로필(내 아바타나 서버 아이콘), faceKey: 그 주인의 ID(프로필이 없을 때 색을 정한다), habit: 듣는 습관 장면의 띠 문구와 이름(없으면 null),
 * cardStyle: 카드 배경(지금 테마의 색. 공유 메뉴에서 고른 배경은 페이지에 따르지 않는다)
 */
const props = defineProps<{ recap: Recap; scope: "guild" | "me"; name: string | null; period: string; recapPeriod: RecapPeriod; ongoing: boolean; scheme: StoryScheme; brand: string | null; brandArt: string | null; last: boolean; wide: boolean; shot: boolean; still: boolean; extras: RecapExtras | null; face: string | null; faceKey: string; habit: { label: string; name: string } | null; cardStyle: CardStyle }>();
/** details: 같은 기간의 통계로 가기, replay: 다시 보기, focus: 초점이 맞은 순간, shutter: 조리개가 닫힌 순간(소리, 진동은 스테이지가 낸다) */
const emit = defineEmits<{ details: []; replay: []; focus: []; shutter: [] }>();

const cards = computed(() => summaryCards(props.recap, props.extras, props.scope === "guild", props.face));
/** 카드마다의 기준 색. 공유 메뉴도 이것을 쓴다(따로 뽑으면 메뉴를 열 때마다 운영자 색에서 다시 시작한다) */
const seeds = useSummarySeeds(
  () => cards.value,
  () => props.recap,
  () => props.faceKey,
);
/** 카드 한 장의 크기(px). 뷰파인더가 같은 크기로 초점을 잡는다 */
const cardSize = ref({ w: 0, h: 0 });
// 찍기(ms): 초점 찾기(FOCUS_MS, LOCK 비율 지점에서 맞음), 날개가 닫히기(CLOSE_MS), 닫힌 채 머묾(HOLD_MS), 열리기(OPEN_MS).
// 플래시는 열리는 순간 FLASH_HOLD_MS 동안 0.85로 머물다 FLASH_FADE_MS 동안 걷힌다. 카드는 닫혀 있는 동안 자리에 놓인다
const CORNERS = ["tl", "tr", "bl", "br"] as const;
const FOCUS_MS = 760;
const LOCK = 0.76;
const CLOSE_MS = 110;
const HOLD_MS = 80;
const OPEN_MS = 340;
const FLASH_HOLD_MS = 65;
const FLASH_FADE_MS = 150;
const rootEl = ref<HTMLElement | null>(null);
const deckEl = ref<{ $el: HTMLElement } | null>(null);
const finderEl = ref<HTMLElement | null>(null);
const reticleEl = ref<HTMLElement | null>(null);
const irisEl = ref<HTMLElement | null>(null);
const flashEl = ref<HTMLElement | null>(null);
const opened = ref(false);
/** 앞에 놓인 카드(차례). 공유 메뉴가 이 카드에서 열린다 */
const front = ref(0);
const locked = ref(false);
const closed = ref(false);
let timers: number[] = [];
let rushed = false;
const later = (ms: number, f: () => void) => timers.push(stageAfter(ms, f));
function clearTimers() {
  timers.forEach((id) => clearTimeout(id));
  timers = [];
}
function press() {
  const iris = irisEl.value;
  clearTimers();
  if (rushed) return;
  if (props.still || !iris || matchMedia("(prefers-reduced-motion: reduce)").matches) {
    closed.value = true;
    opened.value = true;
    emit("shutter");
    return;
  }
  opened.value = false;
  locked.value = false;
  closed.value = false;
  const { width: w, height: h } = iris.getBoundingClientRect();
  const total = FOCUS_MS + CLOSE_MS + HOLD_MS + OPEN_MS;
  const at = (ms: number) => ms / total;
  // 날개 하나는 가운데에서 R만큼 떨어진 곳에 안쪽 변을 둔 큰 판이다. 안쪽 변이 가운데를 조금 넘으면 여섯 장이 빈틈없이 닫힌다
  const R = Math.hypot(w, h) / 2 + 8;
  const back = R * 0.55;
  const blades = [...iris.children] as HTMLElement[];
  blades.forEach((el, i) => {
    Object.assign(el.style, { width: `${2 * R}px`, height: `${back + R * 1.2}px`, left: `${w / 2}px`, top: `${h / 2 - back}px`, transformOrigin: `0 ${back}px` });
    const turn = `rotate(${i * 60 + 15}deg)`;
    el.animate(
      [
        { transform: `${turn} translateX(${R}px)`, offset: 0 },
        { transform: `${turn} translateX(${R}px)`, offset: at(FOCUS_MS), easing: "cubic-bezier(0.55, 0, 0.9, 0.45)" },
        { transform: `${turn} translateX(${-R * 0.06}px)`, offset: at(FOCUS_MS + CLOSE_MS) },
        { transform: `${turn} translateX(${-R * 0.06}px)`, offset: at(FOCUS_MS + CLOSE_MS + HOLD_MS), easing: "cubic-bezier(0.1, 0.75, 0.2, 1)" },
        { transform: `${turn} translateX(${R}px)`, offset: 1 },
      ],
      { duration: total, fill: "both" },
    );
  });
  iris.style.visibility = "visible";
  later(total, () => (iris.style.visibility = ""));
  // 초점 찾기: 넓게 잡았다가 지나치고 되돌아와 맞는다. 닫히는 동안 걷힌다
  const hunt = FOCUS_MS + CLOSE_MS;
  const f = (ms: number) => ms / hunt;
  finderEl.value?.animate(
    [
      { opacity: 0, transform: "scale(1.16)" },
      { opacity: 1, transform: "scale(1.05)", offset: f(FOCUS_MS * 0.2) },
      { opacity: 1, transform: "scale(0.955)", offset: f(FOCUS_MS * 0.42) },
      { opacity: 1, transform: "scale(1.03)", offset: f(FOCUS_MS * 0.62) },
      { opacity: 1, transform: "none", offset: f(FOCUS_MS * LOCK) },
      { opacity: 1, transform: "none", offset: f(FOCUS_MS) },
      { opacity: 0, transform: "scale(0.97)" },
    ],
    { duration: hunt, easing: "ease-out", fill: "both" },
  );
  reticleEl.value?.animate(
    [
      { opacity: 0, transform: "translate(-50%, -50%) scale(1.6)" },
      { opacity: 1, transform: "translate(-50%, -50%) scale(1.15)", offset: f(FOCUS_MS * 0.3) },
      { opacity: 1, transform: "translate(-50%, -50%) scale(1)", offset: f(FOCUS_MS * LOCK) },
      { opacity: 1, transform: "translate(-50%, -50%) scale(0.86)", offset: f(FOCUS_MS * (LOCK + 0.08)) },
      { opacity: 1, transform: "translate(-50%, -50%) scale(1)", offset: f(FOCUS_MS) },
      { opacity: 0, transform: "translate(-50%, -50%) scale(1)" },
    ],
    { duration: hunt, easing: "ease-out", fill: "both" },
  );
  later(FOCUS_MS * LOCK, () => {
    locked.value = true;
    emit("focus");
  });
  later(FOCUS_MS, () => (closed.value = true));
  later(FOCUS_MS + CLOSE_MS, () => {
    opened.value = true;
    emit("shutter");
  });
  const open = FOCUS_MS + CLOSE_MS + HOLD_MS;
  flashEl.value?.animate([{ opacity: 0.85 }, { opacity: 0.85, offset: FLASH_HOLD_MS / (FLASH_HOLD_MS + FLASH_FADE_MS) }, { opacity: 0 }], { duration: FLASH_HOLD_MS + FLASH_FADE_MS, delay: open });
  deckEl.value?.$el.animate([{ transform: "scale(1.05)" }, { transform: "none" }], { duration: OPEN_MS + 120, delay: open, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)", fill: "backwards" });
}
/** 찍는 중이거나 찍기 전이면 남은 움직임 없이 카드가 놓인 모습으로 간다. 그 뒤의 찍기(shot)는 하지 않는다 */
function finish() {
  rushed = true;
  clearTimers();
  const parts = [...(irisEl.value?.children ?? []), finderEl.value, reticleEl.value, flashEl.value, deckEl.value?.$el];
  for (const el of parts) el?.getAnimations().forEach((a) => a.cancel());
  if (irisEl.value) irisEl.value.style.visibility = "";
  locked.value = true;
  closed.value = true;
  opened.value = true;
}
defineExpose({ finish, front, seeds });
watch(
  () => props.shot,
  (on) => {
    if (on) press();
  },
  { flush: "post" },
);
onBeforeUnmount(clearTimers);
</script>

<style scoped>
/* 머리 문장은 조리개가 닫힐 때까지 가운데에 있다. 카드는 조리개가 닫힌 동안 놓인다 */
.summary-tease.gone {
  opacity: 0;
  transition: opacity 90ms linear;
}
.summary-deck {
  visibility: hidden;
}
.summary-deck.shown {
  visibility: visible;
}
.finder,
.reticle {
  opacity: 0;
  color: color-mix(in srgb, var(--md-on-primary-container) 70%, transparent);
  transition: color 120ms;
}
.finder.locked,
.reticle.locked {
  color: var(--md-primary);
}
/* 가운데 초점 틀(px) */
.reticle {
  width: 64px;
  height: 46px;
  border: 2px solid currentColor;
  border-radius: 10px;
  transform: translate(-50%, -50%);
}
.iris {
  visibility: hidden;
}
/* 날개: 어두운 판, 안쪽 변의 밝은 줄과 그림자가 겹친 날개를 가른다 */
.iris i {
  position: absolute;
  background: #18181b;
  border-left: 2px solid rgb(255 255 255 / 0.2);
  box-shadow: -8px 0 16px rgb(0 0 0 / 0.4);
}
.flash {
  opacity: 0;
  background: #fff;
}
/* 모서리 하나는 L자(길이는 카드 너비의 10%, 두께 3px) */
.finder i {
  position: absolute;
  width: 10%;
  aspect-ratio: 1;
  border: 0 solid currentColor;
}
.finder .tl {
  top: 0;
  left: 0;
  border-top-width: 3px;
  border-left-width: 3px;
  border-top-left-radius: 14px;
}
.finder .tr {
  top: 0;
  right: 0;
  border-top-width: 3px;
  border-right-width: 3px;
  border-top-right-radius: 14px;
}
.finder .bl {
  bottom: 0;
  left: 0;
  border-bottom-width: 3px;
  border-left-width: 3px;
  border-bottom-left-radius: 14px;
}
.finder .br {
  bottom: 0;
  right: 0;
  border-bottom-width: 3px;
  border-right-width: 3px;
  border-bottom-right-radius: 14px;
}
</style>
