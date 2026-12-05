<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 실시간 로그 탭의 설정, 파일 보기 버튼 -->
  <BaseButton variant="secondary" size="sm" data-search="log-settings" @click="emit('settings')"><Icon name="settings" :size="18" class="-ml-1" />{{ T.settings }}</BaseButton>
  <!-- 지난 기록: 로그 파일 보기 페이지. 진짜 링크라 새 탭, 새 창으로도 열 수 있다 -->
  <router-link v-slot="{ href, navigate }" to="/admin/log-files" custom>
    <BaseButton variant="secondary" size="sm" class="gap-0!" :href="href" @click="navigate">{{ T.openFiles }}<Icon name="chevron_right" :size="18" class="-mr-1.5" /></BaseButton>
  </router-link>
</template>

<script setup lang="ts">
import BaseButton from "./BaseButton.vue";
import Icon from "./BaseIcon.vue";
import { text } from "../text/index.ts";

const emit = defineEmits<{ settings: [] }>();
const T = text.logs;
</script>
