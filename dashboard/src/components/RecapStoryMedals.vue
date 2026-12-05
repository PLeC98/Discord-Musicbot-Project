<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 리캡 이야기의 마일스톤 페이지: 넘은 기준값마다 메달 하나. 메달이 돌며 튀어 들어오고 그 아래 무엇을 언제 넘었는지 -->
<template>
  <div class="flex flex-col gap-8">
    <h2 class="text-4xl font-round font-semibold leading-tight" data-tease><StoryWords :text="S.milestones(period)" /></h2>
    <ol class="grid gap-3" :style="{ gridTemplateColumns: `repeat(${Math.min(card.items.length, 3)}, minmax(0, 1fr))` }">
      <li v-for="(m, i) in card.items" :key="m.what" class="flex flex-col items-center gap-2 text-center min-w-0">
        <div class="medal-in relative w-full max-w-32 aspect-square" :style="{ '--i': 2 + i * 2 }">
          <svg viewBox="0 0 100 100" class="absolute inset-0 size-full fill-current" aria-hidden="true"><path :d="MEDAL" /></svg>
          <span class="absolute inset-0 flex flex-col items-center justify-center text-primary-container">
            <Icon :name="ICONS[m.what] ?? 'flag'" :size="24" />
            <span class="font-round font-semibold nums leading-none" :class="formatNumber(m.value).length > 4 ? 'text-lg' : 'text-2xl'">{{ formatNumber(m.value) }}</span>
          </span>
        </div>
        <p class="story-rise text-base font-semibold" :style="{ '--i': 3 + i * 2 }">{{ C.milestones.what[m.what]?.(formatNumber(m.value)) ?? m.value }}</p>
        <p class="story-rise text-sm" :style="{ '--i': 3 + i * 2 }">{{ C.milestones.when(momentText(m.at)) }}</p>
      </li>
    </ol>
  </div>
</template>

<script setup lang="ts">
import Icon from "./BaseIcon.vue";
import StoryWords from "./StoryWords.vue";
import { formatDate, formatNumber } from "../utils/locale.ts";
import { pathOf, radiiOf } from "../../../src/rules/recap-shapes.ts";
import type { RecapCard } from "../../../src/rules/listening-recap.ts";
import type { IconName } from "../icons.ts";
import { text } from "../text/index.ts";
const S = text.listeningRecap.story;
const C = text.bot.recapCards.cards;

/** card: 마일스톤 카드, period: 짧은 기간 이름, timeZone: 리캡을 계산한 시간대(넘은 날) */
const props = defineProps<{ card: Extract<RecapCard, { kind: "milestones" }>; period: string; timeZone: string }>();

const MEDAL = pathOf(radiiOf("cookie12"));
const ICONS: Record<string, IconName> = { plays: "play_arrow", hours: "schedule", songs: "music_note" };
const momentText = (at: number) => formatDate(at, { month: "long", day: "numeric", timeZone: props.timeZone });
</script>

<style scoped>
/* 메달이 한 바퀴 돌며 튀어 들어온다 */
.medal-in {
  opacity: 0;
  transform: scale(0.4) rotate(-200deg);
  transition:
    transform 850ms var(--ease-spring) calc(var(--i, 0) * 80ms),
    opacity 250ms var(--ease-effects) calc(var(--i, 0) * 80ms);
}
[data-in] .medal-in {
  opacity: 1;
  transform: none;
}
@media (prefers-reduced-motion: reduce) {
  .medal-in {
    transition-duration: 1ms;
    transition-delay: 0s;
  }
}
</style>
