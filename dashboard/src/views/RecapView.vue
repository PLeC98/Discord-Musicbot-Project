<!-- 리캡 화면. /servers/:guildId/recap은 서버 리캡, /me/recap은 내 리캡 -->
<template>
  <div class="md:pt-(--gap-out)">
    <Teleport to="#topbar-start" defer>
      <router-link :to="back" :class="TOPBAR_TEXT_BTN" :aria-label="T.back"
        ><Icon name="arrow_back" /><span class="hidden md:inline text-sm font-semibold truncate">{{ T.back }}</span></router-link
      >
    </Teleport>
    <RecapBoard v-if="guildId" scope="guild" :guild-id="guildId" :guild-name="guildName" />
    <RecapBoard v-else scope="me" />
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useRoute } from "vue-router";
import RecapBoard from "../components/RecapBoard.vue";
import Icon from "../components/BaseIcon.vue";
import { useGuildsStore } from "../stores/guilds.ts";
import { TOPBAR_TEXT_BTN } from "../utils/topbar.ts";
import { text } from "../text/index.ts";
const T = text.serverStats;

const route = useRoute();
const guildId = typeof route.params.guildId === "string" ? route.params.guildId : null;
const guilds = useGuildsStore();
const guildName = computed(() => guilds.guilds.find((g) => g.id === guildId)?.name ?? null);
// 돌아가는 곳은 서버 화면(내 리캡은 모든 서버). 통계는 리캡 안의 자세히 보기로 간다
const back = computed(() => (guildId ? `/servers/${guildId}` : "/servers"));
</script>
