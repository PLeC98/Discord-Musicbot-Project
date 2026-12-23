<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!--
  얇은 테두리로 묶은 그룹. 제목(title)과 오른쪽 끝의 글(end)이 윗선 가운데에 걸린다.
-->
<template>
  <div role="group" :aria-label="title">
    <div class="flex items-center h-5 text-xs text-on-surface-variant">
      <span :class="[EDGE, 'w-3 border-l rounded-tl-sm']"></span><span class="px-1">{{ title }}</span
      ><span :class="[EDGE, 'flex-1']"></span><span v-if="end" class="px-1">{{ end }}</span
      ><span :class="[EDGE, 'w-3 border-r rounded-tr-sm']"></span>
    </div>
    <div class="border-x border-b border-outline-variant/60 rounded-b-sm px-4 pt-1 pb-3"><slot /></div>
  </div>
</template>

<script setup lang="ts">
defineProps<{ title: string; end?: string }>();

/** 윗선 조각: 줄 가운데 높이에서 시작해 아래로 이어진다 */
const EDGE = "self-end h-2.5 border-t border-outline-variant/60";
</script>
