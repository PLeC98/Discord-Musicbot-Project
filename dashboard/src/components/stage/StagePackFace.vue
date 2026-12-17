<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 가수 카드 한 면. 앞면의 짜임은 둘이다(기간마다 하나).
     window: 위쪽 창 전체가 그 가수 곡의 그림이고 순위는 창 위의 단단한 딱지. badge: 위쪽 띠(짙은 색, 그달 모양 무늬, 순위)와 아래 몸이 만나는 자리에 그림을 그달 모양으로 잘라 올린다.
     그림이 없는 가수는 레코드판(창이면 띠 무늬 위 가운데, 딱지면 그달 모양 안. 홈은 그 가수를 들은 칸마다 밝다). 아래 몸은 이름, 사실 칩, 장난 한 줄.
     1위 카드는 다른 카드와 밝기가 반대이고 띠와 딱지에 박 줄무늬가 흐른다. 뒷면은 팩 색에 모양 무늬만. 크기는 부모(짜는 폭)를 채운다 -->
<template>
  <div v-if="back" class="absolute inset-0 rounded-[26px] overflow-hidden face-back">
    <svg class="absolute inset-0 size-full" aria-hidden="true">
      <defs>
        <pattern :id="patternId" width="44" height="44" patternUnits="userSpaceOnUse" patternTransform="rotate(-12)">
          <path :d="tileShape" class="back-print" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" :fill="`url(#${patternId})`" />
    </svg>
    <div class="absolute inset-3 rounded-[18px] back-ring"></div>
  </div>
  <div v-else class="absolute inset-0 rounded-[26px] overflow-hidden flex flex-col" :class="top ? 'face-top' : 'face'">
    <div class="relative shrink-0 band" :class="[{ foil: top && !still && !(windowed && art) }, windowed ? 'h-[52%]' : 'h-[44%]']">
      <img v-if="windowed && art" :src="art" alt="" class="absolute inset-0 size-full object-cover" />
      <svg v-else class="absolute inset-0 size-full" aria-hidden="true">
        <defs>
          <pattern :id="patternId" width="44" height="44" patternUnits="userSpaceOnUse" patternTransform="rotate(-12)">
            <path :d="tileShape" class="band-print" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" :fill="`url(#${patternId})`" />
      </svg>
      <div v-if="windowed && !art" class="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 h-[82%] aspect-square rounded-full record-rim">
        <StageRecord :weeks="card.facts?.buckets" :shape="shape" :still="still" />
      </div>
      <div v-if="windowed" class="absolute left-3.5 top-3.5 flex items-baseline gap-0.5 pl-3 pr-3.5 py-1.5 rounded-2xl rank-chip" :class="{ foil: top && !still }">
        <span class="font-round font-[880] text-[40px] leading-[0.9] nums">{{ card.place }}</span>
        <span class="font-round font-[820] text-[17px]">{{ text.recapStory.view.rankTail }}</span>
      </div>
      <div v-else class="relative flex items-baseline gap-0.5 px-5 pt-4 band-ink">
        <span class="font-round font-[880] text-[58px] leading-[0.9] nums">{{ card.place }}</span>
        <span class="font-round font-[820] text-[22px]">{{ text.recapStory.view.rankTail }}</span>
      </div>
    </div>
    <!-- 딱지: 그림을 그달 모양으로 바로 자르고 모양 둘레에 띠 색 테를 두른다 -->
    <div v-if="!windowed" class="relative -mt-[70px] mx-auto size-[128px] grid place-items-center medal">
      <svg class="absolute inset-0 size-full overflow-visible" viewBox="0 0 100 100" aria-hidden="true">
        <defs>
          <clipPath :id="`${patternId}-medal`"><path :d="medalShape" /></clipPath>
        </defs>
        <path :d="medalShape" class="medal-fill" />
        <image v-if="art" :href="art" x="0" y="0" width="100" height="100" preserveAspectRatio="xMidYMid slice" :clip-path="`url(#${patternId}-medal)`" />
        <path :d="medalShape" class="medal-ring" />
      </svg>
      <div v-if="!art" class="absolute inset-[9%]">
        <StageRecord :weeks="card.facts?.buckets" :shape="shape" :still="still" />
      </div>
    </div>
    <div class="flex-1 flex flex-col items-center px-5 pb-5 text-center min-h-0">
      <div class="font-round font-[840] leading-[1.05] tracking-tight break-keep line-clamp-2" :class="windowed ? 'mt-4' : 'mt-2'" :style="{ fontSize: `${nameSize}px` }">{{ card.entry.title }}</div>
      <div class="mt-2.5 flex flex-wrap justify-center gap-1.5">
        <span v-for="(c, i) in facts" :key="i" class="px-2.5 py-1 rounded-full text-[length:max(var(--text-sm),var(--read-floor,0px))] font-semibold nums leading-none" :class="card.fresh && i === facts.length - 1 ? 'chip-new' : 'chip'">{{ c }}</span>
      </div>
      <div class="mt-auto text-[length:max(var(--text-base),var(--read-floor,0px))] font-semibold leading-snug break-keep">{{ joke }}</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, useId } from "vue";
import { pathOf, radiiOf, type ShapeName } from "../../../../src/rules/recap-shapes.ts";
import { liveArt } from "../../utils/big-art.ts";
import type { PackCard } from "../../utils/story-plan.ts";
import StageRecord from "./StageRecord.vue";
import { text } from "../../text/index.ts";

/** back: 뒷면, facts: 사실 칩(처음 만난 가수면 마지막 칩이 그 표시), joke: 장난 한 줄, still: 동작 줄이기, face: 앞면의 짜임 */
const props = defineProps<{ card: PackCard; facts: string[]; joke?: string; shape: ShapeName; back?: boolean; still?: boolean; face?: "window" | "badge" }>();
const art = computed(() => liveArt(props.card.art));
const windowed = computed(() => props.face !== "badge");
const patternId = `pf-${useId()}`;
const top = computed(() => props.card.place === 1);
const tileShape = computed(() => pathOf(radiiOf(props.shape), 26));
const medalShape = computed(() => pathOf(radiiOf(props.shape), 100));
/** 카드 안쪽 너비(짜는 폭 280px에서 양옆 20px씩을 뺀 px) */
const INNER = 240;
// 이름이 한 줄에 들어가는 크기. 로마자는 글자당 0.58em, 한자, 가나, 한글은 1em으로 어림하고 22px 아래로는 두 줄로 넘긴다
const nameSize = computed(() => {
  const ems = [...(props.card.entry.title ?? "")].reduce((n, ch) => n + (/[ᄀ-ￜ]/.test(ch) ? 1 : 0.58), 0);
  return Math.round(Math.min(34, Math.max(22, INNER / Math.max(1, ems))));
});
</script>

<style scoped>
.face {
  background: var(--tile);
  color: var(--on-tile);
}
/* 1위 카드는 다른 카드와 밝기가 반대다: 어두운 테마는 짙은 카드 면에 밝은 박 띠, 밝은 테마는 진한 색 카드 면에 짙은 띠. 테두리 고리는 띠 색 */
.face-top {
  --top-body: var(--band);
  --on-top-body: var(--on-band);
  --foil: var(--pack);
  --on-foil: var(--on-pack);
  background: var(--top-body);
  color: var(--on-top-body);
}
:global(.stage-light .face-top) {
  --top-body: var(--pack);
  --on-top-body: var(--on-pack);
  --foil: var(--tile);
  --on-foil: var(--on-tile);
}
.face,
.face-top,
.face-back {
  box-shadow:
    0 1px 2px rgb(0 0 0 / 0.3),
    0 10px 28px rgb(0 0 0 / 0.22);
}
.band {
  background: var(--band);
}
.band-print {
  fill: color-mix(in oklab, var(--band) 84%, var(--on-band));
}
.band-ink {
  color: var(--on-band);
}
.face-top .band-ink {
  color: var(--on-foil);
}
.face-top::after {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: inherit;
  box-shadow: inset 0 0 0 4px var(--foil);
  pointer-events: none;
}
.face-top .band {
  background: var(--foil);
}
.face-top .band-print {
  fill: color-mix(in oklab, var(--foil) 80%, var(--on-foil));
}
/* 1위의 박: 옅은 줄무늬가 띠를 비스듬히 지나간다(불투명한 색만 쓴다) */
.foil {
  background-image: repeating-linear-gradient(115deg, var(--foil) 0 18px, color-mix(in oklab, var(--foil) 78%, var(--on-foil)) 18px 26px, var(--foil) 26px 40px, color-mix(in oklab, var(--foil) 60%, #fff) 40px 46px);
  background-size: 200% 100%;
  animation: foil 3.2s linear infinite;
}
@keyframes foil {
  to {
    background-position: -88px 0;
  }
}
.medal-fill {
  fill: var(--band);
}
.medal-ring {
  fill: none;
  stroke: var(--tile);
  stroke-width: 5;
}
/* 창 안 레코드판의 둘레: 무늬 위에 판이 떠 보이게 한다 */
.record-rim {
  box-shadow: 0 6px 18px rgb(0 0 0 / 0.28);
}
.face-top .medal-fill {
  fill: var(--foil);
}
.face-top .medal-ring {
  stroke: var(--top-body);
}
/* 창 위의 순위 딱지: 그림이 무엇이든 읽히게 단단한 띠 색 */
.rank-chip {
  background: var(--band);
  color: var(--on-band);
}
.face-top .rank-chip {
  background-color: var(--foil);
  color: var(--on-foil);
}
.chip {
  background: color-mix(in oklab, currentColor 12%, transparent);
}
.chip-new {
  background: var(--accent);
  color: var(--on-accent);
}
.face-top .chip-new {
  background: var(--foil);
  color: var(--on-foil);
}
.face-back {
  background: var(--pack);
}
.back-print {
  fill: color-mix(in oklab, var(--pack) 84%, var(--on-pack));
}
.back-ring {
  border: 2px solid color-mix(in oklab, var(--pack) 70%, var(--on-pack));
}
@media (prefers-reduced-motion: reduce) {
  .foil {
    animation: none;
  }
}
</style>
