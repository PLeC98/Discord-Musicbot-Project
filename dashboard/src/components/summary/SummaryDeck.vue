<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 요약 카드 묶음을 놓는 자리. 높이에 맞춘 9:16 카드가 다 들어가면 가로로 나란히(row), 카드마다 FAN_SHOW만큼만 보여도 들어가면 옆으로 겹쳐 펼치고(fan,
     마우스를 올리거나 누르거나 포커스가 간 카드가 맨 위로), 그것도 안 되면 옆으로 넘기는 슬라이드(slide, 가운데 카드와 양옆 일부가 보이고 아래에 위치 점).
     카드는 버튼이라 스테이지의 누르기(박자 넘김)를 받지 않고, 위아래로 밀면 스테이지가 장을 넘긴다. 슬라이드의 좌우 넘김은 브라우저 스크롤이다.
     슬라이드 줄은 놓인 자리 양옆으로 --bleed만큼 넘쳐 그린다(바깥의 안쪽 여백에서 옆 카드가 잘리지 않게 바깥이 그 여백을 넘긴다).
     카드 버튼은 컨테이너다: 카드는 바깥 컨테이너 폭(cqw)으로 크기를 재므로 버튼이 컨테이너가 아니면 스테이지 폭으로 커진다 -->
<template>
  <div ref="rootEl" class="relative min-h-0 min-w-0" role="group" :aria-label="SC.deck" @keydown="onKey">
    <div v-if="mode === 'slide'" ref="trackEl" class="slide-track absolute flex items-center overflow-x-auto overflow-y-hidden snap-x snap-mandatory touch-pan-x overscroll-x-contain no-scrollbar" :style="{ top: `${slideTop}px`, height: `${size.h}px`, gap: `${SLIDE_GAP}px`, paddingInline: `calc(${(box.w - size.w) / 2}px + var(--bleed, 0px))` }" data-scroll="x" @scroll.passive="onScroll" @scrollend="onScrollEnd" @pointerdown="onScrollEnd">
      <button v-for="i in count" :key="i" type="button" data-card class="@container shrink-0 snap-center text-left rounded-[calc(var(--w)*56/1080)] focus-visible:outline-2 outline-offset-4" :style="{ width: `${size.w}px`, '--w': `${size.w}px` }" :aria-label="SC.cardAt(i, count)" :aria-current="active === i - 1 || undefined" @focus="active = i - 1" @click="go(i - 1)">
        <slot name="card" :index="i - 1" :front="active === i - 1" />
      </button>
    </div>
    <template v-else>
      <button v-for="i in count" :key="i" type="button" data-card class="deck-card @container absolute top-0 text-left rounded-[calc(var(--w)*56/1080)] focus-visible:outline-2 outline-offset-4" :class="{ front: active === i - 1 }" :style="placeOf(i - 1)" :aria-label="SC.cardAt(i, count)" :aria-current="active === i - 1 || undefined" @pointerenter="hover($event, i - 1)" @click="active = i - 1" @focus="active = i - 1">
        <slot name="card" :index="i - 1" :front="active === i - 1" />
      </button>
    </template>
    <div v-if="mode === 'slide' && count > 1" class="absolute inset-x-0 flex items-center justify-center gap-1" :style="{ top: `${slideTop + size.h}px`, height: `${DOTS_H}px` }">
      <!-- 마우스를 쓰는 환경에는 점 양옆에 좌우 버튼을 둔다(가로 휠이 없는 마우스가 많다). 카드 위에 두면 옆 카드가 보이는 폭이 좁아 가운데 카드를 덮는다 -->
      <button type="button" :class="iconButton(32, 'plain')" class="mr-1 pointer-coarse:hidden" :disabled="active === 0" :aria-label="S.prev" @click="go(active - 1)"><Icon name="chevron_left" :size="20" /></button>
      <button v-for="i in count" :key="i" type="button" class="size-6 grid place-items-center cursor-pointer" :aria-label="SC.cardAt(i, count)" :aria-current="active === i - 1 || undefined" @click="go(i - 1)">
        <span class="block h-1.5 rounded-full transition-[width,opacity] duration-200 dot" :class="active === i - 1 ? 'w-4 opacity-100' : 'w-1.5 opacity-40'"></span>
      </button>
      <button type="button" :class="iconButton(32, 'plain')" class="ml-1 pointer-coarse:hidden" :disabled="active === count - 1" :aria-label="S.next" @click="go(active + 1)"><Icon name="chevron_right" :size="20" /></button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useResizeObserver } from "@vueuse/core";
import Icon from "../BaseIcon.vue";
import { iconButton } from "../../utils/icon-button.ts";
import { text } from "../../text/index.ts";
const SC = text.recapStory.summary;
const S = text.listeningRecap.story;

/** count: 카드 수 */
const props = defineProps<{ count: number }>();
/** size: 카드 한 장의 크기(px, 뷰파인더가 같은 크기로 초점을 잡는다) */
const emit = defineEmits<{ size: [{ w: number; h: number }] }>();

/** 겹쳐 펼칠 때 뒤 카드가 보여야 하는 폭(카드 폭에 대한 비율), 겹친 카드 사이의 최대 간격(카드 폭에 대한 비율), 카드마다 기우는 각도(도) */
const FAN_SHOW = 0.42;
const FAN_STEP_MAX = 0.78;
const FAN_TURN = 3;
/** 나란히 놓을 때와 슬라이드의 카드 사이(px), 슬라이드 아래 점 줄의 높이(px), 슬라이드 카드의 최대 폭(자리 폭에 대한 비율) */
const ROW_GAP = 24;
const SLIDE_GAP = 14;
const DOTS_H = 28;
const SLIDE_MAX = 0.8;
/** 카드를 나란히 놓거나 겹쳐 펼칠 때 양옆 여백(px, 기울어진 카드의 모서리도 이 안에 들어온다) */
const EDGE = 48;
const RATIO = 9 / 16;

const rootEl = ref<HTMLElement | null>(null);
const trackEl = ref<HTMLElement | null>(null);
const box = ref({ w: 0, h: 0 });
useResizeObserver(rootEl, ([entry]) => {
  const r = entry!.contentRect;
  box.value = { w: r.width, h: r.height };
});

const full = computed(() => ({ w: box.value.h * RATIO, h: box.value.h }));
const room = computed(() => box.value.w - EDGE * 2);
const mode = computed<"row" | "fan" | "slide">(() => {
  const { w } = full.value;
  if (props.count * w + (props.count - 1) * ROW_GAP <= room.value) return "row";
  if (w * (1 + (props.count - 1) * FAN_SHOW) <= room.value) return "fan";
  return "slide";
});
const size = computed(() => {
  if (mode.value !== "slide") return full.value;
  const h = box.value.h - (props.count > 1 ? DOTS_H : 0);
  const w = Math.min(h * RATIO, box.value.w * SLIDE_MAX);
  return { w, h: w / RATIO };
});
watch(size, (now) => emit("size", now), { immediate: true });
// 슬라이드는 카드와 아래 점을 함께 세로 가운데에 둔다
const slideTop = computed(() => Math.max(0, (box.value.h - size.value.h - (props.count > 1 ? DOTS_H : 0)) / 2));

/** 앞에 놓인 카드(차례). 공유 메뉴가 이 카드에서 열린다 */
const active = defineModel<number>("active", { default: 0 });
watch(
  () => props.count,
  () => (active.value = 0),
);

// 나란히, 겹쳐 펼치기에서 카드 i의 자리. 펼칠 때는 맨 위로 올라온 카드에서 멀수록 아래에 깔리고, 가운데에서 멀수록 기울고 조금 내려간다
function placeOf(i: number) {
  const { w, h } = size.value;
  const n = props.count;
  const step = mode.value === "row" ? w + ROW_GAP : Math.min(w * FAN_STEP_MAX, n > 1 ? (room.value - w) / (n - 1) : 0);
  const span = w + (n - 1) * step;
  const left = (box.value.w - span) / 2 + i * step;
  const off = i - (n - 1) / 2;
  const fan = mode.value === "fan";
  const lift = fan && active.value === i ? -12 : 0;
  return {
    left: `${left}px`,
    width: `${w}px`,
    height: `${h}px`,
    "--w": `${w}px`,
    zIndex: String(n - Math.abs(i - active.value)),
    transform: fan ? `translateY(${Math.abs(off) * 10 + lift}px) rotate(${off * FAN_TURN}deg)` : "none",
  };
}
// 마우스를 올리면 맨 위로(터치는 누를 때 click으로)
function hover(e: PointerEvent, i: number) {
  if (e.pointerType === "mouse" && mode.value === "fan") active.value = i;
}

// 슬라이드: 가운데에 가장 가까운 카드가 지금 카드. 점, 옆 카드, 좌우 버튼을 누르면 그 카드로 넘긴다.
// 넘어가는 동안(heading)은 지나가는 카드를 고르지 않는다. 버튼을 연달아 누르면 다음 칸을 가는 곳 기준으로 센다
let heading: number | null = null;
const cardAtScroll = (el: HTMLElement) => Math.min(props.count - 1, Math.max(0, Math.round(el.scrollLeft / (size.value.w + SLIDE_GAP))));
function onScroll() {
  const el = trackEl.value;
  if (!el) return;
  const at = cardAtScroll(el);
  if (heading !== null) {
    if (at === heading) heading = null;
    return;
  }
  active.value = at;
}
// 스크롤이 멈추거나 손가락, 마우스로 직접 잡으면 가던 곳을 잊고 지금 자리의 카드를 고른다
function onScrollEnd() {
  heading = null;
  onScroll();
}
// 방향키: 옆 카드로(스테이지는 버튼 위의 방향키를 넘김에 쓰지 않는다)
function onKey(e: KeyboardEvent) {
  const step = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
  const to = active.value + step;
  if (!step || to < 0 || to >= props.count) return;
  e.preventDefault();
  active.value = to;
  if (mode.value === "slide") go(to);
  rootEl.value?.querySelectorAll<HTMLElement>("[data-card]")[to]?.focus({ preventScroll: mode.value === "slide" });
}
function go(i: number) {
  const el = trackEl.value;
  if (!el || i < 0 || i >= props.count) return;
  active.value = i;
  heading = cardAtScroll(el) === i ? null : i;
  el.scrollTo({ left: i * (size.value.w + SLIDE_GAP), behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}
</script>

<style scoped>
.slide-track {
  inset-inline: calc(-1 * var(--bleed, 0px));
}
.deck-card {
  transition:
    transform 420ms var(--ease-spring),
    left 420ms var(--ease-spring);
}
.dot {
  background: currentColor;
}
.no-scrollbar {
  scrollbar-width: none;
}
</style>
