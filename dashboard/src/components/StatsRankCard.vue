<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 통계의 작은 순위 카드(끝까지 들은 곡, 건너뛴 곡, 내가 넣은 곡). 상위 다섯 줄만 그린다 -->
<template>
  <BaseCard :icon="icon" :title="title">
    <div class="flex flex-col gap-2">
      <p v-if="note" class="text-xs text-on-surface-variant">{{ note }}</p>
      <p v-if="!rows.length" class="py-6 text-center text-sm text-on-surface-variant">{{ empty }}</p>
      <ol v-else class="flex flex-col">
        <li v-for="(row, i) in rows.slice(0, 5)" :key="row.key" class="flex items-center gap-3 py-1.5 min-w-0">
          <span class="w-4 shrink-0 text-center text-xs text-on-surface-variant font-semibold nums">{{ i + 1 }}</span>
          <StatsArt :src="row.thumbnail" class="size-10" />
          <div class="flex-1 min-w-0">
            <p class="text-sm font-medium truncate" v-tooltip="row.name">{{ row.name }}</p>
            <p v-if="row.sub" class="text-xs text-on-surface-variant truncate">{{ row.sub }}</p>
          </div>
          <span class="shrink-0 text-xs font-semibold text-on-surface nums">{{ row.value }}</span>
        </li>
      </ol>
    </div>
  </BaseCard>
</template>

<script setup lang="ts">
import BaseCard from "./BaseCard.vue";
import StatsArt from "./StatsArt.vue";
import type { IconName } from "../icons.ts";

/** note: 제목 아래 한 줄 */
defineProps<{ icon: IconName; title: string; note?: string; empty: string; rows: Array<{ key: string; name: string; sub: string | null; thumbnail: string | null; value: string }> }>();
</script>
