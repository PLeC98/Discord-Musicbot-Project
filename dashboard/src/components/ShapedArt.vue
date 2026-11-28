<!-- 모양으로 오린 그림(앨범아트, 서버 아이콘, 아바타). 모양이 바뀌면 M3 Expressive 공간 기본 스프링으로 바뀐다(utils/recap-shapes).
     그림이 없으면 같은 모양의 색면 위에 아이콘. 크기는 부르는 쪽의 class(정사각형) -->
<template>
  <svg viewBox="0 0 100 100" class="block overflow-visible" :role="label ? 'img' : undefined" :aria-label="label" :aria-hidden="label ? undefined : 'true'">
    <defs>
      <clipPath :id="clipId"><path :d="d" /></clipPath>
    </defs>
    <g :clip-path="`url(#${clipId})`">
      <rect width="100" height="100" class="fill-surface-container-highest" />
      <image v-if="src" :href="src" :x="50 - 50 * zoom" :y="50 - 50 * zoom" :width="100 * zoom" :height="100 * zoom" preserveAspectRatio="xMidYMid slice" />
      <foreignObject v-else x="25" y="25" width="50" height="50">
        <div class="size-full flex items-center justify-center text-on-surface-variant"><Icon :name="icon" :size="iconSize" /></div>
      </foreignObject>
    </g>
  </svg>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useId, watch } from "vue";
import Icon from "./BaseIcon.vue";
import { useArtZoom } from "../theme/art.ts";
import { mixRadii, pathOf, radiiOf, springAt, springSettleMs, type ShapeName } from "../utils/recap-shapes.ts";
import type { IconName } from "../icons.ts";

/** src: 그림 주소(없으면 아이콘), shape: 모양, rotate: 모양을 돌린 각도(도), label: 화면 읽기 이름(없으면 꾸밈용), measure: 그림의 검은 띠를 픽셀로 잰다(큰 그림) */
const props = withDefaults(defineProps<{ src?: string | null; shape?: ShapeName; rotate?: number; icon?: IconName; iconSize?: number; label?: string; measure?: boolean }>(), { src: null, shape: "circle", rotate: 0, icon: "music_note", iconSize: 24, label: undefined, measure: false });

// 썸네일 안의 검은 띠(4:3 안의 16:9 등)를 잘라 내도록 키운다(theme/art). 모양의 끝이 틀 가장자리까지 닿아 잰 값의 한 줄 오차가 보이니 6% 더 키운다
const artZoom = useArtZoom(() => props.src, props.measure);
const zoom = computed(() => artZoom.value * 1.06);

const clipId = `shape-${useId()}`;
let radii = radiiOf(props.shape);
const d = ref(pathOf(radii, 100, props.rotate));

// 공간 기본 스프링(감쇠비 0.8, 강성 380)
const RATIO = 0.8;
const STIFFNESS = 380;
const SETTLE_MS = springSettleMs(RATIO, STIFFNESS);
let frame = 0;

function morphTo(shape: ShapeName) {
  cancelAnimationFrame(frame);
  const from = radii;
  const to = radiiOf(shape);
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    radii = to;
    d.value = pathOf(radii, 100, props.rotate);
    return;
  }
  const start = performance.now();
  const step = (now: number) => {
    const ms = now - start;
    radii = mixRadii(from, to, ms >= SETTLE_MS ? 1 : springAt(ms, RATIO, STIFFNESS));
    d.value = pathOf(radii, 100, props.rotate);
    if (ms < SETTLE_MS) frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
}

watch(
  () => props.shape,
  (shape) => morphTo(shape),
);
watch(
  () => props.rotate,
  () => (d.value = pathOf(radii, 100, props.rotate)),
);
onBeforeUnmount(() => cancelAnimationFrame(frame));
</script>
