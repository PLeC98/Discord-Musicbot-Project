<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 탭 페이지(운영자 패널, 설정)의 휴대폰 탭 선택 화면: 맨 위 검색 막대(누르면 검색 팝업), 그 아래 탭 묶음마다 창 하나 -->
  <div class="flex flex-col gap-(--gap-in)">
    <button type="button" class="tap state-layer pane w-full h-14 flex items-center gap-4 px-5 rounded-full cursor-pointer text-left text-body text-on-surface-variant" aria-haspopup="dialog" @click="emit('search')"><Icon name="search" :size="24" />{{ text.shell.panelSearch.label }}</button>
    <section v-for="(group, gi) in groups" :key="gi" class="pane rounded-(--r-window) p-2">
      <template v-for="(t, ti) in group" :key="t.id">
        <!-- 구분선: 아이콘 영역(안쪽 여백 12px + 아이콘 40px + 틈 16px)을 비우고 글자 시작부터 -->
        <div v-if="ti" class="h-px ml-17 mr-3 bg-outline-variant/60" aria-hidden="true"></div>
        <button type="button" class="tap state-layer w-full flex items-center gap-4 min-h-14 px-3 py-2 rounded-(--r-row) cursor-pointer text-left" @click="emit('select', t.id)">
          <span class="relative size-10 shrink-0 rounded-full bg-secondary-container text-on-secondary-container flex items-center justify-center"><Icon :name="t.icon" :size="24" /><span v-if="dot?.(t.id)" class="absolute top-0 right-0 size-2 rounded-full bg-warning" v-tooltip="dot(t.id)"></span></span>
          <span class="flex-1 min-w-0 text-body font-medium text-on-surface">{{ t.label }}</span>
          <Icon name="chevron_right" :size="20" class="shrink-0 text-on-surface-variant" />
        </button>
      </template>
    </section>
  </div>
</template>

<script setup lang="ts">
import Icon from "./BaseIcon.vue";
import type { PanelTab } from "../utils/panel-tabs.ts";
import { text } from "../text/index.ts";

/** groups: 탭 묶음(순서대로), dot: 탭 아이콘에 점을 찍을 까닭(툴팁, 없으면 null) */
defineProps<{ groups: readonly (readonly PanelTab[])[]; dot?: (id: string) => string | null }>();
const emit = defineEmits<{ select: [id: string]; search: [] }>();
</script>
