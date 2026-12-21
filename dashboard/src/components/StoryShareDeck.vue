<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 공유 메뉴의 카드 묶음. 공유할 장(미리보기)을 가운데 한 장에 양옆이 비치는 넘기기로 놓고 하나를 고른다(pick).
     장은 models를 미리보기 틀(StorySharePreview)로 그리고, models가 없으면 card 슬롯(index)에 맡긴다(폭을 정한 컨테이너 안이라 cqw로 크기를 재는 카드를 넣는다).
     손가락이나 터치패드로 밀거나 화살표(arrows), 옆 장 누르기, ←/→, 마우스 휠로 넘기고 가운데 온 장이 골라진다. 한 장이면 가운데 둔다.
     장마다 이미지를 만드는 동안은 장 자리를 그 장에서 잰 스켈레톤으로 덮고, 못 만들면 그 자리에 다시 만들기(retry)를 둔다(made). 이미지는 부르는 쪽이 cardAt의 장을 stash에 복제해 뜬다 -->
<template>
  <div class="relative" @wheel="onWheel">
    <div
      ref="scroller"
      role="listbox"
      aria-orientation="horizontal"
      :aria-label="label"
      class="deck flex overflow-x-auto overscroll-x-contain touch-pan-x [scrollbar-width:none]"
      :class="one ? 'justify-center' : flow ? 'snap-none' : 'snap-x snap-mandatory'"
      :style="{ gap: `${GAP_PX}px`, paddingInline: one ? '0px' : `calc(50% - ${cardW / 2}px)`, paddingTop: `${PAD_Y_PX + SHADOW_UP_PX}px`, paddingBottom: `${PAD_Y_PX + SHADOW_DOWN_PX}px`, marginBlock: `-${SHADOW_UP_PX}px -${SHADOW_DOWN_PX}px` }"
      data-deck
      @scroll.passive="onScroll"
      @scrollend="onScrollEnd"
      @pointerdown="heading = null"
      @keydown="onKey"
    >
      <div v-for="(name, i) in names" :key="i" role="option" :aria-selected="i === pick" :aria-label="name" :aria-busy="made[i] === 'making' || undefined" :tabindex="i === pick ? 0 : -1" class="deck-card relative shrink-0 snap-center rounded-(--r-inner) outline-offset-4" :class="{ 'cursor-pointer': !one }" @click="choose(i)">
        <StorySharePreview v-if="models" class="pointer-events-none" :model="models[i]!" :scale="scale" :title="title" :period="period" :icon="icon" :brand="brand" :brand-art="brandArt" />
        <div v-else class="@container pointer-events-none" :style="{ width: `${cardW}px` }"><slot name="card" :index="i" /></div>
        <Transition name="made">
          <!-- 만드는 중: 밑에 그려 둔 장에서 잰 자리(판, 그림, 글줄, 면)에 뼈대를 둔다. 재기 전에는 장 모양만 -->
          <div v-if="made[i] === 'making'" class="absolute inset-0 overflow-hidden bg-surface-container-highest" :style="{ borderRadius: radius }" :aria-label="T.making" role="img">
            <template v-for="(b, k) in bones[i] ?? []" :key="k">
              <svg v-if="b.svg" class="absolute overflow-visible" :class="b.svg.cover ? 'bone-cover' : 'bone-shape'" :style="{ left: `${b.x}%`, top: `${b.y}%`, width: `${b.w}%`, height: `${b.h}%`, rotate: b.t ? `${b.t}deg` : undefined, '--i': waveAt(b) }" :viewBox="b.svg.view" preserveAspectRatio="none" aria-hidden="true"><path v-for="(d, n) in b.svg.d" :key="n" :d="d" fill-rule="evenodd" /></svg>
              <span v-else class="bone" :class="{ panel: b.panel }" :style="{ left: `${b.x}%`, top: `${b.y}%`, width: `${b.w}%`, height: `${b.h}%`, borderRadius: b.r, rotate: b.t ? `${b.t}deg` : undefined, '--i': waveAt(b) }"></span>
            </template>
          </div>
          <div v-else-if="made[i] === 'failed'" class="absolute inset-0 flex flex-col items-center justify-center gap-2 p-3 text-center bg-surface-container-highest text-on-surface-variant" :style="{ borderRadius: radius }">
            <Icon name="error" :size="24" />
            <p class="text-xs">{{ T.failed }}</p>
            <button type="button" class="tap h-8 px-3 rounded-full bg-secondary-container text-on-secondary-container text-xs font-medium cursor-pointer" @click.stop="emit('retry', i)">{{ T.retry }}</button>
          </div>
        </Transition>
      </div>
    </div>
    <template v-if="!one">
      <button type="button" :class="[iconButton(40, 'tonal'), !arrows && 'pointer-coarse:hidden']" class="absolute left-2 top-1/2 -translate-y-1/2 disabled:invisible" :disabled="pick === 0" :aria-label="S.prev" @click="choose(pick - 1)"><Icon name="chevron_left" /></button>
      <button type="button" :class="[iconButton(40, 'tonal'), !arrows && 'pointer-coarse:hidden']" class="absolute right-2 top-1/2 -translate-y-1/2 disabled:invisible" :disabled="pick === names.length - 1" :aria-label="S.next" @click="choose(pick + 1)"><Icon name="chevron_right" /></button>
    </template>
    <div v-if="!one" class="relative flex justify-center gap-1.5 pt-1" aria-hidden="true">
      <span v-for="(_, i) in names" :key="i" class="dot h-1.5 rounded-full" :class="i === pick ? 'w-4 bg-on-surface' : 'w-1.5 bg-on-surface/30'"></span>
    </div>
    <!-- 이미지를 뜰 때 장의 복제를 잠깐 두는 화면 밖 자리(장과 같은 색 체계 아래) -->
    <div ref="stash" class="pointer-events-none fixed left-0 top-0 size-0 overflow-hidden" aria-hidden="true" inert></div>
  </div>
</template>

<script lang="ts">
/** 장 하나의 이미지 형편: 만드는 중, 다 만듦, 못 만듦 */
export type Made = "making" | "ready" | "failed";
</script>

<script setup lang="ts">
import { computed, nextTick, onMounted, provide, ref, watch } from "vue";
import Icon from "./BaseIcon.vue";
import StorySharePreview, { FRAME } from "./StorySharePreview.vue";
import type { PageModel } from "./stage/StagePage.vue";
import { iconButton } from "../utils/icon-button.ts";
import { SHARE_LOST } from "../utils/big-art.ts";
import { lostShareArt } from "../utils/share-image.ts";
import { text } from "../text/index.ts";
const S = text.listeningRecap.story;
const T = text.recapStory.frame.share;

/**
 * models: 공유할 장들(FRAME 크기로 짠 것, null이면 card 슬롯이 그린다), names: 장마다 읽어 줄 이름(장 수도 정한다), scale: 장을 줄이는 배율,
 * made: 장마다 이미지를 만든 형편(없으면 만드는 중으로 본다), arrows: 좌우 화살표를 늘 둘지(false면 마우스처럼 정밀한 포인터일 때만), label: 묶음 이름. 나머지는 미리보기의 위아래 띠
 */
const props = defineProps<{ models: PageModel[] | null; names: string[]; made: Made[]; scale: number; arrows: boolean; label: string; title: string; period: string; icon: string | null; brand: string; brandArt: string | null }>();
const pick = defineModel<number>("pick", { required: true });
/** retry: 못 만든 장을 다시 만든다 */
const emit = defineEmits<{ retry: [number] }>();
// 장 안에서 내보낼 이미지에 넣지 못한 그림은 이미지 없음으로 그리게 한다(미리보기가 나갈 이미지와 같게)
provide(SHARE_LOST, lostShareArt);

/** 장 사이(px)와 위아래 여백(px, 고른 장의 테두리가 잘리지 않게) */
const GAP_PX = 16;
const PAD_Y_PX = 6;
// 가로 스크롤 상자는 세로로도 잘라서 장의 그림자(StorySharePreview, 아래로 6px 밀고 20px 번짐)가 잘린다.
// 그림자만큼 안쪽 여백을 더하고 같은 만큼 바깥을 당겨 자리는 그대로 둔다
const SHADOW_UP_PX = 14;
const SHADOW_DOWN_PX = 26;
const one = computed(() => props.names.length < 2);
const cardW = computed(() => FRAME.w * props.scale);
// 덮개의 모서리: 미리보기 틀은 --r-inner, 요약 카드(card 슬롯)는 폭의 56/1080
const radius = computed(() => (props.models ? "var(--r-inner)" : `${(cardW.value * 56) / 1080}px`));
const step = computed(() => cardW.value + GAP_PX);
const scroller = ref<HTMLElement | null>(null);
const stash = ref<HTMLElement | null>(null);
/** cardAt: i번째 장(이미지를 뜰 대상), stash: 복제를 둘 자리 */
defineExpose({ cardAt: (i: number) => scroller.value?.querySelectorAll<HTMLElement>("[role=option]")[i] ?? null, stash });

// 넘기기: 가운데 온 장이 골라진다. 고르면(화살표, 점, 옆 장 누르기, 휠) 그 장을 가운데로 민다.
// 미는 동안(heading)은 지나가는 장을 고르지 않는다. 휠을 빨리 굴리면 다음 칸이 그 지나가는 장에서 세어진다
const heading = ref<number | null>(null);
function onScroll() {
  const el = scroller.value;
  if (!el || one.value) return;
  const at = Math.round(el.scrollLeft / step.value);
  if (heading.value !== null) {
    if (at === heading.value) heading.value = null;
    return;
  }
  if (at !== pick.value && at >= 0 && at < props.names.length) pick.value = at;
}
function choose(i: number, focus = true) {
  if (i < 0 || i >= props.names.length) return;
  pick.value = i;
  // 이미 그 자리면 스크롤이 일지 않아 heading을 풀어 줄 일도 없다
  if (scroller.value && Math.round(scroller.value.scrollLeft / step.value) !== i) heading.value = i;
  scroller.value?.scrollTo({ left: i * step.value, behavior: "smooth" });
  if (focus) scroller.value?.querySelectorAll<HTMLElement>("[role=option]")[i]?.focus({ preventScroll: true });
}

// 휠: 마우스 휠은 세로든 가로(틸트)든 한 칸 누르면 한 장이다. 틸트는 누르고 있는 동안 값을 되풀이해 보내서 브라우저에 맡기면
// 짧게 눌러도 두 장씩 넘어간다. 그래서 되풀이가 HOLD_MS를 넘겨 이어질 때만 누르고 있다고 보고 스냅을 끈 채 일정한 속도로 흘리다가,
// 값이 끊기면 가던 쪽의 다음 장에 내려놓는다. 세로 마우스 휠은 칸마다 한 장, 터치패드는 가로는 브라우저 스크롤과 스냅에 맡기고
// 세로 밀기는 관성으로 이어 오는 값까지 한 장이다
const NOTCH_PX = 50; // 한 번에 이보다 크게 오면 마우스 휠로 본다(터치패드는 몇 px씩 잘게 온다)
const SWIPE_PX = 40; // 터치패드 세로 밀기가 이만큼 모이면 넘긴다
const ROLL_IDLE_MS = 200; // 이만큼 값이 오지 않으면 굴림, 누름, 밀기가 끝났다고 본다
const HOLD_MS = 300; // 틸트 값이 이보다 오래 이어지면 누르고 있다고 본다
const FLOW_CARDS_PER_S = 3; // 누르고 있을 때 흐르는 빠르기(초당 장 수)
let rollStart = -Infinity;
let rollLast = -Infinity;
let swipeSum = 0;
let swipeDone = false;
/** 틸트를 누르고 있어 흐르는 중(run), 손을 떼어 다음 장에 내려놓는 중(land) */
const flow = ref<"run" | "land" | null>(null);
let flowDir = 0;
let flowAt = 0;
function onWheel(e: WheelEvent) {
  if (one.value || e.ctrlKey) return;
  const across = Math.abs(e.deltaX) > Math.abs(e.deltaY);
  const d = across ? e.deltaX : e.deltaY;
  const notch = e.deltaMode !== WheelEvent.DOM_DELTA_PIXEL || Math.abs(d) >= NOTCH_PX;
  if (across && !notch) return;
  e.preventDefault();
  const fresh = e.timeStamp - rollLast > ROLL_IDLE_MS;
  rollLast = e.timeStamp;
  const from = heading.value ?? pick.value;
  if (!across && notch) return choose(from + Math.sign(d), false);
  if (fresh) {
    rollStart = e.timeStamp;
    swipeSum = 0;
    swipeDone = false;
  }
  if (across) return fresh ? choose(from + Math.sign(d), false) : holdFlow(e.timeStamp, d);
  swipeSum += d;
  if (swipeDone || Math.abs(swipeSum) < SWIPE_PX) return;
  swipeDone = true;
  choose(from + Math.sign(swipeSum), false);
}
// 틸트를 HOLD_MS 넘게 누르고 있으면 흐르기 시작한다
function holdFlow(at: number, d: number) {
  if (flow.value === "run" || at - rollStart <= HOLD_MS) return;
  flow.value = "run";
  flowDir = Math.sign(d);
  flowAt = performance.now();
  heading.value = null;
  requestAnimationFrame(flowFrame);
}
function flowFrame(t: number) {
  const el = scroller.value;
  if (!el || flow.value !== "run") return;
  if (t - rollLast > ROLL_IDLE_MS) {
    // 손을 뗐다: 가던 쪽의 다음 장에 내려놓고, 다 가면 스냅을 다시 켠다(onScrollEnd). 가는 동안 스냅을 켜면 가까운 장으로 되돌아간다
    flow.value = "land";
    const at = el.scrollLeft / step.value;
    const to = Math.min(props.names.length - 1, Math.max(0, flowDir > 0 ? Math.ceil(at - 0.05) : Math.floor(at + 0.05)));
    choose(to, false);
    if (heading.value === null) flow.value = null;
    return;
  }
  el.scrollLeft += (flowDir * FLOW_CARDS_PER_S * step.value * (t - flowAt)) / 1000;
  flowAt = t;
  requestAnimationFrame(flowFrame);
}
function onScrollEnd() {
  if (flow.value === "run") return;
  heading.value = null;
  flow.value = null;
}
function onKey(e: KeyboardEvent) {
  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
  e.preventDefault();
  choose(pick.value + (e.key === "ArrowRight" ? 1 : -1));
}
// 스켈레톤의 뼈대: 만드는 동안 덮개 밑에 그려진 장을 재서 판(바탕색이 있는 칸), 그림, 글줄 자리를 장에 대한 비율(%)로 둔다.
// 장마다 짜임이 달라 정해 둔 모양으로는 실제 장과 어긋난다. 뼈대는 장에 그려진 차례대로 쌓는다(앞의 것이 아래)
// t: 기울기(도), svg: 경로로 그리는 뼈대. cover면 장의 data-bone="cover" svg(테두리 면, 그림 둘레 띠)를 덮개 바탕색으로 다시 그려 아래 뼈대를 가리고,
// 아니면 data-bone="shape" 그림을 오린 모양(clipPath)을 뼈대 색으로 그린다
type Bone = { x: number; y: number; w: number; h: number; r: string; panel: boolean; t: number; svg?: { view: string; d: string[]; cover: boolean } };
const LINE_ROUND = "9999px"; // 글줄 뼈대의 모서리 반지름(알약 모양)
const BONES_MAX = 160; // 장 하나의 뼈대 수 상한(목록이 긴 장에서 덮개가 무거워지지 않게)
const bones = ref<Array<Bone[] | undefined>>([]);
// 물결 차례(.bone의 --i): 장의 왼쪽 위에서 오른쪽 아래로 대각선을 따라 0~8
const waveAt = (b: Bone) => ((b.x + b.y) / 200) * 8;
const SVG_BONE_MAX = 0.015; // 뼈대로 두는 svg의 상한(장 넓이에 대한 비율)
const PICTURE = new Set(["IMG", "svg", "CANVAS", "VIDEO", "PICTURE"]);
type Clip = { left: number; top: number; right: number; bottom: number };
// 장 안의 요소 하나: 요소, 계산된 스타일, 화면 상자
type Cell = { el: Element; look: CSSStyleDeclaration; r: DOMRect };
const boneAt = (box: DOMRect, e: Clip, r: string, panel: boolean, t: number): Bone => ({ x: ((e.left - box.left) / box.width) * 100, y: ((e.top - box.top) / box.height) * 100, w: ((e.right - e.left) / box.width) * 100, h: ((e.bottom - e.top) / box.height) * 100, r, panel, t });
// 칸이 도는 각(도): transform의 회전과 rotate 속성. 기울임(skew)과 3D 회전은 보지 않는다
function turnOf(look: CSSStyleDeclaration) {
  const m = look.transform === "none" ? null : new DOMMatrixReadOnly(look.transform);
  const own = m ? (Math.atan2(m.b, m.a) * 180) / Math.PI : 0;
  return own + (look.rotate.endsWith("deg") ? parseFloat(look.rotate) || 0 : 0);
}
// 기운 칸의 바운딩 박스 r을 기울기 전 크기로 되돌린다(중심은 그대로). 45도 가까이에서는 풀리지 않아 바운딩 박스를 바로 세워 둔다
function upright(r: DOMRect, turn: number): { r: DOMRect; t: number } {
  const c = Math.abs(Math.cos((turn * Math.PI) / 180));
  const s = Math.abs(Math.sin((turn * Math.PI) / 180));
  const den = c * c - s * s;
  const w = (r.width * c - r.height * s) / den;
  const h = (r.height * c - r.width * s) / den;
  if (s < 0.01 || den < 0.3 || !(w > 0) || !(h > 0)) return { r, t: 0 };
  return { r: new DOMRect(r.left + (r.width - w) / 2, r.top + (r.height - h) / 2, w, h), t: turn };
}
// 장(box) 안의 칸 rect를 clip으로 자른 뼈대(장에 대한 %). 너무 작으면 null. hScale: 높이를 줄이는 비율(글줄은 글자 높이만큼), turn: 칸이 도는 각(도),
// whole: clip으로 자르지 않는다(경로로 그리는 뼈대)
function boneIn(box: DOMRect, rect: DOMRect, clip: Clip, { panel, radius, hScale = 1, turn = 0, whole = false }: { panel: boolean; radius: string; hScale?: number; turn?: number; whole?: boolean }): Bone | null {
  const { r, t } = upright(rect, turn);
  const h = r.height * hScale;
  const top = r.top + (r.height - h) / 2;
  if (t !== 0 || whole) {
    // 기운 뼈대와 경로 뼈대는 자르면 모양이 틀어져 그대로 두고, 중심이 clip 밖이면 버린다(장 밖으로 넘친 쪽은 덮개가 자른다)
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    if (cx < clip.left || cx > clip.right || cy < clip.top || cy > clip.bottom || r.width < 3 || h < 2) return null;
    return boneAt(box, { left: r.left, top, right: r.right, bottom: top + h }, radius, panel, t);
  }
  const e = { left: Math.max(r.left, clip.left), top: Math.max(top, clip.top), right: Math.min(r.right, clip.right), bottom: Math.min(top + h, clip.bottom) };
  if (e.right - e.left < 3 || e.bottom - e.top < 2) return null;
  return boneAt(box, e, radius, panel, 0);
}
// 모서리 반지름은 칸 크기에 대한 비율로 옮긴다. 미리보기는 줄여서(scale, zoom) 그리므로 px를 그대로 쓰면 뼈대 모서리가 너무 둥글어진다.
// 브라우저처럼 반지름을 짧은 변의 절반 이하로 줄인 뒤 옮긴다(알약 모양의 9999px를 그대로 옮기면 타원이 된다)
function roundOf(el: Element, radius: string) {
  if (radius.endsWith("%")) return radius.split(" ")[0]!;
  const w = el instanceof HTMLElement ? el.offsetWidth : 0;
  const h = el instanceof HTMLElement ? el.offsetHeight : 0;
  const px = Math.min(parseFloat(radius), Math.min(w, h) / 2);
  return px > 0 && w > 0 && h > 0 ? `${Math.min(50, (px / w) * 100)}% / ${Math.min(50, (px / h) * 100)}%` : "0";
}
// 장 전체를 덮는 바탕(무늬)은 덮개 바탕이 대신한다
const wholeOf = (box: DOMRect, r: DOMRect) => r.width * r.height > box.width * box.height * 0.85;
const isPicture = (box: DOMRect, { el, look, r }: Cell) => PICTURE.has(el.tagName) || (look.backgroundImage.startsWith("url(") && !wholeOf(box, r));
function pictureBone(box: DOMRect, { el, look, r }: Cell, clip: Clip, turn: number): Bone | null {
  // 큰 svg는 무늬, 장식이라 두지 않는다(아이콘 크기만 뼈대로)
  const decor = el.tagName === "svg" && r.width * r.height > box.width * box.height * SVG_BONE_MAX;
  if (wholeOf(box, r) || decor) return null;
  const own = parseFloat(look.borderRadius) > 0;
  const holder = own ? el : (el.parentElement ?? el);
  return boneIn(box, r, clip, { panel: false, radius: roundOf(holder, own ? look.borderRadius : getComputedStyle(holder).borderRadius), turn });
}
function panelBone(box: DOMRect, { el, look, r }: Cell, clip: Clip, turn: number): Bone | null {
  const paint = look.backgroundColor;
  if (wholeOf(box, r) || paint === "transparent" || /,\s*0\)$/.test(paint) || r.width * r.height <= box.width * box.height * 0.01) return null;
  return boneIn(box, r, clip, { panel: true, radius: roundOf(el, look.borderRadius), turn });
}
// 덮는 면: 그때까지 쌓인 뼈대를 면 모양으로 가린다(cover). 장 전체를 덮는 면이면 뚫린 자리가 판으로 보이게 맨 아래에 판(floor)을 깐다
function coverBones(box: DOMRect, { el, r }: Cell, turn: number): { floor: Bone | null; cover: Bone } | null {
  const view = el.getAttribute("viewBox");
  const d = [...el.querySelectorAll("path")].map((p) => p.getAttribute("d") ?? "").filter(Boolean);
  if (!view || d.length === 0) return null;
  const { r: u, t } = upright(r, turn);
  const all = boneAt(box, u, "0", false, t);
  return { floor: wholeOf(box, r) ? { ...all, panel: true } : null, cover: { ...all, svg: { view, d, cover: true } } };
}
// 모양으로 오린 그림은 오린 모양 그대로 둔다(바운딩 박스로 두면 원, 꽃 모양이 네모가 된다)
function shapeBone(box: DOMRect, { el, r }: Cell, clip: Clip, turn: number): Bone | null {
  const view = el.getAttribute("viewBox");
  const d = [...el.querySelectorAll("clipPath path")].map((p) => p.getAttribute("d") ?? "").filter(Boolean);
  const b = boneIn(box, r, clip, { panel: false, radius: "0", turn, whole: true });
  return b && view && d.length > 0 ? { ...b, svg: { view, d, cover: false } } : b;
}
// 잘라 보이는 칸(굴러가는 숫자 띠, 넘치는 그림) 밖의 글과 그림은 뼈대로 두지 않는다. 남는 자리가 없으면 null
function innerClip(look: CSSStyleDeclaration, r: DOMRect, clip: Clip): Clip | null {
  const inner = look.overflowX === "visible" && look.overflowY === "visible" ? clip : { left: Math.max(clip.left, r.left), top: Math.max(clip.top, r.top), right: Math.min(clip.right, r.right), bottom: Math.min(clip.bottom, r.bottom) };
  return inner.right - inner.left < 2 || inner.bottom - inner.top < 2 ? null : inner;
}
function textBones(box: DOMRect, node: Node, clip: Clip, turn: number): Bone[] {
  if (!node.textContent?.trim()) return [];
  const range = document.createRange();
  range.selectNodeContents(node);
  return [...range.getClientRects()].map((line) => boneIn(box, line, clip, { panel: false, radius: LINE_ROUND, hScale: 0.62, turn })).filter((b): b is Bone => b !== null);
}
const sameBox = (a: Bone, b: Bone) => Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5 && Math.abs(a.w - b.w) < 0.5 && Math.abs(a.h - b.h) < 0.5;
type Walk = { box: DOMRect; out: Bone[]; floor: Bone | null };
// 안으로 더 들어가지 않는 칸(덮는 면, 그림)이면 뼈대를 두고 true
function leafBones(w: Walk, cell: Cell, clip: Clip, turn: number): boolean {
  const shown = cell.look.visibility === "visible";
  const mark = cell.el.getAttribute("data-bone");
  if (mark === "cover") {
    const got = shown ? coverBones(w.box, cell, turn) : null;
    if (got) {
      w.floor = got.floor ?? w.floor;
      w.out.push(got.cover);
    }
    return true;
  }
  if (mark !== "shape" && !isPicture(w.box, cell)) return false;
  const pic = !shown ? null : mark === "shape" ? shapeBone(w.box, cell, clip, turn) : pictureBone(w.box, cell, clip, turn);
  // 그림만 담은 판은 그림 뼈대 하나만 둔다(겹치면 두 겹으로 짙어진다)
  const under = w.out.at(-1);
  if (pic && under?.panel && sameBox(under, pic)) w.out.pop();
  if (pic) w.out.push(pic);
  return true;
}
function boneOf(card: HTMLElement): Bone[] {
  const box = card.getBoundingClientRect();
  if (box.width < 1 || box.height < 1) return [];
  const w: Walk = { box, out: [], floor: null };
  const walk = (el: Element, clip: Clip, turned: number) => {
    if (w.out.length >= BONES_MAX) return;
    const look = getComputedStyle(el);
    // 보이는지는 장 안에서만 따진다(checkVisibility는 열리며 흐려져 있는 공유 창의 투명도까지 본다)
    if (look.opacity === "0") return;
    const cell = { el, look, r: el.getBoundingClientRect() };
    const turn = turned + turnOf(look);
    if (leafBones(w, cell, clip, turn)) return;
    const shown = look.visibility === "visible";
    const panel = shown ? panelBone(box, cell, clip, turn) : null;
    if (panel) w.out.push(panel);
    const inner = innerClip(look, cell.r, clip);
    if (!inner) return;
    for (const node of el.childNodes) {
      if (node.nodeType === Node.ELEMENT_NODE) walk(node as Element, inner, turn);
      else if (shown && node.nodeType === Node.TEXT_NODE) w.out.push(...textBones(box, node, inner, turn));
    }
  };
  walk(card, box, 0);
  const out = joinLines(box, w.out);
  return w.floor ? [w.floor, ...out.slice(0, BONES_MAX - 1)] : out.slice(0, BONES_MAX);
}
// 같은 줄에 맞닿은 글 조각(숫자 띠의 자릿수처럼 글자마다 따로 그린 것)은 한 뼈대로 잇는다. 따로 두면 글자마다 동그라미가 된다.
// 같은 줄: 높이 차이가 15% 이내이고 세로로 70% 넘게 겹친다. 맞닿음: 틈이 뼈대 높이의 1/4 이하(사이를 띄운 조각은 잇지 않는다)
function joinLines(box: DOMRect, bones: Bone[]): Bone[] {
  const line = (b: Bone | undefined): b is Bone => b !== undefined && b.r === LINE_ROUND && b.t === 0 && !b.svg;
  const out: Bone[] = [];
  for (const b of bones) {
    const prev = out.at(-1);
    if (!line(prev) || !line(b) || b.x < prev.x) {
      out.push(b);
      continue;
    }
    const top = Math.min(prev.y, b.y);
    const bottom = Math.max(prev.y + prev.h, b.y + b.h);
    const overlap = Math.min(prev.y + prev.h, b.y + b.h) - Math.max(prev.y, b.y);
    const gapPx = ((b.x - prev.x - prev.w) * box.width) / 100;
    const sameLine = Math.abs(prev.h - b.h) <= 0.15 * Math.max(prev.h, b.h) && overlap >= 0.7 * Math.min(prev.h, b.h);
    if (sameLine && gapPx <= ((b.h * box.height) / 100) * 0.25) out[out.length - 1] = { ...prev, y: top, h: bottom - top, w: Math.max(prev.x + prev.w, b.x + b.w) - prev.x };
    else out.push(b);
  }
  return out;
}
// 장은 덮개 밑이라 등장 움직임을 끝 상태로 보내도 보이지 않는다(기다리면 이미지가 먼저 나와 뼈대를 못 보여 준다)
function finishEntrances(card: HTMLElement) {
  for (const a of card.getAnimations({ subtree: true })) if (Number.isFinite(a.effect?.getComputedTiming().endTime ?? Infinity)) a.finish();
}
const SETTLE_FRAMES_MAX = 30; // 뼈대가 자리 잡기를 기다리는 프레임 수 상한(넘으면 마지막으로 잰 것을 둔다)
const IDLE_CHECK_MS = 250; // 뼈대를 둔 뒤 장이 다 만들어졌는지 다시 보는 간격(ms)
const measuring = new Set<number>();
// 장은 붙은 뒤 잰 글 높이로 짜임을 몇 프레임에 걸쳐 다시 잡고, 그림을 늦게 받으면 또 바뀐다.
// 그래서 만드는 동안 장이 바뀌면 다시 재고, 두 프레임 연달아 같은 뼈대가 나와야 둔다
async function measure(i: number) {
  const card = scroller.value?.querySelectorAll<HTMLElement>("[role=option]")[i]?.firstElementChild as HTMLElement | null | undefined;
  if (!card || measuring.has(i)) return;
  measuring.add(i);
  let dirty = true;
  let wake: (() => void) | null = null;
  const watcher = new MutationObserver(() => {
    dirty = true;
    wake?.();
  });
  watcher.observe(card, { subtree: true, childList: true, attributes: true, characterData: true });
  try {
    await document.fonts.ready;
    let last = "";
    let tries = 0;
    while (props.made[i] === "making" && card.isConnected) {
      // 뼈대를 둔 뒤에는 장이 바뀔 때까지 쉰다. 프레임마다 깨어나면 메뉴가 열린 동안 메인 스레드가 쉬지 못해 이미지 뜨기가 늦어진다
      if (!dirty) {
        await new Promise<void>((done) => {
          wake = done;
          setTimeout(done, IDLE_CHECK_MS);
        });
        continue;
      }
      finishEntrances(card);
      await new Promise(requestAnimationFrame);
      const now = boneOf(card);
      const key = JSON.stringify(now);
      tries += 1;
      if (key === last || tries >= SETTLE_FRAMES_MAX) {
        bones.value[i] = now;
        dirty = false;
        tries = 0;
      }
      last = key;
    }
  } finally {
    watcher.disconnect();
    measuring.delete(i);
  }
}
watch(
  () => props.made.map((m, i) => (m === "making" ? i : -1)).filter((i) => i >= 0),
  (todo) => nextTick(() => todo.forEach((i) => void measure(i))),
  { immediate: true },
);

// 처음 열 때와 장 크기가 바뀔 때는 고른 장으로 바로 옮긴다
function settle() {
  const el = scroller.value;
  if (el) el.scrollLeft = pick.value * step.value;
}
onMounted(settle);
watch(
  () => [props.scale, props.names.length],
  () => nextTick(settle),
);
</script>

<style scoped>
.deck::-webkit-scrollbar {
  display: none;
}
.deck-card:focus-visible {
  outline: 2px solid var(--md-on-surface);
}
/* 스켈레톤: 뼈대는 덮개 위에서 보이게 글자색을 옅게 칠한다. 물결은 전역 .bone(움직임 줄이기면 멈춘다) */
.bone {
  position: absolute;
  background: color-mix(in srgb, var(--md-on-surface) 9%, transparent);
}
.bone.panel {
  background: color-mix(in srgb, var(--md-on-surface) 4%, transparent);
}
.bone-cover {
  fill: var(--md-surface-container-highest);
}
.bone-shape {
  fill: color-mix(in srgb, var(--md-on-surface) 9%, transparent);
  animation: bone-wave 1.6s var(--ease-smooth) infinite;
  animation-delay: calc(var(--i, 0) * 110ms);
}
/* 다 만들면 덮개가 걷힌다 */
.made-leave-active {
  transition: opacity 200ms var(--ease-effects);
}
.made-leave-to {
  opacity: 0;
}
.dot {
  transition:
    width 460ms var(--ease-spring),
    background-color 250ms var(--ease-effects);
}
</style>
