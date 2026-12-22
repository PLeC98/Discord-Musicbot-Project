// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 화면의 한 항목으로 가서 M3 포커스 표시기(Material Web md-focus-ring)를 잠깐 보여 준다. 스크롤이 멎은 뒤 시작해 잠깐 두고 지운다.
// 사라질 때는 규격에 없어, 두께는 그대로 두고 흐려지기만 한다(두께를 줄이면 outline이 px 단위로 끊겨 버벅여 보인다)

import { scrollMotion } from "./motion.ts";

const RING = { width: 3, active: 8, offset: 2, durationMs: 600, holdMs: 1200, exitMs: 300, easing: "cubic-bezier(0.2, 0, 0, 1)", exitEasing: "cubic-bezier(0.3, 0, 0.8, 0.15)" }; // --ease-smooth, --ease-accelerate와 같은 값(Web Animations는 var()를 읽지 못한다)
// 나타날 때를 기다리는 최대 시간(ms). 처음 여는 탭은 카드를 불러오고 값을 읽은 뒤에 그려진다
const APPEAR_MS = 5000;

let ringAnimation: Animation | null = null;
let cancelPendingRing: (() => void) | null = null;

/** 표시기와 항목 사이의 간격(px). 안쪽 여백이 없는 항목(설정 항목)은 넓혀 글자에 붙지 않게 한다. auto: 항목에 안쪽 여백이 없으면 넓힌다 */
type RingOptions = { offset?: number | "auto" };
const WIDE_OFFSET = 8;

// 스크롤하는 사이 위쪽 내용이 늦게 그려져 항목이 밀리면 위치를 다시 맞추는 최대 횟수. 사용자가 직접 스크롤하면 더 맞추지 않는다
const RESCROLLS = 3;
const USER_SCROLL = ["wheel", "touchmove", "pointerdown"] as const;

/** el로 스크롤하고, 스크롤이 멎으면(이미 보이는 위치라 스크롤되지 않으면 바로) 표시기를 보여 준다. 앞의 것은 지운다 */
function ringAt(el: HTMLElement, options: RingOptions = {}) {
  const offset = options.offset === "auto" ? (parseFloat(getComputedStyle(el).paddingTop) ? RING.offset : WIDE_OFFSET) : (options.offset ?? RING.offset);
  ringAnimation?.cancel();
  cancelPendingRing?.();
  const scroller = el.closest<HTMLElement>(".overflow-y-auto");
  let timer = 0;
  let left = RESCROLLS;
  const giveUp = () => (left = 0);
  const stop = () => {
    scroller?.removeEventListener("scrollend", again);
    for (const type of USER_SCROLL) scroller?.removeEventListener(type, giveUp);
    clearTimeout(timer);
    cancelPendingRing = null;
  };
  const start = () => {
    stop();
    playRing(el, offset);
  };
  const scroll = () => {
    cancelPendingRing = stop;
    const before = scroller?.scrollTop ?? 0;
    scroller?.addEventListener("scrollend", again, { once: true });
    for (const type of USER_SCROLL) scroller?.addEventListener(type, giveUp, { passive: true });
    el.scrollIntoView({ behavior: scrollMotion(), block: "center" });
    timer = window.setTimeout(() => (scroller && scroller.scrollTop !== before ? (timer = window.setTimeout(again, 900)) : start()), 60);
  };
  function again() {
    stop();
    if (left-- > 0) scroll();
    else start();
  }
  scroll();
}

function playRing(el: HTMLElement, offset: number) {
  const style = getComputedStyle(el);
  const color = style.getPropertyValue("--md-secondary").trim();
  // 표시기는 항목의 모서리를 따른다. 모서리가 없는 항목(카드 안의 행)은 표시기가 있는 동안만 창 안의 면과 같은 모서리(--r-inner)를 준다
  const corner = style.borderTopLeftRadius === "0px" ? { borderRadius: style.getPropertyValue("--r-inner").trim() } : {};
  const ringFrame = (width: number, c = color) => ({ outline: `${width}px solid ${c}`, outlineOffset: `${offset}px`, ...corner });
  const total = RING.durationMs + RING.holdMs + RING.exitMs;
  const thickenMs = RING.durationMs * 0.25;
  // 움직임 줄이기를 켰으면 두꺼워졌다 줄어드는 움직임 없이 링만 보인다(Material Web도 같다)
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    ringAnimation = el.animate([ringFrame(RING.width), { ...ringFrame(RING.width), offset: 1 - RING.exitMs / total }, ringFrame(RING.width, "transparent")], { duration: total });
    return;
  }
  ringAnimation = el.animate(
    [
      { ...ringFrame(0), offset: 0, easing: RING.easing },
      { ...ringFrame(RING.active), offset: thickenMs / total, easing: RING.easing },
      { ...ringFrame(RING.width), offset: RING.durationMs / total },
      { ...ringFrame(RING.width), offset: (RING.durationMs + RING.holdMs) / total, easing: RING.exitEasing },
      { ...ringFrame(RING.width, "transparent"), offset: 1 },
    ],
    { duration: total },
  );
}

/** selector의 항목이 화면에 생기고 보이면(다른 탭으로 막 바꿨을 때) ringAt. 폭에 따라 둘 중 하나만 보이는 항목은 보이는 쪽. APPEAR_MS 안에 생기지 않으면 하지 않는다 */
function ringWhenShown(selector: string, options: RingOptions = {}) {
  const until = Date.now() + APPEAR_MS;
  const look = () => {
    const el = [...document.querySelectorAll<HTMLElement>(selector)].find((one) => one.offsetParent !== null);
    if (el) return ringAt(el, options);
    if (Date.now() < until) requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}

export { ringAt, ringWhenShown };
