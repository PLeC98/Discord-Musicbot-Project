<!-- 장르나 연대의 들은 시간 비율. 받은 차례대로 한 가지 색의 가로 막대를 그리고, 행마다 이름, 비율, 시간을 적는다 -->
<template>
  <BaseCard :icon="icon" :title="title">
    <div class="flex flex-col gap-3">
      <div class="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 text-xs">
        <template v-for="row in rows" :key="row.key">
          <span class="max-w-28 truncate text-on-surface" v-tooltip="row.label">{{ row.label }}</span>
          <div class="h-2 rounded-xs bg-surface-container-highest overflow-hidden" aria-hidden="true">
            <div class="h-full rounded-xs bg-primary/70" :style="{ width: `${row.bar * 100}%` }"></div>
          </div>
          <span class="text-right text-on-surface-variant nums whitespace-nowrap">{{ row.text }}</span>
        </template>
      </div>
      <p class="text-xs text-on-surface-variant">{{ note }}</p>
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

/** label: 키의 화면 이름, note: 값이 있는 비율을 받아 카드 아래에 표시할 문장 */
const props = defineProps<{ icon: IconName; title: string; facet: CoveredShares; label: (key: string) => string; note: (percent: string) => string }>();

const rows = computed(() => {
  const list = props.facet.shares.filter((one) => one.heardMs > 0);
  const total = list.reduce((n, one) => n + one.heardMs, 0) || 1;
  const top = Math.max(1, ...list.map((one) => one.heardMs));
  return list.map((one) => ({ key: one.key, label: props.label(one.key), bar: one.heardMs / top, text: text.listeningStats.shares.share(percentText(one.heardMs / total), heardText(one.heardMs)) }));
});
const note = computed(() => props.note(percentText(props.facet.coverage)));
</script>
