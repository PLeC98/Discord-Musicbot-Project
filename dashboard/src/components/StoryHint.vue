<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 리캡 이야기 첫 페이지의 넘기는 법 안내. 터치 기기는 손 모양이 위로 미는 움직임과 "위로 밀어서 넘겨요", 마우스는 휠과 화살표 키 안내.
     낮은 화면에서는 결과를 가리지 않게 구석의 작은 알약으로 둔다. 한 번 넘기면 그 브라우저에서는 다시 띄우지 않는다(부모가 정한다) -->
<template>
  <div v-if="compact" class="absolute right-3 bottom-3 h-9 px-3 rounded-full bg-on-primary-container text-primary-container flex items-center gap-1 text-xs font-semibold pointer-events-none" aria-live="polite"><Icon :name="touch ? 'swipe_up' : 'mouse'" :size="18" />{{ touch ? S.hint.touch : S.hint.mouse }}</div>
  <div v-else class="absolute inset-x-0 bottom-0 pb-10 flex flex-col items-center gap-2 text-on-primary-container pointer-events-none" aria-live="polite">
    <Icon :name="touch ? 'swipe_up' : 'mouse'" :size="36" class="hint-nudge" />
    <p class="h-9 px-4 rounded-full bg-on-primary-container text-primary-container flex items-center text-sm font-semibold">{{ touch ? S.hint.touch : S.hint.mouse }}</p>
  </div>
</template>

<script setup lang="ts">
import Icon from "./BaseIcon.vue";
import { text } from "../text/index.ts";
const S = text.listeningRecap.story;

/** touch: 터치 기기(굵은 포인터), compact: 낮은 화면(구석의 작은 알약으로) */
defineProps<{ touch: boolean; compact: boolean }>();
</script>

<style scoped>
/* 손 모양이 위로 밀었다 돌아오기를 되풀이한다 */
@keyframes hint-nudge {
  0%,
  30% {
    transform: translateY(0.75rem);
    opacity: 0;
  }
  50% {
    opacity: 1;
  }
  80%,
  100% {
    transform: translateY(-1.25rem);
    opacity: 0;
  }
}
.hint-nudge {
  animation: hint-nudge 1.6s var(--ease-smooth) infinite;
}
@media (prefers-reduced-motion: reduce) {
  .hint-nudge {
    animation: none;
  }
}
</style>
