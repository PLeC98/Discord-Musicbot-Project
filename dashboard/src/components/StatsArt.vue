<!-- 통계 목록의 그림. 그림이 없거나 불러오지 못하면 종류 아이콘(그림 크기의 절반). round: 가수처럼 동그랗게 -->
<template>
  <div class="shrink-0 overflow-hidden bg-surface-container-highest flex items-center justify-center" :class="round ? 'rounded-[50%]' : 'rounded-sm'">
    <img v-if="src && !failed" :src="src" alt="" class="size-full object-cover" loading="lazy" @error="failed = true" />
    <Icon v-else :name="icon" :size="iconSize" class="text-on-surface-variant" />
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from "vue";
import Icon from "./BaseIcon.vue";
import type { IconName } from "../icons.ts";

const props = withDefaults(defineProps<{ src: string | null; icon?: IconName; iconSize?: number; round?: boolean }>(), { icon: "music_note", iconSize: 20, round: false });
const failed = ref(false);
watch(
  () => props.src,
  () => (failed.value = false),
);
</script>
