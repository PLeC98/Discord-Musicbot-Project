// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 서버 배치 항목(서버, 폴더)의 끌기와 메뉴 입구. 사이드바와 서버 목록이 같이 쓰고, 놓을 자리는 utils/guild-drop, 배치 조작은 스토어가 맡는다.
// 터치는 디스코드 앱과 같은 흐름이다: 길게 누르면 들리며 메뉴가 뜨고, 떼지 않고 움직이면 메뉴가 닫히며 끌기, 움직이지 않고 떼면 메뉴가 남는다.
// 터치는 포인터 이벤트가 아니라 터치 이벤트로 받는다. 서랍, 막대는 touch-action: pan-y 라 포인터 이벤트로는 들린 뒤 첫 움직임을 브라우저 스크롤이 가져가고
// pointercancel 이 온다. 터치 이벤트는 들린 뒤의 touchmove 를 preventDefault 해 스크롤을 막을 수 있다(들기 전에 손가락이 움직여 스크롤이 시작됐으면 못 막는다).
// touchmove, touchend 는 처음 누른 요소로만 온다. 그 요소가 끄는 중에 빠지면(폴더 팝업이 닫힘) root 까지 올라오지 않으므로 누른 요소에 직접 건다.
// 마우스는 누른 채 MOUSE_SLOP 넘게 움직이면 끌기. 브라우저 기본 끌기(HTML5)는 쓰지 않는다.
// 항목은 data-drag-key(서버 ID 또는 폴더 ID), data-drag-kind(guild | folder), data-drag-parent(열린 폴더 안이면 그 폴더 ID), data-drag-open(열린 폴더 머리면 1),
// data-drag-axis(앞, 뒤를 재는 방향 x | y)를 달고, 따라오는 사본은 그 안의 data-drag-face 요소를 복제한다

import { nextTick, onScopeDispose, reactive, type Ref } from "vue";
import { dragLock } from "./drag-lock.ts";
import { LIFTED_SHADOW, edgeStep } from "./drag-scroll.ts";
import type { DropIntent } from "../../../src/rules/guild-layout.ts";
import type { DropBox, DropHit, DropKind } from "../utils/guild-drop.ts";

const LIFT_MS = 400; // 길게 누르기(ms)
const SLOP = 8; // 들기 전에 이만큼(px) 움직이면 스크롤, 든 뒤에 이만큼 움직이면 끌기
const MOUSE_SLOP = 5; // 마우스로 누른 채 이만큼(px) 움직이면 끌기
const SWALLOW_MS = 400; // 끌기, 길게 누르기 뒤 따라오는 click 을 막는 시간(ms)
const DWELL_MS = 600; // 서버를 닫힌 폴더에 겹친 채 이만큼(ms) 기다리면 그 폴더를 연다

// iOS Safari 는 화면이 뜰 때 passive: false 인 touchmove 리스너가 하나 있어야 나중에 붙인 리스너의 preventDefault 가 먹는다
window.addEventListener(
  "touchmove",
  () => {
    // 하는 일 없이 있기만 하면 된다
  },
  { passive: false },
);

type Dragged = { key: string; kind: DropKind };
/** 메뉴를 열 자리. point: 우클릭 좌표(없으면 항목 옆), icon: 길게 누른 항목의 아이콘(그 옆에 띄운다), keyboard: 키보드로 열었는지(그러면 첫 항목에 포커스) */
type MenuAt = Dragged & { el: HTMLElement; point: { x: number; y: number } | null; icon: HTMLElement | null; keyboard: boolean };

type Options = {
  /** 항목들을 담은 요소(이벤트를 여기 붙인다) */
  root: Ref<HTMLElement | null>;
  /** 화면 좌표(x, y)에서의 판정 */
  hit: (dragged: Dragged, x: number, y: number) => DropHit | "self" | null;
  /** 끄는 항목 자신 위에서는 앞 판정을 둔다(항목이 비켜서는 사이드바). 아니면 판정이 없다(제자리) */
  keepOnSelf: boolean;
  /** 끝에 가까우면 스크롤할 영역과, 떠 있는 재생 바 위를 아래 끝으로 볼지. 끄는 동안 매 프레임 다시 부른다(판정하는 면이 바뀔 수 있다) */
  scroller: () => HTMLElement | null;
  dock: () => boolean;
  openMenu: (at: MenuAt) => void;
  closeMenu: () => void;
  /** 놓았다. 판정이 없으면 부르지 않는다 */
  drop: (dragged: Dragged, intent: DropIntent) => void;
  /** 끌기를 시작했거나 끝냈다(끄는 동안 스토어가 받은 배치로 덮어쓰지 않게 얼린다) */
  hold: (on: boolean) => void;
  /** 서버를 닫힌 폴더에 겹친 채 DWELL_MS 기다렸다. 그 폴더를 열어 안에 놓을 수 있게 한다(연 뒤 다시 판정한다) */
  openFolder: (folder: string) => void;
};

const itemOf = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>("[data-drag-key]") : null);
const draggedOf = (el: HTMLElement): Dragged => ({ key: el.dataset.dragKey!, kind: el.dataset.dragKind === "folder" ? "folder" : "guild" });

/**
 * root 안의 항목 칸. layout 이면 움직임(transform)을 뺀 자리로 잰다(항목이 미끄러지는 동안에도 판정이 흔들리지 않게).
 * 그때 항목의 offsetParent 는 root 여야 한다. skip 에 맞는 항목(사라지는 중)은 뺀다
 */
function measureBoxes(root: HTMLElement, { layout, skip }: { layout: boolean; skip?: string }): DropBox[] {
  const base = root.getBoundingClientRect();
  const boxes: DropBox[] = [];
  // 격자의 카드(x)도 한 열로 쌓인 화면이면 위아래로 잰다
  const columns = new Map<Element | null, number>();
  const axisOf = (el: HTMLElement): "x" | "y" => {
    if (el.dataset.dragAxis !== "x") return "y";
    const grid = el.parentElement;
    if (!columns.has(grid)) columns.set(grid, grid ? getComputedStyle(grid).gridTemplateColumns.split(" ").filter(Boolean).length : 1);
    return columns.get(grid)! > 1 ? "x" : "y";
  };
  for (const el of root.querySelectorAll<HTMLElement>("[data-drag-key]")) {
    if (skip && el.closest(skip)) continue;
    const r = layout ? { left: base.left + el.offsetLeft - root.scrollLeft, top: base.top + el.offsetTop - root.scrollTop, width: el.offsetWidth, height: el.offsetHeight } : el.getBoundingClientRect();
    const { key, kind } = draggedOf(el);
    boxes.push({ key, kind, parent: el.dataset.dragParent || null, open: el.dataset.dragOpen === "1", axis: axisOf(el), left: r.left, top: r.top, width: r.width, height: r.height });
  }
  return boxes;
}

function swallowClick() {
  const stop = (e: MouseEvent) => {
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  window.addEventListener("click", stop, { capture: true, once: true });
  setTimeout(() => window.removeEventListener("click", stop, { capture: true }), SWALLOW_MS);
}

type Session = ReturnType<typeof dragSession>;

// 끌기 본체: 따라오는 사본, 판정, 끝 자동 스크롤, 놓기와 그만두기. 입력(터치, 마우스)은 begin, track, finish 를 부른다
function dragSession(options: Options) {
  const state = reactive({ dragging: null as Dragged | null, hit: null as DropHit | null });
  /** 마지막 손가락, 마우스 자리(화면 좌표) */
  const pointer = { x: 0, y: 0 };
  /** cancel 이 함께 비우는 입력 쪽 상태 */
  const resets: Array<() => void> = [];
  let ghost: HTMLElement | null = null;
  let grab = { x: 0, y: 0 };
  let frame = 0;
  // 겹친 채 기다리는 닫힌 폴더. 같은 폴더에 계속 겹쳐 있을 때만 시간을 잰다
  let dwell: { key: string; timer: number } | null = null;

  function stopDwell() {
    if (dwell) clearTimeout(dwell.timer);
    dwell = null;
  }

  function watchDwell(dragged: Dragged, hit: DropHit | "self" | null) {
    const over = dragged.kind === "guild" && hit && hit !== "self" && "combine" in hit.intent && hit.box.kind === "folder" && !hit.box.open ? hit.box.key : null;
    if (dwell?.key === over) return;
    stopDwell();
    if (!over) return;
    dwell = {
      key: over,
      timer: window.setTimeout(() => {
        dwell = null;
        options.openFolder(over);
        void nextTick(retrack);
      }, DWELL_MS),
    };
  }

  function track(x: number, y: number) {
    pointer.x = x;
    pointer.y = y;
    if (ghost) ghost.style.translate = `${x - grab.x}px ${y - grab.y}px`;
    const dragged = state.dragging;
    if (!dragged) return;
    const hit = options.hit(dragged, x, y);
    watchDwell(dragged, hit);
    if (hit === "self") {
      if (!options.keepOnSelf) state.hit = null;
      return;
    }
    state.hit = hit;
  }

  // 끝에 가까우면 굴리고, 굴린 뒤 같은 손가락 자리로 다시 판정한다
  function scrollLoop() {
    frame = requestAnimationFrame(scrollLoop);
    const scroller = state.dragging ? options.scroller() : null;
    if (!scroller) return;
    const dy = edgeStep(scroller, pointer.y, { dock: options.dock() });
    if (!dy) return;
    const before = scroller.scrollTop;
    scroller.scrollTop += dy;
    if (scroller.scrollTop !== before) track(pointer.x, pointer.y);
  }

  function begin(target: Dragged & { el: HTMLElement }, x: number, y: number) {
    options.closeMenu();
    state.dragging = { key: target.key, kind: target.kind };
    dragLock.lifted = true;
    options.hold(true);
    const face = target.el.querySelector<HTMLElement>("[data-drag-face]") ?? target.el;
    const r = face.getBoundingClientRect();
    // 따라오는 사본이 항목보다 작으면(카드의 아이콘) 잡은 곳이 사본 밖일 수 있다. 그때는 사본 가운데를 손가락에 둔다
    const inside = x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    grab = inside ? { x: x - r.left, y: y - r.top } : { x: r.width / 2, y: r.height / 2 };
    ghost = face.cloneNode(true) as HTMLElement;
    ghost.removeAttribute("id");
    ghost.setAttribute("aria-hidden", "true");
    // 들린 모양: 조금 커지고 Level 4 그림자(대기열 끌기와 같은 높이)
    Object.assign(ghost.style, { position: "fixed", left: "0", top: "0", width: `${r.width}px`, height: `${r.height}px`, margin: "0", zIndex: "400", pointerEvents: "none", scale: "1.06", filter: LIFTED_SHADOW, transition: "none" });
    document.body.append(ghost);
    document.documentElement.dataset.guildDragging = "";
    track(x, y);
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(scrollLoop);
    window.addEventListener("keydown", onEscape, true);
    window.addEventListener("blur", cancel);
  }

  /** 끌기를 끝낸다. commit 이면 놓은 자리를 반영하고, 아니면 그만둔다 */
  function finish(commit: boolean) {
    const dragged = state.dragging;
    const intent = state.hit?.intent;
    stopDwell();
    state.dragging = null;
    state.hit = null;
    ghost?.remove();
    ghost = null;
    cancelAnimationFrame(frame);
    delete document.documentElement.dataset.guildDragging;
    window.removeEventListener("keydown", onEscape, true);
    window.removeEventListener("blur", cancel);
    dragLock.lifted = false;
    if (!dragged) return;
    // 놓은 조작을 먼저 줄에 세운 뒤 풀어야 미룬 다시 읽기가 저장 뒤로 간다
    if (commit && intent) options.drop(dragged, intent);
    options.hold(false);
  }

  function cancel() {
    if (state.dragging) finish(false);
    for (const one of resets) one();
  }

  function onEscape(e: KeyboardEvent) {
    if (e.key !== "Escape" || !state.dragging) return;
    e.preventDefault();
    e.stopPropagation();
    finish(false);
  }

  /** 손가락이 그대로여도 다시 판정한다(판정할 면이 바뀌었을 때) */
  function retrack() {
    if (state.dragging) track(pointer.x, pointer.y);
  }

  return { state, pointer, resets, begin, track, retrack, finish, cancel };
}

// 터치: 길게 누르면 들리며 메뉴, 든 채 움직이면 끌기
function touchInput(session: Session, openMenu: Options["openMenu"]) {
  const { state, pointer } = session;
  let press: (Dragged & { el: HTMLElement; x: number; y: number; id: number; lifted: boolean; liftX: number; liftY: number }) | null = null;
  let timer = 0;
  // 누른 요소(touchstart 의 target). 이동, 떼기는 여기에 건다
  let node: EventTarget | null = null;

  function listen(target: EventTarget | null) {
    node?.removeEventListener("touchmove", onTouchMove as EventListener);
    node?.removeEventListener("touchend", onTouchEnd as EventListener);
    node?.removeEventListener("touchcancel", session.cancel);
    node = target;
    node?.addEventListener("touchmove", onTouchMove as EventListener, { passive: false });
    node?.addEventListener("touchend", onTouchEnd as EventListener, { passive: false });
    node?.addEventListener("touchcancel", session.cancel);
  }

  function reset() {
    clearTimeout(timer);
    press = null;
    listen(null);
    if (!state.dragging) dragLock.lifted = false;
  }
  session.resets.push(reset);

  function onTouchStart(e: TouchEvent) {
    if (e.touches.length > 1) return session.cancel();
    const el = itemOf(e.target);
    if (!el) return;
    const t = e.changedTouches[0]!;
    press = { ...draggedOf(el), el, x: t.clientX, y: t.clientY, id: t.identifier, lifted: false, liftX: 0, liftY: 0 };
    listen(e.target);
    pointer.x = t.clientX;
    pointer.y = t.clientY;
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (!press) return;
      press.lifted = true;
      press.liftX = pointer.x;
      press.liftY = pointer.y;
      // 들린 순간 열린 서랍의 닫기 손짓을 버린다
      dragLock.lifted = true;
      navigator.vibrate?.(15);
      openMenu({ key: press.key, kind: press.kind, el: press.el, point: null, icon: press.el.querySelector<HTMLElement>("[data-drag-face]"), keyboard: false });
    }, LIFT_MS);
  }

  // 둘째 손가락이 root 밖에 닿아도 끌기를 그만둔다(그 touchstart 는 root 로 전파되지 않는다)
  function onAnyTouchStart(e: TouchEvent) {
    if ((press || state.dragging) && e.touches.length > 1) session.cancel();
  }

  function onTouchMove(e: TouchEvent) {
    if (!press) return;
    const t = [...e.changedTouches].find((one) => one.identifier === press!.id);
    if (!t) return;
    pointer.x = t.clientX;
    pointer.y = t.clientY;
    if (!press.lifted) {
      if (Math.hypot(t.clientX - press.x, t.clientY - press.y) > SLOP) reset();
      return;
    }
    if (e.cancelable) e.preventDefault();
    if (!state.dragging) {
      if (Math.hypot(t.clientX - press.liftX, t.clientY - press.liftY) <= SLOP) return;
      session.begin(press, t.clientX, t.clientY);
    }
    session.track(t.clientX, t.clientY);
  }

  function onTouchEnd(e: TouchEvent) {
    clearTimeout(timer);
    if (!press) return;
    if (state.dragging) {
      session.finish(true);
      if (e.cancelable) e.preventDefault();
      swallowClick();
    } else if (press.lifted) {
      // 길게 누른 뒤 손을 떼도 링크로 이동하지 않게 막는다. 메뉴는 남는다
      if (e.cancelable) e.preventDefault();
      swallowClick();
    }
    press = null;
    listen(null);
    dragLock.lifted = false;
  }

  return { onTouchStart, onAnyTouchStart, pressing: () => press !== null };
}

// 마우스: 누른 채 MOUSE_SLOP 넘게 움직이면 끌기
function mouseInput(session: Session) {
  const { state } = session;
  let mouse: (Dragged & { el: HTMLElement; x: number; y: number }) | null = null;
  let began = false;

  function onPointerDown(e: PointerEvent) {
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    const el = itemOf(e.target);
    if (!el) return;
    mouse = { ...draggedOf(el), el, x: e.clientX, y: e.clientY };
    window.addEventListener("pointermove", onMouseMove);
    window.addEventListener("pointerup", onMouseUp, { once: true });
  }
  function onMouseMove(e: PointerEvent) {
    if (!mouse) return;
    if (!state.dragging) {
      if (began || Math.hypot(e.clientX - mouse.x, e.clientY - mouse.y) <= MOUSE_SLOP) return;
      session.begin(mouse, e.clientX, e.clientY);
      began = true;
      document.documentElement.style.cursor = "grabbing";
    }
    session.track(e.clientX, e.clientY);
  }
  function onMouseUp() {
    window.removeEventListener("pointermove", onMouseMove);
    document.documentElement.style.cursor = "";
    if (state.dragging) session.finish(true);
    // Esc 로 그만둔 끌기도 손을 뗄 때 링크로 이동하지 않게 막는다
    if (began) swallowClick();
    mouse = null;
    began = false;
  }
  function detach() {
    window.removeEventListener("pointermove", onMouseMove);
    window.removeEventListener("pointerup", onMouseUp);
  }

  return { onPointerDown, detach };
}

/**
 * 끌기 세션. state.dragging 은 끄는 항목, state.hit 은 지금 판정. attach 로 root 에 붙이고 돌려받은 함수로 뗀다(root 를 여럿 붙일 수 있다).
 * root 를 떼어도 진행 중인 끌기는 이어진다. 끌기는 부른 컴포넌트가 사라질 때 그만둔다. retrack: 손가락이 그대로여도 다시 판정한다
 */
function useGuildDrag(options: Options) {
  const session = dragSession(options);
  const touch = touchInput(session, options.openMenu);
  const mouse = mouseInput(session);
  window.addEventListener("touchstart", touch.onAnyTouchStart, { capture: true, passive: true });
  onScopeDispose(() => {
    window.removeEventListener("touchstart", touch.onAnyTouchStart, { capture: true });
    mouse.detach();
    session.cancel();
  });

  // 우클릭, 안드로이드의 길게 누르기(터치 타이머가 메뉴를 이미 열었거나 곧 연다)
  function onContextMenu(e: MouseEvent) {
    const el = itemOf(e.target);
    if (!el) return;
    e.preventDefault();
    if (touch.pressing() || session.state.dragging) return;
    options.openMenu({ ...draggedOf(el), el, point: { x: e.clientX, y: e.clientY }, icon: null, keyboard: false });
  }

  // 메뉴 키, Shift+F10(맥 크롬은 contextmenu 를 보내지 않는다)
  function onKeyDown(e: KeyboardEvent) {
    if (!(e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))) return;
    const el = itemOf(e.target);
    if (!el) return;
    e.preventDefault();
    options.openMenu({ ...draggedOf(el), el, point: null, icon: null, keyboard: true });
  }

  function attach(root: HTMLElement) {
    root.addEventListener("touchstart", touch.onTouchStart, { passive: true });
    root.addEventListener("pointerdown", mouse.onPointerDown);
    root.addEventListener("contextmenu", onContextMenu);
    root.addEventListener("keydown", onKeyDown);
    return () => {
      root.removeEventListener("touchstart", touch.onTouchStart);
      root.removeEventListener("pointerdown", mouse.onPointerDown);
      root.removeEventListener("contextmenu", onContextMenu);
      root.removeEventListener("keydown", onKeyDown);
    };
  }

  return { state: session.state, attach, retrack: session.retrack };
}

export { useGuildDrag, measureBoxes };
export type { MenuAt, Dragged };
