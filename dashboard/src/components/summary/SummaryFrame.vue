<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 요약 카드 묶음의 새 카드(1위 셋, 정체성)가 함께 쓰는 틀: 결산 카드(RecapCardFace)와 같은 9:16, 1080 단위 좌표(--card-u = 카드 폭 / 1080),
     같은 배경 꾸밈 모양, 머리(누구의 띠, 기간), 서명. 몸은 슬롯이 채운다. play가 참이 되면 sf-* 조각이 --i 차례로 들어온다(결산 카드와 같은 움직임) -->
<template>
  <div class="summary-face relative aspect-9/16 overflow-hidden rounded-[calc(var(--card-u)*56)] tabular-nums @container select-none" :style="vars" :data-play="play || undefined" role="img" :aria-label="label">
    <div class="absolute inset-0" aria-hidden="true">
      <div v-for="(one, i) in CARD_DECOR" :key="`d${i}`" class="sf-spin absolute" :style="{ ...box({ x: one.cx - one.size / 2, y: one.cy - one.size / 2, w: one.size, h: one.size }), '--i': i }">
        <svg class="sf-turn size-full" viewBox="0 0 100 100" :style="{ animationDuration: `${60 + i * 17}s`, animationDirection: i % 2 ? 'reverse' : 'normal' }"><path :d="pathOf(radiiOf(one.shape), 100, one.rotate)" :fill="paint.blobs[one.blob]" :fill-opacity="DECOR_ALPHA" /></svg>
      </div>
      <div class="sf-rise absolute flex items-center whitespace-nowrap" :style="{ left: u(HEAD.x), top: u(HEAD.y), height: u(HEAD.h), gap: u(14), '--i': 1 }">
        <p class="flex h-full items-center rounded-full font-round font-semibold" :style="{ maxWidth: u(HEAD.maxW), fontSize: u(HEAD.size), padding: `0 ${u(HEAD.h * 0.4)}`, background: 'var(--p-ink)', color: 'var(--p-field)' }">
          <span class="truncate">{{ title }}</span>
        </p>
        <span v-if="ongoing" class="flex h-full items-center rounded-full font-round font-semibold" :style="{ fontSize: u(HEAD.size), padding: `0 ${u(HEAD.h * 0.4)}`, boxShadow: `inset 0 0 0 ${u(CARD_OUTLINE)} var(--p-ink)`, color: 'var(--p-ink)' }">{{ T.ongoing }}</span>
      </div>
      <p class="sf-rise absolute truncate font-round font-semibold" :style="{ ...line({ x: 60, y: 218, w: 952, size: 92 }), color: 'var(--p-display)', '--i': 2 }">{{ when }}</p>
      <slot :u="u" :box="box" :line="line" :paint="paint" />
      <template v-if="brand">
        <div class="sf-pop absolute" :style="{ ...box(FOOT.art), '--i': 14 }">
          <ShapedArt :src="brandArt" shape="circle" :icon-size="40" class="size-full" :style="{ '--art-under': paint.empty, color: paint.emptyMark }" />
        </div>
        <p class="sf-rise absolute truncate font-round font-semibold" :style="{ ...line(FOOT.text), color: 'var(--p-ink)', '--i': 14 }">{{ T.signature(brand) }}</p>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import ShapedArt from "../../components/ShapedArt.vue";
import { CARD_DECOR, CARD_OUTLINE, DECOR_ALPHA, type Box } from "../../../../src/rules/recap-card-layout.ts";
import { pathOf, radiiOf } from "../../../../src/rules/recap-shapes.ts";
import type { CardPaint } from "../../../../src/rules/palette.ts";
import { text } from "../../text/index.ts";
const T = text.bot.recapCard;

/** paint: 카드 색, title, when: 머리의 누구 띠와 기간, ongoing: 중간 집계 띠, brand, brandArt: 서명, label: 화면 낭독기가 읽을 카드 내용, play: 참이 되면 모인다 */
const props = defineProps<{ paint: CardPaint; title: string; when: string; ongoing: boolean; brand: string | null; brandArt: string | null; label: string; play: boolean }>();

/** 글줄 하나: 기준선 y, 폭 w, 글자 크기 size(카드 px). center면 x가 가운데, end면 x가 오른쪽 끝 */
type FaceLine = { x: number; y: number; w: number; size: number; center?: boolean; end?: boolean };

// 머리 띠와 서명의 자리(카드 px). 결산 카드(rules/recap-card-layout)와 같은 값이고 서명은 카드 아래 끝에 붙인다
const HEAD = { x: 64, y: 60, h: 60, size: 34, maxW: 712 };
const FOOT = { art: { x: 64, y: 1816, w: 64, h: 64 }, text: { x: 146, y: 1860, w: 870, size: 34 } };
/** 글자 상자의 위에서 기준선까지, 글줄 상자의 높이(글자 크기에 대한 비율). 결산 카드와 같다 */
const BASELINE = 0.86;
const LINE = 1.3;

const vars = computed(() => {
  const p = props.paint;
  return { "--card-u": "calc(100cqw / 1080)", "--p-field": p.field, "--p-ink": p.ink, "--p-display": p.display, "--p-hot": p.hot, "--p-on-hot": p.onHot, "--p-panel": p.panel, "--p-on-panel": p.onPanel, "--p-panel-soft": p.panelSoft, "--p-panel-hot": p.panelHot, "--p-paper": p.paper, "--p-empty": p.empty, background: p.field };
});
const u = (n: number) => `calc(var(--card-u) * ${n})`;
const box = (b: Box) => ({ left: u(b.x), top: u(b.y), width: u(b.w), height: u(b.h) });
const line = (l: FaceLine) => ({ left: u(l.center ? l.x - l.w / 2 : l.end ? l.x - l.w : l.x), top: u(l.y - l.size * (BASELINE + (LINE - 1) / 2)), width: u(l.w), fontSize: u(l.size), lineHeight: String(LINE) });
</script>

<style>
/* 새 카드의 조각이 들어오는 움직임. 결산 카드(RecapCardFace)의 face-* 와 같은 값이다 */
.summary-face :is(.sf-rise, .sf-pop, .sf-spin, .sf-open, .sf-wipe, .sf-slide) {
  opacity: 0;
  transition:
    transform 560ms var(--ease-spring) calc(var(--i, 0) * 80ms),
    opacity 260ms var(--ease-effects) calc(var(--i, 0) * 80ms);
}
.summary-face .sf-rise {
  transform: translateY(calc(var(--card-u) * 36));
}
.summary-face .sf-pop {
  transform: scale(0.5);
  transition-timing-function: var(--ease-spring-fast), var(--ease-effects);
}
.summary-face .sf-spin {
  transform: rotate(-160deg) scale(0.3);
  transition-duration: 1000ms, 300ms;
}
.summary-face .sf-open {
  transform: scale(0.85);
  clip-path: inset(50% round var(--r, 0));
  transition:
    transform 700ms var(--ease-spring) calc(var(--i) * 80ms),
    clip-path 700ms var(--ease-spring) calc(var(--i) * 80ms),
    opacity 200ms var(--ease-effects) calc(var(--i) * 80ms);
}
.summary-face .sf-wipe {
  clip-path: inset(100% 0 0 0 round var(--r, 0));
  transition:
    clip-path 700ms var(--ease-spring) calc(var(--i) * 80ms),
    opacity 200ms var(--ease-effects) calc(var(--i) * 80ms);
}
.summary-face .sf-slide {
  transform: translateX(calc(var(--card-u) * -48));
}
.summary-face[data-play] :is(.sf-rise, .sf-pop, .sf-spin, .sf-open, .sf-slide) {
  opacity: 1;
  transform: var(--to, none);
}
.summary-face[data-play] .sf-open {
  clip-path: inset(-25% round var(--r, 0));
}
.summary-face[data-play] .sf-wipe {
  opacity: 1;
  clip-path: inset(0 round var(--r, 0));
}
/* 배경 모양은 모인 뒤 두 바퀴 돌고 제자리에 선다. 이야기를 멈추면 함께 멈춘다 */
.summary-face[data-play] .sf-turn {
  animation: sf-turn 48s linear 1.6s 2;
}
[data-paused] .summary-face .sf-turn {
  animation-play-state: paused;
}
@keyframes sf-turn {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .summary-face :is(.sf-rise, .sf-pop, .sf-spin, .sf-open, .sf-wipe, .sf-slide) {
    transition-delay: 0s;
    transition-duration: 1ms, 200ms;
  }
  .summary-face .sf-turn {
    animation: none;
  }
}
</style>
