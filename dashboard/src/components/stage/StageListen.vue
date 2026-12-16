<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 막대나 줄 하나의 듣기 버튼. 막대 안(테두리 면)에도 바깥(바탕)에도 놓이니 강조색으로 채운다. on: 이 곡이 재생 중(테와 소리 막대 셋).
     waiting: 자리는 차지하되 보이지 않고 누를 수 없다(공개가 끝나면 커지며 나타난다. 뒤늦게 자리를 만들면 옆 글이 밀린다).
     누르기와 드래그가 장 넘기기로 전파되지 않게 포인터 이벤트를 여기서 멈춘다.
     재생 중 표시는 playing 클래스다(on은 장의 글자색 클래스와 이름이 겹쳐 부모의 범위 스타일이 버튼 색을 덮는다) -->
<template>
  <button type="button" class="pointer-events-auto shrink-0 grid place-items-center rounded-full listen" :class="{ playing: on, waiting }" :style="{ width: `${size}px`, height: `${size}px` }" :aria-label="text.recapStory.frame.listen(label, on)" :aria-pressed="on" :aria-hidden="waiting || undefined" :tabindex="waiting ? -1 : undefined" @pointerdown.stop @pointerup.stop @click.stop="waiting || emit('pick')">
    <span v-if="on" class="eq" aria-hidden="true"><i class="loop"></i><i class="loop"></i><i class="loop"></i></span>
    <Icon v-else name="play_arrow" :size="Math.round(size * 0.62)" />
  </button>
</template>

<script setup lang="ts">
import Icon from "../../components/BaseIcon.vue";
import { text } from "../../text/index.ts";

defineProps<{ label: string; on: boolean; size: number; waiting?: boolean }>();
const emit = defineEmits<{ pick: [] }>();
</script>

<style scoped>
.listen {
  background: var(--accent);
  color: var(--on-accent);
  transition:
    opacity 360ms ease-out,
    scale 480ms var(--ease-spring),
    box-shadow 160ms;
}
/* 공개가 끝나면 작은 크기에서 커지며 서서히 나타난다 */
.listen.waiting {
  opacity: 0;
  scale: 0.6;
  pointer-events: none;
}
.listen.playing {
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 40%, transparent);
}
.eq {
  display: flex;
  align-items: flex-end;
  gap: 2px;
  height: 14px;
}
.eq i {
  width: 3px;
  height: 100%;
  border-radius: 2px;
  background: currentColor;
  transform-origin: bottom;
  animation: stage-eq 900ms ease-in-out infinite alternate;
}
.eq i:nth-child(2) {
  animation-delay: -300ms;
}
.eq i:nth-child(3) {
  animation-delay: -600ms;
}
@keyframes stage-eq {
  from {
    transform: scaleY(0.3);
  }
}
@media (prefers-reduced-motion: reduce) {
  .eq i {
    animation: none;
  }
  .listen.waiting {
    scale: 1;
  }
}
</style>
