<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 통계 목록의 썸네일. 썸네일이 없거나 불러오지 못하면 종류 아이콘을 그린다 -->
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
