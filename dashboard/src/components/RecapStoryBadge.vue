<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 리캡 이야기의 성향 페이지: 성향마다 고유한 모양의 배지가 돌며 튀어 들어오고, 빛줄기가 배지 위를 두 번 지나간다(홀로그램 카드처럼).
     넓은 화면에서는 포인터를 따라 배지가 살짝 기운다. 이어 이름, 풀이, 근거 숫자 -->
<template>
  <div class="flex flex-col gap-6">
    <p class="text-2xl font-round font-medium" data-tease><StoryWords :text="lead" /></p>
    <div class="badge-in self-center size-56 @sm/stage:size-64 perspective-[40rem]" style="--i: 1" @pointermove="tilt" @pointerleave="untilt">
      <div class="relative size-full transition-transform effects" :style="{ transform: `rotateX(${turn.x}deg) rotateY(${turn.y}deg)` }">
        <svg viewBox="0 0 100 100" class="absolute inset-0 size-full" aria-hidden="true">
          <defs>
            <clipPath :id="clipId"><path :d="typePath" /></clipPath>
            <linearGradient :id="`${clipId}-sheen`" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0.35" stop-color="white" stop-opacity="0" />
              <stop offset="0.5" stop-color="white" stop-opacity="0.55" />
              <stop offset="0.65" stop-color="white" stop-opacity="0" />
            </linearGradient>
          </defs>
          <g :clip-path="`url(#${clipId})`">
            <rect width="100" height="100" class="fill-current" />
            <rect x="-50" y="-50" width="200" height="200" :fill="`url(#${clipId}-sheen)`" class="badge-sheen" />
          </g>
        </svg>
        <span class="absolute inset-0 flex items-center justify-center text-primary-container"><Icon :name="TYPE_ICON[card.type] ?? 'psychology'" :size="72" /></span>
      </div>
    </div>
    <h2 class="story-rise text-5xl font-round font-semibold leading-tight text-balance" style="--i: 4">{{ C.personality.names[card.type] ?? card.type }}</h2>
    <p class="story-rise text-lg" style="--i: 5">{{ C.personality.about[card.type] }}</p>
    <p v-if="evidence" class="story-rise self-start h-9 px-3 rounded-[1.125rem] story-fill-10 flex items-center gap-2 text-sm font-medium" style="--i: 6"><Icon name="insights" :size="18" />{{ evidence }}</p>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, useId } from "vue";
import Icon from "./BaseIcon.vue";
import StoryWords from "./StoryWords.vue";
import { percentText } from "../utils/stats-format.ts";
import { pathOf, radiiOf, type ShapeName } from "../../../src/rules/recap-shapes.ts";
import type { RecapCard } from "../../../src/rules/listening-recap.ts";
import type { IconName } from "../icons.ts";
import { text } from "../text/index.ts";
const S = text.listeningRecap.story;
const C = text.bot.recapCards.cards;

/** card: 성향 카드, scope: 서버 리캡이나 내 리캡, name: 서버 이름 */
const props = defineProps<{ card: Extract<RecapCard, { kind: "personality" }>; scope: "guild" | "me"; name: string }>();

/** 성향별 모양과 아이콘 */
const TYPE_SHAPE: Record<string, ShapeName> = { night: "puffy", repeat: "cookie12", discover: "softBurst", together: "flower", dj: "sunny", even: "circle" };
const TYPE_ICON: Record<string, IconName> = { night: "bedtime", repeat: "repeat", discover: "explore", together: "group", dj: "queue_music", even: "tune" };
/** 포인터를 따라 기우는 최대 각도(도) */
const TILT_DEG = 10;

const clipId = `badge-${useId()}`;
const lead = computed(() => (props.scope === "guild" ? S.personality.guild(props.name) : S.personality.me));
const typePath = computed(() => pathOf(radiiOf(TYPE_SHAPE[props.card.type] ?? "circle")));
const evidence = computed(() => {
  const c = props.card;
  if (c.value === null || c.type === "even") return null;
  return C.personality.evidence[c.type]?.(percentText(c.value)) ?? null;
});

// 마우스일 때만 기운다(터치는 스테이지의 밀기, 멈춤과 겹친다)
const turn = ref({ x: 0, y: 0 });
function tilt(e: PointerEvent) {
  if (e.pointerType !== "mouse") return;
  const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
  const x = (e.clientX - box.left) / box.width - 0.5;
  const y = (e.clientY - box.top) / box.height - 0.5;
  turn.value = { x: -y * 2 * TILT_DEG, y: x * 2 * TILT_DEG };
}
function untilt() {
  turn.value = { x: 0, y: 0 };
}
</script>

<style scoped>
/* 배지가 반 바퀴 돌며 튀어 들어온다 */
.badge-in {
  opacity: 0;
  transform: scale(0.5) rotate(-160deg);
  transition:
    transform 800ms var(--ease-spring) calc(var(--i, 0) * 80ms),
    opacity 250ms var(--ease-effects) calc(var(--i, 0) * 80ms);
}
[data-in] .badge-in {
  opacity: 1;
  transform: none;
}
/* 빛줄기가 왼쪽 위에서 오른쪽 아래로 두 번 지나간다 */
.badge-sheen {
  transform: translate(-100%, -100%);
}
[data-in] .badge-sheen {
  animation: badge-sheen 1300ms var(--ease-smooth) 900ms 2;
}
@keyframes badge-sheen {
  to {
    transform: translate(100%, 100%);
  }
}
@media (prefers-reduced-motion: reduce) {
  .badge-in {
    transition-duration: 1ms;
    transition-delay: 0s;
  }
  [data-in] .badge-sheen {
    animation: none;
  }
}
</style>
