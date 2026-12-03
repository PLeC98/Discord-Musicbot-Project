<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 창, 카드의 헤더 한 벌: 아이콘 배지, 제목, (badge), 오른쪽 끝 조작.
       간격 기준: 배지(20px 이상인 앞 요소) ↔ 제목 12px, 조작 사이 8px. 위로 4px 당겨 배지가 창 여백 안쪽 모서리와 맞게(-mt-1). 아래 간격은 쓰는 쪽이 준다 -->
  <header class="flex items-center gap-3 h-10 -mt-1">
    <span v-if="icon" class="size-9 rounded-full bg-secondary-container text-on-secondary-container flex items-center justify-center shrink-0"><Icon :name="icon" :size="20" /></span>
    <h2 v-if="title" class="text-lg font-semibold text-on-surface truncate">{{ title }}</h2>
    <slot name="badge" />
    <div v-if="$slots.actions" class="ml-auto shrink-0 flex items-center gap-2"><slot name="actions" /></div>
  </header>
</template>

<script setup lang="ts">
import Icon from "./BaseIcon.vue";
import type { IconName } from "../icons.ts";

withDefaults(defineProps<{ title?: string; icon?: IconName }>(), { title: "" });
</script>
