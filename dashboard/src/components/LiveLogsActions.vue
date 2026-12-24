<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 실시간 로그 탭의 설정(일반 탭의 로그 설정 카드로), 파일 보기 버튼. 진짜 링크라 새 탭, 새 창으로도 열 수 있다 -->
  <router-link v-slot="{ href, navigate }" to="/admin?tab=settings" custom>
    <BaseButton variant="secondary" size="sm" :href="href" @click="goSettings($event, navigate)"><Icon name="settings" :size="18" class="-ml-1" />{{ T.settings }}</BaseButton>
  </router-link>
  <!-- 지난 기록: 로그 파일 보기 페이지 -->
  <router-link v-slot="{ href, navigate }" to="/admin/log-files" custom>
    <BaseButton variant="secondary" size="sm" class="gap-0!" :href="href" @click="navigate">{{ T.openFiles }}<Icon name="chevron_right" :size="18" class="-mr-1.5" /></BaseButton>
  </router-link>
</template>

<script setup lang="ts">
import BaseButton from "./BaseButton.vue";
import Icon from "./BaseIcon.vue";
import { ringWhenShown } from "../utils/focus-ring.ts";
import { text } from "../text/index.ts";

const T = text.logs;

// 일반 탭으로 이동한 뒤 로그 설정 카드로 스크롤해 어디인지 표시한다. 값을 읽어 항목이 그려진 카드를 기다린다(그 전에는 카드가 짧아 스크롤 위치가 어긋난다)
async function goSettings(event: MouseEvent, navigate: (event?: MouseEvent) => Promise<unknown>) {
  await navigate(event);
  ringWhenShown('[data-search="log-settings"]:has([data-tunable])');
}
</script>
