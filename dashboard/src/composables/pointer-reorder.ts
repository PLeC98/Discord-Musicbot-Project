// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 핸들을 눌러 드래그해서 목록의 순서를 바꾼다(마우스, 터치, 펜 모두, 포인터 이벤트).
// 브라우저 기본 드래그 앤 드롭(HTML5 drag and drop)은 터치에서 기기마다 되기도 안 되기도 하고(크롬 모바일 시뮬레이션은 아예 시작되지 않는다),
// 핸들로만 시작하게 하려면 mousedown으로 켜 둬야 하는데 터치는 그 신호가 손을 뗀 뒤에 온다. 그래서 포인터 이벤트로 직접 계산한다.
//
// 모양은 M3 목록의 dragged 상태를 따른다: 드래그 중인 항목이 들려 손가락을 따라오고,
// 다른 항목은 미끄러지며 자리를 비켜 준다. 넣을 위치를 선으로 긋지 않는다. 놓으면 목록을 바꾸고 그린 위치를 제거한다(이미 그 위치라 튀지 않는다).
//
// 항목마다 data-reorder를 단다(같은 부모 아래의 형제끼리 순서를 본다). 핸들에는 touch-none을 줘 드래그하는 손가락이 화면을 스크롤하지 않게 한다.
// 드래그하는 동안 목록(스크롤되는 가장 가까운 조상) 위아래 끝 48px 안에 들면 그쪽으로 자동으로 스크롤한다(아래 끝은 떠 있는 재생 바가 덮으면 그 윗선).
// 드래그 중인 항목은 첫 항목 ~ 마지막 항목 위치 밖으로 나가지 않는다(나가면 그만큼 스크롤 영역이 늘어 자동 스크롤이 끝없이 따라간다).
//
// 가상 스크롤 목록(대기열)은 rowHeight를 준다: 드래그하는 동안 자동 스크롤로 행이 새로 그려지고 빠지므로, 순번을 시작 때 잰 행 위치 대신 행 높이로 계산하고
// 밀어내기는 그때 그려진 행마다 한다. 행마다 data-index에 목록 전체의 번호를 달고, 드래그 중인 행은 목록이 계속 그려 둔다(composables/row-window의 keep).

import { ref } from "vue";

type Options = {
  /** 지금 드래그할 수 있는지(거절되면 시작하지 않는다) */
  enabled?: () => boolean;
  /** 드래그를 시작했다 */
  start?: () => void;
  /** 드래그가 끝났다(놓음, 취소 모두, drop 뒤에) */
  end?: () => void;
  /** 놓았다. from 번째를 to 틈(0 ~ 길이)으로 옮긴다(utils/reorder의 reordered와 같은 계산) */
  drop: (from: number, to: number) => void;
  /** 행 높이(px, 모두 같다). 주면 순번을 높이로 계산한다(가상 스크롤 목록). 그때 count는 항목 수 */
  rowHeight?: () => number;
  count?: () => number;
};

const EDGE = 48; // 자동 스크롤을 시작하는 끝 거리(px)
const SPEED = 14; // 한 프레임에 스크롤하는 최대 거리(px)
const SLIDE = "transform 200ms var(--ease-smooth)"; // 비켜서는 항목(M3 standard)
// 드래그 중인 항목: M3 elevation Level 4 그림자, 모서리 large, dragged 상태 레이어(on-surface 16%)
const LIFTED: Partial<CSSStyleDeclaration> = {
  position: "relative",
  zIndex: "10",
  borderRadius: "16px",
  boxShadow: "0 4px 8px 3px rgb(0 0 0 / 0.15), 0 1px 3px rgb(0 0 0 / 0.3)",
  backgroundColor: "color-mix(in srgb, var(--md-on-surface) 16%, var(--md-surface-container-high))",
  transition: "none",
};

// 드래그하는 동안 자동으로 스크롤할 영역. data-reorder-scroller를 단 영역은 지금 손으로 스크롤하지 못하게 막혀 있어도(휴대폰 대기열 시트를 반만 열었을 때) 스크롤한다
function scrollerOf(el: HTMLElement | null): HTMLElement | null {
  for (let p = el; p; p = p.parentElement) {
    if (p.hasAttribute("data-reorder-scroller") && p.scrollHeight > p.clientHeight) return p;
    const oy = getComputedStyle(p).overflowY;
    if ((oy === "auto" || oy === "scroll") && p.scrollHeight > p.clientHeight) return p;
  }
  return null;
}

const isRow = (el: Element): el is HTMLElement => el instanceof HTMLElement && el.hasAttribute("data-reorder");

/** 높이로 계산한 갈 위치: from 번째를 dy만큼 드래그했을 때 그 가운데가 넘어선 행(행 높이 h, 항목 count 개) */
export function heightTarget(from: number, dy: number, h: number, count: number) {
  const steps = dy > 0 ? Math.ceil(dy / h) - 1 : dy < 0 ? Math.floor(dy / h) + 1 : 0;
  return Math.min(Math.max(from + steps, 0), Math.max(0, count - 1));
}

/**
 * 드래그 중인 항목이 갈 수 있는 거리로 자른다(행 높이 h, 항목 count 개, 아니면 시작 때 잰 위, 높이).
 * 첫 항목, 마지막 항목 위치에서 드래그 중인 항목 높이의 절반만큼 더 나갈 수 있다(그 가운데를 넘어야 첫, 마지막 자리가 된다).
 * 그만큼 늘어나는 스크롤 영역으로는 자동 스크롤하지 않는다(scrollLimit)
 */
export function boundedDy(dy: number, from: number, rows: { h: number; count: number } | { tops: number[]; heights: number[] }) {
  if ("h" in rows) return Math.min(Math.max(dy, -(from + 0.5) * rows.h), (Math.max(0, rows.count - 1 - from) + 0.5) * rows.h);
  const { tops, heights } = rows;
  const last = tops.length - 1;
  const half = heights[from] / 2;
  return Math.min(Math.max(dy, tops[0] - tops[from] - half), tops[last] + heights[last] - (tops[from] + heights[from]) + half);
}

// 아래로 자동 스크롤할 수 있는 끝: 드래그를 시작할 때의 맨 아래, 그 뒤 붙은 행(가상 스크롤 목록이 더 받음)만큼 늘린다.
// 드래그 중인 항목이 끝 너머로 나가 늘어난 영역은 빼야 한다(따라 내려가면 항목이 손가락에서 떨어져 덜걱거린다. 위쪽은 scrollTop이 0에서 멈춰 문제가 없다)
function bottomOf(scroller: HTMLElement | null, rowHeight?: () => number, count?: () => number) {
  if (!scroller) return () => 0;
  const max = scroller.scrollHeight - scroller.clientHeight;
  const had = count?.() ?? 0;
  return () => max + (rowHeight ? ((count?.() ?? had) - had) * rowHeight() : 0);
}

// 끝에 가까우면 한 프레임에 스크롤할 거리(위는 음수, 끝에서 멀면 0)
function edgeStep(scroller: HTMLElement, y: number) {
  const box = scroller.getBoundingClientRect();
  const top = Math.max(box.top, 0);
  // 떠 있는 재생 바가 목록 아래를 덮으면 그 윗선이 아래 끝이다(바 뒤에서는 손가락이 닿기 어렵다)
  const dock = document.querySelector("[data-dock]")?.getBoundingClientRect();
  const bottom = Math.min(box.bottom, window.innerHeight, dock && dock.top < box.bottom ? dock.top : Infinity);
  return y < top + EDGE ? -SPEED * (1 - Math.max(0, y - top) / EDGE) : y > bottom - EDGE ? SPEED * (1 - Math.max(0, bottom - y) / EDGE) : 0;
}

// 자동 스크롤 한 번. 아래로는 limit 까지만
function autoScroll(scroller: HTMLElement, dy: number, limit: number) {
  scroller.scrollTop = dy > 0 ? Math.min(scroller.scrollTop + dy, Math.max(limit, scroller.scrollTop)) : scroller.scrollTop + dy;
}

export function usePointerReorder({ enabled, start, end, drop, rowHeight, count }: Options) {
  const draggedIndex = ref<number | null>(null);

  let rows: HTMLElement[] = [];
  let list: HTMLElement | null = null;
  let dragged: HTMLElement | null = null;
  // 높이로 계산할 때: 드래그하는 동안 새로 그려진 행(처음 밀어낼 때는 미끄러지지 않고 바로 그 자리에)
  let seen = new WeakSet<HTMLElement>();
  let scroller: HTMLElement | null = null;
  // 항목마다 드래그 시작 때의 위, 높이(시작 때의 화면 좌표. 그 뒤에 스크롤한 거리는 dy에 더한다)
  let tops: number[] = [];
  let heights: number[] = [];
  let shift = 0; // 비켜서는 항목이 움직이는 거리(드래그 중인 항목 높이 + 항목 사이)
  let from = 0;
  let pos = 0; // 드래그 중인 항목이 지금 갈 위치(새 목록에서의 번호)
  let startY = 0;
  let startScroll = 0;
  let scrollLimit = () => 0;
  let lastY = 0;
  let frame = 0;

  const scrolled = () => (scroller ? scroller.scrollTop : 0) - startScroll;
  // 지금 그려진 행과 그 번호. 높이로 계산하면 그때 그려진 행(data-index), 아니면 시작 때의 행
  const current = () => (rowHeight && list ? [...list.children].filter(isRow) : rows);
  const indexOf = (row: HTMLElement, at: number) => (rowHeight ? Number(row.dataset.index) : at);

  // 드래그 중인 항목의 가운데가 넘어선 항목까지가 갈 위치
  function target(dy: number) {
    if (rowHeight) return heightTarget(from, dy, rowHeight(), count?.() ?? 1);
    const center = tops[from] + heights[from] / 2 + dy;
    let next = from;
    for (let i = from + 1; i < rows.length && center > tops[i] + heights[i] / 2; i++) next = i;
    for (let i = from - 1; i >= 0 && center < tops[i] + heights[i] / 2; i--) next = i;
    return next;
  }

  // 드래그 중인 항목을 손가락에 붙이고, 그 가운데가 넘어선 항목들을 밀어낸다
  function layout() {
    if (!dragged) return;
    const dy = boundedDy(lastY - startY + scrolled(), from, rowHeight ? { h: rowHeight(), count: count?.() ?? 1 } : { tops, heights });
    dragged.style.transform = `translateY(${dy}px)`;
    pos = target(dy);
    current().forEach((row, at) => {
      if (row === dragged) return;
      if (rowHeight && !seen.has(row)) {
        seen.add(row);
        row.style.transition = "none";
        requestAnimationFrame(() => (row.style.transition = SLIDE));
      }
      const i = indexOf(row, at);
      const move = pos > from && i > from && i <= pos ? -shift : pos < from && i < from && i >= pos ? shift : 0;
      row.style.transform = move ? `translateY(${move}px)` : "";
    });
  }

  // 끝에 가까우면 스크롤하고, 스크롤한 만큼 다시 그린다
  function tick() {
    if (draggedIndex.value == null) return;
    if (scroller) {
      const dy = edgeStep(scroller, lastY);
      if (dy) {
        autoScroll(scroller, dy, scrollLimit());
        layout();
      }
    }
    frame = requestAnimationFrame(tick);
  }

  function onMove(e: PointerEvent) {
    lastY = e.clientY;
    layout();
  }

  function finish(dropped: boolean) {
    cancelAnimationFrame(frame);
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onCancel);
    const moved = [...new Set([...current(), ...(dragged ? [dragged] : [])])];
    const to = pos;
    // 그린 위치를 한 번에 제거한다(움직임 없이). 목록을 바꾸면 항목이 이미 그 위치에 있다
    for (const row of moved) {
      row.style.transition = "none";
      row.style.transform = "";
      for (const key of Object.keys(LIFTED)) row.style.removeProperty(key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`));
      row.style.transition = "none";
    }
    requestAnimationFrame(() => requestAnimationFrame(() => moved.forEach((row) => row.style.removeProperty("transition"))));
    draggedIndex.value = null;
    rows = [];
    list = null;
    dragged = null;
    seen = new WeakSet();
    scroller = null;
    if (dropped && to !== from) drop(from, to > from ? to + 1 : to);
    end?.();
  }
  const onUp = () => finish(true);
  const onCancel = () => finish(false);

  /** 핸들의 pointerdown에 단다. i: 그 행의 번호(높이로 계산하면 목록 전체의 번호) */
  function startDrag(e: PointerEvent, i: number) {
    if (draggedIndex.value != null || (e.pointerType === "mouse" && e.button !== 0) || (enabled && !enabled())) return;
    const row = (e.currentTarget as HTMLElement).closest<HTMLElement>("[data-reorder]");
    if (!row?.parentElement) return;
    e.preventDefault(); // 글자 선택, 화면 스크롤을 막는다
    list = row.parentElement;
    dragged = row;
    rows = [...list.children].filter(isRow);
    scroller = scrollerOf(list);
    startScroll = scroller ? scroller.scrollTop : 0;
    scrollLimit = bottomOf(scroller, rowHeight, count);
    from = pos = i;
    if (rowHeight) {
      // 행 사이 틈 없이 같은 높이
      shift = rowHeight();
      rows.forEach((r) => seen.add(r));
    } else {
      const rects = rows.map((r) => r.getBoundingClientRect());
      tops = rects.map((r) => r.top);
      heights = rects.map((r) => r.height);
      // 항목 사이: 드래그 중인 항목과 이웃 항목의 틈(이웃이 없으면 0)
      const gap = i + 1 < rects.length ? rects[i + 1].top - rects[i].bottom : i > 0 ? rects[i].top - rects[i - 1].bottom : 0;
      shift = heights[i] + Math.max(0, gap);
    }
    rows.forEach((r) => (r === row ? Object.assign(r.style, LIFTED) : (r.style.transition = SLIDE)));
    draggedIndex.value = i;
    startY = lastY = e.clientY;
    start?.();
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    frame = requestAnimationFrame(tick);
  }

  return { draggedIndex, startDrag };
}
