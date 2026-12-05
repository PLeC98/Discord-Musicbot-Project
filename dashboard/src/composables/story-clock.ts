// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 이야기 모드의 페이지 시계: 한 페이지에 머문 시간(elapsed, 페이지 안의 박자가 쓴다)과 넘김까지의 진행(progress)을 잰다. 페이지 길이가 다 되면 onEnd를 한 번 호출한다.
// frozen(누르고 있음, 창이 열림)이거나 탭이 가려지면 둘 다 멈춘다. paused(멈춤 버튼, 화면 누르기)면 진행만 멈추고 박자는 돈다.
// 탭이 숨으면 requestAnimationFrame이 멎지만 돌아온 첫 프레임의 간격이 크니 한 프레임에 더하는 시간에 상한을 둔다

import { onBeforeUnmount, onMounted, ref, watch, type Ref } from "vue";

/** 한 프레임에 더하는 시간의 상한(ms). 멈췄다 돌아올 때 한 번에 넘어가지 않게 */
const STEP_MAX_MS = 100;

/**
 * duration: 지금 페이지의 길이(ms, null이면 자동 넘김을 하지 않는다), frozen: 모두 멈춰야 하면 참, paused: 넘기지 않고 박자만 돌면 참,
 * key: 바뀌면 처음부터(페이지 번호). elapsed는 머문 ms, progress는 0 ~ 1
 */
export function useStoryClock(duration: Ref<number | null>, frozen: Ref<boolean>, paused: Ref<boolean>, key: Ref<unknown>, onEnd: () => void) {
  const progress = ref(0);
  const elapsed = ref(0);
  const hidden = ref(typeof document !== "undefined" && document.hidden);
  let frame = 0;
  let last = 0;
  let ended = false;

  const tick = (now: number) => {
    const dt = Math.min(STEP_MAX_MS, last ? now - last : 0);
    last = now;
    if (!frozen.value && !hidden.value) {
      elapsed.value += dt;
      const total = duration.value;
      if (total && !paused.value && !ended) {
        progress.value = Math.min(1, progress.value + dt / total);
        if (progress.value >= 1) {
          ended = true;
          onEnd();
        }
      }
    }
    frame = requestAnimationFrame(tick);
  };

  const onVisibility = () => (hidden.value = document.hidden);
  watch(key, () => {
    progress.value = 0;
    elapsed.value = 0;
    ended = false;
  });
  onMounted(() => {
    document.addEventListener("visibilitychange", onVisibility);
    frame = requestAnimationFrame(tick);
  });
  onBeforeUnmount(() => {
    document.removeEventListener("visibilitychange", onVisibility);
    cancelAnimationFrame(frame);
  });
  return { progress, elapsed, hidden };
}
