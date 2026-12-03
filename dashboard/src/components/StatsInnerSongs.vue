<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 방송, 라디오, 믹스 줄을 펼치면 보이는 그 안에서 들은 곡(많이 들은 순) -->
<template>
  <ol class="flex flex-col gap-1 py-1">
    <li v-for="(one, i) in rows" :key="one.key" class="flex items-center gap-3 min-w-0 text-xs">
      <span class="w-5 shrink-0 text-center text-on-surface-variant nums">{{ i + 1 }}</span>
      <div class="flex-1 min-w-0">
        <p class="text-sm truncate" v-tooltip="one.name">{{ one.name }}</p>
        <p v-if="one.sub" class="text-on-surface-variant truncate">{{ one.sub }}</p>
      </div>
      <span class="shrink-0 text-on-surface-variant nums">{{ one.value }}</span>
    </li>
  </ol>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { formatNumber } from "../utils/locale.ts";
import { heardText } from "../utils/stats-format.ts";
import type { StatEntry } from "../../../src/rules/listening-stats.ts";
import { text } from "../text/index.ts";
const T = text.listeningStats.ranking;

const props = defineProps<{ songs: StatEntry[] }>();

// 확인된 곡은 곡과 가수, 확인되지 않은 곡은 방송이 보낸 제목 그대로
const rows = computed(() => props.songs.map((e) => ({ key: e.key, name: text.bot.labels.songTitle(e.title), sub: e.confirmed ? e.artists.join(", ") : null, value: `${T.plays(formatNumber(e.plays))} · ${heardText(e.heardMs)}` })));
</script>
