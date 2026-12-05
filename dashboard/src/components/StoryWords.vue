<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 이야기 모드의 문장: 낱말마다 나눠 --i 차례로 올라온다(style.css의 story-word). start: 첫 낱말의 차례 -->
<template>
  <span
    ><template v-for="(word, i) in words" :key="i"
      ><span class="story-word" :style="{ '--i': start + i }">{{ word }}</span
      >{{ i < words.length - 1 ? " " : "" }}</template
    ></span
  >
</template>

<script setup lang="ts">
import { computed } from "vue";

const props = withDefaults(defineProps<{ text: string; start?: number }>(), { start: 0 });
const words = computed(() => props.text.split(/\s+/).filter(Boolean));
</script>
