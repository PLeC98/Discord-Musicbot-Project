<!-- 리캡 화면. /servers/:guildId/recap은 서버 리캡, /me/recap은 내 리캡. 리캡은 곧 이야기다: 열면 표지부터 보이고, 닫으면 부른 쪽(서버 화면, 서버 목록)으로 돌아간다.
     `?period=기간 키`로 열면 그 기간부터(새 리캡 알림의 보기) -->
<template>
  <RecapStory :scope="guildId ? 'guild' : 'me'" :guild-id="guildId" :guild-name="guildName" :initial-period="initialPeriod" @close="router.push(back)" @details="router.push(details)" />
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useRoute, useRouter } from "vue-router";
import RecapStory from "../components/RecapStory.vue";
import { useGuildsStore } from "../stores/guilds.ts";

const route = useRoute();
const router = useRouter();
const guildId = typeof route.params.guildId === "string" ? route.params.guildId : null;
const guilds = useGuildsStore();
const guildName = computed(() => guilds.guilds.find((g) => g.id === guildId)?.name ?? null);
const initialPeriod = typeof route.query.period === "string" ? route.query.period : null;
// 닫으면 서버 화면(내 리캡은 서버 목록), 자세히 보기는 같은 범위의 통계
const back = computed(() => (guildId ? `/servers/${guildId}` : "/servers"));
const details = computed(() => (guildId ? `/servers/${guildId}/stats` : "/me/stats"));
</script>
