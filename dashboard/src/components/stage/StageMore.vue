<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 리캡 이야기의 더 보기: 장면이 다섯 줄 남짓만 보여 준 순위를 펼친다. 열린 동안 이야기는 저절로 넘어가지 않는다.
     휴대폰(sheet)은 스테이지 아래에서 올라오는 손잡이 달린 시트(폭은 640px까지)로, 반과 끝까지 두 단계이고 반 아래로 내리면 닫힌다(대기열 시트와 같은 제스처).
     시트 안의 탭, 드래그, 스크롤은 스테이지 넘김으로 전달되지 않는다. 그 밖의 화면은 가운데 팝업이다.
     바깥 막, 닫기, Esc, 기기의 뒤로 가기로 닫는다 -->
<template>
  <BaseDialog v-if="!sheet" :open="more !== null" width="md" padding="none" class="max-h-[calc(100dvh-2rem)] flex flex-col text-on-surface" :aria-label="more?.title" @close="emit('close')">
    <template v-if="more">
      <header class="flex items-center gap-2 pl-6 pr-3 pt-4 pb-2">
        <h3 class="flex-1 text-lg font-round font-semibold">{{ more.title }}</h3>
        <button type="button" :class="iconButton(40, 'plain')" :aria-label="S.close" v-tooltip="S.close" @click="emit('close')"><Icon name="close" /></button>
      </header>
      <StageMoreList class="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 pb-4" :rows="more.rows" :playing="playing" @pick="emit('pick', $event)" />
    </template>
  </BaseDialog>
  <!-- 막은 이야기의 위, 아래 띠(z-30)까지 덮는다(아래 띠의 다음 버튼이 목록 위에 겹치지 않게) -->
  <Transition v-else name="more-sheet" :duration="{ enter: 460, leave: 220 }">
    <div v-if="more" ref="wrap" class="absolute inset-0 z-40" data-story-controls @pointerdown.stop @pointermove.stop @pointerup.stop @click.stop>
      <div class="more-scrim absolute inset-0 bg-black/50" :style="{ opacity: scrim }" @click="emit('close')"></div>
      <section role="dialog" :aria-label="more.title" class="more-panel sheet-skirt absolute inset-x-0 bottom-0 mx-auto max-w-160 flex flex-col rounded-t-2xl bg-surface-container-low text-on-surface shadow-[0_-2px_12px_rgb(0_0_0/0.18)]" :class="{ settle: dragH === null }" :style="{ height: `${tall}px`, '--y': `${tall - visible}px` }">
        <header ref="head" class="shrink-0 touch-none select-none cursor-grab active:cursor-grabbing" @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="up">
          <!-- 손잡이(M3 32×4px) -->
          <div class="flex justify-center pt-3 pb-1"><span class="w-8 h-1 rounded-full bg-on-surface-variant/40"></span></div>
          <div class="flex items-center gap-2 pl-5 pr-3 pb-2">
            <h3 class="flex-1 text-lg font-round font-semibold">{{ more.title }}</h3>
            <button type="button" :class="iconButton(40, 'plain')" :aria-label="S.close" @pointerdown.stop @click="emit('close')"><Icon name="close" /></button>
          </div>
        </header>
        <StageMoreList ref="list" class="flex-1 min-h-0 px-3 pb-[calc(1.25rem+env(safe-area-inset-bottom))]" :class="whole ? 'overflow-y-auto overscroll-contain' : 'overflow-hidden touch-none'" :rows="more.rows" :playing="playing" @pick="emit('pick', $event)" @pointerdown="bodyDown" @pointermove="move" @pointerup="up" @pointercancel="up" @touchstart="touchStart" @touchmove="touchMove" @touchend="touchEnd" @touchcancel="touchEnd" @wheel="wheel" />
      </section>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from "vue";
import Icon from "../../components/BaseIcon.vue";
import BaseDialog from "../../components/BaseDialog.vue";
import StageMoreList from "./StageMoreList.vue";
import { iconButton } from "../../utils/icon-button.ts";
import { useCloseLayer } from "../../composables/close-layer.ts";
import { text } from "../../text/index.ts";
import type { More } from "../../utils/story-view.ts";
const S = text.listeningRecap.story;

/** more: 펼칠 목록(null은 닫힘), playing: 지금 재생 중인 곡의 줄 키, sheet: 휴대폰 시트(아니면 팝업)로 연다 */
const props = defineProps<{ more: More | null; playing: string | null; sheet: boolean }>();
/** close: 닫기, pick: 그 줄의 곡 듣기 */
const emit = defineEmits<{ close: []; pick: [key: string] }>();

// Esc, 기기의 뒤로 가기는 최상위 레이어인 시트부터 닫는다(팝업은 BaseDialog가 똑같이 처리한다).
useCloseLayer(
  computed(() => props.sheet && props.more !== null),
  () => emit("close"),
);

// 시트의 높이
const wrap = ref<HTMLElement | null>(null);
const head = ref<HTMLElement | null>(null);
const list = ref<{ $el: HTMLElement } | null>(null);
const listEl = () => list.value?.$el ?? null;
/** 스테이지 높이, 시트 내용을 다 펼친 높이(px) */
const room = ref(0);
const natural = ref(0);
/** 끝까지 펼친 높이: 내용 높이까지, 스테이지 위 12px는 남긴다. 반: 스테이지의 60%(내용이 그보다 짧으면 내용 높이 한 단계) */
const tall = computed(() => Math.max(120, Math.min(natural.value || room.value, room.value - 12)));
const half = computed(() => Math.min(tall.value, Math.round(room.value * 0.6)));
const stop = ref<"half" | "full">("half");
/** 끝까지 펼쳤는가(이때만 목록이 스크롤된다) */
const whole = computed(() => stop.value === "full" || half.value >= tall.value);
/** 드래그하는 동안 보이는 높이(px, 아니면 null) */
const dragH = ref<number | null>(null);
const visible = computed(() => dragH.value ?? (whole.value ? tall.value : half.value));
const scrim = computed(() => Math.min(1, visible.value / Math.max(1, half.value)));

let sizer: ResizeObserver | null = null;
function measure() {
  room.value = wrap.value?.clientHeight ?? 0;
  natural.value = (head.value?.offsetHeight ?? 0) + (listEl()?.scrollHeight ?? 0);
}
// 연 채로 창 크기가 바뀌어 시트와 팝업이 갈리면 그때 다시 잰다
watch(
  () => [props.more, props.sheet] as const,
  async ([now, sheet]) => {
    sizer?.disconnect();
    if (!now || !sheet) return;
    stop.value = "half";
    dragH.value = null;
    await nextTick();
    measure();
    if (wrap.value) (sizer = new ResizeObserver(measure)).observe(wrap.value);
  },
);
onUnmounted(() => {
  sizer?.disconnect();
  cancelAnimationFrame(glide);
});

/** 놓은 높이 h, 속도 v(px/ms, 위로 튕기면 음수)로 단계를 정한다. 빠르게 튕기면 그 방향 단계로 정하고, 닫힘(0)에 가장 가까우면 닫는다 */
function settle(h: number, v: number) {
  const points = [...new Set([0, half.value, tall.value])].sort((a, b) => a - b);
  const to = v < -0.5 ? (points.find((p) => p > h + 1) ?? tall.value) : v > 0.5 ? ([...points].reverse().find((p) => p < h - 1) ?? 0) : points.reduce((a, b) => (Math.abs(b - h) < Math.abs(a - h) ? b : a));
  // 닫을 때는 놓은 자리를 그대로 두어 시트가 그 자리에서 마저 내려간다
  if (to === 0) return emit("close");
  stop.value = to >= tall.value ? "full" : "half";
  dragH.value = null;
}

// 드래그: 손잡이와 머리는 마우스와 터치 모두. 내용은 마우스만 여기서 받는다(터치는 아래 touch)
let start: { id: number; y: number; h: number; body: boolean } | null = null;
let moved = false;
let last = { y: 0, t: 0, v: 0 };
function down(e: PointerEvent) {
  if (e.button !== 0 && e.pointerType === "mouse") return;
  (e.currentTarget as Element).setPointerCapture(e.pointerId);
  start = { id: e.pointerId, y: e.clientY, h: visible.value, body: false };
  moved = false;
  last = { y: e.clientY, t: e.timeStamp, v: 0 };
}
function move(e: PointerEvent) {
  if (!start || e.pointerId !== start.id) return;
  const dy = e.clientY - start.y;
  if (!moved && Math.abs(dy) < 6) return;
  // 내용에서 눌렀으면 움직이기 시작할 때 잡는다(듣기 버튼을 누르면 그대로 동작하게)
  if (!moved && start.body) (e.currentTarget as Element).setPointerCapture(e.pointerId);
  moved = true;
  dragH.value = Math.min(tall.value, Math.max(0, start.h - dy));
  const dt = e.timeStamp - last.t;
  if (dt > 0) last = { y: e.clientY, t: e.timeStamp, v: (e.clientY - last.y) / dt };
}
function up(e: PointerEvent) {
  if (!start || e.pointerId !== start.id) return;
  const was = start;
  start = null;
  if (moved) return settle(dragH.value ?? visible.value, last.v);
  // 머리를 눌렀을 때: 반과 끝까지를 오간다
  if (!was.body && half.value < tall.value) stop.value = stop.value === "half" ? "full" : "half";
}
const OWN = "button, a, input";
const ownControl = (target: EventTarget | null) => target instanceof Element && Boolean(target.closest(OWN));
function bodyDown(e: PointerEvent) {
  if (e.pointerType !== "mouse" || whole.value || e.button !== 0 || ownControl(e.target)) return;
  start = { id: e.pointerId, y: e.clientY, h: visible.value, body: true };
  moved = false;
  last = { y: e.clientY, t: e.timeStamp, v: 0 };
}

// 터치: 시트와 목록을 한 동작으로 잇는다.
// 끝까지 펼치기 전에는 시트가 따라 움직이고, 끝까지 닿은 뒤 남은 움직임은 같은 동작으로 목록을 스크롤한다(놓으면 그 속도로 관성 스크롤).
// 끝까지 펼친 뒤에는 목록 맨 위에서 아래로 드래그할 때만 시트가 내려가고, 그 외에는 브라우저가 스크롤한다. 첫 움직임에서 정한다
let touch: { y: number; h: number; top: number; mode: "sheet" | "native" | null; lastY: number; lastT: number; v: number } | null = null;
let glide = 0;
function touchStart(e: TouchEvent) {
  cancelAnimationFrame(glide);
  if (e.touches.length !== 1 || ownControl(e.target)) return void (touch = null);
  const y = e.touches[0]!.clientY;
  touch = { y, h: visible.value, top: listEl()?.scrollTop ?? 0, mode: null, lastY: y, lastT: e.timeStamp, v: 0 };
}
function touchMove(e: TouchEvent) {
  if (!touch || e.touches.length !== 1) return;
  const y = e.touches[0]!.clientY;
  const el = listEl();
  if (!touch.mode && !pickMode(e, touch, y, el)) return;
  if (touch.mode !== "sheet") return;
  if (e.cancelable) e.preventDefault();
  follow(touch, y, el);
  const dt = e.timeStamp - touch.lastT;
  if (dt > 0) touch = { ...touch, v: (y - touch.lastY) / dt, lastY: y, lastT: e.timeStamp };
}
// 첫 움직임에서 시트를 끌지 브라우저에 맡길지 정한다. 아직 정할 만큼 움직이지 않았으면 false
function pickMode(e: TouchEvent, t: NonNullable<typeof touch>, y: number, el: HTMLElement | null): boolean {
  const atTop = (el?.scrollTop ?? 0) <= 0;
  // 끝까지 펼친 채 맨 위에서 아래로 드래그하는 손짓은 첫 움직임부터 막는다(임계값을 기다리면 브라우저가 먼저 잡아 당겨서 새로고침이 걸린다)
  if (whole.value && y > t.y && atTop && e.cancelable) e.preventDefault();
  if (Math.abs(y - t.y) < 6) return false;
  t.mode = !whole.value || (atTop && y > t.y) ? "sheet" : "native";
  t.y = y;
  t.h = visible.value;
  t.top = el?.scrollTop ?? 0;
  return true;
}
// 시트가 손을 따라간다. 끝까지 펼친 뒤 남은 움직임은 목록을 스크롤한다
function follow(t: NonNullable<typeof touch>, y: number, el: HTMLElement | null) {
  let want = t.h - (y - t.y);
  if (want > tall.value) {
    if (el) el.scrollTop = t.top + (want - tall.value);
    want = tall.value;
  } else if (el && el.scrollTop !== t.top) el.scrollTop = t.top;
  dragH.value = Math.max(0, want);
}
function touchEnd() {
  const t = touch;
  touch = null;
  if (t?.mode !== "sheet") return;
  const h = dragH.value ?? visible.value;
  const el = listEl();
  if (h >= tall.value - 1 && el && el.scrollTop > t.top) {
    stop.value = "full";
    dragH.value = null;
    coast(el, -t.v);
  } else settle(h, t.v);
}
/** 목록 관성: 속도 v(px/ms, 아래로 스크롤하면 양수)를 프레임마다 줄여 가며 스크롤한다 */
function coast(el: HTMLElement, v: number) {
  let speed = v * 16;
  const step = () => {
    if (Math.abs(speed) < 0.5) return;
    el.scrollTop += speed;
    speed *= 0.95;
    glide = requestAnimationFrame(step);
  };
  glide = requestAnimationFrame(step);
}
/** 끝까지 펼치기 전에 휠을 내리면 끝까지 */
function wheel(e: WheelEvent) {
  if (whole.value || e.deltaY <= 0) return;
  e.preventDefault();
  stop.value = "full";
}
</script>

<style scoped>
/* 시트의 위치: 다 펼친 높이에서 내린 거리(--y). 드래그하는 동안은 포인터를 바로 따라가고, 놓은 뒤에만 미끄러진다 */
.more-panel {
  translate: 0 var(--y, 0px);
}
.more-panel.settle {
  transition: translate 460ms var(--ease-spring);
}
/* 막은 서서히 바뀌고, 시트는 미끄러진다. 드래그해서 내려 닫으면 그 자리에서 마저 내려간다 */
.more-sheet-enter-active > .more-scrim {
  transition: opacity 250ms var(--ease-effects);
}
.more-sheet-enter-active > section {
  transition: translate 460ms var(--ease-spring);
}
.more-sheet-leave-active > .more-scrim {
  transition: opacity 160ms var(--ease-effects);
}
.more-sheet-leave-active > section {
  transition: translate 220ms var(--ease-accelerate);
}
.more-sheet-enter-from > .more-scrim,
.more-sheet-leave-to > .more-scrim {
  opacity: 0 !important;
}
.more-sheet-enter-from > section,
.more-sheet-leave-to > section {
  translate: 0 100% !important;
}
@media (prefers-reduced-motion: reduce) {
  .more-panel.settle,
  .more-sheet-enter-active > *,
  .more-sheet-leave-active > * {
    transition: none;
  }
}
</style>
