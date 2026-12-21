// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 읽는 중 표시를 띄울 때: SHOW_AFTER_MS 안에 끝나는 기다림에는 아무것도 띄우지 않고, 띄웠으면 SHOW_AT_LEAST_MS는 둔다.
// 표시와 내용의 바꾸기는 쓰는 쪽이 <Transition name="fade" mode="out-in"> 으로 감싼다(표시는 빨리 빠지고 내용이 나타난다)

import { onBeforeUnmount, ref, watch, type WatchSource } from "vue";
import { SHOW_AFTER_MS, SHOW_AT_LEAST_MS } from "../utils/loading-shapes.ts";

/**
 * busy를 따라가는 표시 상태.
 * shown: 읽는 중 표시를 그릴 때. done: 내용을 그릴 때(기다림이 끝났고 표시도 내려갔다). 둘 다 거짓이면 그 자리를 비운다
 */
export function useDelayedBusy(busy: WatchSource<boolean>) {
  const shown = ref(false);
  const done = ref(false);
  let showTimer = 0;
  let hideTimer = 0;
  let shownAt = 0;

  function follow(on: boolean) {
    if (on) {
      clearTimeout(hideTimer);
      hideTimer = 0;
      done.value = false;
      if (!shown.value && !showTimer)
        showTimer = window.setTimeout(() => {
          showTimer = 0;
          shown.value = true;
          shownAt = performance.now();
        }, SHOW_AFTER_MS);
      return;
    }
    clearTimeout(showTimer);
    showTimer = 0;
    if (!shown.value) {
      done.value = true;
      return;
    }
    const rest = SHOW_AT_LEAST_MS - (performance.now() - shownAt);
    const finish = () => {
      hideTimer = 0;
      shown.value = false;
      done.value = true;
    };
    if (rest <= 0) finish();
    else if (!hideTimer) hideTimer = window.setTimeout(finish, rest);
  }

  watch(busy, follow, { immediate: true });
  onBeforeUnmount(() => {
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
  });
  return { shown, done };
}
