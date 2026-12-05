<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 운영자 패널의 DB 브라우저(캐시 DB, 청취 기록). DB를 바꿔도 저장 전 변경이 남게 고르지 않은 격자는 숨기기만 한다 -->
  <CacheDb v-show="database === 'cache'" ref="cacheEl" :database="database" @update:database="pick" />
  <ListeningDb v-if="opened.has('listening')" v-show="database === 'listening'" :database="database" @update:database="pick" />
</template>

<script setup lang="ts">
import { reactive, ref } from "vue";
import CacheDb from "./CacheDb.vue";
import ListeningDb from "./ListeningDb.vue";

const database = ref("cache");
const opened = reactive(new Set<string>(["cache"]));
const cacheEl = ref<InstanceType<typeof CacheDb> | null>(null);

function pick(next: string) {
  opened.add(next);
  database.value = next;
}

/** 캐시 DB가 보일 때만 봇의 변경을 본다(청취 기록은 판정마다 바뀌어 알리지 않는다) */
async function checkChanged() {
  if (database.value === "cache") await cacheEl.value?.checkChanged();
}
defineExpose({ checkChanged });
</script>
