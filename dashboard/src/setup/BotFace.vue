<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 봇 프로필 이미지. 아직 모르거나 이미지가 없으면 기호 -->
  <span class="shrink-0 overflow-hidden rounded-full bg-primary-container text-on-primary-container flex items-center justify-center" :style="{ width: length, height: length }">
    <img v-if="app?.iconUrl && !broken" :src="app.iconUrl" alt="" class="size-full object-cover transition-opacity effects-fast" :class="empty && 'opacity-0'" @error="broken = true" />
    <Icon v-else name="graphic_eq" :weight="600" :style="{ fontSize: `calc(${length} / 2)` }" class="transition-opacity effects-fast" :class="empty && 'opacity-0'" />
  </span>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import Icon from "../components/BaseIcon.vue";
import type { AppView } from "../../../src/dashboard/contract/setup.ts";

/** size: 숫자면 기본 글자 크기일 때의 px, 글이면 CSS 길이 그대로. empty: 바탕만 보인다(첫 화면의 파형이 오는 중) */
const props = defineProps<{ app: AppView | null; size: number | string; empty?: boolean }>();
const length = computed(() => (typeof props.size === "number" ? `${props.size / 16}rem` : props.size));
const broken = ref(false);
watch(
  () => props.app?.iconUrl,
  () => (broken.value = false),
);
</script>
