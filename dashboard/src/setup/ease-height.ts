// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 내용이 바뀌어 높이가 달라지면 겉 요소가 새 높이까지 이어서 커지고 줄어든다(공간 스프링 default)

import { onUnmounted, watch, type Ref } from "vue";
import { reducedMotion } from "../composables/frame-clock.ts";

const SPRING_MS = 460;

/** outer는 inner 하나만 담고, 높이를 따로 정해 두지 않은 요소여야 한다 */
export function useEasedHeight(outer: Ref<HTMLElement | null>, inner: Ref<HTMLElement | null>) {
  let last = 0;
  let move: Animation | null = null;
  const sized = new ResizeObserver(() => {
    const [box, content] = [outer.value, inner.value];
    if (!box || !content) return;
    const from = move ? parseFloat(getComputedStyle(box).height) : last;
    const to = content.offsetHeight;
    last = to;
    // 안에서 스스로 접고 펴는 중이면(CollapseTransition) 그 높이를 그대로 따라간다
    const folding = content.getAnimations({ subtree: true }).some((one) => one instanceof CSSTransition && one.transitionProperty === "height");
    if (!from || from === to || reducedMotion.value || (folding && !move)) return;
    move?.cancel();
    const mine = box.animate({ height: [`${from}px`, `${to}px`], overflowY: ["hidden", "hidden"] }, { duration: SPRING_MS, easing: getComputedStyle(box).getPropertyValue("--ease-spring") });
    move = mine;
    mine.onfinish = () => {
      if (move === mine) move = null;
    };
  });
  watch(inner, (el) => {
    sized.disconnect();
    if (el) sized.observe(el);
  });
  onUnmounted(() => sized.disconnect());
}
