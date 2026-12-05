<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <section class="@container/card pane relative rounded-(--r-window) p-(--pad-window)">
    <PaneHeader v-if="title || icon || $slots.actions" :title="title" :icon="icon" class="mb-3">
      <template v-if="$slots.actions" #actions><slot name="actions" /></template>
    </PaneHeader>
    <slot />
  </section>
</template>

<script setup lang="ts">
// 유리 카드(서버 화면의 창과 같은 모양). 제목이 특수한 카드는 title 없이 slot으로 직접 그린다
import PaneHeader from "./PaneHeader.vue";
import type { IconName } from "../icons.ts";

withDefaults(defineProps<{ title?: string; icon?: IconName }>(), { title: "" });
</script>
