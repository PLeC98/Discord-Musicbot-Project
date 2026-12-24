// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 카드 안이 스크롤될 때, 단계 안에 새로 나타난 것(펼친 칸, 오류 글)이 보이는 자리까지 스크롤한다

import { onUnmounted, watch, type Ref } from "vue";

/** 펼치는 움직임(CollapseTransition 460ms)이 끝날 때까지 따라간다 */
const FOLLOW_MS = 500;

/** page: 단계 하나를 담는 요소. 단계가 통째로 바뀌는 것은 따라가지 않는다 */
export function useReveal(page: Ref<HTMLElement | null>) {
  let targets: HTMLElement[] = [];
  let until = 0;
  let frame = 0;
  function follow() {
    for (const one of targets) if (one.isConnected) one.scrollIntoView({ block: "nearest" });
    frame = performance.now() < until ? requestAnimationFrame(follow) : 0;
  }
  // 사람이 직접 스크롤하면 놓는다
  const release = () => (until = 0);
  const added = new MutationObserver((records) => {
    const fresh = records.filter((one) => one.target !== page.value).flatMap((one) => [...one.addedNodes].filter((node) => node instanceof HTMLElement));
    if (!fresh.length) return;
    targets = fresh;
    until = performance.now() + FOLLOW_MS;
    if (!frame) frame = requestAnimationFrame(follow);
  });
  function stop(el: HTMLElement | null | undefined) {
    added.disconnect();
    cancelAnimationFrame(frame);
    frame = 0;
    for (const type of ["wheel", "touchmove"]) el?.removeEventListener(type, release);
  }
  watch(page, (el, before) => {
    stop(before);
    if (!el) return;
    added.observe(el, { childList: true, subtree: true });
    for (const type of ["wheel", "touchmove"]) el.addEventListener(type, release, { passive: true });
  });
  onUnmounted(() => stop(page.value));
}
