<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 볼륨 슬라이더(M3). 숫자는 늘 두지 않고, 마우스를 올리거나 드래그하는 동안 핸들 위 말풍선에만 보인다(M3 값 표시).
       원래 크기(VOLUME_BASE)에 눈금을 둔다. 그 위는 증폭이다 -->
  <span class="group/vol relative inline-flex">
    <input type="range" min="0" :max="VOLUME_MAX" step="1" :value="level" class="peer m3-slider m3-slider-thin w-full" :style="style" :disabled="disabled" :aria-label="T.volume" @pointerdown="grab" @input="emit('input', valueOf($event))" @change="emit('change', valueOf($event))" />
    <span class="pointer-events-none absolute top-1/2 size-0.5 -translate-x-1/2 -translate-y-1/2 rounded-full" :class="[level > VOLUME_BASE ? 'bg-on-primary' : 'bg-on-secondary-container', { 'opacity-0': Math.abs(level - VOLUME_BASE) < 4, 'opacity-38': disabled }]" :style="{ left: `calc(2px + (100% - 4px) * ${VOLUME_BASE / VOLUME_MAX})` }" aria-hidden="true"></span>
    <!-- 핸들(폭 4px) 가운데에 맞춘다 -->
    <span
      v-if="bubble && !disabled"
      class="pointer-events-none absolute bottom-full mb-1 h-6 min-w-8 px-2 -translate-x-1/2 rounded-full bg-inverse-surface text-inverse-on-surface text-xs font-semibold nums flex items-center justify-center origin-bottom [transition:opacity_160ms_var(--ease-effects),scale_390ms_var(--ease-spring-fast)] group-hover/vol:opacity-100 group-hover/vol:scale-100 peer-active:opacity-100 peer-active:scale-100 peer-focus-visible:opacity-100 peer-focus-visible:scale-100"
      :class="dragging ? 'opacity-100 scale-100' : 'opacity-0 scale-75'"
      :style="{ left: `calc(2px + (100% - 4px) * ${level / VOLUME_MAX})` }"
      aria-hidden="true"
      >{{ level }}</span
    >
  </span>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref } from "vue";
import { valueOf } from "../utils/dom.ts";
import { VOLUME_BASE, VOLUME_MAX } from "../../../src/rules/limits.ts";
import { text } from "../text/index.ts";
const T = text.player;

// level은 보여 줄 볼륨. bubble이 거짓이면 말풍선을 두지 않는다(숫자를 따로 보여 주는 곳)
const props = withDefaults(defineProps<{ level: number; disabled?: boolean; bubble?: boolean }>(), { disabled: false, bubble: true });
const emit = defineEmits<{ input: [value: string]; change: [value: string] }>();

// 드래그하는 동안(누른 손을 뗄 때까지). 터치로 드래그하면 브라우저가 :active를 풀어 말풍선이 사라져서 직접 기억한다
const dragging = ref(false);
function release() {
  dragging.value = false;
  window.removeEventListener("pointerup", release);
  window.removeEventListener("pointercancel", release);
}
function grab() {
  dragging.value = true;
  window.addEventListener("pointerup", release);
  window.addEventListener("pointercancel", release);
}
onUnmounted(release);

const style = computed(() => ({ "--v": props.level / VOLUME_MAX }));
</script>
