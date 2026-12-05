<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 장르나 연대의 청취 시간 비율. 받은 차례대로 한 가지 색의 가로 막대를 그리고, 행마다 이름, 비율, 시간을 적는다. 값이 없는 곡은 끝에 알 수 없음 줄로 -->
<template>
  <BaseCard :icon="icon" :title="title">
    <div class="flex flex-col gap-3">
      <div class="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 text-xs">
        <template v-for="row in rows" :key="row.key">
          <span class="max-w-28 truncate text-on-surface" v-tooltip="row.label">{{ row.label }}</span>
          <div class="h-2 rounded-xs bg-surface-container-highest overflow-hidden" aria-hidden="true">
            <div class="h-full rounded-xs" :class="row.unknown ? 'bg-on-surface-variant/40' : 'bg-primary/70'" :style="{ width: `${row.bar * 100}%` }"></div>
          </div>
          <span class="text-right text-on-surface-variant nums whitespace-nowrap">{{ row.text }}</span>
        </template>
      </div>
    </div>
  </BaseCard>
</template>

<script setup lang="ts">
import { computed } from "vue";
import BaseCard from "./BaseCard.vue";
import { heardText, percentText } from "../utils/stats-format.ts";
import type { CoveredShares } from "../../../src/rules/listening-stats.ts";
import type { IconName } from "../icons.ts";
import { text } from "../text/index.ts";

/** label: 키의 화면 이름 */
const props = defineProps<{ icon: IconName; title: string; facet: CoveredShares; label: (key: string) => string }>();

const rows = computed(() => {
  const known = props.facet.shares.filter((one) => one.heardMs > 0).map((one) => ({ key: one.key, label: props.label(one.key), ms: one.heardMs, unknown: false }));
  const list = props.facet.unknownMs > 0 ? [...known, { key: "", label: text.listeningStats.facets.unknown, ms: props.facet.unknownMs, unknown: true }] : known;
  const total = list.reduce((n, one) => n + one.ms, 0) || 1;
  const top = Math.max(1, ...list.map((one) => one.ms));
  return list.map((one) => ({ ...one, bar: one.ms / top, text: text.listeningStats.shares.share(percentText(one.ms / total), heardText(one.ms)) }));
});
</script>
