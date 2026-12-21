<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 서버 폴더의 칸(서버 아이콘과 같은 크기, 기본 44px, big 이면 서버 카드의 아이콘과 같은 52px). 닫히면 폴더 색으로 칠한 둥근 네모에 앞 서버 4개를 2×2 로 작게, 열리면 폴더 기호(폴더 색).
       둘은 겹쳐 두고 열고 닫을 때 서로 바뀌며 사라진다. 닫힌 폴더에 봇이 음성 채널에 있는 서버가 있으면 그 상태를 모아 하나만 보인다(재생 중, 일시정지, 대기 차례) -->
  <span class="relative block shrink-0" :class="big ? 'size-13' : 'size-11'">
    <span class="absolute inset-0 rounded-[32%] overflow-hidden transition-[background-color] effects" :style="{ background: open ? 'transparent' : `color-mix(in srgb, ${tint} 34%, var(--md-surface-container-high))` }">
      <span class="absolute inset-0 grid grid-cols-2 grid-rows-2 gap-0.5 transition-[opacity,scale] effects" :class="[big ? 'p-1.5' : 'p-1.25', open ? 'opacity-0 scale-75' : 'opacity-100 scale-100']">
        <span v-for="g in rows.slice(0, 4)" :key="g.id" class="size-full rounded-full overflow-hidden bg-secondary-container text-on-secondary-container font-semibold font-round flex items-center justify-center" :class="big ? 'text-[11px]' : 'text-[9px]'">
          <img v-if="g.icon" :src="g.icon" alt="" draggable="false" class="size-full object-cover" />
          <template v-else>{{ g.name[0] }}</template>
        </span>
      </span>
      <span class="absolute inset-0 flex items-center justify-center transition-[opacity,scale] effects" :class="open ? 'opacity-100 scale-100' : 'opacity-0 scale-75'" :style="{ color: tint }"><Icon name="folder" :size="26" fill /></span>
    </span>
    <GuildStatusDot v-if="!open && state" :state="state" />
  </span>
</template>

<script setup lang="ts">
import { computed } from "vue";
import Icon from "./BaseIcon.vue";
import GuildStatusDot from "./GuildStatusDot.vue";
import { folderColor } from "../utils/folder-color.ts";
import type { GuildRow, ListState } from "../../../src/dashboard/contract/guilds.ts";
import type { LayoutFolder } from "../../../src/rules/guild-layout.ts";

const props = defineProps<{ folder: LayoutFolder; rows: GuildRow[]; open: boolean; big?: boolean }>();
const tint = computed(() => folderColor(props.folder.color));
// 안의 서버 상태 중 가장 앞선 것(재생 중 > 일시정지 > 대기). 봇이 음성 채널에 있는 서버가 없으면 표시하지 않는다
const RANK: ListState[] = ["playing", "paused", "waiting"];
const state = computed(() => RANK.find((one) => props.rows.some((row) => row.hasPlayer && row.state === one)));
</script>
