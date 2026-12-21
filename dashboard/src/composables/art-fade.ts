// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 이미지가 늦게 오면 바탕색 칸 위로 페이드인한다. 캐시에 있는 이미지도 load가 다음 틱에 와서, 처음부터 숨기면 다시 그릴 때마다 깜빡인다

import { onBeforeUnmount, ref, watch, type WatchSource } from "vue";

/** 이보다 늦게 온 이미지만 숨겼다가 페이드인한다(ms). 캐시에 있는 이미지는 이 안에 온다 */
const FADE_AFTER_MS = 100;

/**
 * url 이미지를 띄우는 <img>의 숨김 여부. hidden이면 opacity를 0으로 두고, 그 요소에 opacity 전환을 단다.
 * loaded를 <img>의 load(그리고 error)에 건다. url이 바뀌면 처음부터 다시 잰다.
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
