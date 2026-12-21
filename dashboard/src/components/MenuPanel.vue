<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 메뉴 레이어(MoreMenu 의 ⋯ 메뉴, 서버 배치 메뉴). 카드의 overflow 에 잘리지 않게 body 로 빼고 좌표로 붙인다.
       뒤 막은 손짓을 받지 않고(touch-none) 뒤 막에서 시작한 누름이 끝날 때 닫는다. 메뉴가 남은 채 바깥을 끌어도 뒤 화면은 움직이지 않고 손을 뗄 때 닫힌다.
       안드로이드는 길게 누르면 메뉴를 연 뒤 contextmenu 를 누른 자리(뒤 막)로 보내므로 뒤 막의 contextmenu 는 막기만 한다.
       keepFocus: 입력란이 포커스를 잃으면 닫히는 것이 있어 메뉴를 누르는 동안 포커스를 옮기지 않는다 -->
  <Teleport to="body">
    <div v-if="open" class="fixed inset-0 touch-none" :style="{ zIndex: layer - 1 }" @mousedown="keepFocus && $event.preventDefault()" @pointerdown="armed = true" @pointerup="armed && closeOutside()" @pointercancel="armed && closeOutside()" @contextmenu.prevent></div>
    <Transition name="menu">
      <div v-if="open" ref="panel" role="menu" :aria-label="title || undefined" :style="{ ...pos, zIndex: layer }" class="fixed min-w-48 p-2 rounded-3xl pane-menu overflow-y-auto overscroll-contain select-none [&::-webkit-scrollbar-track]:my-[calc(var(--radius-3xl)-5px)]" :class="[origin, moving && '[transition:top_460ms_var(--ease-spring)]']" @mousedown="keepFocus && $event.preventDefault()" @keydown="onKeys" @pointerover="onOver($event, 0)">
        <div v-if="title" class="px-3 pt-1 max-w-72 text-label text-on-surface-variant truncate">{{ title }}</div>
        <div v-if="title" :class="DIVIDER" role="separator"></div>
        <!-- 하위 메뉴(items 가 있는 항목)는 옆에 레이어로 띄운다(오른쪽, 모자라면 왼쪽, 마우스를 올리면 연다. 그 아래 단계도 옆에 이어 띄운다).
             첫 단계가 양쪽 다 모자라면 같은 레이어 안에서 한 단계씩 들어간다(맨 위 ← 줄을 눌러 한 단계 나온다) -->
        <div ref="pagesEl" class="overflow-hidden [transition:height_460ms_var(--ease-spring)]">
          <Transition :name="forward ? 'menu-forward' : 'menu-back'" mode="out-in" @before-leave="holdHeight" @enter="growTo" @after-enter="settlePage">
            <div :key="page?.key ?? page?.label ?? ''">
              <button v-if="page" type="button" role="menuitem" class="state-layer w-full h-10 rounded-full flex items-center gap-3 px-3 cursor-pointer text-body font-medium text-left text-on-surface-variant" @click="goBack"><Icon name="arrow_back" :size="20" />{{ page.label }}</button>
              <div v-if="page" :class="DIVIDER" role="separator"></div>
              <template v-for="(one, i) in shownItems" :key="one.key ?? one.label">
                <div v-if="one.divider" :class="DIVIDER" role="separator"></div>
                <div v-if="one.heading" class="px-3 pt-2 pb-1 text-label text-on-surface-variant">{{ one.heading }}</div>
                <button
                  type="button"
                  role="menuitem"
                  :aria-haspopup="one.items ? 'menu' : undefined"
                  :aria-expanded="one.items ? flies[0]?.item === one : undefined"
                  :data-index="i"
                  :disabled="one.disabled"
                  class="state-layer w-full flex items-center gap-3 px-3 cursor-pointer text-body font-medium text-left disabled:opacity-38 disabled:cursor-default disabled:before:hidden"
                  :class="[one.danger ? 'text-error' : 'text-on-surface', one.sub ? 'py-2 rounded-2xl max-w-72' : 'h-10 rounded-full', flies[0]?.item === one && 'bg-on-surface/8']"
                  @click="pick(one, $event.currentTarget as HTMLElement, 0)"
                >
                  <Icon :name="one.icon" :size="20" :style="one.tint ? { color: one.tint } : undefined" :fill="Boolean(one.tint)" />
                  <span v-if="one.sub" class="min-w-0"
                    ><span class="block">{{ one.label }}</span
                    ><span class="block text-label font-normal text-on-surface-variant">{{ one.sub }}</span></span
                  >
                  <span v-else class="min-w-0 max-w-60 truncate">{{ one.label }}</span>
                  <span v-if="one.dot" class="ml-auto size-2 rounded-full bg-error" aria-hidden="true"></span>
                  <Icon v-if="one.items" name="chevron_right" :size="20" class="ml-auto text-on-surface-variant" />
                </button>
              </template>
            </div>
          </Transition>
        </div>
      </div>
    </Transition>
    <TransitionGroup name="menu">
      <div v-for="(f, d) in open ? flies : []" :key="f.item.key ?? f.item.label" :ref="(el) => (flyEls[d] = el as HTMLElement | null)" role="menu" :aria-label="f.item.label" :style="{ ...f.style, zIndex: layer }" class="fixed w-56 p-2 rounded-3xl pane-menu overflow-y-auto overscroll-contain select-none" :class="f.right ? 'origin-top-left' : 'origin-top-right'" @mousedown="keepFocus && $event.preventDefault()" @keydown="onFlyKeys($event, d + 1)" @pointerover="onOver($event, d + 1)">
        <template v-for="(one, i) in f.item.items" :key="one.key ?? one.label">
          <div v-if="one.divider" :class="DIVIDER" role="separator"></div>
          <div v-if="one.heading" class="px-3 pt-2 pb-1 text-label text-on-surface-variant">{{ one.heading }}</div>
          <button
            type="button"
            role="menuitem"
            :aria-haspopup="one.items ? 'menu' : undefined"
            :aria-expanded="one.items ? flies[d + 1]?.item === one : undefined"
            :data-index="i"
            :disabled="one.disabled"
            class="state-layer w-full h-10 rounded-full flex items-center gap-3 px-3 cursor-pointer text-body font-medium text-left disabled:opacity-38 disabled:cursor-default disabled:before:hidden"
            :class="[one.danger ? 'text-error' : 'text-on-surface', flies[d + 1]?.item === one && 'bg-on-surface/8']"
            @click="pick(one, $event.currentTarget as HTMLElement, d + 1)"
          >
            <Icon :name="one.icon" :size="20" :style="one.tint ? { color: one.tint } : undefined" :fill="Boolean(one.tint)" />
            <span class="min-w-0 truncate">{{ one.label }}</span>
            <Icon v-if="one.items" name="chevron_right" :size="20" class="ml-auto text-on-surface-variant" />
          </button>
        </template>
      </div>
    </TransitionGroup>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from "vue";
import { useCloseLayer } from "../composables/close-layer.ts";
import { layerAbove } from "../composables/anchored-panel.ts";
import Icon from "./BaseIcon.vue";
import type { IconName } from "../icons.ts";

/**
 * key: 같은 이름이 둘일 수 있으면 따로(폴더 ID 등), sub: 이름 아래 한 줄 설명, dot: 끝의 빨간 점(새 항목),
 * heading: 이 항목 앞에 두는 묶음 이름, divider: 이 항목 앞에 구분선, tint: 기호 색(폴더 색, 채운 기호로 그린다), items: 하위 메뉴(있으면 select 대신 하위 메뉴를 연다)
 */
type MenuItem = { key?: string; label: string; sub?: string; icon: IconName; danger?: boolean; dot?: boolean; disabled?: boolean; heading?: string; divider?: boolean; tint?: string; items?: MenuItem[]; select?: () => void };
/**
 * 붙일 자리. below-end: 요소 아래(화면 아래쪽이면 위)에 오른쪽 끝을 맞춘다(⋯ 버튼).
 * beside: point 가 있으면 그 좌표, 없으면 icon(없으면 요소)의 오른쪽, 자리가 없으면 왼쪽, 양옆 다 없으면 요소를 가리지 않게 아래나 위(우클릭, 길게 누르기)
 */
type MenuAnchor = { el: HTMLElement; point: { x: number; y: number } | null; icon?: HTMLElement | null; place: "below-end" | "beside" };
export type { MenuItem, MenuAnchor };

/** title: 맨 위의 이름 줄(무엇의 메뉴인지), focusFirst: 열 때 첫 항목에 포커스(키보드로 열었을 때) */
const props = defineProps<{ items: MenuItem[]; anchor: MenuAnchor | null; title?: string; keepFocus?: boolean; focusFirst?: boolean }>();
const open = defineModel<boolean>("open", { required: true });

const GAP = 8; // 붙인 요소, 화면 끝과 떨어지는 거리(px)
const MENU_MIN_PX = 192; // min-w-48. 이보다 좁히면 동작 이름이 잘린다
// 쌓임 순서: 보통은 서랍(z 260) 위, 대화상자 안이면 그 대화상자보다 위
const MENU_Z = 280;
const layer = ref(MENU_Z);
const pos = ref<Record<string, string>>({});
const origin = ref("origin-top-right");
const panel = ref<HTMLElement | null>(null);
const armed = ref(false);

useCloseLayer(open, () => (open.value = false));

// 뒤 막을 눌렀다 떼서 닫는다. 떼며 오는 click 이 뒤 화면의 링크, 버튼에 닿지 않게 한 번 막는다
function closeOutside() {
  armed.value = false;
  open.value = false;
  const stop = (e: MouseEvent) => {
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  window.addEventListener("click", stop, { capture: true, once: true });
  setTimeout(() => window.removeEventListener("click", stop, { capture: true }), 400);
}

// 같은 레이어 안에서 들어간 하위 메뉴들(비면 맨 위). 열 때마다 맨 위에서 시작한다
const trail = ref<MenuItem[]>([]);
const page = computed(() => trail.value.at(-1) ?? null);
const forward = ref(true);
const shownItems = computed(() => page.value?.items ?? props.items);
const pagesEl = ref<HTMLElement | null>(null);
const moving = ref(false);
let refocus = false;
// 나온 뒤 포커스를 돌려줄 하위 메뉴 항목
let cameFrom: MenuItem | null = null;

// 레이어 단계: 0 은 메뉴, k 는 k 번째 옆 레이어
function pick(one: MenuItem, row: HTMLElement, level: number) {
  if (one.disabled) return;
  if (one.items) return openSub(one, row, false, level);
  open.value = false;
  one.select?.();
}

// 옆 레이어들. flies[k] 는 k 단계 항목이 연 레이어, right: 앞 레이어 오른쪽에 붙었는지(커지는 기준점)
const flies = ref<{ item: MenuItem; style: Record<string, string>; right: boolean }[]>([]);
const flyEls: (HTMLElement | null)[] = [];
const FLY_WIDTH_PX = 224; // w-56
const ROW_PX = 40;
const HEADING_PX = 32; // 묶음 이름 줄(pt-2 pb-1, text-label)
const DIVIDER = "mx-2 my-1 h-px bg-outline-variant/60";
const DIVIDER_PX = 9; // DIVIDER 의 높이와 위아래 여백
const layerAt = (level: number) => (level === 0 ? panel.value : (flyEls[level - 1] ?? null));
const itemsAt = (level: number) => (level === 0 ? shownItems.value : (flies.value[level - 1]?.item.items ?? []));
// 앞 레이어 오른쪽, 모자라면 왼쪽. 위쪽은 그 항목에 맞추되(레이어 안쪽 여백만큼 올린다) 화면 아래로 넘치지 않게 맞춘다.
// 양쪽 다 모자라면 첫 단계는 null(같은 레이어 안에서 들어간다), 그 뒤 단계는 넓은 쪽에 겹쳐 둔다
function flyAt(row: HTMLElement, items: MenuItem[], level: number) {
  const from = layerAt(level)?.getBoundingClientRect();
  if (!from) return null;
  const roomRight = innerWidth - GAP - from.right - 4;
  const roomLeft = from.left - 4 - GAP;
  if (roomRight < FLY_WIDTH_PX && roomLeft < FLY_WIDTH_PX && level === 0) return null;
  const right = roomRight >= FLY_WIDTH_PX || (roomLeft < FLY_WIDTH_PX && roomRight >= roomLeft);
  const left = Math.min(Math.max(GAP, right ? from.right + 4 : from.left - 4 - FLY_WIDTH_PX), innerWidth - GAP - FLY_WIDTH_PX);
  const height = items.length * ROW_PX + items.filter((one) => one.heading).length * HEADING_PX + items.filter((one) => one.divider).length * DIVIDER_PX + 2 * GAP;
  const top = Math.max(GAP, Math.min(row.getBoundingClientRect().top - GAP, innerHeight - GAP - height));
  return { style: { left: `${Math.round(left)}px`, top: `${Math.round(top)}px`, maxHeight: `${innerHeight - 2 * GAP}px` }, right };
}
function openSub(one: MenuItem, row: HTMLElement | null, keyboard: boolean, level: number) {
  const at = row && !(level === 0 && page.value) ? flyAt(row, one.items ?? [], level) : null;
  if (!at) return turnTo(one);
  if (flies.value[level]?.item !== one) flies.value = [...flies.value.slice(0, level), { item: one, ...at }];
  if (keyboard) void nextTick(() => flyItems(level + 1)[0]?.focus({ preventScroll: true }));
}
const flyItems = (level: number) => [...(layerAt(level)?.querySelectorAll<HTMLElement>("[role=menuitem]:not(:disabled)") ?? [])];
// level 단계의 옆 레이어와 그 뒤 단계를 닫고, 그 레이어를 연 항목으로 포커스를 돌려준다
function closeFly(level: number) {
  const was = flies.value[level - 1]?.item;
  const at = was ? itemsAt(level - 1).findIndex((one) => (one.key ?? one.label) === (was.key ?? was.label)) : -1;
  flies.value = flies.value.slice(0, level - 1);
  layerAt(level - 1)
    ?.querySelector<HTMLElement>(`[data-index="${at}"]`)
    ?.focus({ preventScroll: true });
}
// 하위 메뉴 항목에 마우스를 올리기만 해도 열고, 다른 항목에 올리면 그 뒤 단계를 닫는다
function onOver(e: PointerEvent, level: number) {
  if (e.pointerType !== "mouse" || (level === 0 && page.value)) return;
  const row = (e.target as Element).closest<HTMLElement>("[role=menuitem]");
  if (!row) return;
  const one = itemsAt(level)[Number(row.dataset.index)];
  if (one?.items && !one.disabled) openSub(one, row, false, level);
  else flies.value = flies.value.slice(0, level);
}
// 옆 레이어 안: 위아래로 이동하고, 오른쪽 화살표로 하위에 들어가고, 왼쪽 화살표나 Esc 로는 그 레이어만 닫는다
function onFlyKeys(e: KeyboardEvent, level: number) {
  const row = document.activeElement as HTMLElement | null;
  const at = row?.dataset.index === undefined ? undefined : itemsAt(level)[Number(row.dataset.index)];
  if (e.key === "ArrowRight" && at?.items && !at.disabled) {
    e.preventDefault();
    return openSub(at, row, true, level);
  }
  if (e.key === "ArrowLeft" || e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    return closeFly(level);
  }
  stepFocus(e, flyItems(level));
}
function turnTo(next: MenuItem | null) {
  refocus = Boolean(panel.value?.contains(document.activeElement));
  cameFrom = next ? null : page.value;
  forward.value = next !== null;
  trail.value = next ? [...trail.value, next] : trail.value.slice(0, -1);
}
const goBack = () => turnTo(null);

// 바뀌는 동안 레이어 높이를 새 메뉴에 맞춰 늘이고 줄인다. 길어져 화면 아래로 넘치면 레이어를 그만큼 올린다
function holdHeight() {
  if (pagesEl.value) pagesEl.value.style.height = `${pagesEl.value.offsetHeight}px`;
}
function growTo(el: Element) {
  const pages = pagesEl.value;
  if (!pages) return;
  const height = (el as HTMLElement).offsetHeight;
  const top = parseFloat(pos.value.top ?? "");
  if (panel.value && Number.isFinite(top)) {
    const whole = panel.value.offsetHeight - pages.offsetHeight + height;
    const fit = Math.max(GAP, Math.min(top, innerHeight - GAP - whole));
    if (fit !== top) {
      moving.value = true;
      pos.value = { ...pos.value, top: `${Math.round(fit)}px` };
    }
  }
  pages.style.height = `${height}px`;
}
function settlePage() {
  if (pagesEl.value) pagesEl.value.style.height = "";
  moving.value = false;
  // 들어가면 ← 줄 다음의 첫 항목, 나오면 들어갔던 항목에 포커스한다
  if (refocus) {
    const list = enabledItems();
    const from = cameFrom ? shownItems.value.findIndex((one) => (one.key ?? one.label) === (cameFrom?.key ?? cameFrom?.label)) : -1;
    const back = from >= 0 ? panel.value?.querySelector<HTMLElement>(`[data-index="${from}"]`) : null;
    (back ?? (page.value ? list[1] : list[0]) ?? list[0])?.focus({ preventScroll: true });
  }
  refocus = false;
}

const enabledItems = () => [...(panel.value?.querySelectorAll<HTMLElement>("[role=menuitem]:not(:disabled)") ?? [])];

// 오른쪽 화살표는 포커스한 하위 메뉴로 들어가고 왼쪽 화살표는 나온다. 처리했으면 참
function turnByKey(key: string) {
  const row = document.activeElement as HTMLElement | null;
  const index = row?.dataset.index;
  const at = index === undefined ? undefined : shownItems.value[Number(index)];
  if (key === "ArrowRight" && at?.items && !at.disabled) openSub(at, row, true, 0);
  else if (key === "ArrowLeft" && page.value) goBack();
  else return false;
  return true;
}

function onKeys(e: KeyboardEvent) {
  if (turnByKey(e.key)) return e.preventDefault();
  stepFocus(e, enabledItems());
}
// 위아래 화살표, Home, End 로 항목을 옮겨 다닌다(끝에서 반대쪽 끝으로)
function stepFocus(e: KeyboardEvent, list: HTMLElement[]) {
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key) || !list.length) return;
  e.preventDefault();
  const at = list.indexOf(document.activeElement as HTMLElement);
  const next = e.key === "Home" ? 0 : e.key === "End" ? list.length - 1 : e.key === "ArrowDown" ? (at + 1) % list.length : (at <= 0 ? list.length : at) - 1;
  list[next]!.focus();
}

function placeBelowEnd(r: DOMRect) {
  const above = r.bottom > window.innerHeight * 0.7;
  origin.value = above ? "origin-bottom-right" : "origin-top-right";
  const right = `${Math.round(Math.max(GAP, window.innerWidth - r.right))}px`;
  // 레이어는 버튼과 화면 끝에서 GAP 씩 띄우고, 남는 높이보다 길면 레이어 안에서 스크롤한다
  const room = above ? r.top - 2 * GAP : window.innerHeight - r.bottom - 2 * GAP;
  const maxHeight = `${Math.max(0, Math.round(room))}px`;
  pos.value = above ? { right, bottom: `${Math.round(window.innerHeight - r.top + GAP)}px`, maxHeight } : { right, top: `${Math.round(r.bottom + GAP)}px`, maxHeight };
}

type Box = { width: number; height: number };

// 레이어의 왼쪽 위(x, y), 커져 나오는 기준점, 너비, 하위 메뉴로 들어가 길어져도 넘지 않을 너비(room). 화면 안에 맞추기 전 값
function besideSpot(anchor: MenuAnchor, r: DOMRect, box: Box): { x: number; y: number; origin: string; width: number; room?: number } {
  const { point } = anchor;
  if (point) {
    const x = point.x + box.width > innerWidth - GAP ? point.x - box.width : point.x;
    const y = point.y + box.height > innerHeight - GAP ? point.y - box.height : point.y;
    return { x, y, origin: x < point.x ? "origin-top-right" : "origin-top-left", width: box.width };
  }
  // 옆에 둔다. 아래에 두면 누른 손에 가린다. 너비는 옆자리에 맞게 줄인다(이름은 말줄임)
  const side = anchor.icon?.getBoundingClientRect() ?? r;
  const right = innerWidth - GAP - side.right - GAP;
  const left = side.left - GAP - GAP;
  const need = Math.min(box.width, MENU_MIN_PX);
  if (right >= need || left >= need) {
    const toRight = right >= need;
    const room = toRight ? right : left;
    const width = Math.min(box.width, room);
    return { x: toRight ? side.right + GAP : side.left - GAP - width, y: side.top, origin: toRight ? "origin-top-left" : "origin-top-right", width, room };
  }
  const y = r.bottom + GAP + box.height <= innerHeight - GAP ? r.bottom + GAP : r.top - GAP - box.height;
  return { x: r.left, y, origin: "origin-top-left", width: box.width };
}

// 그린 뒤 크기를 재서 놓는다. 화면 밖으로 나가면 안쪽으로 들인다
async function placeBeside(anchor: MenuAnchor) {
  const maxHeight = `${window.innerHeight - 2 * GAP}px`;
  pos.value = { left: "-9999px", top: "0px", maxHeight };
  await nextTick();
  // 크기는 offsetWidth, offsetHeight 로 잰다. 열기 애니메이션의 scale 이 걸린 getBoundingClientRect 로 재면 작게 나와, 다 열린 레이어가 화면 밖으로 넘친다
  const box = panel.value ? { width: panel.value.offsetWidth, height: panel.value.offsetHeight } : null;
  if (!box || !open.value) return;
  const spot = besideSpot(anchor, anchor.el.getBoundingClientRect(), box);
  const x = Math.min(Math.max(GAP, spot.x), innerWidth - spot.width - GAP);
  const y = Math.min(Math.max(GAP, spot.y), innerHeight - box.height - GAP);
  origin.value = spot.origin;
  // 같은 레이어 안에서 하위로 들어가 넓어져도 옆자리와 화면 안에 맞춘다(이름은 말줄임)
  const maxWidth = Math.min(spot.room ?? Infinity, innerWidth - GAP - x);
  pos.value = { left: `${Math.round(x)}px`, top: `${Math.round(y)}px`, maxHeight, maxWidth: `${Math.floor(Math.max(maxWidth, spot.width))}px` };
}

watch(
  () => [open.value, props.anchor] as const,
  async ([now, anchor], before) => {
    armed.value = false;
    flies.value = [];
    if (!now || !anchor) return;
    trail.value = [];
    forward.value = true;
    // 열린 채 붙일 자리만 바뀌면(다른 항목의 메뉴) 다시 놓는다
    if (before?.[0] && before[1] === anchor) return;
    layer.value = Math.max(MENU_Z, layerAbove(anchor.el));
    if (anchor.place === "below-end") placeBelowEnd(anchor.el.getBoundingClientRect());
    else await placeBeside(anchor);
    await nextTick();
    if (props.focusFirst && !props.keepFocus) enabledItems()[0]?.focus({ preventScroll: true });
  },
  { immediate: true },
);

// 닫을 때 포커스가 메뉴 안이면 붙였던 요소로 돌려준다(메뉴 항목이 사라지며 포커스가 body 로 떨어지지 않게).
// 닫으며 anchor 를 함께 비우는 쪽이 있어 마지막 anchor 를 기억해 둔다
let lastAnchor: MenuAnchor | null = null;
watch(
  () => props.anchor,
  (now) => {
    if (now) lastAnchor = now;
  },
  { immediate: true },
);
watch(open, (now) => {
  const anchor = props.anchor ?? lastAnchor;
  const inside = panel.value?.contains(document.activeElement) || flyEls.some((el) => el?.contains(document.activeElement));
  if (now || !anchor || !inside) return;
  anchor.el.focus({ preventScroll: true });
});

// 창 크기가 바뀌면 좌표가 어긋난다. 다시 계산하는 대신 닫는다
const onResize = () => (open.value = false);
watch(
  computed(() => open.value),
  (now) => (now ? window.addEventListener("resize", onResize) : window.removeEventListener("resize", onResize)),
  { immediate: true },
);
onUnmounted(() => window.removeEventListener("resize", onResize));
</script>
