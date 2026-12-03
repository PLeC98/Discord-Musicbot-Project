<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <svg :width="size" :height="Math.round((size * 55) / 71)" viewBox="0 0 71 55" fill="none" aria-hidden="true">
    <path
      d="M60.1 4.9A58.5 58.5 0 0 0 45.4.7a40.3 40.3 0 0 0-1.8 3.7 54.1 54.1 0 0 0-16.3 0 38.3 38.3 0 0 0-1.8-3.7 58.4 58.4 0 0 0-14.7 4.2C1.5 18.2-.9 31 .3 43.6a58.9 58.9 0 0 0 17.9 9.1 44.4 44.4 0 0 0 3.8-6.2 38.2 38.2 0 0 1-6-2.9l1.4-1.1c11.6 5.4 24.1 5.4 35.5 0l1.5 1a38.2 38.2 0 0 1-6 2.9 43.9 43.9 0 0 0 3.8 6.2 58.7 58.7 0 0 0 17.9-9c1.5-15.3-2.5-28-10.6-38.7Zm-36.8 31c-3.5 0-6.4-3.2-6.4-7.2s2.8-7.2 6.4-7.2c3.6 0 6.5 3.2 6.4 7.2 0 4-2.8 7.2-6.4 7.2Zm23.6 0c-3.5 0-6.4-3.2-6.4-7.2s2.8-7.2 6.4-7.2c3.6 0 6.5 3.2 6.4 7.2 0 4-2.8 7.2-6.4 7.2Z"
      fill="currentColor"
    />
  </svg>
</template>

<script setup lang="ts">
withDefaults(defineProps<{ size?: number }>(), { size: 22 });
</script>
