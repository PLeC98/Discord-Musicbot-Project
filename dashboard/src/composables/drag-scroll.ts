// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 끌어서 순서를 바꾸는 두 엔진(대기열, 운영자 카드의 pointer-reorder, 서버 배치의 guild-drag)이 같이 쓰는 것: 들린 모양, 비켜서는 움직임, 끝 자동 스크롤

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
/** 손가락을 따라오는 들린 사본의 그림자(LIFTED 와 같은 Level 4) */
const LIFTED_SHADOW = "drop-shadow(0 4px 6px rgb(0 0 0 / 0.2)) drop-shadow(0 1px 2px rgb(0 0 0 / 0.3))";

// 드래그하는 동안 자동으로 스크롤할 영역. data-reorder-scroller를 단 영역은 지금 손으로 스크롤하지 못하게 막혀 있어도(휴대폰 대기열 시트를 반만 열었을 때) 스크롤한다
function scrollerOf(el: HTMLElement | null): HTMLElement | null {
  for (let p = el; p; p = p.parentElement) {
    if (p.hasAttribute("data-reorder-scroller") && p.scrollHeight > p.clientHeight) return p;
    const oy = getComputedStyle(p).overflowY;
    if ((oy === "auto" || oy === "scroll") && p.scrollHeight > p.clientHeight) return p;
  }
  return null;
}

/** 위 끝 top, 아래 끝 bottom 사이에서 y 가 끝에 가까울수록 빠른 한 프레임의 스크롤 거리(px, 위는 음수, 끝에서 EDGE 넘게 떨어지면 0) */
function edgeSpeed(y: number, top: number, bottom: number) {
  return y < top + EDGE ? -SPEED * (1 - Math.max(0, y - top) / EDGE) : y > bottom - EDGE ? SPEED * (1 - Math.max(0, bottom - y) / EDGE) : 0;
}

/**
 * 끝에 가까우면 한 프레임에 스크롤할 거리. dock 이면 떠 있는 재생 바가 목록 아래를 덮을 때 그 윗선이 아래 끝이다(바 뒤에서는 손가락이 닿기 어렵다).
 * 사이드바처럼 재생 바 옆에 있는 목록은 dock 을 끈다
 */
function edgeStep(scroller: HTMLElement, y: number, { dock = true }: { dock?: boolean } = {}) {
  const box = scroller.getBoundingClientRect();
  const top = Math.max(box.top, 0);
  const bar = dock ? document.querySelector("[data-dock]")?.getBoundingClientRect() : undefined;
  const bottom = Math.min(box.bottom, window.innerHeight, bar && bar.top < box.bottom ? bar.top : Infinity);
  return edgeSpeed(y, top, bottom);
}

// 자동 스크롤 한 번. 아래로는 limit 까지만 내려간다
function autoScroll(scroller: HTMLElement, dy: number, limit: number) {
  scroller.scrollTop = dy > 0 ? Math.min(scroller.scrollTop + dy, Math.max(limit, scroller.scrollTop)) : scroller.scrollTop + dy;
}

export { EDGE, SPEED, SLIDE, LIFTED, LIFTED_SHADOW, scrollerOf, edgeSpeed, edgeStep, autoScroll };
