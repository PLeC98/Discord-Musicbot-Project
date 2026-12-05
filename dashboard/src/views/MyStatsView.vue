<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <div class="md:pt-(--gap-out)">
    <Teleport to="#topbar-start" defer>
      <router-link to="/servers" :class="TOPBAR_TEXT_BTN" :aria-label="text.serverStats.back"
        ><Icon name="arrow_back" /><span class="hidden md:inline text-sm font-semibold truncate">{{ text.serverStats.back }}</span></router-link
      >
    </Teleport>
    <!-- 기록을 지우면 통계를 다시 읽는다 -->
    <StatsBoard :key="board" scope="me" :initial-period="initialPeriod" class="mb-(--gap-in)" />
    <ListeningHistory scope="me" :off="mine?.state.kind === 'off' || mine?.state.kind === 'paused'" @deleted="board++" />
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from "vue";
import { useRoute } from "vue-router";
import StatsBoard from "../components/StatsBoard.vue";
import ListeningHistory from "../components/ListeningHistory.vue";
import Icon from "../components/BaseIcon.vue";
import { TOPBAR_TEXT_BTN } from "../utils/topbar.ts";
import { useMyListening } from "../composables/my-listening.ts";
import { text } from "../text/index.ts";

const board = ref(0);
// 리캡의 자세히 보기가 넘긴 기간(?period=)
const route = useRoute();
const initialPeriod = typeof route.query.period === "string" ? route.query.period : null;
const { mine, loadMine } = useMyListening();
onMounted(() => void loadMine().catch(() => undefined));
</script>
