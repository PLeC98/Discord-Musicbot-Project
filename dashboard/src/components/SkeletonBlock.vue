<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 자주 쓰는 내용 모양의 스켈레톤(뼈대 .bone). 다 읽은 모습과 같은 높이, 같은 간격으로 그린다.
       fields: 라벨 + 입력란(카드 폭이 넓으면 columns 열) / switches: 제목, 설명 두 줄 + 오른쪽 스위치 / rows: 그림 40 + 두 줄 목록 / lines: 글 줄 -->
  <div role="progressbar" :aria-label="label ?? text.common.loading">
    <div v-if="shape === 'fields'" class="grid grid-cols-1 gap-3" :class="columns === 2 && '@md/card:grid-cols-2'">
      <div v-for="i in count" :key="i">
        <span class="bone h-3 w-28 mb-2 rounded-full" :style="at(i, 0)"></span>
        <span class="bone h-10 rounded-(--r-inner)" :style="at(i, 1)"></span>
      </div>
    </div>
    <div v-else-if="shape === 'switches'" class="flex flex-col gap-4">
      <div v-for="i in count" :key="i" class="flex items-center gap-3">
        <span class="flex-1 flex flex-col gap-1.5">
          <span class="bone h-3.5 w-1/3 rounded-full" :style="at(i, 0)"></span>
          <span class="bone h-3 w-2/3 rounded-full" :style="at(i, 1)"></span>
        </span>
        <span class="bone h-6 w-10 rounded-full" :style="at(i, 2)"></span>
      </div>
    </div>
    <div v-else-if="shape === 'rows'" class="flex flex-col gap-2">
      <div v-for="i in count" :key="i" class="flex items-center gap-3 h-12">
        <span class="bone size-10 shrink-0 rounded-(--r-row)" :style="at(i, 0)"></span>
        <span class="flex-1 flex flex-col gap-1.5">
          <span class="bone h-3.5 rounded-full" :style="[at(i, 1), { width: `${WIDTHS[i % WIDTHS.length]}%` }]"></span>
          <span class="bone h-3 w-1/3 rounded-full" :style="at(i, 2)"></span>
        </span>
      </div>
    </div>
    <div v-else class="flex flex-col gap-2.5">
      <span v-for="i in count" :key="i" class="bone h-3.5 rounded-full" :style="[at(i, 0), { width: `${WIDTHS[i % WIDTHS.length]}%` }]"></span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { text } from "../text/index.ts";

withDefaults(defineProps<{ shape: "fields" | "switches" | "rows" | "lines"; count?: number; columns?: 1 | 2; label?: string }>(), { count: 3, columns: 2, label: undefined });

// 줄마다 다른 길이(실제 글처럼 고르지 않게)
const WIDTHS = [72, 54, 64, 46, 80];
// 대각선 차례: 아래 줄일수록, 줄 안에서 오른쪽일수록 늦게
const at = (row: number, col: number) => ({ "--i": row - 1 + col * 0.5 });
</script>
