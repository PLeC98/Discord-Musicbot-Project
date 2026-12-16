<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 리캡 이야기의 요약 페이지: 간직할 카드 묶음. 티저 동안은 머리 문장만 스테이지 가운데에 있고, 이어 뷰파인더가 머리 문장 위(스테이지 가운데)에서 초점을 찾아 맞추면
     조리개 날개가 스테이지를 덮었다가(셔터), 다시 열릴 때 플래시와 함께 카드 묶음(SummaryDeck: 결산, 1위 셋, 정체성)이 있다.
     결산 카드는 공유하는 이미지와 같은 짜임이라(봇이 같은 배치로 그린다) 이미지로 바꿔 끼우지 않는다. 카드 아래 한 줄에서 배경을 고르고
     저장, 복사, 다른 앱으로 보낸다(나가는 이미지는 봇이 그린 결산 카드 한 장). 마지막 페이지면(last) 그 아래에 다음 할 일(같은 기간의 통계, 다시 보기) -->
<template>
  <!-- 옆 조작이 있는 화면에는 위 막대 아래 머리줄이 없어 위 여백이 좁다 -->
  <div ref="rootEl" class="absolute inset-0 flex flex-col gap-3 px-4 pb-4 @sm/stage:px-6" :class="wide ? 'pt-12' : 'pt-20 [@media(max-height:44rem)]:pt-16'">
    <h2 class="summary-tease pointer-events-none absolute inset-x-6 top-1/2 -translate-y-1/2 text-center text-2xl font-round font-semibold leading-tight" :class="{ gone: closed }" data-tease><StoryWords :text="S.summary(period)" /></h2>
    <SummaryDeck ref="deckEl" class="summary-deck flex-1" :class="{ shown: opened }" :count="cards.length" @size="cardSize = $event">
      <template #card="{ index }">
        <RecapCardFace v-if="cards[index]?.kind === 'recap'" class="w-full shadow-xl" :recap="recap" :scope="scope" :name="name" :period="recapPeriod" :ongoing="ongoing" :style="cardStyle" :scheme="scheme" :brand="brand" :brand-art="brandArt" :play="opened" />
        <SummaryTops v-else-if="cards[index]?.kind === 'tops' && tops" class="w-full shadow-xl" :items="tops.items" :period-kind="recapPeriod.kind" :paint="paintOf(tops.seed)" :title="cardTitle" :when="cardWhen" :ongoing="ongoing" :brand="brand" :brand-art="brandArt" :play="opened" />
        <SummaryIdentity v-else-if="cards[index]?.kind === 'identity' && identity" class="w-full shadow-xl" :face="identity.face" :guild="scope === 'guild'" :stats="identity.stats" :habit="habit" :personality="personality" :paint="paintOf(identity.face ?? seedArt)" :title="cardTitle" :when="cardWhen" :ongoing="ongoing" :brand="brand" :brand-art="brandArt" :play="opened" />
      </template>
    </SummaryDeck>
    <div class="story-rise flex flex-col gap-2" style="--i: 21" data-story-controls>
      <!-- 옆 조작(창이나 아이콘 줄)이 있는 화면에서는 그 공유 버튼(공유 창)이 같은 일을 하므로 카드를 키우려고 이 공유 줄을 빼 둔다 -->
      <div v-if="!wide" class="flex items-center gap-2">
        <div class="flex items-center gap-1" role="radiogroup" :aria-label="T.style">
          <button v-for="one in CARD_STYLES" :key="one" type="button" role="radio" :aria-checked="share.style.value === one" :aria-label="T.styles[one]" :title="T.styles[one]" class="tap size-10 rounded-full flex items-center justify-center cursor-pointer" @click.stop="share.pick(one)">
            <span class="size-7 rounded-full ring-offset-2 ring-offset-primary-container transition-shadow" :class="share.style.value === one ? 'ring-2 ring-on-primary-container' : 'ring-1 ring-on-primary-container/30'" :style="{ background: swatch(one) }"></span>
          </button>
        </div>
        <div class="ml-auto flex items-center gap-1">
          <BaseButton variant="primary" size="sm" :disabled="!share.ready.value" @click.stop="share.save()"><Icon name="download" :size="18" />{{ T.save }}</BaseButton>
          <BaseButton variant="secondary" size="sm" :disabled="!share.ready.value" :aria-label="T.copy" :title="T.copy" @click.stop="share.copy()"><Icon name="content_copy" :size="18" /></BaseButton>
          <BaseButton v-if="share.canShareFiles" variant="secondary" size="sm" :disabled="!share.ready.value" :aria-label="T.other" :title="T.other" @click.stop="share.shareOut()"><Icon name="ios_share" :size="18" /></BaseButton>
        </div>
      </div>
      <div v-if="last" class="flex flex-wrap justify-center gap-1">
        <BaseButton variant="text" size="sm" @click.stop="emit('details')"><Icon name="bar_chart" :size="18" />{{ S.details }}</BaseButton>
        <BaseButton variant="text" size="sm" @click.stop="emit('replay')"><Icon name="replay" :size="18" />{{ S.replay }}</BaseButton>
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
    <!-- 저장, 복사의 결과(스테이지 안 아래의 작은 알림) -->
    <Transition name="fade">
      <p v-if="share.status.value" class="pointer-events-none absolute inset-x-0 bottom-28 mx-auto w-fit max-w-[90%] rounded-full bg-inverse-surface px-4 py-2 text-sm text-inverse-on-surface" aria-live="polite">{{ share.status.value }}</p>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from "vue";
import BaseButton from "./BaseButton.vue";
import Icon from "./BaseIcon.vue";
import StoryWords from "./StoryWords.vue";
import RecapCardFace from "./RecapCardFace.vue";
import { useCardShare } from "../composables/recap-card-image.ts";
import { useStoryPalette } from "../composables/story-palette.ts";
import { brandSeed } from "../theme/theme.ts";
import { recapCardContent, seedArtOf } from "../../../src/rules/recap-card-content.ts";
import { CARD_STYLES, TONE_OF_STYLE, type CardStyle } from "../../../src/rules/recap-look.ts";
import type { Recap } from "../../../src/rules/listening-recap.ts";
import type { RecapPeriod } from "../../../src/rules/local-clock.ts";
import type { StoryScheme } from "../../../src/rules/palette.ts";
import { text } from "../text/index.ts";
import { stageAfter } from "./stage/stage-time.ts";
import SummaryDeck from "./summary/SummaryDeck.vue";
import SummaryTops from "./summary/SummaryTops.vue";
import SummaryIdentity from "./summary/SummaryIdentity.vue";
import { summaryCards, type SummaryCard } from "../utils/summary-cards.ts";
import type { RecapExtras } from "../../../src/rules/recap-extras.ts";
const S = text.listeningRecap.story;
const T = S.shareSheet;

/**
 * recap: 리캡, scope, name: 서버 리캡인지와 서버 이름, period: 짧은 기간 이름(머리 문장), recapPeriod: 기간, ongoing: 아직 끝나지 않은 기간,
 * scheme: 리캡의 색 체계 변형, brand: 카드의 서명(봇 이름), brandArt: 서명 옆 봇 아바타, last: 마지막 페이지(끝을 겸한다),
 * cardUrl: 리캡 카드 이미지 주소, fileName: 저장할 파일 이름, wide: 옆 조작(창이나 아이콘 줄)이 있는 화면(위 막대 아래 머리줄이 없고 공유는 옆 조작이 맡는다),
 * shot: 티저가 끝나 카드를 찍을 때(참이 되면 한 번 찍는다), still: 동작 줄이기(찍는 움직임 없이 카드가 바로 보인다),
 * extras: 리캡에 덧붙인 집계(1위 장르의 대표 곡, 음악 나이, 들은 곡 수), face: 정체성 카드의 프로필(내 아바타나 서버 아이콘), habit: 듣는 습관 장면의 띠 문구와 이름(없으면 null)
 */
const props = defineProps<{ recap: Recap; scope: "guild" | "me"; name: string | null; period: string; recapPeriod: RecapPeriod; ongoing: boolean; scheme: StoryScheme; brand: string | null; brandArt: string | null; last: boolean; cardUrl: string; fileName: string; wide: boolean; shot: boolean; still: boolean; extras: RecapExtras | null; face: string | null; habit: { label: string; name: string } | null }>();
/** details: 같은 기간의 통계로 가기, replay: 다시 보기, focus: 초점이 맞은 순간, shutter: 조리개가 닫힌 순간(소리, 진동은 스테이지가 낸다) */
const emit = defineEmits<{ details: []; replay: []; focus: []; shutter: [] }>();
/** 고른 배경. 넓은 화면의 공유 창과 같이 쓴다 */
const cardStyle = defineModel<CardStyle>("cardStyle", { default: "art" });

const share = useCardShare(
  () => props.cardUrl,
  () => props.fileName,
  // 옆 조작이 있는 화면에서는 공유 창이 카드 이미지를 따로 받는다
  () => !props.wide,
  () => ({ saved: T.saved, copied: T.copied, copyFailed: T.copyFailed, failed: S.shareFailed }),
  cardStyle,
);
const cards = computed(() => summaryCards(props.recap, props.extras, props.scope === "guild", props.face));
const tops = computed(() => cards.value.find((c): c is Extract<SummaryCard, { kind: "tops" }> => c.kind === "tops"));
const identity = computed(() => cards.value.find((c): c is Extract<SummaryCard, { kind: "identity" }> => c.kind === "identity"));
/** 카드 한 장의 크기(px). 뷰파인더가 같은 크기로 초점을 잡는다 */
const cardSize = ref({ w: 0, h: 0 });
// 새 카드의 머리(결산 카드와 같은 누구 띠와 기간)와 듣는 성향(듣는 습관 장면이 없을 때)
const cardTitle = computed(() => text.bot.recapCard.title(props.scope, props.name, null));
const cardWhen = computed(() => {
  const p = props.recapPeriod;
  const C = text.bot.recapCard;
  return p.kind === "month" ? C.month(p.y, p.m) : p.kind === "quarter" ? C.quarter(p.y, p.q) : C.year(p.y);
});
const personality = computed(() => {
  const summary = props.recap.chapters.flatMap((c) => c.cards).find((c) => c.kind === "summary");
  const type = summary && "personality" in summary ? summary.personality : null;
  return type ? (text.bot.recapCard.personalities[type] ?? type) : null;
});
// 저장, 복사의 결과 알림은 잠깐 보이고 사라진다. 카드를 받지 못했다는 알림은 남긴다(저장, 복사가 꺼진 까닭이다)
const STATUS_MS = 2400;
let hide: ReturnType<typeof setTimeout> | undefined;
watch(share.status, (now) => {
  clearTimeout(hide);
  if (now && now !== S.shareFailed) hide = setTimeout(() => (share.status.value = ""), STATUS_MS);
});
onBeforeUnmount(() => clearTimeout(hide));

// 배경 선택의 색 견본: 그 배경으로 그린 카드의 배경색
const palette = useStoryPalette(() => brandSeed.value);
const seedArt = computed(() => {
  const c = recapCardContent(props.recap);
  return c
    ? seedArtOf(
        c.songs.map((e) => e.thumbnail ?? null),
        c.extraArts,
      )
    : null;
});
const swatch = (one: CardStyle) => palette.cardPaintOf(seedArt.value, TONE_OF_STYLE[one], props.scheme).field;
/** 새 카드의 색: 카드마다 고른 이미지에서 결산 카드와 같은 배경 선택으로 뽑는다 */
const paintOf = (art: string | null) => palette.cardPaintOf(art ?? seedArt.value, TONE_OF_STYLE[cardStyle.value], props.scheme);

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
const locked = ref(false);
const closed = ref(false);
let timers: number[] = [];
const later = (ms: number, f: () => void) => timers.push(stageAfter(ms, f));
function clearTimers() {
  timers.forEach((id) => clearTimeout(id));
  timers = [];
}
function press() {
  const iris = irisEl.value;
  clearTimers();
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
