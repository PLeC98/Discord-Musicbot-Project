<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 리캡 이야기의 공유 메뉴. 나갈 이미지의 미리보기(장면을 9:16 틀에 다시 짠 장, 여러 장이면 묶음에서 하나를 고른다)와 저장, 이미지 복사(클립보드에 이미지를 쓸 수 있는 기기만), 다른 앱으로(파일 공유가 되는 기기만).
     미리보기는 위, 조작 줄은 아래다. 낮은 가로 화면(가로 휴대폰)의 창은 조작을 미리보기 오른쪽 세로 줄로 뺀다(맨 아래 닫기).
     이미지는 열 때 장마다 미리 화면의 장을 떠서 만들고(share-image), 만드는 동안 장 자리에 스켈레톤을, 못 만들면 그 자리에 다시 만들기를 둔다. 고른 장이 다 만들어져야 조작이 켜진다.
     세로 휴대폰(float 아님)은 스테이지 아래에서 올라오는 손잡이 달린 서랍(폭은 640px까지, 높이는 내용만큼)이다. 아래로 끌어 놓으면 닫히고(덜 끌면 제자리로),
     바깥 막, Esc, 기기의 뒤로 가기로도 닫는다. 그 밖(float, 태블릿과 PC, 가로 휴대폰)은 화면 가운데 창이다. 열 때 누른 공유 버튼(origin)이 커지며 창이 되고 닫으면 버튼으로 줄어든다.
     열린 동안 이야기는 멈춘다(부모가 sharing으로 붙잡는다). 색은 부모가 style로 까는 장면의 색 체계(--md-*)를 따른다 -->
<template>
  <Transition v-if="!float" name="share-sheet" :duration="{ enter: 460, leave: 220 }">
    <div v-if="deck" ref="wrapEl" v-bind="$attrs" class="absolute inset-0 z-40" data-story-controls @pointerdown.stop @pointermove.stop @pointerup.stop @click.stop>
      <div class="share-scrim absolute inset-0 bg-black/50" :style="{ opacity: scrim }" @click="emit('close')"></div>
      <section role="dialog" :aria-label="T.title" class="share-panel sheet-skirt absolute inset-x-0 bottom-0 mx-auto max-w-160 flex flex-col rounded-t-2xl bg-surface-container-low text-on-surface shadow-[0_-2px_12px_rgb(0_0_0/0.18)] touch-none select-none" :class="{ settle: drag === null }" :style="{ '--y': `${drag ?? 0}px` }" @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="up">
        <!-- 손잡이(M3 32×4px) -->
        <div class="flex justify-center pt-3 pb-1 cursor-grab active:cursor-grabbing"><span class="w-8 h-1 rounded-full bg-on-surface-variant/40"></span></div>

        <!-- 미리보기: 서랍이 스테이지 높이를 넘지 않게 줄인다. 누른 결과는 미리보기 아래쪽에 잠깐 겹쳐 띄운다(선 위아래 여백을 같게 두려고 줄을 따로 두지 않는다) -->
        <div class="relative pt-1" :class="[deck.names.length > 1 ? '' : 'px-6', styles ? 'pb-1' : 'pb-4']">
          <StoryShareDeck ref="deckEl" v-model:pick="pick" :models="deck.models" :names="deck.names" :made="made" :scale="sheetScale" :arrows="false" :label="T.title" :title="title" :period="period" :icon="icon" :brand="brand" :brand-art="brandArt" @retry="remake">
            <template v-if="$slots.card" #card="{ index }"><slot name="card" :index="index" /></template>
          </StoryShareDeck>
          <Transition name="fade">
            <p v-if="status" class="pointer-events-none absolute inset-x-0 bottom-8 mx-auto w-fit max-w-[90%] rounded-full bg-inverse-surface px-4 py-2 text-sm text-inverse-on-surface" aria-live="polite">{{ status }}</p>
          </Transition>
        </div>

        <!-- 배경 고르기(요약 카드처럼 배경을 고를 수 있는 묶음만). 카드를 바꾸는 조작이라 카드 쪽에 붙이고 미리보기 아래 여백을 줄인다 -->
        <div v-if="styles" class="relative flex justify-center gap-1 pb-3" role="radiogroup" :aria-label="SS.style">
          <button v-for="one in styles.order" :key="one" type="button" role="radio" :aria-checked="styles.value === one" :aria-label="SS.styles[one]" v-tooltip="SS.styles[one]" class="tap size-8 rounded-full grid place-items-center cursor-pointer" @click="emit('style', one)">
            <span class="size-5 rounded-full ring-offset-2 ring-offset-surface-container-low transition-shadow" :class="styles.value === one ? 'ring-2 ring-on-surface' : 'ring-1 ring-on-surface/30'" :style="{ background: styles.swatches[one] }"></span>
          </button>
        </div>
        <!-- 미리보기와 조작을 가르는 선(M3 구분선, 양옆을 들인다). 위아래 여백은 16px로 같다 -->
        <hr class="mx-6 border-0 border-t border-outline-variant" />
        <!-- 조작: 동그란 버튼과 아래 이름 한 줄(엄지가 닿는 서랍 아래) -->
        <div class="flex justify-center gap-6 px-6 pt-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
          <button v-for="a in actions" :key="a.key" type="button" class="tap flex flex-col items-center gap-2 w-18 text-xs font-medium disabled:opacity-38" :disabled="!ready" @click="act(a.key)">
            <span class="size-12 rounded-full grid place-items-center bg-surface-container-highest motion-press"><Icon :name="a.icon" /></span>
            {{ a.label }}
          </button>
        </div>
      </section>
    </div>
  </Transition>

  <Teleport v-else to="body">
    <Transition :css="false" @enter="floatIn" @leave="floatOut">
      <div v-if="deck" v-bind="$attrs" class="fixed inset-0 z-300" role="dialog" aria-modal="true" :aria-label="T.title">
        <div data-part="scrim" class="absolute inset-0 bg-black/60" @click="emit('close')"></div>
        <!-- 공유 버튼과 창 사이를 오가는 판(바탕과 버튼 글). 움직이는 동안만 보인다. 안의 내용은 clip이 판과 같은 모양으로 잘라 보인다 -->
        <div data-part="ghost" class="fixed left-0 top-0 pointer-events-none opacity-0 overflow-hidden shadow-[0_8px_32px_rgb(0_0_0/0.35)] flex items-center justify-center gap-2 text-sm font-semibold"></div>
        <div data-part="clip" class="absolute inset-0 flex items-center justify-center px-6 pointer-events-none" :style="{ paddingBlock: `${MARGIN_Y_PX}px` }">
          <section ref="panelEl" data-part="panel" class="pointer-events-auto relative flex rounded-[1.75rem] text-on-surface" :class="side ? 'flex-row pl-6 pr-4 py-4' : 'flex-col px-6 pt-4 pb-5'" :style="{ width: `${fit.width}px` }">
            <div data-part="bg" class="absolute inset-0 rounded-[inherit] bg-surface-container-high shadow-[0_8px_32px_rgb(0_0_0/0.35)]"></div>
            <div ref="mainEl" class="relative flex flex-col min-w-0" :class="side ? 'flex-1 -ml-6' : ''">
              <div data-part="content" class="relative" :class="[side ? '' : '-mx-6', styles ? 'pb-1' : 'pb-4']">
                <StoryShareDeck ref="deckEl" v-model:pick="pick" :models="deck.models" :names="deck.names" :made="made" :scale="fit.scale" :arrows="true" :label="T.title" :title="title" :period="period" :icon="icon" :brand="brand" :brand-art="brandArt" @retry="remake">
                  <template v-if="$slots.card" #card="{ index }"><slot name="card" :index="index" /></template>
                </StoryShareDeck>
                <Transition name="fade">
                  <p v-if="status" class="pointer-events-none absolute inset-x-0 bottom-10 mx-auto w-fit max-w-[90%] rounded-full bg-inverse-surface px-4 py-2 text-sm text-inverse-on-surface" aria-live="polite">{{ status }}</p>
                </Transition>
              </div>
              <!-- 배경 고르기(요약 카드처럼 배경을 고를 수 있는 묶음만). 카드를 바꾸는 조작이라 카드 쪽에 붙이고 미리보기 아래 여백을 줄인다 -->
              <div v-if="styles" data-part="content" class="relative flex justify-center gap-1" :class="side ? '' : 'pb-3'" role="radiogroup" :aria-label="SS.style">
                <button v-for="one in styles.order" :key="one" type="button" role="radio" :aria-checked="styles.value === one" :aria-label="SS.styles[one]" v-tooltip="SS.styles[one]" class="tap size-8 rounded-full grid place-items-center cursor-pointer" @click="emit('style', one)">
                  <span class="size-5 rounded-full ring-offset-2 ring-offset-surface-container-high transition-shadow" :class="styles.value === one ? 'ring-2 ring-on-surface' : 'ring-1 ring-on-surface/30'" :style="{ background: styles.swatches[one] }"></span>
                </button>
              </div>
            </div>
            <template v-if="!side">
              <!-- 닫기는 따로 줄을 두지 않고 미리보기 위 오른쪽 구석에 겹친다(옆 장 위에 놓인다) -->
              <button data-part="content" type="button" :class="iconButton(40, 'tonal')" class="absolute top-3 right-3" :aria-label="S.close" v-tooltip="S.close" @click="emit('close')"><Icon name="close" /></button>
              <hr data-part="content" class="relative border-0 border-t border-outline-variant" />
              <!-- 조작: 서랍과 같은 동그란 버튼과 아래 이름 한 줄 -->
              <div data-part="content" class="relative flex justify-center gap-6 pt-4">
                <button v-for="a in actions" :key="a.key" type="button" class="tap flex flex-col items-center gap-2 w-18 text-xs font-medium cursor-pointer disabled:cursor-default disabled:opacity-38" :disabled="!ready" @click="act(a.key)">
                  <span class="size-12 rounded-full grid place-items-center bg-surface-container-highest motion-press"><Icon :name="a.icon" /></span>
                  {{ a.label }}
                </button>
              </div>
            </template>
            <!-- 낮은 가로 화면: 미리보기 오른쪽에 세로선과 조작 줄. 닫기는 맨 아래, 배경 고르기 줄과 같은 높이 -->
            <template v-else>
              <div data-part="content" class="relative w-px self-stretch mx-4 bg-outline-variant"></div>
              <div ref="sideEl" data-part="content" class="relative flex flex-col justify-between gap-2">
                <div class="flex flex-col gap-1">
                  <button v-for="a in actions" :key="a.key" type="button" class="tap flex items-center gap-3 h-12 pr-2 text-sm font-medium cursor-pointer disabled:cursor-default disabled:opacity-38" :disabled="!ready" @click="act(a.key)">
                    <span class="size-10 rounded-full grid place-items-center bg-surface-container-highest motion-press"><Icon :name="a.icon" :size="20" /></span>
                    {{ a.label }}
                  </button>
                </div>
                <button type="button" class="tap flex items-center gap-3 h-12 pr-2 text-sm font-medium cursor-pointer" @click="emit('close')">
                  <span class="size-10 rounded-full grid place-items-center bg-surface-container-highest motion-press"><Icon name="close" :size="20" /></span>
                  {{ S.close }}
                </button>
              </div>
            </template>
          </section>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { useEventListener, useMutationObserver, useResizeObserver, useWindowSize } from "@vueuse/core";
import Icon from "./BaseIcon.vue";
import { FRAME } from "./StorySharePreview.vue";
import StoryShareDeck, { type Made } from "./StoryShareDeck.vue";
import { forgetShareArt, lookOf, makeShareImage } from "../utils/share-image.ts";
import type { PageModel } from "./stage/StagePage.vue";
import type { CardStyle } from "../../../src/rules/recap-look.ts";
import { useCloseLayer } from "../composables/close-layer.ts";
import { iconButton } from "../utils/icon-button.ts";
import type { IconName } from "../icons.ts";
import { text } from "../text/index.ts";
const T = text.recapStory.frame.share;
const S = text.listeningRecap.story;
const SS = S.shareSheet;

defineOptions({ inheritAttrs: false });
/**
 * deck: 공유할 장들(null은 닫힘. models는 FRAME 크기로 짠 장이고 null이면 card 슬롯(index)이 그린다, names는 장마다 읽어 줄 이름, start는 처음 고른 장),
 * styles: 고를 수 있는 배경(value는 고른 것, order는 줄의 차례, swatches는 배경마다 견본 색. null이면 고르기 줄이 없다), float: 가운데 창으로 띄울지(아니면 서랍),
 * origin: 창이 커져 나오고 줄어들어 돌아갈 공유 버튼,
 * title, period, icon: 누구의 어느 기간 리캡과 그 그림, brand, brandArt: 서명(봇 이름과 아바타), file: 저장할 파일 이름(확장자 없이, 여러 장이면 뒤에 차례를 붙인다)
 */
const props = defineProps<{ deck: { models: PageModel[] | null; names: string[]; start: number } | null; styles: { value: CardStyle; order: CardStyle[]; swatches: Record<CardStyle, string> } | null; float: boolean; origin: HTMLElement | null; title: string; period: string; icon: string | null; brand: string; brandArt: string | null; file: string }>();
/** close: 닫기, style: 배경을 골랐다 */
const emit = defineEmits<{ close: []; style: [CardStyle] }>();

useCloseLayer(
  computed(() => props.deck !== null),
  () => emit("close"),
);

// 서랍
/** 서랍에서 미리보기를 뺀 부분의 높이(px): 손잡이, 여백, 구분선, 조작 줄. 배경 고르기 줄이 있으면 STYLES_PX를 더한다(줄 44px에서 줄인 미리보기 아래 여백 12px를 뺀 것) */
const CHROME_PX = 192;
const STYLES_PX = 32;
/** 서랍 위로 남기는 스테이지 높이(px) */
const TOP_GAP_PX = 48;
const wrapEl = ref<HTMLElement | null>(null);
const room = ref(0);
useResizeObserver(wrapEl, ([e]) => (room.value = e!.contentRect.height));
/** 미리보기 높이의 상한: 스테이지 높이의 이만큼 */
const PREVIEW_SHARE = 0.45;
const sheetScale = computed(() => Math.min(1, Math.max(0.3, Math.min(room.value - TOP_GAP_PX - CHROME_PX - (props.styles ? STYLES_PX : 0), room.value * PREVIEW_SHARE) / FRAME.h)));

/** 아래로 끈 거리(px, 끄는 동안만. null이면 제자리로 미끄러진다) */
const drag = ref<number | null>(null);
const scrim = computed(() => 1 - Math.min(1, (drag.value ?? 0) / 400));
/** 이만큼(px) 넘게 끌거나 빠르게(px/ms) 튕기면 닫는다 */
const CLOSE_PX = 120;
const FLICK = 0.5;
let start: { id: number; y: number } | null = null;
let last = { y: 0, t: 0, v: 0 };
function down(e: PointerEvent) {
  if ((e.button !== 0 && e.pointerType === "mouse") || (e.target instanceof Element && e.target.closest("button"))) return;
  start = { id: e.pointerId, y: e.clientY };
  last = { y: e.clientY, t: e.timeStamp, v: 0 };
  // 포인터를 붙잡기 전에 서랍 밖에서 떼도 끝나게 한다. 감싼 요소가 pointerup을 막으므로 캡처 단계에서 받는다
  window.addEventListener("pointerup", up, { once: true, capture: true });
  window.addEventListener("pointercancel", up, { once: true, capture: true });
}
function move(e: PointerEvent) {
  if (!start || e.pointerId !== start.id) return;
  const dy = e.clientY - start.y;
  if (drag.value === null && Math.abs(dy) < 6) return;
  // 끌기가 시작된 뒤에 포인터를 붙잡는다. 누르자마자 붙잡으면 마우스를 뗀 곳이 서랍이 되어 장을 누른 click이 서랍으로 간다
  if (drag.value === null) (e.currentTarget as Element).setPointerCapture(e.pointerId);
  // 위로는 움직이지 않는다(서랍이 화면 아래에 붙어 있어 올리면 밑이 빈다)
  drag.value = Math.max(0, dy);
  const dt = e.timeStamp - last.t;
  if (dt > 0) last = { y: e.clientY, t: e.timeStamp, v: (e.clientY - last.y) / dt };
}
function up(e: PointerEvent) {
  if (!start || e.pointerId !== start.id) return;
  start = null;
  const d = drag.value;
  if (d === null) return;
  // 닫을 때는 놓은 자리를 그대로 두어 서랍이 그 자리에서 마저 내려간다
  if (d > CLOSE_PX || last.v > FLICK) return emit("close");
  drag.value = null;
}

// 가운데 창
const win = useWindowSize();
/** 창의 높이 상한: 화면 높이의 이만큼. 낮은 화면(가로 휴대폰)에서도 창 위아래에 MARGIN_Y_PX는 남긴다 */
const FLOAT_SHARE = 0.85;
const MARGIN_Y_PX = 24;
/** 창에서 미리보기 말고 차지하는 높이(px): 구분선과 조작 줄, 여백, 넘기기의 점. 열린 창에서 재고, 재기 전에는 어림값 */
const chromePx = ref(160);
const panelEl = ref<HTMLElement | null>(null);
const mainEl = ref<HTMLElement | null>(null);
const sideEl = ref<HTMLElement | null>(null);
/** 낮은 가로 화면(높이가 이보다 낮고 폭이 높이보다 크다, 디자인의 휴대폰 배치 높이)이면 조작을 오른쪽 세로 줄로 뺀다 */
const SIDE_BELOW_PX = 600;
const side = computed(() => props.float && win.height.value < SIDE_BELOW_PX && win.width.value > win.height.value);
/** 오른쪽 조작 줄의 폭(px, 세로선과 그 양옆 여백, 창 오른쪽 안쪽 여백 포함). 열린 창에서 잰다 */
const sidePx = ref(200);
/** 세로선(1px)과 양옆 여백(16px씩) */
const DIVIDER_PX = 33;
// 오른쪽 줄이 있으면 창 높이를 그 줄이 정할 수 있어, 미리보기 쪽(mainEl)과 창 위아래 여백만 잰다
function measure() {
  const panel = panelEl.value;
  if (!panel) return;
  // 장 높이는 그려진 장에서 잰다. 여러 관찰자가 한꺼번에 measure를 부르면 앞선 호출이 바꾼 fit이 아직 DOM에 반영되지 않아, fit으로 셈하면 창 높이와 어긋나 창 크기가 두 값 사이를 오간다
  const shown = panel.querySelector("[role=option]")?.firstElementChild;
  const card = shown instanceof HTMLElement ? shown.offsetHeight : FRAME.h * fit.value.scale;
  const pad = parseFloat(getComputedStyle(panel).paddingTop) + parseFloat(getComputedStyle(panel).paddingBottom);
  const next = side.value && mainEl.value ? mainEl.value.offsetHeight + pad - card : panel.offsetHeight - card;
  if (Math.abs(next - chromePx.value) > 1) chromePx.value = next;
  if (side.value && sideEl.value) {
    const w = sideEl.value.offsetWidth + DIVIDER_PX + parseFloat(getComputedStyle(panel).paddingRight);
    if (Math.abs(w - sidePx.value) > 1) sidePx.value = w;
  }
}
useResizeObserver(panelEl, measure);
useResizeObserver(mainEl, measure);
useResizeObserver(sideEl, measure);
/** 창 바깥에 남기는 화면 가장자리(px) */
const EDGE_PX = 48;
/** 창 폭: 여러 장이면 장 폭의 이 배(가운데 장과 양옆에 반 장쯤 비침), 한 장이면 장 폭에 좌우 안쪽 여백 PANEL_PAD_PX. 조작 줄이 들어가게 PANEL_MIN_PX보다 좁히지 않는다 */
const PANEL_CARDS = 2;
const PANEL_PAD_PX = 48;
const PANEL_MIN_PX = 400;
// 장 크기는 높이가 정하고, 창이 화면보다 넓어지면 넘기기에 옆 장이 비칠 만큼 장을 줄인다
const fit = computed(() => {
  const many = (props.deck?.names.length ?? 1) > 1;
  const h = win.height.value;
  const most = win.width.value - 2 * EDGE_PX;
  const aside = side.value ? sidePx.value : 0;
  const tall = Math.min(FRAME.h, Math.min(h * FLOAT_SHARE, h - 2 * MARGIN_Y_PX) - chromePx.value);
  const wideMost = many ? (most - aside) / PANEL_CARDS : most - aside - PANEL_PAD_PX;
  const scale = Math.max(0.1, Math.min(tall / FRAME.h, wideMost / FRAME.w));
  const want = (many ? FRAME.w * scale * PANEL_CARDS : FRAME.w * scale + PANEL_PAD_PX) + aside;
  return { scale, width: Math.min(most, side.value ? want : Math.max(PANEL_MIN_PX, want)) };
});
/** 고른 장(묶음 안 차례) */
const pick = ref(0);
// 나가는 동안은 템플릿 ref가 이미 비어 있어 움직일 요소를 넘겨받은 창 안에서 찾는다
const partOf = (el: Element, name: string) => el.querySelector<HTMLElement>(`[data-part="${name}"]`);
/**
 * 버튼과 창 사이의 움직임. 자리, 크기, 모양은 공간 스프링(spring, 460ms, 창은 화면 일부를 덮는다), 색과 투명도는 효과 스프링(effects).
 * 닫을 때는 넘치지 않는 효과 곡선으로 더 짧게 줄인다(M3 컴포넌트도 숨길 때 빠른 효과 곡선을 쓴다). 곡선은 style.css의 것을 읽는다
 */
const MORPH_MS = 460;
const MORPH_BACK_MS = 350;
const COLOR_MS = 350;
const FADE_MS = 160;
const curve = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "ease";
const REDUCED = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
/** 누른 버튼의 자리, 바탕색, 글자색, 모서리(알약이라 높이의 절반). 버튼이 없으면 창 자리에서 그대로 나타난다 */
function originPose(fallback: DOMRect) {
  const o = props.origin?.isConnected ? props.origin : null;
  const r = o?.getBoundingClientRect() ?? fallback;
  const css = o ? getComputedStyle(o) : null;
  return { o, r, color: css?.backgroundColor ?? "transparent", ink: css?.color ?? "inherit", radius: `${r.height / 2}px` };
}
const boxOf = (r: DOMRect, radius: string) => ({ left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, borderRadius: radius });
/** 화면 전체에 깐 clip 층에서 r 자리만 남기는 모양(판과 같은 자리, 같은 모서리) */
const insetOf = (r: DOMRect, radius: string) => ({ clipPath: `inset(${r.top}px ${innerWidth - r.right}px ${innerHeight - r.bottom}px ${r.left}px round ${radius})` });
const PANEL_RADIUS = "1.75rem";
/** 판에 버튼의 아이콘과 이름을 옮겨 담는다(판이 버튼에서 커지는 동안 흐려지고, 버튼으로 줄어드는 동안 다시 나타난다) */
function dress(ghost: HTMLElement, from: ReturnType<typeof originPose>) {
  ghost.replaceChildren(...(from.o ? [...from.o.cloneNode(true).childNodes] : []));
  ghost.style.color = from.ink;
}
// 열기: 누른 공유 버튼이 그 자리에서 창으로 커지며 창 바탕색이 되고, 다 오면 창이 판을 이어받는다. 버튼의 글은 커지기 시작하며 흐려진다.
// 안의 미리보기와 조작은 처음부터 제 크기, 제자리에 있고 판 모양으로 잘려 보이며, 판이 커지기 시작할 때 짧게 나타난다(따로 커지지 않는다).
// 창이 열린 동안 버튼 자리는 비운다(버튼이 창이 되었다)
function floatIn(el: Element, done: () => void) {
  const ghost = partOf(el, "ghost");
  const clip = partOf(el, "clip");
  const panel = partOf(el, "panel");
  const bg = partOf(el, "bg");
  const finish = () => {
    // 여러 장이면 고른 장에, 한 장이면 첫 조작에 초점을 둔다(←/→로 바로 고르게)
    el.querySelector<HTMLElement>(props.deck && props.deck.names.length > 1 ? '[role="option"][aria-selected="true"]' : '[data-part="panel"] button:not([aria-label])')?.focus({ preventScroll: true });
    done();
  };
  const effects = curve("--ease-effects");
  partOf(el, "scrim")?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: REDUCED ? 160 : 250, easing: effects });
  if (REDUCED || !ghost || !clip || !panel || !bg) {
    const run = panel?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160 });
    if (run) run.finished.then(finish, finish);
    else finish();
    return;
  }
  const to = panel.getBoundingClientRect();
  const from = originPose(to);
  const toColor = getComputedStyle(bg).backgroundColor;
  const spatial = { duration: MORPH_MS, easing: curve("--ease-spring") };
  dress(ghost, from);
  if (from.o) from.o.style.visibility = "hidden";
  bg.style.opacity = "0";
  ghost.style.opacity = "1";
  ghost.animate([boxOf(from.r, from.radius), boxOf(to, PANEL_RADIUS)], spatial);
  ghost.animate([{ backgroundColor: from.color }, { backgroundColor: toColor }], { duration: COLOR_MS, easing: effects, fill: "forwards" });
  for (const c of ghost.children) c.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 90, easing: effects, fill: "forwards" });
  clip.animate([insetOf(from.r, from.radius), insetOf(to, PANEL_RADIUS)], spatial);
  for (const c of el.querySelectorAll<HTMLElement>('[data-part="content"]')) c.animate([{ opacity: 0 }, { opacity: 1 }], { delay: 50, duration: FADE_MS, easing: effects, fill: "backwards" });
  setTimeout(() => {
    bg.style.opacity = "";
    ghost.style.opacity = "";
    for (const a of ghost.getAnimations()) a.cancel();
    finish();
  }, MORPH_MS);
}
// 닫기: 안이 먼저 짧게 흐려지고, 창이 판이 되어 공유 버튼 자리로 줄어들며 버튼 색과 글로 돌아간다. 다 줄면 버튼을 다시 보인다
function floatOut(el: Element, done: () => void) {
  const ghost = partOf(el, "ghost");
  const clip = partOf(el, "clip");
  const panel = partOf(el, "panel");
  const bg = partOf(el, "bg");
  const from = panel?.getBoundingClientRect();
  const to = originPose(from ?? new DOMRect());
  const end = () => {
    if (to.o) to.o.style.visibility = "";
    done();
  };
  const effects = curve("--ease-effects");
  partOf(el, "scrim")?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: REDUCED ? 160 : MORPH_BACK_MS, easing: effects, fill: "forwards" });
  if (REDUCED || !ghost || !clip || !panel || !bg || !from) {
    const run = panel?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, fill: "forwards" });
    if (run) run.finished.then(end, end);
    else end();
    return;
  }
  const fromColor = getComputedStyle(bg).backgroundColor;
  const shrink = { duration: MORPH_BACK_MS, easing: effects, fill: "forwards" as const };
  for (const c of el.querySelectorAll<HTMLElement>('[data-part="content"]')) c.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FADE_MS / 2, easing: effects, fill: "forwards" });
  bg.style.opacity = "0";
  dress(ghost, to);
  ghost.style.opacity = "1";
  for (const c of ghost.children) c.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS, delay: MORPH_BACK_MS - FADE_MS, easing: effects, fill: "both" });
  ghost.animate([{ backgroundColor: fromColor }, { backgroundColor: to.color }], { duration: COLOR_MS, easing: effects, fill: "forwards" });
  clip.animate([insetOf(from, PANEL_RADIUS), insetOf(to.r, to.radius)], shrink);
  ghost.animate([boxOf(from, PANEL_RADIUS), boxOf(to.r, to.radius)], shrink).finished.then(end, end);
}

watch(
  () => props.deck,
  (now, was) => {
    if (now && was) return;
    drag.value = null;
    status.value = "";
    pick.value = now?.start ?? 0;
    session += 1;
    makes.value = {};
    images.clear();
    tries.clear();
    pressed.clear();
    if (now) {
      quietUntil = performance.now() + MORPH_MS;
      makeAll();
    } else forgetShareArt();
  },
);
watch(
  () => props.styles?.value,
  () => props.deck && makeAll(),
);

// 이미지: 열 때와 배경을 바꿀 때 묶음의 장을 모두 만든다. 배경마다 따로 두어 되돌아가면 다시 만들지 않는다.
// 뜨기는 메인 스레드를 잡아 한 번에 한 장씩, 고른 장에서 가까운 차례로 뜬다. 뜨는 사이 배경을 바꾸거나 메뉴를 닫았다 열면 그 결과는 버린다
// (화면이 이미 다른 배경으로 바뀌어 있을 수 있다). 버린 장은 만드는 중으로 남아 그 배경으로 돌아오면 다시 뜬다.
// 뜬 뒤에 장의 모습이 바뀌면(늦게 온 그림 색 따위) 그 이미지를 버리고 다시 뜬다
const deckEl = ref<InstanceType<typeof StoryShareDeck> | null>(null);
const makes = ref<Record<string, Made[]>>({});
const images = new Map<string, { blob: Blob; look: string }>();
const styleKey = computed(() => props.styles?.value ?? "");
const made = computed<Made[]>(() => makes.value[styleKey.value] ?? []);
const imageKey = (key: string, at: number) => `${key}:${at}`;
/** 한 장을 뜬 횟수. 뜰 때마다 모습이 바뀌는 장이 메인 스레드를 계속 잡지 않게 MAX_TRIES 번이면 못 만든 것으로 둔다(다시 만들기는 새로 센다) */
const tries = new Map<string, number>();
const MAX_TRIES = 4;
/** 고른 장이 다 만들어졌다(조작을 켠다) */
const ready = computed(() => made.value[pick.value] === "ready");
/** 메뉴를 열고 닫을 때마다 는다 */
let session = 0;
let running = false;
// 뜨기는 메인 스레드를 길게 잡아 그동안 밀기, 끌기가 멈춘다. 누르고 있는 동안, 밀거나 굴린 뒤 QUIET_MS, 메뉴가 열리는 동안은 기다린다.
// 손 뗌을 놓칠 수 있어(창 전환, 오른쪽 클릭 메뉴) 창이 포커스를 잃으면 눌린 것을 비우고, 한 번에 CALM_MAX_MS 넘게는 기다리지 않는다
const QUIET_MS = 300;
const CALM_MAX_MS = 3000;
const pressed = new Set<number>();
let quietUntil = 0;
const touched = () => (quietUntil = Math.max(quietUntil, performance.now() + QUIET_MS));
const listen = { capture: true, passive: true };
useEventListener(document, "pointerdown", (e: PointerEvent) => (pressed.add(e.pointerId), touched()), listen);
useEventListener(document, ["pointerup", "pointercancel"], (e: PointerEvent) => (pressed.delete(e.pointerId), touched()), listen);
useEventListener(document, ["wheel", "scroll"], touched, listen);
useEventListener(window, "blur", () => pressed.clear());
useEventListener(document, "visibilitychange", () => pressed.clear());
async function calm(): Promise<void> {
  const until = performance.now() + CALM_MAX_MS;
  while (pressed.size || performance.now() < quietUntil) {
    // 이만큼 눌려 있으면 손 뗌을 놓친 것으로 본다
    if (performance.now() > until) return pressed.clear();
    await new Promise((ok) => setTimeout(ok, 100));
  }
}
function makeAll() {
  makes.value[styleKey.value] ??= (props.deck?.names ?? []).map(() => "making");
  const list = makes.value[styleKey.value]!;
  list.forEach((m, i) => {
    if (m === "ready") return;
    tries.delete(imageKey(styleKey.value, i));
    list[i] = "making";
  });
  void run();
}
function remake(at: number) {
  tries.delete(imageKey(styleKey.value, at));
  const list = makes.value[styleKey.value];
  if (list) list[at] = "making";
  void run();
}
// 고른 장에서 가까운 것부터 뜬다
const nextToMake = (list: Made[]) => list.flatMap((m, i) => (m === "making" ? [i] : [])).sort((a, b) => Math.abs(a - pick.value) - Math.abs(b - pick.value))[0];
// 장 하나를 한 번 뜬다. 못 뜨면 null(까닭은 콘솔에)
async function shoot(key: string, at: number, card: HTMLElement | null | undefined): Promise<{ blob: Blob; look: string } | null> {
  const mine = session;
  const stash = deckEl.value?.stash;
  const count = (tries.get(imageKey(key, at)) ?? 0) + 1;
  tries.set(imageKey(key, at), count);
  try {
    if (count > MAX_TRIES) throw new Error("share card kept changing");
    if (!card || !stash) throw new Error("share deck is not mounted");
    await calm();
    return await makeShareImage(card, stash, calm);
  } catch (e) {
    // 뜨는 사이 메뉴를 닫으면 장이 DOM에서 빠져 크기 0으로 실패한다. 그 결과는 어차피 버리므로 경고를 찍지 않는다
    if (mine === session) console.warn("share image:", e);
    return null;
  }
}
async function run() {
  if (running) return;
  running = true;
  try {
    for (;;) {
      // 배경이나 묶음을 바꾼 화면이 그려진 뒤에 뜬다
      await nextTick();
      const key = styleKey.value;
      const list = makes.value[key];
      const mine = session;
      if (!props.deck || !list) return;
      const at = nextToMake(list);
      if (at === undefined) return;
      const card = deckEl.value?.cardAt(at);
      const image = await shoot(key, at, card);
      if (mine !== session || key !== styleKey.value || makes.value[key] !== list) continue;
      // 뜨는 사이 장이 바뀌었으면 다시 뜬다
      if (image && card && lookOf(card) !== image.look) continue;
      if (image) images.set(imageKey(key, at), image);
      list[at] = image ? "ready" : "failed";
    }
  } finally {
    running = false;
  }
}

let checking = false;
useMutationObserver(
  () => deckEl.value?.$el as HTMLElement | undefined,
  () => {
    if (checking) return;
    checking = true;
    requestAnimationFrame(() => {
      checking = false;
      const key = styleKey.value;
      const list = makes.value[key];
      if (!list) return;
      let stale = false;
      list.forEach((m, i) => {
        const card = deckEl.value?.cardAt(i);
        if (m !== "ready" || !card || lookOf(card) === images.get(imageKey(key, i))?.look) return;
        images.delete(imageKey(key, i));
        list[i] = "making";
        stale = true;
      });
      if (stale) void run();
    });
  },
  { subtree: true, childList: true, attributes: true, characterData: true },
);

// 조작: 저장은 어디서나, 복사와 다른 앱으로는 그 기능이 있는 기기만 보인다(HTTP로 열면 둘 다 없다)
const secure = window.isSecureContext;
// 쓰기 함수만 있고 그림은 못 넣는 브라우저가 있어 PNG를 받는지도 묻는다(supports가 없는 옛 브라우저는 쓰기 함수로만 본다).
// Android의 Firefox(Gecko)는 supports가 참인데 그림 쓰기를 늘 거절한다(글자만 된다)
const geckoAndroid = /Android/.test(navigator.userAgent) && /\bGecko\/\d/.test(navigator.userAgent);
const canCopy = secure && !geckoAndroid && typeof ClipboardItem !== "undefined" && typeof navigator.clipboard?.write === "function" && (typeof ClipboardItem.supports !== "function" || ClipboardItem.supports("image/png"));
/** 이 페이지에서 그림 복사가 거절되었다(다른 브라우저도 같은 식으로 거절하면 그 뒤로는 숨긴다) */
const copyRefused = ref(false);
const canShare = secure && typeof navigator.canShare === "function" && navigator.canShare({ files: [new File([""], "x.png", { type: "image/png" })] });
type Action = { key: "save" | "copy" | "other"; icon: IconName; label: string };
const actions = computed(() => {
  const out: Action[] = [{ key: "save", icon: "download", label: T.save }];
  if (canCopy && !copyRefused.value) out.push({ key: "copy", icon: "content_copy", label: T.copy });
  if (canShare) out.push({ key: "other", icon: "ios_share", label: T.other });
  return out;
});
const status = ref("");
/** 결과 알림이 떠 있는 시간(ms) */
const STATUS_MS = 2400;
let hide: ReturnType<typeof setTimeout> | undefined;
function say(line: string) {
  status.value = line;
  clearTimeout(hide);
  hide = setTimeout(() => (status.value = ""), STATUS_MS);
}
const fileName = () => `${props.file}${(props.deck?.names.length ?? 1) > 1 ? `-${pick.value + 1}` : ""}.png`;
// 복사와 공유는 누른 그 자리(사용자 동작 안)에서 시작해야 해서 그 앞에 기다리는 일을 두지 않는다
function act(key: string) {
  const blob = images.get(imageKey(styleKey.value, pick.value))?.blob;
  if (!blob) return;
  if (key === "save") {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = fileName();
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    say(SS.saved);
  } else if (key === "copy") {
    navigator.clipboard.write([new ClipboardItem({ "image/png": Promise.resolve(blob) })]).then(
      () => say(SS.copied),
      (e) => {
        console.warn("share image: copy", e);
        if ((e as Error)?.name === "NotAllowedError") copyRefused.value = true;
        say(SS.copyFailed);
      },
    );
  } else {
    // 사용자가 닫은 것(AbortError)은 알릴 것이 없다
    navigator.share({ files: [new File([blob], fileName(), { type: "image/png" })] }).catch((e: unknown) => (e as Error)?.name === "AbortError" || console.warn("share image: share", e));
  }
}
onBeforeUnmount(() => clearTimeout(hide));
</script>

<style scoped>
/* 서랍의 위치: 끈 거리(--y). 끄는 동안은 포인터를 바로 따라가고, 놓은 뒤에만 미끄러진다 */
.share-panel {
  translate: 0 var(--y, 0px);
}
.share-panel.settle {
  transition: translate 460ms var(--ease-spring);
}
/* 막은 서서히 바뀌고, 서랍은 미끄러진다. 끌어 닫으면 그 자리에서 마저 내려간다 */
.share-sheet-enter-active > .share-scrim {
  transition: opacity 250ms var(--ease-effects);
}
.share-sheet-enter-active > section {
  transition: translate 460ms var(--ease-spring);
}
.share-sheet-leave-active > .share-scrim {
  transition: opacity 160ms var(--ease-effects);
}
.share-sheet-leave-active > section {
  transition: translate 220ms var(--ease-accelerate);
}
.share-sheet-enter-from > .share-scrim,
.share-sheet-leave-to > .share-scrim {
  opacity: 0 !important;
}
.share-sheet-enter-from > section,
.share-sheet-leave-to > section {
  translate: 0 100% !important;
}
@media (prefers-reduced-motion: reduce) {
  .share-panel.settle,
  .share-sheet-enter-active > *,
  .share-sheet-leave-active > * {
    transition: none;
  }
}
</style>
