<!-- 리캡 이야기 쪽의 배경: 흐르는 빛 덩어리 둘과 떠다니는 모양 넷. 모양은 쪽마다(seed) 위치, 크기, 색, 흐르는 방향이 다르고,
     쪽에 머무는 동안(--story-ms) 흘러가며 돌고 커진다. 쪽의 박자가 바뀌면(beat) 다른 모양으로 바뀐다. 멈추면 같이 멈추고 움직임 줄이기 설정이면 멈춰 있다 -->
<template>
  <div class="absolute inset-0 overflow-hidden pointer-events-none" aria-hidden="true">
    <div class="story-drift-a absolute -top-1/4 -left-1/4 size-[80%] rounded-[50%]" :style="{ background: 'radial-gradient(closest-side, color-mix(in oklab, var(--md-primary) 38%, transparent), transparent)' }"></div>
    <div class="story-drift-b absolute -bottom-1/4 -right-1/4 size-[90%] rounded-[50%]" :style="{ background: 'radial-gradient(closest-side, color-mix(in oklab, var(--md-tertiary) 32%, transparent), transparent)' }"></div>
    <svg v-for="(s, i) in shapes" :key="i" viewBox="0 0 100 100" class="story-float absolute aspect-square" :style="s.style"><path :d="pathList[i]" :fill="s.fill" /></svg>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, type Ref } from "vue";
import { useShapeMorph } from "../composables/shape-morph.ts";
import type { ShapeName } from "../../../src/rules/recap-shapes.ts";

/** seed: 쪽마다 다른 수(쪽 번호), beat: 쪽 안의 박자(0은 뜸 들이기, 1은 공개) */
const props = defineProps<{ seed: number; beat: number }>();

const POOL: ShapeName[] = ["cookie9", "clover4", "flower", "softBurst", "sunny", "puffy", "cookie12", "circle"];
const ROLES = ["--md-primary", "--md-tertiary", "--md-secondary", "--md-on-primary-container"];
/** 떠다니는 모양 수 */
const COUNT = 4;

// 쪽마다 같은 배치가 나오는 난수(선형 합동)
function random(seed: number) {
  let s = (seed * 9301 + 49297) % 233280 || 1;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}

const plan = computed(() => {
  const r = random(props.seed + 7);
  return Array.from({ length: COUNT }, (_, i) => {
    const size = 22 + r() * 40;
    const role = ROLES[(props.seed + i) % ROLES.length] as string;
    return {
      shapes: [POOL[Math.floor(r() * POOL.length)] as ShapeName, POOL[Math.floor(r() * POOL.length)] as ShapeName],
      fill: `color-mix(in oklab, var(${role}) ${role === "--md-on-primary-container" ? 7 : 22 + Math.round(r() * 12)}%, transparent)`,
      style: {
        width: `${size}%`,
        left: `${-12 + r() * 80}%`,
        top: `${-10 + r() * 85}%`,
        "--dx": `${Math.round((r() - 0.5) * 60)}%`,
        "--dy": `${Math.round((r() - 0.5) * 60)}%`,
        "--r0": `${Math.round(r() * 360)}deg`,
        "--r1": `${Math.round((r() - 0.5) * 120)}deg`,
        "--s0": (0.75 + r() * 0.2).toFixed(2),
        "--s1": (1 + r() * 0.3).toFixed(2),
      },
    };
  });
});
const shapes = computed(() => plan.value.map((p) => ({ fill: p.fill, style: p.style })));

// 각 모양을 박자에 맞는 모양으로 바꾼다
const names: Ref<ShapeName>[] = Array.from({ length: COUNT }, (_, i) => computed(() => plan.value[i]?.shapes[Math.min(props.beat, 1)] ?? "circle"));
const paths = names.map((name) => useShapeMorph(name, ref(0)));
const pathList = computed(() => paths.map((path) => path.value));
</script>
