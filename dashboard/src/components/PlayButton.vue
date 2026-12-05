<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 재생, 일시정지(모양은 스포티파이를 따른다) -->
  <button type="button" class="tap flex items-center justify-center shrink-0 rounded-full cursor-pointer bg-primary text-on-primary motion-press hover:not-disabled:scale-105 active:not-disabled:scale-95 disabled:cursor-not-allowed disabled:bg-on-surface/12 disabled:text-on-surface/38" :class="sizeClass" v-tooltip="T.playPause(running)">
    <Icon :name="running ? 'pause' : 'play_arrow'" :size="iconSize" fill :weight="500" />
  </button>
</template>

<script setup lang="ts">
import Icon from "./BaseIcon.vue";
import { text } from "../text/index.ts";
const T = text.player;

withDefaults(defineProps<{ running: boolean; sizeClass?: string; iconSize?: number }>(), { sizeClass: "size-16", iconSize: 32 });
</script>
