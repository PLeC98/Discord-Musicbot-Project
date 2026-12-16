<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 리캡 이야기의 가수 카드 팩. 박자 0은 닫힌 팩(그달 모양이 찍힌 불투명 봉투, 점선과 홈이 뜯는 선), 박자 1부터 카드(5위부터, 1위 가수가 팩의 끝).
     닫힌 팩은 가끔 몸을 흔들고 절취선을 따라 빛이 지나간다. 옆으로 끌면 손을 따라 뜯김 앞머리가 오가고, 뜯긴 쪽부터 띠가 말려 올라간다. 덜 뜯고 놓으면 띠가 제자리로 돌아간다.
     충분히 끌거나 누르거나 다음으로 넘기면 남은 띠가 저절로 뜯긴다. 띠가 날아가면 카드 더미가 봉투 입구로 올라오고, 봉투가 아래로 빠지는 동안 더미가 제자리에 내려앉는다.
     닫힌 팩과 연 뒤의 더미는 같은 자리, 같은 크기다. 카드는 앞면으로 쌓여 있어 다음 카드가 바로 밑에 보인다. 앞 카드를 왼쪽으로 밀면 손을 따라가다 스테이지 밖으로 날아가고 밑 카드가 그만큼 올라온다.
     오른쪽으로 밀면 앞 카드가 날아갔던 왼쪽에서 손을 따라 돌아온다(turn -1). 1위 카드만 엎어 두었다가 혼자 남으면 한 박 쉬고 뒤집힌다.
     넘기는 법은 팩 아래에 잠깐 뜨는 안내가 알린다(한 번 해 보면 다시 띄우지 않는다). 세로 넘김은 스테이지가 맡는다(끄는 축이 가로로 정해진 뒤에만 포인터를 잡는다) -->
<template>
  <div class="absolute flex flex-col items-center justify-center" :style="{ left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px`, paddingTop: `${EMERGE_LIFT * DH * (packW / DW)}px` }">
    <div ref="deck" class="relative touch-pan-y deck-space" :class="{ dragging: dragX !== 0, grab: !touch && !busy }" data-own-pointer :style="{ width: `${DW}px`, height: `${DH}px`, zoom: packW / DW, '--read-floor': readFloor(packW / DW), transform: `rotate(${tilt}deg)` }" @pointerdown="dragStart" @pointermove="dragMove" @pointerup="dragEnd" @pointercancel="dragCancel">
      <!-- 1위 카드가 뒤집힐 때 카드 뒤에서 번지는 빛 -->
      <div v-if="revealing && !still" class="absolute halo pointer-events-none"></div>
      <!-- 카드 더미: 지금 카드, 바로 밑 카드, 그 밑 가장자리 둘. 여는 동안은 봉투 안에 모여 있다가 입구로 올라온다 -->
      <div v-if="card" class="absolute inset-0" :class="{ 'emerge-clip': tearing }" :style="{ '--emerge-at': `${emergeAt}ms` }">
        <div class="absolute inset-0" :class="{ emerge: tearing }">
          <div v-for="c in stack" :key="c.card.place" class="absolute inset-0 slot" :class="[c.role, { back: c.role === 'top' && returning }]" :style="c.style">
            <div class="absolute inset-0 flipper" :class="{ down: c.down, 'flip-top': c.flip }">
              <div class="absolute inset-0 side">
                <StagePackFace :card="c.card" :facts="c.copy.lines" :joke="c.copy.joke" :shape="shape" :still="still" :face="face" />
              </div>
              <div v-if="c.card === lastCard" class="absolute inset-0 side side-back">
                <StagePackFace :card="c.card" :facts="[]" :shape="shape" back />
              </div>
            </div>
          </div>
        </div>
      </div>
      <!-- 오른쪽으로 끄는 동안 왼쪽에서 따라 들어오는 앞 카드 -->
      <div v-if="pulled" class="absolute inset-0" :style="{ zIndex: 32, transform: pulled.pose }">
        <StagePackFace :card="pulled.card" :facts="pulled.copy.lines" :joke="pulled.copy.joke" :shape="shape" :still="still" :face="face" />
      </div>

      <!-- 닫힌 팩. 여는 동안은 띠가 날아가고 봉투가 아래로 빠진다 -->
      <div v-if="!card || tearing" class="absolute inset-0" style="z-index: 40" :class="{ idle: !card && !still && front === 0 && dragX === 0 && !resealing, reseal: resealing }">
        <div class="absolute inset-0" :class="{ drop: dropping }">
          <svg class="absolute inset-0 size-full overflow-visible" viewBox="0 0 100 138" aria-hidden="true">
            <defs>
              <clipPath :id="clipId"><path :d="BODY" /></clipPath>
            </defs>
            <path :d="BODY" class="pack-fill" />
            <g :clip-path="`url(#${clipId})`">
              <path :d="packShape" class="pack-print" transform="translate(38 58)" />
            </g>
            <path v-if="perf" :d="perf" class="pack-perf" />
            <path v-if="torn" :d="torn" class="torn-edge" />
            <path v-if="!still && front === 0 && !tearing" d="M5,24H95" class="perf-sweep" />
            <path d="M100,20.5L95,24L100,27.5Z" class="pack-notch" />
            <path d="M0,20.5L5,24L0,27.5Z" class="pack-notch" />
          </svg>
          <div class="absolute inset-x-6 bottom-6 pack-ink">
            <div class="text-[length:max(var(--text-xs),var(--read-floor,0px))] leading-snug font-semibold opacity-80">{{ name }}</div>
            <div class="font-round font-[850] leading-[1.02] tracking-tight whitespace-nowrap" :style="{ fontSize: `${Math.min(46, Math.floor((DW - 48) / 5.2))}px` }">{{ text.recapStory.view.packArtists(cards.length) }}</div>
            <div class="mt-2 text-[length:max(var(--text-xs),var(--read-floor,0px))] leading-snug font-semibold opacity-80">{{ tagline }}</div>
          </div>
        </div>
        <!-- 열린 입구에서 새어 나오는 빛 -->
        <div v-if="flying && !still" class="absolute leak pointer-events-none" :style="{ top: `${DH * 0.17 - 110}px` }"></div>
        <!-- 위 띠: 조각마다 뜯김 앞머리 뒤에서 말려 올라간다. 다 뜯기면 한 덩어리로 날아간다 -->
        <svg class="absolute inset-0 size-full overflow-visible pointer-events-none" viewBox="0 0 100 138" aria-hidden="true">
          <defs>
            <clipPath v-for="k in SEGS" :id="`${clipId}-${k}`" :key="k"><rect :x="(k - 1) * SEG_W - 0.2" y="-4" :width="SEG_W + 0.4" height="30" /></clipPath>
            <radialGradient :id="`${clipId}-glow`">
              <stop offset="0" class="glow-core" />
              <stop offset="1" class="glow-core" stop-opacity="0" />
            </radialGradient>
          </defs>
          <g class="pack-strip" :class="{ fly: flying }" :style="{ '--dir': side, transformOrigin: side > 0 ? '100% 100%' : '0% 100%' }">
            <g v-for="(s, k) in segments" :key="k" :transform="s.t" :clip-path="`url(#${clipId}-${k + 1})`">
              <path :d="STRIP" class="pack-fill" />
              <path d="M8,6H92" class="pack-crimp" />
              <path v-if="s.shade > 0" :d="STRIP" class="strip-shade" :opacity="s.shade" />
            </g>
          </g>
          <circle v-if="front > 0 && front < 100 && !flying && !still" :cx="frontX" cy="24" r="9" :fill="`url(#${clipId}-glow)`" class="front-glow" />
        </svg>
      </div>

      <!-- 터지는 조각: 팩이 뜯길 때 입구에서, 1위 카드가 뒤집힐 때 카드 가운데에서 -->
      <div v-if="burst" :key="burst.key" class="absolute pointer-events-none" :style="{ left: '50%', top: `${burst.y}px`, zIndex: 50 }">
        <svg v-for="(p, i) in SPARKS" :key="i" class="absolute spark overflow-visible" :style="{ '--x': `${p.x}px`, '--y': `${p.y}px`, '--r': `${p.r}deg`, width: `${p.s}px`, height: `${p.s}px`, left: `${-p.s / 2}px`, top: `${-p.s / 2}px`, animationDelay: `${burst.at}ms` }" viewBox="0 0 100 100" aria-hidden="true">
          <path :d="pipShape" :class="i % 3 === 0 ? 'spark-a' : i % 3 === 1 ? 'spark-b' : 'spark-c'" />
        </svg>
      </div>
    </div>
    <!-- 넘기는 법: 팩 아래에 띄우는 한 줄 안내. 팩의 띠가 빛으로 뜯는 자리를 보여 주므로 움직이는 표시는 두지 않는다. 자리는 늘 비워 두어 안내가 떠도 팩 위치가 움직이지 않는다 -->
    <div class="shrink-0 grid place-items-center" :style="{ height: `${HINT * scale()}px` }">
      <Transition name="hint">
        <p v-if="hint" :key="hint" class="text-sm font-semibold hint-line" :style="{ zoom }">{{ hint === "swipe" ? HINT_TEXT.swipe : HINT_TEXT.tear }}</p>
      </Transition>
    </div>
  </div>
</template>

<script lang="ts">
/** 이번 화면에서 사용자가 해 본 조작. 해 본 조작의 안내는 다시 띄우지 않는다(이야기를 다시 봐도) */
const learned = { tear: false, swipe: false };
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from "vue";
import { pathOf, radiiOf, type ShapeName } from "../../../../src/rules/recap-shapes.ts";
import type { Copy } from "../../utils/story-plan.ts";
import type { PackCard } from "../../utils/story-plan.ts";
import { readFloor, type Box } from "./stage-layout.ts";
import StagePackFace from "./StagePackFace.vue";
import { easeOut, stageAfter, stageNow } from "./stage-time.ts";
import { text } from "../../text/index.ts";

/**
 * step: 0 닫힘, 1부터 카드(cards 차례, 5위부터), copy: 지금 카드의 글(lines가 사실 칩), copies: 박자마다의 글(밑 카드, 끌어 돌아오는 앞 카드), tagline: 닫힌 팩의 한 줄, tilt: 기울기(도),
 * instant: 움직임 없이 끝 모습(뒤로 넘겨 돌아온 박자), frozen: 드래그하는 동안 따라오는 장(안내를 띄우지 않는다), face: 카드 앞면의 짜임.
 * shown 이벤트는 1위 카드가 뒤집혀 다 보이게 되거나 다시 가려질 때. fx는 뜯김, 뒤집힘, 1위 공개의 순간(소리, 진동은 스테이지가 낸다)
 */
const props = defineProps<{ cards: PackCard[]; step: number; copy: Copy; copies: Copy[]; name: string; tagline: string; shape: ShapeName; zoom: number; box: Box; tilt: number; still: boolean; instant: boolean; frozen?: boolean; face: "window" | "badge"; rush?: number }>();
const emit = defineEmits<{ open: []; turn: [dir: 1 | -1]; fx: [kind: "tear" | "flip" | "top"]; shown: [on: boolean]; busy: [on: boolean] }>();
const clipId = `pack-${useId()}`;
// 팩 그림의 좌표(viewBox 100 × 138): 몸통은 절취선(y 24) 아래, 위 띠는 그 위
const BODY = "M0,24H100V128a10,10 0 0 1 -10,10H10a10,10 0 0 1 -10,-10Z";
const STRIP = "M0,24V10a10,10 0 0 1 10,-10H90a10,10 0 0 1 10,10V24Z";

const card = computed(() => (props.step >= 1 ? (props.cards[props.step - 1] ?? null) : null));
const lastCard = computed(() => props.cards[props.cards.length - 1] ?? null);
// 팩과 카드는 폭 DW(px)로 짜고 실제 폭(packW)에 맞춰 통째로 줄이고 늘린다. 좁은 스테이지에서 카드 안의 글이 카드 밖으로 밀리지 않게
const DW = 280;
const DH = Math.round(DW * 1.4);
/** 팩 아래 넘기는 법 안내 영역(짜는 폭 기준 px). 안내가 없어도 비워 두고, 글은 가운데 정렬해 팩과 약 26px 띄운다 */
const HINT = 72;
/** 구멍이 가로로 길 때 팩과 카드를 장 배율보다 더 키울 수 있는 상한 배수. 세로 카드가 높이를 채운다 */
const PACK_GROW = 1.4;
/** 여는 동안 더미가 입구 위로 올라오는 높이(DH에 대한 비율). emerge 키프레임의 translateY(-15%)와 같이 바꾼다. 그만큼 위를 비워 구멍 위쪽 끝에서 잘리지 않게 한다 */
const EMERGE_LIFT = 0.15;
const packW = computed(() => {
  const tall = DH * (1 + EMERGE_LIFT) + HINT;
  return Math.min(DW * props.zoom * (props.box.w > props.box.h ? PACK_GROW : 1), props.box.w * 0.86, (props.box.h / tall) * DW);
});
const packShape = computed(() => pathOf(radiiOf(props.shape), 96, 12));
const pipShape = computed(() => pathOf(radiiOf(props.shape), 100));

// 여는 차례(ms): 남은 띠가 저절로 뜯기고(다 남았으면 ZIP_MS), 띠가 날아가며 입구에서 빛이 새고, 더미가 입구로 올라온 뒤(EMERGE_AT부터)
// 봉투가 아래로 빠지고(DROP_AT부터 DROP_MS) 더미가 내려앉는다(EMERGE_MS 안에 끝)
const ZIP_MS = 300;
const EMERGE_AT = 120;
const EMERGE_MS = 900;
const DROP_AT = 520;
const DROP_MS = 460;
/** 1위 카드: 혼자 남은 뒤 쉬는 박자, 돌며 뒤집히는 길이 */
const TOP_WAIT = 520;
const TOP_FLIP_MS = 1150;
const tearing = ref(false);
const flying = ref(false);
const dropping = ref(false);
const emergeAt = ref(0);
const revealing = ref(false);
/** 1위 카드를 이미 뒤집었다(뒤로 갔다 와도 다시 엎지 않는다) */
const shown = ref(props.step >= props.cards.length);
watch(shown, (on) => emit("shown", on), { immediate: true });
const burst = ref<{ key: number; y: number; at: number } | null>(null);
/** 날아가는 앞 카드. from, to: 시작과 끝 모습(transform), ms: 길이 */
const gone = ref<{ card: PackCard; copy: Copy; from: string; to: string; ms: number } | null>(null);
/** 오른쪽으로 밀어 돌아온 카드가 내려앉기 시작하는 모습(transform) */
const returning = ref<string | null>(null);
/** 첫 카드에서 뒤로 와 닫힌 팩이 다시 놓이는 중 */
const resealing = ref(false);
const RESEAL_MS = 360;
/** 걸어 둔 타이머. due: 실행할 시각(스테이지 시각), run: 목록에서 빠지며 할 일을 실행한다 */
type Due = { id: number; due: number; run: () => void };
const timers: Due[] = [];
// 팩을 여는 동안의 타이머는 따로 둔다. 뒤로 넘겨 닫힌 팩으로 돌아올 때만 끊는다
const openTimers: Due[] = [];
function schedule(list: Due[], ms: number, f: () => void) {
  const item = { id: 0, due: stageNow() + ms / speed } as Due;
  item.run = () => {
    const i = list.indexOf(item);
    if (i >= 0) list.splice(i, 1);
    f();
  };
  item.id = stageAfter(ms / speed, item.run);
  list.push(item);
}
const later = (ms: number, f: () => void) => schedule(timers, ms, f);
const laterOpen = (ms: number, f: () => void) => schedule(openTimers, ms, f);
const clear = () => timers.splice(0).forEach((t) => clearTimeout(t.id));
const clearOpen = () => openTimers.splice(0).forEach((t) => clearTimeout(t.id));

// 서두르기: 여는 동안이나 1위 카드가 뒤집히기 전(busy)에는 다음 카드로 넘기지 않고, 넘기려 하면(드래그, 휠, 키, 버튼) 남은 움직임을 RUSH배로 빨리 감는다
const RUSH = 4;
let speed = 1;
const deck = ref<HTMLElement | null>(null);
const busy = computed(() => !props.still && !props.instant && (tearing.value || (props.step === props.cards.length && props.step > 0 && !shown.value)));
watch(
  busy,
  (on) => {
    if (!on) speed = 1;
    emit("busy", on);
  },
  { immediate: true },
);
const quicken = () => deck.value?.getAnimations({ subtree: true }).forEach((a) => (a.playbackRate = speed));
function hurry() {
  if (!busy.value || speed > 1) return;
  speed = RUSH;
  const now = stageNow();
  for (const t of [...timers, ...openTimers]) {
    clearTimeout(t.id);
    const left = Math.max(0, t.due - now) / RUSH;
    t.due = now + left;
    t.id = stageAfter(left, t.run);
  }
  quicken();
}
watch(() => props.rush, hurry);
// 서두르는 동안 새로 시작한 움직임(봉투 빠지기, 뒤집기, 빛)도 같은 배로 빨리 감는다
watch([flying, dropping, revealing, burst], () => speed > 1 && quicken(), { flush: "post" });
onBeforeUnmount(() => {
  if (busy.value) emit("busy", false);
  clear();
  clearOpen();
  cancelAnimationFrame(frontRaf);
  clearTimeout(hintTimer);
});

/** 터지는 조각 열둘의 날아갈 자리(px), 회전(도), 크기(px). 고르게 퍼지되 같은 모양으로 보이지 않게 각도와 거리를 섞는다 */
const SPARKS = Array.from({ length: 12 }, (_, i) => {
  const a = (i / 12) * Math.PI * 2 + (i % 2 ? 0.18 : -0.12);
  const d = 120 + ((i * 37) % 70);
  return { x: Math.round(Math.cos(a) * d), y: Math.round(Math.sin(a) * d * 0.8 - 30), r: (i * 67) % 360, s: 14 + ((i * 5) % 12) };
});

// 뜯김. front: 뜯기 시작한 끝에서 잰 앞머리(0 ~ 100, 팩 그림 좌표), side: 뜯는 쪽(1이면 왼쪽 끝부터 오른쪽으로)
const front = ref(0);
const side = ref<1 | -1>(1);
const frontX = computed(() => (side.value > 0 ? front.value : 100 - front.value));
/** 띠를 나눈 조각 수. 많을수록 말림이 매끄럽다 */
const SEGS = 28;
const SEG_W = 100 / SEGS;
/** 뜯긴 띠가 말리는 반지름(팩 그림 좌표)과 가장 많이 젖혀지는 각(라디안). 그 뒤로는 곧게 선다 */
const CURL_R = 40;
const CURL_MAX = 1.2;
// 조각마다 앞머리에서 떨어진 길이만큼 원호를 따라 들리고 기운다. 앞머리 앞의 조각은 붙어 있다
const segments = computed(() =>
  Array.from({ length: SEGS }, (_, k) => {
    const d = side.value;
    const f = frontX.value;
    const ax = d > 0 ? (k + 1) * SEG_W : k * SEG_W;
    const s = d > 0 ? f - ax : ax - f;
    if (s <= 0) return { t: "", shade: 0 };
    const th = Math.min(s / CURL_R, CURL_MAX);
    let cx = f - d * CURL_R * Math.sin(th);
    let cy = 24 - CURL_R * (1 - Math.cos(th));
    const rest = s - CURL_R * th;
    if (rest > 0) {
      cx -= d * rest * Math.cos(CURL_MAX);
      cy -= rest * Math.sin(CURL_MAX);
    }
    return { t: `translate(${cx.toFixed(2)} ${cy.toFixed(2)}) rotate(${((d * th * 180) / Math.PI).toFixed(2)}) translate(${-ax.toFixed(2)} -24)`, shade: 0.16 * (th / CURL_MAX) };
  }),
);
// 남은 절취선(점선)과 뜯긴 자리(빛나는 단면)
const perf = computed(() => {
  if (front.value >= 100) return "";
  return side.value > 0 ? `M${Math.max(7, frontX.value).toFixed(2)},24H93` : `M7,24H${Math.min(93, frontX.value).toFixed(2)}`;
});
const torn = computed(() => (front.value <= 0 || props.still ? "" : side.value > 0 ? `M0,24H${frontX.value.toFixed(2)}` : `M${frontX.value.toFixed(2)},24H100`));
let frontRaf = 0;
/** 덜 뜯고 놓았을 때 띠가 제자리로 돌아가는 시간(ms) */
const SETTLE_MS = 300;
/** 앞머리를 0으로 되돌린다(종이가 탄력으로 붙듯 빠르게 시작해 감속한다). 다 돌아가면 뜯는 쪽을 다시 고를 수 있다 */
function settleFront() {
  cancelAnimationFrame(frontRaf);
  const from = front.value;
  const at = stageNow();
  const step = () => {
    const k = Math.min(1, (stageNow() - at) / SETTLE_MS);
    front.value = from * (1 - easeOut(k));
    if (k < 1) frontRaf = requestAnimationFrame(step);
  };
  frontRaf = requestAnimationFrame(step);
}
/** 앞머리를 to까지 ms 동안 옮긴다(뜯기가 빨라지듯 천천히 시작한다) */
function runFront(to: number, ms: number, done: () => void) {
  cancelAnimationFrame(frontRaf);
  const from = front.value;
  const at = stageNow();
  if (ms <= 0 || from >= to) {
    front.value = Math.max(from, to);
    return done();
  }
  // 진행은 프레임마다 지난 시간에 speed를 곱해 쌓는다(서두르면 남은 뜯기도 빨라진다)
  let k = 0;
  let last = at;
  const step = () => {
    const now = stageNow();
    k = Math.min(1, k + ((now - last) * speed) / ms);
    last = now;
    front.value = from + (to - from) * k * k * (3 - 2 * k);
    if (k < 1) frontRaf = requestAnimationFrame(step);
    else done();
  };
  frontRaf = requestAnimationFrame(step);
}

// 카드 더미. 밑 카드는 앞 카드를 왼쪽으로 끄는 만큼 앞자리로 올라온다
const lift = computed(() => (dragX.value < 0 && !props.still ? Math.min(1, -dragX.value / (DW * 0.9)) : 0));
/** k번째 밑 카드의 모습. 밑으로 갈수록 오른쪽 아래로 비켜 가장자리가 보인다. 여는 동안은 앞 카드 뒤에 모여 있다(봉투 밖으로 삐져나오지 않게) */
function underPose(k: number): string {
  if (tearing.value) return "none";
  const j = k - (k === 1 ? lift.value : 0);
  return `translate(${(j * 9).toFixed(1)}px, ${(j * 11).toFixed(1)}px) rotate(${(j * 2).toFixed(2)}deg) scale(${(1 - j * 0.05).toFixed(3)})`;
}
type Slot = { card: PackCard; copy: Copy; role: "top" | "under" | "deep" | "gone"; style: Record<string, string | number | undefined>; down: boolean; flip: boolean };
const stack = computed<Slot[]>(() => {
  const s = props.step;
  if (s < 1) return [];
  const out: Slot[] = [];
  const g = gone.value;
  if (g) out.push({ card: g.card, copy: g.copy, role: "gone", style: { zIndex: 30, "--from": g.from, "--to": g.to, "--ms": `${g.ms}ms` }, down: false, flip: false });
  for (let k = 0; k < 4; k++) {
    const c = props.cards[s - 1 + k];
    if (!c) break;
    out.push(slotOf(c, k, s - 1 + k));
  }
  return out;
});
// 더미의 k번째(0이 앞 카드) 카드 자리. i는 카드 차례
function slotOf(card: PackCard, k: number, i: number): Slot {
  const last = card === lastCard.value;
  const down = last && !shown.value && !revealing.value;
  if (k === 0) return { card, copy: props.copy, role: "top", style: { zIndex: returning.value ? 32 : 20, transform: cardPose.value, "--from": returning.value ?? undefined }, down, flip: last && revealing.value };
  return { card, copy: props.copies[i + 1] ?? props.copy, role: k === 1 ? "under" : "deep", style: { zIndex: 20 - k, transform: underPose(k) }, down, flip: false };
}
/** 넘긴 카드가 스테이지 밖까지 나가는 가로 거리(짜는 폭 px, 음수). 덱 가운데에서 스테이지 왼쪽 끝까지의 거리에 카드 폭을 더한다 */
const exitX = () => -((props.box.x + props.box.w / 2) / scale() + DW * 0.85);
/** 나가는 길 위의 모습. f: 0 제자리, 1 스테이지 밖. 넘기는 카드와 되돌아오는 카드가 같은 길을 오간다 */
function exitPose(y: number, f = 1): string {
  const x = exitX() * f;
  return `translate(${x.toFixed(0)}px, ${(y + x * 0.14).toFixed(0)}px) rotate(${(-26 * f).toFixed(2)}deg)`;
}

// 튕겨 나갈 카드는 바뀌기 전의 글을 쥐고 나간다
let lastCopy: Copy = props.copy;
watch(
  () => props.copy,
  (_, old) => (lastCopy = old),
  { flush: "sync" },
);
watch(
  () => props.step,
  (now, was) => onStep(now, was),
);
function onStep(now: number, was: number) {
  clear();
  // 여는 중에 카드를 넘기면 여는 움직임은 그대로 이어 간다(닫힌 팩으로 돌아오거나 움직임 없이 그릴 때만 끊는다)
  const opening = tearing.value && now >= 1 && !props.still && !props.instant;
  const thrown = settle(opening);
  learn(now, was);
  planHint();
  if (now === 0) return reseal(was);
  if (props.still || props.instant) return stillStep(now);
  if (now === was - 1) return comeBack(thrown);
  if (now !== was + 1) {
    if (now === props.cards.length) shown.value = true;
    return;
  }
  if (was === 0) open();
  // 봉투가 아직 빠지는 중이면 넘긴 카드를 날리지 않는다(봉투 옆으로 삐져나와 보인다). 더미가 다음 카드로 올라온다
  else if (!opening) throwCard(was, thrown);
  if (now === props.cards.length && !shown.value) revealLast();
}
// 박자가 바뀌면 지난 박자의 움직임을 걷는다. 놓아 넘긴 카드의 마지막 모습을 돌려준다
function settle(opening: boolean) {
  if (!opening) {
    clearOpen();
    flying.value = false;
    dropping.value = false;
  }
  revealing.value = false;
  gone.value = null;
  returning.value = null;
  burst.value = null;
  const thrown = released;
  released = null;
  resetDrag();
  return thrown;
}
// 어떻게 넘겼든(드래그, 탭, 휠, 키, 버튼) 한 번 넘겼으면 그 안내를 다시 띄우지 않는다.
// 휠, 키, 버튼으로 뜯었으면(팩을 직접 만지지 않았으면) 카드도 그렇게 넘기니 넘기기 안내도 함께 걷는다
function learn(now: number, was: number) {
  if (Math.min(now, was) === 0) {
    if (!learned.tear) learned.swipe = true;
    learned.tear = true;
  } else learned.swipe = true;
}
// 움직임 없이 그리는 박자: 여는 중이던 것도 다 연 모습으로
function stillStep(now: number) {
  tearing.value = false;
  if (now === props.cards.length) shown.value = true;
}
// 뒤로 넘긴 카드는 날아갔던 길로 돌아와 내려앉는다(끌어 왔으면 놓은 자리에서)
function comeBack(thrown: typeof released) {
  returning.value = thrown?.dir === 1 ? thrown.pose : exitPose(0);
  later(RETURN_MS, () => (returning.value = null));
}
function reseal(was: number) {
  tearing.value = false;
  front.value = 0;
  // 첫 카드에서 뒤로 오면 닫힌 팩이 제자리에 다시 놓인다
  if (was === 1 && !props.still && !props.instant) {
    resealing.value = true;
    later(RESEAL_MS, () => (resealing.value = false));
  }
}
function throwCard(was: number, thrown: typeof released) {
  const prev = props.cards[was - 1];
  if (!prev) return;
  const flung = thrown?.dir === -1 ? thrown : null;
  const ms = flung ? flung.ms : 380;
  gone.value = { card: prev, copy: lastCopy, from: flung ? flung.pose : "none", to: exitPose(flung ? flung.y : 0), ms };
  later(ms, () => (gone.value = null));
  emit("fx", "flip");
}
// 마지막 카드(1위)는 뒷면으로 오다가 잠시 뒤 뒤집힌다
function revealLast() {
  later(TOP_WAIT, () => (revealing.value = true));
  later(TOP_WAIT + TOP_FLIP_MS * 0.45, () => {
    emit("fx", "top");
    burst.value = { key: Date.now(), y: DH * 0.45, at: 0 };
  });
  later(TOP_WAIT + TOP_FLIP_MS, () => {
    shown.value = true;
    revealing.value = false;
  });
}
/** 팩 열기: 남은 띠를 뜯고, 띠가 날아가고, 더미가 입구로 올라오고, 봉투가 빠지며 더미가 내려앉는다 */
function open() {
  tearing.value = true;
  clearTimeout(hintTimer);
  hint.value = null;
  const zip = front.value >= 100 ? 0 : Math.round(ZIP_MS * (1 - front.value / 100)) + 80;
  emergeAt.value = zip + EMERGE_AT;
  runFront(100, zip, () => {
    flying.value = true;
    burst.value = { key: Date.now(), y: DH * 0.17, at: 0 };
    emit("fx", "tear");
  });
  laterOpen(zip + DROP_AT, () => (dropping.value = true));
  laterOpen(zip + Math.max(DROP_AT + DROP_MS, EMERGE_AT + EMERGE_MS), () => {
    tearing.value = false;
    flying.value = false;
    dropping.value = false;
    front.value = 0;
    planHint();
  });
}

// 넘기는 법 안내. 닫힌 팩은 잠깐 손대지 않으면 뜯는 법을, 카드는 더미가 다 내려앉은 뒤 미는 법을 띄운다. 조작을 시작하면 숨긴다.
// 마우스에서도 끌어서 뜯도록 안내한다(뜯는 손맛이 이 장면의 재미다). 클릭이나 탭으로도 뜯고 넘길 수 있지만 따로 안내하지 않는다
const touch = window.matchMedia?.("(pointer: coarse)").matches ?? true;
const HINT_TEXT = computed(() => text.recapStory.frame.packHint[touch ? "touch" : "mouse"]);
const TEAR_HINT_MS = 900;
const SWIPE_HINT_MS = 700;
const hint = ref<"tear" | "swipe" | null>(null);
let hintTimer = 0;
function planHint() {
  clearTimeout(hintTimer);
  hint.value = null;
  if (props.frozen || props.instant || tearing.value) return;
  const want = props.step === 0 ? (learned.tear ? null : "tear") : props.step < props.cards.length && !learned.swipe ? "swipe" : null;
  if (want) hintTimer = stageAfter(want === "tear" ? TEAR_HINT_MS : SWIPE_HINT_MS, () => (hint.value = want));
}
onMounted(planHint);

// 옆으로 끌기. 닫힌 팩은 위 띠를 뜯고, 카드는 넘긴다. 끄는 거리(px)는 짜는 폭 기준(팩을 줄여 그려도 손과 같은 거리로 움직이게 zoom으로 나눈다)
const MOVE_PX = 10;
/** 손을 떼면 저절로 끝까지 뜯기는 앞머리(팩 그림 좌표). 빠르게 놓았으면 FLICK_TEAR부터 */
const OPEN_AT = 55;
const FLICK_TEAR = 20;
/** 끈 거리에 견준 앞머리가 나아가는 비율. 팩 폭의 87%를 끌면 끝까지 뜯긴다 */
const TEAR_GAIN = (100 / DW) * 1.15;
/** 빠르게 놓았다고 보는 손의 빠르기(짜는 폭 px/ms) */
const FLICK_V = 0.6;
const THROW_PX = 80;
const RETURN_MS = 420;
const dragX = ref(0);
const dragY = ref(0);
let press: { x: number; y: number; id: number; axis: "x" | "y" | null; base: number } | null = null;
/** 손의 최근 자리(시각 ms, 가로 px). 놓는 순간의 빠르기를 잰다 */
let trail: Array<[number, number]> = [];
/** 손을 떼며 넘긴 카드의 모습과 쪽, 남은 길이. 박자가 바뀌면 그 자리에서 날아가거나 내려앉는다 */
let released: { pose: string; dir: 1 | -1; y: number; ms: number } | null = null;
const scale = () => packW.value / DW;
const prevCard = computed(() => (props.step >= 2 ? (props.cards[props.step - 2] ?? null) : null));
// 카드가 손을 따라오는 모습: 민 거리만큼 옮기고 조금 기운다. 앞 카드가 없는데 오른쪽으로 밀면 덜 따라온다.
// 동작 줄이기 설정에서는 밀기 입력만 받고 카드는 손을 따라오지 않는다
const cardPose = computed(() => {
  if (props.still || !card.value || dragX.value === 0 || (dragX.value > 0 && prevCard.value)) return undefined;
  const x = dragX.value > 0 ? dragX.value * 0.3 : dragX.value;
  return `translate(${x}px, ${dragY.value * 0.3}px) rotate(${x * 0.06}deg)`;
});
// 오른쪽으로 끌면 앞 카드가 스테이지 밖(날아간 자리)에서 나가는 길을 거슬러 들어온다. 손보다 빠르게 오되 카드 폭의 1.1배를 끌면 제자리에 닿는다
const pulled = computed(() => {
  const c = prevCard.value;
  if (!c || props.still || dragX.value <= 0) return null;
  const f = Math.max(0, 1 - (dragX.value * Math.max(1.6, -exitX() / (DW * 1.1))) / -exitX());
  return { card: c, copy: props.copies[props.step - 1] ?? props.copy, pose: exitPose(0, f) };
});
function velocity(): number {
  const now = performance.now();
  const recent = trail.filter(([t]) => now - t < 100);
  const a = recent[0];
  const b = recent[recent.length - 1];
  return a && b && b[0] > a[0] ? (b[1] - a[1]) / (b[0] - a[0]) : 0;
}
function resetDrag() {
  press = null;
  trail = [];
  dragX.value = 0;
  dragY.value = 0;
}
function dragStart(e: PointerEvent) {
  // 여는 중이나 1위 카드가 뒤집히기 전에 손을 대면 그 움직임을 서두른다
  if (busy.value) return hurry();
  cancelAnimationFrame(frontRaf);
  clearTimeout(hintTimer);
  hint.value = null;
  press = { x: e.clientX, y: e.clientY, id: e.pointerId, axis: null, base: front.value };
  trail = [];
}
function dragMove(e: PointerEvent) {
  if (!press) return;
  const dx = (e.clientX - press.x) / scale();
  const dy = (e.clientY - press.y) / scale();
  if (!press.axis && Math.hypot(dx, dy) * scale() > MOVE_PX) pickAxis(e, dx, dy);
  if (press.axis !== "x") return;
  trail.push([performance.now(), dx]);
  if (trail.length > 12) trail.shift();
  if (props.step === 0) {
    dragX.value = dx;
    // 뜯긴 끝은 손을 따라 오간다(반대로 끌면 띠가 도로 붙는다)
    if (!props.still) front.value = Math.min(99, Math.max(0, press.base + dx * side.value * TEAR_GAIN));
    return;
  }
  dragX.value = dx;
  dragY.value = dy;
}
// 끌기의 방향을 정한다. 가로로 정해진 뒤에만 잡는다(세로 끌기는 스테이지의 넘김으로 간다)
function pickAxis(e: PointerEvent, dx: number, dy: number) {
  if (!press) return;
  press.axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
  if (press.axis !== "x") return;
  (e.currentTarget as HTMLElement).setPointerCapture(press.id);
  // 뜯는 쪽은 처음 뜯을 때 끌어당긴 쪽으로 정하고, 띠가 제자리로 돌아가기 전에는 바꾸지 않는다
  if (props.step === 0 && front.value === 0) side.value = dx < 0 ? -1 : 1;
  learned[props.step === 0 ? "tear" : "swipe"] = true;
}
function dragCancel() {
  resetDrag();
  if (props.step === 0 && front.value > 0 && !tearing.value) settleFront();
}
function dragEnd() {
  if (!press) return;
  const axis = press.axis;
  const v = velocity();
  press = null;
  // 누르기: 닫힌 팩은 뜯고 카드는 다음 카드로(스테이지는 누름으로 넘기지 않는다)
  if (axis === null) {
    resetDrag();
    if (props.step === 0) learned.tear = true;
    return props.step === 0 ? emit("open") : emit("turn", 1);
  }
  if (axis !== "x") return resetDrag();
  if (props.step === 0) return releaseTear(v);
  releaseCard(v);
}
// 닫힌 팩의 띠를 놓았을 때: 충분히 뜯었거나 뜯는 쪽으로 튕겼으면 연다. 아니면 띠가 제자리로
function releaseTear(v: number) {
  const far = props.still ? Math.abs(dragX.value) * TEAR_GAIN : front.value;
  const flick = Math.abs(v) > FLICK_V && Math.sign(v) === (props.still ? Math.sign(dragX.value) : side.value);
  if (far >= OPEN_AT || (flick && far >= FLICK_TEAR)) return emit("open");
  resetDrag();
  if (front.value > 0) settleFront();
  planHint();
}
// 카드를 놓았을 때: 왼쪽으로 충분히 밀었거나 튕겼으면 다음 카드, 오른쪽으로 끌었으면 앞 카드, 아니면 제자리로
function releaseCard(v: number) {
  if (dragX.value < -THROW_PX || (v < -FLICK_V && dragX.value < -24)) {
    // 놓을 때의 빠르기를 이어받아 날아간다(느리게 놓아도 끝까지 간다)
    const left = (props.box.x + props.box.w / 2) / scale() + DW * 0.85 + dragX.value;
    released = { pose: cardPose.value ?? "none", dir: -1, y: dragY.value * 0.3, ms: Math.round(Math.min(440, Math.max(200, left / Math.max(1.6, -v)))) };
    return emit("turn", 1);
  }
  if (dragX.value > THROW_PX && prevCard.value) {
    released = { pose: pulled.value?.pose ?? "none", dir: 1, y: 0, ms: RETURN_MS };
    return emit("turn", -1);
  }
  resetDrag();
}
</script>

<style scoped>
.deck-space {
  perspective: 1100px;
}
.pack-fill {
  fill: var(--pack);
}
.pack-print {
  fill: color-mix(in oklab, var(--pack) 84%, var(--on-pack));
}
.pack-ink {
  color: var(--on-pack);
}
.pack-crimp {
  stroke: color-mix(in oklab, var(--pack) 70%, var(--on-pack));
  stroke-width: 3;
  stroke-dasharray: 1.2 1.6;
}
.pack-perf {
  stroke: var(--surface);
  stroke-width: 1.2;
  stroke-dasharray: 2.4 2;
}
.pack-notch {
  fill: var(--field);
}
.strip-shade {
  fill: #000;
}
/* 뜯긴 자리: 밝게 빛나는 단면 */
.torn-edge {
  stroke: color-mix(in oklab, var(--pack) 30%, #fff);
  stroke-width: 1.6;
  stroke-linecap: round;
  filter: drop-shadow(0 0 2px color-mix(in oklab, var(--pack) 40%, #fff));
}
.glow-core {
  stop-color: color-mix(in oklab, var(--pack) 20%, #fff);
}
.front-glow {
  animation: front-glow 1.1s ease-in-out infinite alternate;
  transform-box: fill-box;
  transform-origin: center;
}
@keyframes front-glow {
  from {
    opacity: 0.55;
    transform: scale(0.8);
  }
}
/* 기다리는 동안 절취선을 따라 지나가는 빛 */
.perf-sweep {
  stroke: color-mix(in oklab, var(--pack) 25%, #fff);
  stroke-width: 2.2;
  stroke-linecap: round;
  stroke-dasharray: 14 200;
  stroke-dashoffset: 14;
  filter: drop-shadow(0 0 2px #fff);
  animation: perf-sweep 3.6s cubic-bezier(0.4, 0, 0.2, 1) 0.8s infinite both;
}
@keyframes perf-sweep {
  0% {
    stroke-dashoffset: 14;
    opacity: 1;
  }
  26% {
    stroke-dashoffset: -92;
    opacity: 1;
  }
  27%,
  100% {
    stroke-dashoffset: -92;
    opacity: 0;
  }
}
/* 닫힌 팩은 가끔 몸을 흔든다(빛이 지나가기 직전) */
.idle {
  animation: idle 3.6s ease-in-out 1.4s infinite;
  transform-origin: 50% 90%;
}
@keyframes idle {
  0%,
  78%,
  100% {
    transform: none;
  }
  82% {
    transform: rotate(-2.4deg) scale(1.02);
  }
  86% {
    transform: rotate(2deg) scale(1.02);
  }
  90% {
    transform: rotate(-1.2deg);
  }
  94% {
    transform: rotate(0.6deg);
  }
}
.pack-strip {
  transform-box: fill-box;
}
/* 다 뜯긴 띠는 뜯은 쪽(--dir)으로 튀어 올랐다가 스테이지 밖으로 떨어진다 */
.pack-strip.fly {
  animation: strip-fly 820ms both;
}
@keyframes strip-fly {
  from {
    transform: none;
    animation-timing-function: cubic-bezier(0.2, 0.7, 0.4, 1);
  }
  32% {
    transform: translate(calc(var(--dir) * 22px), -30px) rotate(calc(var(--dir) * 16deg));
    animation-timing-function: cubic-bezier(0.5, 0, 0.9, 0.6);
  }
  to {
    transform: translate(calc(var(--dir) * 150px), 190px) rotate(calc(var(--dir) * 70deg));
  }
}
/* 열린 입구에서 위로 번지는 빛 */
.leak {
  left: 5%;
  width: 90%;
  height: 120px;
  background: radial-gradient(ellipse at 50% 100%, color-mix(in oklab, var(--pack) 45%, #fff) 0%, transparent 70%);
  transform-origin: 50% 100%;
  animation: leak 1000ms ease-out both;
}
@keyframes leak {
  from {
    opacity: 0;
    transform: scaleY(0.4);
  }
  30% {
    opacity: 0.9;
  }
  to {
    opacity: 0;
    transform: scaleY(1.3) translateY(-16px);
  }
}
/* 봉투는 아래로 빠진다(스테이지 밖까지 가속하며) */
/* 첫 카드에서 뒤로 와 닫힌 팩이 다시 놓일 때: 조금 작은 크기에서 커지며 나타난다 */
.reseal {
  animation: reseal 360ms cubic-bezier(0.22, 1, 0.36, 1) both;
}
@keyframes reseal {
  from {
    opacity: 0;
    transform: translateY(10px) scale(0.96);
  }
}
.drop {
  animation: drop 460ms cubic-bezier(0.5, 0, 0.9, 0.5) both;
}
@keyframes drop {
  to {
    transform: translateY(260%) rotate(4deg);
  }
}
/* 더미: 봉투 안(입구 아래)에서 입구 위로 솟았다가, 봉투가 빠지는 동안 제자리로 내려앉는다.
   봉투 밑으로 삐져나온 곳은 바깥 층이 자른다(자르는 층이 함께 움직이면 잘린 자리도 따라 내려간다). 솟은 뒤로는 자르지 않는다.
   자르는 선은 봉투의 둥근 밑모서리보다 위다(밑변에 맞추면 모서리 밖으로 더미의 네모난 끝이 비친다) */
.emerge-clip {
  animation: emerge-clip 900ms var(--emerge-at) both;
}
@keyframes emerge-clip {
  0%,
  42% {
    clip-path: inset(-80% -40% 9% -40%);
  }
  43%,
  100% {
    clip-path: inset(-80% -40% -80% -40%);
  }
}
.emerge {
  animation: emerge 900ms var(--emerge-at) both;
}
@keyframes emerge {
  0% {
    transform: translateY(22%) scale(0.9);
    animation-timing-function: cubic-bezier(0.2, 0.8, 0.3, 1.15);
  }
  42% {
    transform: translateY(-15%) scale(0.92);
    animation-timing-function: cubic-bezier(0.3, 0, 0.2, 1);
  }
  100% {
    transform: none;
  }
}
/* 밑 카드는 앞 카드가 비키는 만큼 따라 올라온다. 끄는 동안은 손을 바로 따른다 */
.slot.top,
.slot.under,
.slot.deep {
  transition: transform 340ms cubic-bezier(0.2, 0.8, 0.2, 1);
}
.dragging .slot.top,
.dragging .slot.under {
  transition: none;
}
.flipper,
.side {
  transform-style: preserve-3d;
}
.side {
  backface-visibility: hidden;
}
.side-back {
  transform: rotateY(180deg);
}
.flipper.down {
  transform: rotateY(180deg);
}
/* 1위 카드: 들리며 커지는 동안 한 번 뒤집히고 내려앉는다. 곡선은 키프레임 구간마다 걸리므로 첫 구간을 천천히 시작한다 */
.flip-top {
  animation: flip-top 1150ms both;
}
@keyframes flip-top {
  from {
    transform: translateZ(0) rotateY(-180deg) scale(0.96);
    animation-timing-function: cubic-bezier(0.5, 0, 0.3, 1);
  }
  30% {
    transform: rotateY(-180deg) scale(1.06) translateY(-4%);
    animation-timing-function: cubic-bezier(0.6, 0, 0.2, 1);
  }
  72% {
    transform: rotateY(8deg) scale(1.1) translateY(-4%);
    animation-timing-function: ease-in-out;
  }
  to {
    transform: none;
  }
}
.halo {
  inset: -30%;
  background: radial-gradient(circle, color-mix(in oklab, var(--pack) 55%, #fff) 0%, transparent 62%);
  z-index: 15;
  animation: halo 1600ms ease-out both;
}
@keyframes halo {
  from {
    opacity: 0;
    transform: scale(0.5);
  }
  45% {
    opacity: 1;
  }
  to {
    opacity: 0.35;
    transform: scale(1.1);
  }
}
/* 넘긴 카드는 손을 뗀 자리(--from)에서 스테이지 밖(--to)까지 불투명한 채로 날아간다 */
.slot.gone {
  animation: fling var(--ms) cubic-bezier(0.3, 0.6, 0.6, 1) both;
}
@keyframes fling {
  from {
    transform: var(--from, none);
  }
  to {
    transform: var(--to);
  }
}
/* 오른쪽으로 밀어 돌아온 카드는 끌려온 모습(--from)에서 내려앉는다 */
.back {
  animation: card-back 420ms cubic-bezier(0.22, 1, 0.36, 1) both;
}
@keyframes card-back {
  from {
    transform: var(--from);
  }
}
/* 넘기는 법: 바탕 위의 글. 마우스를 올리면 커서도 손 모양으로 바꿔 팩을 잡을 수 있음을 알린다 */
.hint-line {
  color: var(--on-field);
}
.grab {
  cursor: grab;
}
.grab.dragging {
  cursor: grabbing;
}
.hint-enter-active {
  transition:
    opacity 250ms,
    transform 390ms cubic-bezier(0.34, 1.4, 0.64, 1);
}
.hint-leave-active {
  transition: opacity 160ms;
}
.hint-enter-from {
  opacity: 0;
  transform: translateY(8px) scale(0.92);
}
.hint-leave-to {
  opacity: 0;
}
.spark {
  animation: spark 760ms cubic-bezier(0.1, 0.8, 0.3, 1) both;
}
@keyframes spark {
  from {
    transform: translate(0, 0) rotate(0) scale(0.3);
    opacity: 1;
  }
  70% {
    opacity: 1;
  }
  to {
    transform: translate(var(--x), var(--y)) rotate(var(--r)) scale(1);
    opacity: 0;
  }
}
.spark-a {
  fill: var(--pack);
}
.spark-b {
  fill: var(--tile);
}
.spark-c {
  fill: var(--on-field);
}
@media (prefers-reduced-motion: reduce) {
  .idle,
  .reseal,
  .perf-sweep,
  .emerge,
  .emerge-clip,
  .flip-top,
  .halo,
  .leak,
  .slot.gone,
  .back,
  .drop,
  .spark,
  .front-glow,
  .pack-strip.fly {
    animation: none;
  }
  .slot.top,
  .slot.under,
  .slot.deep {
    transition: none;
  }
}
</style>
