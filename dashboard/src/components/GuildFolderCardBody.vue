<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 폴더 카드의 안(서버 카드와 같은 높이): 앞 서버 4개를 담은 폴더 칸, 이름, 서버 수, 그 아래 안의 서버 아이콘 줄과 재생 중인 서버 수.
       겉(버튼, 끌기 속성, 폴더 색 바탕)은 쓰는 쪽이 둔다 -->
  <div class="flex items-center gap-3">
    <span data-drag-face class="inline-flex rounded-[32%]"><GuildFolderTile :folder="folder" :rows="rows" :open="false" big /></span>
    <div class="min-w-0 flex-1">
      <div class="flex items-center gap-1.5 min-w-0">
        <Icon name="folder" :size="18" fill class="shrink-0" :style="{ color: tint }" />
        <span class="text-base font-semibold truncate">{{ name }}</span>
      </div>
      <div class="text-xs text-on-surface-variant nums">{{ T.count(rows.length) }}</div>
    </div>
    <span v-if="listening" class="h-6 px-3 rounded-full bg-primary text-on-primary text-xs font-semibold inline-flex items-center gap-1 shrink-0"><Icon name="headphones" :size="14" fill />{{ T.listening }}</span>
  </div>
  <div class="flex items-center gap-3 h-14 rounded-(--r-inner) bg-surface-container-high px-3">
    <!-- 아이콘은 이 칸에 들어가는 만큼만 그리고, 남은 서버 수는 같은 크기의 원에 +N 으로 그린다 -->
    <span ref="facesEl" class="flex-1 flex items-center min-w-0">
      <span v-for="g in faces" :key="g.id" :class="FACE" class="bg-secondary-container text-on-secondary-container font-round">
        <img v-if="g.icon" :src="g.icon" alt="" draggable="false" class="size-full object-cover" />
        <template v-else>{{ g.name[0] }}</template>
      </span>
      <span v-if="rest" :class="FACE" class="bg-surface-container-highest text-on-surface-variant nums">+{{ rest }}</span>
    </span>
    <span v-if="playing" class="flex items-center gap-1 text-xs text-on-surface-variant shrink-0 nums"><Icon name="play_arrow" :size="16" fill class="text-primary" />{{ T.layout.playingIn(playing) }}</span>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { useResizeObserver } from "@vueuse/core";
import Icon from "./BaseIcon.vue";
import GuildFolderTile from "./GuildFolderTile.vue";
import { folderColor } from "../utils/folder-color.ts";
import { text } from "../text/index.ts";
import type { GuildRow } from "../../../src/dashboard/contract/guilds.ts";
import type { LayoutFolder } from "../../../src/rules/guild-layout.ts";

/** rows: 폴더 안에서 보이는 서버(배치 차례), name: 폴더 이름(정하지 않았으면 앞 서버 몇 곳의 이름) */
const props = defineProps<{ folder: LayoutFolder; rows: GuildRow[]; name: string }>();
const T = text.servers;
const FACES = 6; // 아이콘 줄에 그리는 최대 서버 수(넘으면 +N)
const FACE = "size-8 -ml-1.5 first:ml-0 shrink-0 rounded-full ring-2 ring-surface-container-high overflow-hidden text-xs font-semibold flex items-center justify-center";
const FACE_PX = 32;
const STEP_PX = 26; // 겹쳐 놓은 원 하나가 더하는 폭(32 - 6)
const tint = computed(() => folderColor(props.folder.color));
const facesEl = ref<HTMLElement | null>(null);
const room = ref(Infinity);
useResizeObserver(facesEl, ([entry]) => (room.value = entry.contentRect.width));
// 칸에 들어가는 원 수(+N 원도 하나로 센다)
const fits = computed(() => Math.max(1, Math.floor((room.value - FACE_PX) / STEP_PX) + 1));
const faces = computed(() => {
  const all = props.rows.length;
  if (all <= Math.min(FACES, fits.value)) return props.rows;
  return props.rows.slice(0, Math.max(0, Math.min(FACES, fits.value - 1)));
});
const rest = computed(() => props.rows.length - faces.value.length);
const listening = computed(() => props.rows.some((row) => row.listening));
const playing = computed(() => props.rows.filter((row) => row.hasPlayer && row.state === "playing").length);
</script>
