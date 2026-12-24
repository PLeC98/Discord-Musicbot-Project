<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 언어 이름을 둥근 통에 감은 휠. 가운데가 고를 언어이고 멀수록 돌아가며 흐려진다. 끝과 처음이 이어진다.
       끌기, 마우스 휠, 화살표 키로 돌리고, 다른 이름을 누르면 그 이름이 가운데로 온다. 가운데를 누르거나 Enter 면 고른다. 글자 키는 그 글자로 시작하는 이름으로 간다 -->
  <div
    class="group relative w-full max-w-68 h-[clamp(12rem,32vh,15.5rem)] overflow-hidden select-none touch-none cursor-grab active:cursor-grabbing outline-none perspective-[60rem] mask-[linear-gradient(to_bottom,transparent,black_30%,black_70%,transparent)]"
    role="spinbutton"
    tabindex="0"
    aria-label="Language"
    :aria-valuenow="modelValue + 1"
    :aria-valuemin="1"
    :aria-valuemax="choices.length"
    :aria-valuetext="choices[modelValue].name"
    @wheel.prevent="onWheel"
    @keydown="onKey"
    @pointerdown="down"
    @pointermove="move"
    @pointerup="up"
    @pointercancel="cancel"
    @focus="emit('touched')"
    @click="(tapped || !$event.detail) && emit('pick')"
  >
    <div class="absolute inset-x-0 top-1/2 h-12 -translate-y-1/2 rounded-full bg-primary group-focus-visible:ring-3 ring-inset ring-on-primary/50"></div>
    <div v-for="row in rows" :key="row.slot" :lang="row.one.tag" aria-hidden="true" class="absolute inset-x-0 top-1/2 -mt-6 h-12 flex items-center justify-center px-12 text-lg whitespace-nowrap backface-hidden" :class="row.center ? 'font-semibold text-on-primary' : 'font-medium text-on-surface'" :style="row.style">
      {{ row.one.name }}
    </div>
    <Icon name="arrow_forward" :size="20" class="absolute right-4 top-1/2 -translate-y-1/2 text-on-primary pointer-events-none" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import Icon from "../components/BaseIcon.vue";
import { reducedMotion } from "../composables/frame-clock.ts";
import type { LanguageChoice } from "../../../src/dashboard/contract/setup.ts";

/** modelValue: 가운데 언어의 자리. 밖에서 바꾸면 가까운 쪽으로 돌아간다 */
const props = defineProps<{ choices: readonly LanguageChoice[]; modelValue: number }>();
/** touched: 사람이 돌리거나 포커스했다, pick: 가운데 언어로 정했다 */
const emit = defineEmits<{ "update:modelValue": [i: number]; touched: []; pick: [] }>();

/** 한 줄이 차지하는 각도(도)와 통의 반지름(px). 가운데 둘레의 줄 간격이 48px 쯤 된다 */
const TURN = 20;
const RADIUS = 140;
/** 가운데에서 위아래로 그리는 줄 수. 그 너머는 통의 뒷면이다 */
const SIDE = 4;
/** 끌 때 한 줄로 치는 거리(px) */
const ROW_PX = 48;
/** M3E 공간 스프링 default(감쇠비 0.8, 강성 380) */
const STIFF = 380;
const DAMP = 2 * 0.8 * Math.sqrt(STIFF);
/** 놓은 뒤 그 빠르기로 더 도는 시간(초) */
const COAST = 0.22;
/** 마우스 휠 한 칸으로 치는 양. 잘게 오는 터치패드는 모아서 센다 */
const NOTCH = 40;

const count = computed(() => props.choices.length);
const wrap = (i: number) => ((i % count.value) + count.value) % count.value;

// 끝없이 늘어나는 줄 번호. 나머지가 언어의 자리다
const at = ref(props.modelValue);
let goal = props.modelValue;
let speed = 0;

const rows = computed(() => {
  const near = Math.round(at.value);
  return Array.from({ length: SIDE * 2 + 1 }, (_, k) => {
    const slot = near - SIDE + k;
    const off = slot - at.value;
    const angle = Math.max(-90, Math.min(90, off * TURN));
    const y = Math.sin((angle * Math.PI) / 180) * RADIUS;
    return { slot, one: props.choices[wrap(slot)], center: Math.abs(off) < 0.5, style: { transform: `translateY(${y.toFixed(2)}px) rotateX(${(-angle).toFixed(2)}deg)`, opacity: String(Math.max(0, 1 - Math.abs(off) * 0.24).toFixed(3)) } };
  });
});

let frame = 0;
let last = 0;
function tick(now: number) {
  const seconds = Math.min(now - last, 32) / 1000;
  last = now;
  speed += (STIFF * (goal - at.value) - DAMP * speed) * seconds;
  at.value += speed * seconds;
  if (Math.abs(goal - at.value) < 0.002 && Math.abs(speed) < 0.02) {
    at.value = goal;
    speed = 0;
    frame = 0;
    return;
  }
  frame = requestAnimationFrame(tick);
}
function stop() {
  cancelAnimationFrame(frame);
  frame = 0;
}
/** 줄 번호 to 로 돌린다 */
function spin(to: number) {
  goal = to;
  if (reducedMotion.value) at.value = to;
  else if (!frame) {
    last = performance.now();
    frame = requestAnimationFrame(tick);
  }
  if (wrap(to) !== props.modelValue) emit("update:modelValue", wrap(to));
}
watch(
  () => props.modelValue,
  (i) => {
    if (wrap(goal) === i) return;
    let by = wrap(i - goal);
    if (by > count.value / 2) by -= count.value;
    spin(goal + by);
  },
);

let rolled = 0;
let rolledAt = 0;
function onWheel(e: WheelEvent) {
  emit("touched");
  if (e.timeStamp - rolledAt > 200) rolled = 0;
  rolledAt = e.timeStamp;
  const dy = e.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? e.deltaY : e.deltaY * NOTCH;
  rolled = Math.abs(dy) >= NOTCH ? Math.sign(dy) * NOTCH : rolled + dy;
  if (Math.abs(rolled) < NOTCH) return;
  spin(goal + Math.sign(rolled));
  rolled = 0;
}

/** 견줄 글자만: 대소문자와 붙은 부호를 뗀다 */
const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
function onKey(e: KeyboardEvent) {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1, PageDown: SIDE, PageUp: -SIDE }[e.key];
  if (e.key === "Enter" || e.key === " ") emit("pick");
  else if (step) spin(goal + step);
  else if ([...e.key].length === 1) {
    const by = Array.from({ length: count.value }, (_, k) => k + 1).find((k) => plain(props.choices[wrap(goal + k)].name).startsWith(plain(e.key)));
    if (by) spin(goal + (by > count.value / 2 ? by - count.value : by));
  } else return;
  emit("touched");
  e.preventDefault();
}

let drag: { y: number; at: number; moved: boolean; last: number; time: number; speed: number } | null = null;
/** 가운데를 끌지 않고 눌렀다 뗐다(스크린 리더가 누른 click 은 포인터 없이 오고 detail 이 0 이다). 고르는 것은 뒤따르는 click 에서 한다: 떼는 순간 고르면 이 화면이 비키고, 그 click 이 새 화면의 같은 자리를 누른다 */
let tapped = false;
function down(e: PointerEvent) {
  tapped = false;
  if (e.button !== 0) return;
  emit("touched");
  stop();
  speed = 0;
  drag = { y: e.clientY, at: at.value, moved: false, last: e.clientY, time: e.timeStamp, speed: 0 };
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
}
function move(e: PointerEvent) {
  if (!drag) return;
  if (Math.abs(e.clientY - drag.y) > 4) drag.moved = true;
  if (!drag.moved) return;
  const seconds = Math.max(1, e.timeStamp - drag.time) / 1000;
  drag.speed = drag.speed * 0.6 + ((drag.last - e.clientY) / ROW_PX / seconds) * 0.4;
  Object.assign(drag, { last: e.clientY, time: e.timeStamp });
  at.value = drag.at + (drag.y - e.clientY) / ROW_PX;
}
function up(e: PointerEvent) {
  const held = drag;
  drag = null;
  if (!held) return;
  if (held.moved) {
    // 멈췄다가 놓았으면 더 돌지 않는다
    speed = e.timeStamp - held.time > 80 ? 0 : held.speed;
    return spin(Math.round(at.value + speed * COAST));
  }
  // 누른 높이의 줄. 가운데면 고르고, 아니면 그 줄을 가운데로
  const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
  const y = Math.max(-1, Math.min(1, (e.clientY - box.top - box.height / 2) / RADIUS));
  const by = Math.round((Math.asin(y) * 180) / Math.PI / TURN);
  tapped = !by;
  spin(Math.round(at.value) + by);
}

/** 시스템이 제스처를 가져갔다. 줄 사이에 걸친 채 멈추지 않게 가까운 줄로 */
function cancel() {
  drag = null;
  spin(Math.round(at.value));
}

onMounted(() => (at.value = goal = props.modelValue));
onUnmounted(stop);
</script>
