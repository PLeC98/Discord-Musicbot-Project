<template>
  <!-- 운영자 패널의 DB 브라우저: 캐시 DB와 청취 기록. 고른 DB의 격자만 보이고, 고친 것은 DB를 바꿔도 남는다(둘 다 저장 바에 올라 있다).
       청취 기록은 처음 고를 때 불러온다 -->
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

/** 운영자 패널의 3초 읽기: 캐시 DB가 보일 때만 봇의 변경을 본다(청취 기록은 판정마다 바뀌어 알리지 않는다) */
async function checkChanged() {
  if (database.value === "cache") await cacheEl.value?.checkChanged();
}
defineExpose({ checkChanged });
</script>
