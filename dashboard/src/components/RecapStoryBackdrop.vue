<!-- 리캡 이야기 쪽의 바탕 장면. 쪽마다 rules/recap-look이 고른 장면(파문 고리, 스펙트럼 막대, 점 격자, 큰 글자, 물결 선, 궤도, 흐린 그림 위 유리, 줄무늬)과
     배치(variant)를 그 쪽의 색 짜임의 장식 색(--md-scene, 글자와 대비가 지켜지는 톤)으로 그린다. 장식은 글이 오는 위쪽과 가운데를 피해 가장자리, 아래에 둔다.
     움직임은 transform만 쓴다(합성기에서 돌아 휴대폰에서도 끊기지 않는다). 뜸(beat 0)에서 공개(beat 1)로 가면 장면이 한 번 커진다.
     멈추면 같이 서고(data-paused), 움직임 줄이기 설정이면 처음부터 서 있다 -->
<template>
  <div class="absolute inset-0 overflow-hidden pointer-events-none" :class="quiet && 'opacity-45'" :data-scene="scene" aria-hidden="true">
    <!-- 파문 고리: 같은 M3E 모양의 윤곽이 겹겹이 퍼진다 -->
    <div v-if="scene === 'rings'" class="scene-grow absolute aspect-square" :style="ringBox">
      <svg class="scene-spin size-full" viewBox="0 0 100 100">
        <path v-for="(ring, i) in rings" :key="i" :d="ring.d" :transform="`translate(${ring.shift} ${ring.shift})`" fill="none" :stroke="i % 2 ? 'var(--md-scene-alt)' : 'var(--md-scene)'" :stroke-width="0.9 - i * 0.08" :opacity="0.95 - i * 0.12" />
      </svg>
    </div>

    <!-- 스펙트럼 막대: 오디오 시각화처럼 아래에서 오르내리는 둥근 막대 -->
    <div v-else-if="scene === 'spectrum'" class="scene-grow absolute inset-x-0 bottom-0 flex items-end gap-[1.2%] px-[3%]" :class="quiet ? 'h-[18%]' : 'h-[34%]'" style="transform-origin: bottom">
      <span v-for="(bar, i) in bars" :key="i" class="scene-eq flex-1 rounded-full" :style="bar"></span>
    </div>

    <!-- 점 격자: 화면을 덮는 점 무늬, 몇몇 점은 강조색의 M3E 모양 -->
    <template v-else-if="scene === 'grid'">
      <div class="scene-pan absolute -inset-[10%]" :style="dots"></div>
      <svg v-for="(s, i) in quiet ? [] : stamps" :key="i" class="scene-pop absolute aspect-square" :style="s.style" viewBox="0 0 100 100"><path :d="s.d" :fill="s.fill" /></svg>
    </template>

    <!-- 큰 글자: 기간 글자가 윤곽선으로 화면을 가로지른다 -->
    <div v-else-if="scene === 'bigtype'" class="absolute inset-x-0 flex flex-col gap-2" :class="variant < 0.5 ? 'bottom-[4%]' : 'top-[38%]'">
      <p v-for="row in 2" :key="row" class="scene-marquee font-round font-bold leading-none whitespace-nowrap text-[34cqh]" :class="row === 2 && 'scene-marquee-back'" :style="{ color: 'transparent', WebkitTextStroke: '2px color-mix(in oklab, var(--md-scene) 90%, transparent)' }">{{ `${label} ${label} ${label} ${label}` }}</p>
    </div>

    <!-- 물결 선: M3E 물결 진행 표시의 모양이 흐른다 -->
    <div v-else-if="scene === 'waves'" class="scene-grow absolute inset-x-0 bottom-0 overflow-hidden" :class="quiet ? 'h-[20%]' : 'h-[32%]'" style="transform-origin: bottom">
      <svg v-for="(w, i) in waves" :key="i" class="scene-flow absolute inset-y-0 left-0 w-[200%] h-full" :style="{ animationDuration: `${w.ms}ms` }" viewBox="0 0 800 200" preserveAspectRatio="none">
        <path :d="w.d" fill="none" :stroke="w.color" :stroke-width="w.width" stroke-linecap="round" :opacity="w.alpha" vector-effect="non-scaling-stroke" />
      </svg>
    </div>

    <!-- 궤도: 겹친 원 궤도를 점(그림 대신 모양)이 돈다 -->
    <div v-else-if="scene === 'orbit'" class="scene-grow absolute aspect-square" :style="orbitBox">
      <div v-for="(o, i) in orbits" :key="i" class="scene-orbit absolute rounded-full border" :style="o.style">
        <span v-for="(dot, j) in o.dots" :key="j" class="absolute rounded-full" :style="dot"></span>
      </div>
    </div>

    <!-- 흐린 그림 위 유리: 그 쪽 그림을 크게 흐려 깔고 짜임의 바탕색을 덮는다(글자 대비는 덮는 색이 지킨다) -->
    <template v-else-if="scene === 'glass'">
      <img v-if="art" :src="art" alt="" class="scene-breathe absolute inset-0 size-full object-cover scale-125 blur-3xl saturate-150" />
      <div class="absolute inset-0 bg-primary-container/90"></div>
      <div class="absolute -inset-x-[10%] bottom-[-18%] h-[46%] rounded-[50%] border-[3px] border-[color-mix(in_oklab,var(--md-scene)_70%,transparent)]"></div>
    </template>

    <!-- 줄무늬: 굵기가 다른 빗금이 천천히 흐른다 -->
    <div v-else-if="scene === 'stripes'" class="absolute -inset-[30%]" :style="{ transform: `rotate(${variant < 0.5 ? -24 : 24}deg)` }">
      <div class="scene-pan size-full" :style="stripes"></div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { pathOf, radiiOf, type ShapeName } from "../../../src/rules/recap-shapes.ts";
import type { SceneName } from "../../../src/rules/recap-look.ts";

/** scene: 장면, variant: 배치를 바꾸는 0 ~ 1 수, art: 그 쪽 그림(유리 장면), label: 큰 글자 장면의 글자(짧은 기간 이름), quiet: 글이 무대 아래까지 차는 쪽(장식을 옅고 낮게, 강조 모양 없이) */
const props = defineProps<{ scene: SceneName; variant: number; art: string | null; label: string; quiet: boolean }>();

const SHAPES: ShapeName[] = ["cookie12", "sunny", "flower", "cookie9", "clover4", "softBurst", "puffy"];
// variant에서 정해지는 0 ~ 1 수(같은 쪽이면 늘 같다)
const pick = (salt: number) => {
  const x = Math.sin((props.variant * 9973 + salt) * 12.9898) * 43758.5453;
  return x - Math.floor(x);
};
const shapeAt = (salt: number) => SHAPES[Math.floor(pick(salt) * SHAPES.length)] as ShapeName;

// 파문 고리: 모양 하나를 다섯 크기로. 상자는 가장자리(오른쪽 아래나 왼쪽 아래)에 크게 걸친다
const rings = computed(() => {
  const radii = radiiOf(shapeAt(1));
  return [1, 0.8, 0.6, 0.42, 0.26].map((s) => ({ d: pathOf(radii, 100 * s, 0), shift: (100 - 100 * s) / 2 }));
});
const ringBox = computed(() => ({ width: "130%", left: props.variant < 0.5 ? "-15%" : "5%", bottom: "-55%" }));

// 스펙트럼 막대 24개: 높이, 빠르기, 늦게 시작하는 정도가 막대마다 다르다
const bars = computed(() =>
  Array.from({ length: 24 }, (_, i) => ({
    height: `${25 + pick(i + 10) * 75}%`,
    background: i % 5 === 2 ? "var(--md-scene-alt)" : "var(--md-scene)",
    opacity: 0.6 + pick(i + 40) * 0.4,
    animationDuration: `${700 + Math.round(pick(i + 70) * 900)}ms`,
    animationDelay: `-${Math.round(pick(i + 100) * 900)}ms`,
  })),
);

// 점 격자와 강조 모양 다섯
const dots = computed(() => ({
  backgroundImage: "radial-gradient(circle, color-mix(in oklab, var(--md-scene) 70%, transparent) 22%, transparent 24%)",
  backgroundSize: `${props.variant < 0.5 ? 28 : 36}px ${props.variant < 0.5 ? 28 : 36}px`,
}));
const stamps = computed(() =>
  Array.from({ length: 5 }, (_, i) => ({
    d: pathOf(radiiOf(shapeAt(i + 200)), 100, Math.round(pick(i + 300) * 90)),
    fill: i % 2 ? "var(--md-scene-alt)" : "var(--md-scene)",
    style: { width: `${10 + pick(i + 400) * 10}%`, left: `${(i % 2 ? 78 : -6) + pick(i + 500) * 18}%`, top: `${62 + pick(i + 600) * 34}%`, "--i": i },
  })),
);

// 물결 선 넷: 한 주기 단위로 이어 그린 사인 곡선을 한 주기만큼 옮기기를 되풀이한다(끊김 없이 흐른다)
const waves = computed(() =>
  Array.from({ length: 4 }, (_, i) => {
    // 한 주기가 400의 약수여야 상자(800, 두 배 폭)를 반만큼 옮겼을 때 이음매가 없다
    const period = 400 / (3 + Math.floor(pick(i + 700) * 4));
    const amp = 10 + pick(i + 800) * 18;
    const y = 40 + i * 38;
    let d = `M 0 ${y}`;
    for (let n = 0; n * (period / 2) < 800; n++) d += ` q ${period / 4} ${n % 2 ? amp : -amp} ${period / 2} 0`;
    return { d, width: 3 + i, color: i % 2 ? "var(--md-scene-alt)" : "var(--md-scene)", alpha: 0.95 - i * 0.15, ms: 9000 + i * 3000 };
  }),
);

// 궤도 셋과 그 위의 점
const orbitBox = computed(() => ({ width: "120%", left: props.variant < 0.5 ? "-40%" : "20%", top: props.variant < 0.5 ? "42%" : "48%" }));
const orbits = computed(() =>
  [1, 0.72, 0.46].map((s, i) => ({
    style: { inset: `${((1 - s) / 2) * 100}%`, borderColor: "color-mix(in oklab, var(--md-scene) 85%, transparent)", animationDuration: `${(18 + i * 9) * 1000}ms`, animationDirection: i % 2 ? "reverse" : "normal" },
    dots: Array.from({ length: 2 + i }, (_, j) => {
      const angle = pick(i * 10 + j + 900) * Math.PI * 2;
      const size = 3 + pick(i * 10 + j + 950) * 4;
      return { width: `${size}%`, height: `${size}%`, left: `${50 + Math.cos(angle) * 50 - size / 2}%`, top: `${50 + Math.sin(angle) * 50 - size / 2}%`, background: j % 2 ? "var(--md-scene-alt)" : "var(--md-scene)" };
    }),
  })),
);

// 줄무늬: 굵은 줄과 가는 줄을 번갈아
const stripes = computed(() => ({
  backgroundImage: `repeating-linear-gradient(90deg, color-mix(in oklab, var(--md-scene) 55%, transparent) 0 22px, transparent 22px 40px, color-mix(in oklab, var(--md-scene-alt) 45%, transparent) 40px 46px, transparent 46px 64px)`,
}));
</script>
