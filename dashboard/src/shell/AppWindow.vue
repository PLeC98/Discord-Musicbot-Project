<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 창 하나(Hyprland의 창 역할). 바탕화면 위에 간격을 두고 놓인다. 헤더(이름, 아이콘, 오른쪽 조작)는 있을 때만 -->
  <section class="@container/win window pane relative flex flex-col min-h-0 min-w-0 rounded-(--r-window) p-(--pad-window)">
    <PaneHeader v-if="title || $slots.actions" :title="title" :icon="icon" class="mb-3 shrink-0">
      <template v-if="$slots.badge" #badge><slot name="badge" /></template>
      <template v-if="$slots.actions" #actions><slot name="actions" /></template>
    </PaneHeader>
    <slot />
  </section>
</template>

<script setup lang="ts">
import PaneHeader from "../components/PaneHeader.vue";
import type { IconName } from "../icons.ts";

withDefaults(defineProps<{ title?: string; icon?: IconName }>(), { title: "" });
</script>
