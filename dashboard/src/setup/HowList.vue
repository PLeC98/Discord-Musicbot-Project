<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 개발자 포털에서 할 일의 차례 -->
  <ol class="flex flex-col gap-2">
    <li v-for="(line, i) in lines" :key="i" class="flex gap-3 text-sm">
      <StepMark :n="i + 1" /><span class="min-w-0">{{ line }}</span>
    </li>
  </ol>
</template>

<script setup lang="ts">
import StepMark from "./StepMark.vue";

defineProps<{ lines: readonly string[] }>();
</script>
