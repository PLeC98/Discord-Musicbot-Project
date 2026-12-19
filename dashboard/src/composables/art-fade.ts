// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 그림이 늦게 오면 면 색 칸 위로 페이드인한다. 받아 둔 그림은 load 가 다음 틱에 와서, 처음부터 감추면 다시 그릴 때마다 깜빡인다

import { onBeforeUnmount, ref, watch, type WatchSource } from "vue";

/** 이보다 늦게 온 그림만 감췄다가 페이드인한다(ms). 받아 둔 그림은 이 안에 온다 */
const FADE_AFTER_MS = 100;

/**
 * url 의 그림을 쓰는 <img> 의 감춤. hidden 이면 opacity 0 으로 두고 그 요소에 투명도 전환을 단다.
 * loaded 를 <img> 의 load(그리고 error)에 건다. url 이 바뀌면 다시 센다.
 */
export function useArtFade(url: WatchSource<string | null | undefined>) {
  const hidden = ref(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let arrived = false;
  watch(
    url,
    (next) => {
      clearTimeout(timer);
      hidden.value = false;
      arrived = false;
      if (!next) return;
      timer = setTimeout(() => (hidden.value = !arrived), FADE_AFTER_MS);
    },
    { immediate: true },
  );
  onBeforeUnmount(() => clearTimeout(timer));
  function loaded() {
    arrived = true;
    hidden.value = false;
  }
  return { hidden, loaded };
}
