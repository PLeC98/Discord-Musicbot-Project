<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 요일(월요일부터)과 시마다 청취 시간. 요일과 시는 통계의 시간대(서버 통계는 서버, 내 통계는 본인)로 나눈 것이다 -->
<template>
  <BaseCard icon="schedule" :title="T.title">
    <!-- 표와 범례를 한 덩어리로 카드 가운데에 둔다 -->
    <div class="flex flex-col gap-3 w-fit max-w-full mx-auto">
      <!-- 칸은 최대 14px. 넓은 카드에서 칸이 커지지 않게 한다 -->
      <div class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-1 w-fit max-w-full">
        <template v-for="(row, d) in rows" :key="d">
          <span class="text-2xs text-on-surface-variant leading-none self-center w-4 text-center">{{ T.weekdays[d] }}</span>
          <div class="grid grid-cols-[repeat(24,minmax(0,0.875rem))] gap-0.5">
            <span v-for="(cell, h) in row" :key="h" class="aspect-square rounded-xs" :style="{ backgroundColor: cell.color }" v-tooltip="cell.tip"></span>
          </div>
        </template>
        <span></span>
        <!-- 시간별 합 -->
        <div class="grid grid-cols-[repeat(24,minmax(0,0.875rem))] gap-0.5 items-end h-10 mt-1" aria-hidden="true">
          <span v-for="(one, h) in hours" :key="h" class="rounded-t-xs bg-primary/60" :style="{ height: `${Math.max(one.share * 100, one.ms ? 6 : 0)}%` }" v-tooltip="one.tip"></span>
        </div>
        <span></span>
        <div class="grid grid-cols-[repeat(24,minmax(0,0.875rem))] gap-0.5 text-2xs text-on-surface-variant nums">
          <span v-for="h in 24" :key="h" class="text-center whitespace-nowrap overflow-visible" :class="(h - 1) % 6 ? 'invisible' : ''">{{ h - 1 }}</span>
        </div>
      </div>
      <div class="flex items-center justify-end gap-1.5 text-2xs text-on-surface-variant">
        <span>{{ T.less }}</span>
        <span v-for="level in LEVELS" :key="level" class="size-3 rounded-xs" :style="{ backgroundColor: colorOf(level) }"></span>
        <span>{{ T.more }}</span>
      </div>
    </div>
  </BaseCard>
</template>

<script setup lang="ts">
import { computed } from "vue";
import BaseCard from "./BaseCard.vue";
import { heardText } from "../utils/stats-format.ts";
import { text } from "../text/index.ts";
const T = text.listeningStats.clock;

const props = defineProps<{ weekHours: number[] }>();

/** 농도 단계(0은 빈 칸) */
const LEVELS = [0, 1, 2, 3, 4] as const;
// 단계마다 강조색을 섞는 비율(%). 빈칸은 바탕보다 한 단계 밝은 색
const MIX = [0, 28, 48, 70, 92];
const colorOf = (level: number) => (level === 0 ? "var(--md-surface-container-highest)" : `color-mix(in oklab, var(--md-primary) ${MIX[level]}%, var(--md-surface-container-highest))`);

const peak = computed(() => Math.max(0, ...props.weekHours));
// 가장 많은 칸 대비 몫으로 단계를 정한다(기록이 있는 칸은 최소 1)
const levelOf = (ms: number) => (ms <= 0 || peak.value <= 0 ? 0 : Math.min(4, Math.max(1, Math.ceil((ms / peak.value) * 4))));

const rows = computed(() =>
  Array.from({ length: 7 }, (_, d) =>
    Array.from({ length: 24 }, (_, h) => {
      const ms = props.weekHours[d * 24 + h] ?? 0;
      return { color: colorOf(levelOf(ms)), tip: T.cell(T.weekdays[d], h, heardText(ms)) };
    }),
  ),
);

const hours = computed(() => {
  const sums = Array.from({ length: 24 }, (_, h) => props.weekHours.reduce((n, ms, i) => (i % 24 === h ? n + ms : n), 0));
  const top = Math.max(1, ...sums);
  return sums.map((ms, h) => ({ ms, share: ms / top, tip: T.hourTotal(h, heardText(ms)) }));
});
</script>
