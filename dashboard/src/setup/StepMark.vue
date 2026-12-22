<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 차례 표시: 숫자, 끝났으면 체크 -->
  <span class="nums shrink-0 rounded-full flex items-center justify-center font-semibold transition-colors" :class="[large ? 'size-7 text-xs' : 'size-5 text-2xs', done ? 'bg-primary-container text-on-primary-container' : current ? 'bg-primary text-on-primary' : 'bg-surface-container-highest text-on-surface-variant']" aria-hidden="true">
    <Icon v-if="done" name="check" :size="large ? 18 : 14" :weight="600" />
    <template v-else>{{ n }}</template>
  </span>
</template>

<script setup lang="ts">
import Icon from "../components/BaseIcon.vue";

withDefaults(defineProps<{ n: number; done?: boolean; current?: boolean; large?: boolean }>(), { done: false, current: false, large: false });
</script>
