// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 읽는 중 표시(로딩 인디케이터, 막대)가 같이 쓰는 매 프레임 시계. 화면에 표시가 여럿이어도 requestAnimationFrame 하나로 돈다.
// 화면 밖, 탭이 숨은 동안(브라우저가 rAF를 멈춘다), 움직임 줄이기 설정에서는 서서 프레임을 쓰지 않는다

import { onBeforeUnmount, onMounted, ref, watch, type Ref } from "vue";

const query = matchMedia("(prefers-reduced-motion: reduce)");
/** 움직임 줄이기 설정. 바꾸면 바로 따라간다 */
export const reducedMotion = ref(query.matches);
query.addEventListener("change", (e) => (reducedMotion.value = e.matches));

const subs = new Set<(now: number) => void>();
let raf = 0;
function loop(now: number) {
  for (const f of subs) f(now);
  raf = subs.size ? requestAnimationFrame(loop) : 0;
}

/** el이 화면에 보이고 active가 참인 동안만 매 프레임 갱신되는 시각(performance.now 기준 ms). 서 있으면 마지막 값 그대로다 */
export function useFrameClock(el: Ref<Element | null>, active: Ref<boolean> = ref(true)) {
  const now = ref(performance.now());
  const seen = ref(false);
  const tick = (t: number) => (now.value = t);
  const sync = () => {
    const on = seen.value && active.value && !reducedMotion.value;
    if (on && !subs.has(tick)) {
      subs.add(tick);
      if (!raf) raf = requestAnimationFrame(loop);
    } else if (!on) subs.delete(tick);
  };
  let io: IntersectionObserver | null = null;
  onMounted(() => {
    io = new IntersectionObserver(([entry]) => {
      seen.value = !!entry?.isIntersecting;
      sync();
    });
    if (el.value) io.observe(el.value);
  });
  watch([active, reducedMotion], sync);
  onBeforeUnmount(() => {
    io?.disconnect();
    subs.delete(tick);
  });
  return now;
}
