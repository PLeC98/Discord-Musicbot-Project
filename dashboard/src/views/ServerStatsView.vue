<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <div class="md:pt-(--gap-out)">
    <Teleport to="#topbar-start" defer>
      <router-link :to="`/servers/${guildId}/recap${recapQuery}`" :class="TOPBAR_TEXT_BTN" :aria-label="text.serverStats.back"
        ><Icon name="arrow_back" /><span class="hidden md:inline text-sm font-semibold truncate">{{ text.serverStats.back }}</span></router-link
      >
    </Teleport>
    <!-- 기록을 지우면 통계를 다시 읽는다 -->
    <StatsBoard :key="board" scope="guild" :guild-id="guildId" :guild-name="guildName" :initial-period="initialPeriod" class="mb-(--gap-in)" />
    <ListeningHistory scope="guild" :guild-id="guildId" @deleted="board++" />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { useRoute } from "vue-router";
import StatsBoard from "../components/StatsBoard.vue";
import ListeningHistory from "../components/ListeningHistory.vue";
import Icon from "../components/BaseIcon.vue";
import { useGuildsStore } from "../stores/guilds.ts";
import { TOPBAR_TEXT_BTN } from "../utils/topbar.ts";
import { text } from "../text/index.ts";

const route = useRoute();
const guildId = String(route.params.guildId);
const guilds = useGuildsStore();
const guildName = computed(() => guilds.guilds.find((g) => g.id === guildId)?.name ?? null);
const board = ref(0);
// 리캡의 자세히 보기가 넘긴 기간(?period=)
const initialPeriod = typeof route.query.period === "string" ? route.query.period : null;
// 통계는 리캡의 자세히 보기로 들어오는 화면이라 돌아가기 버튼은 넘겨받은 기간의 리캡으로 간다
const recapQuery = initialPeriod ? `?period=${encodeURIComponent(initialPeriod)}` : "";
</script>
