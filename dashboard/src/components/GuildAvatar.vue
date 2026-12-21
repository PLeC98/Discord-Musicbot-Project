<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 서버 아이콘. 선택한 서버는 동그라미에서 둥근 네모로 모양이 바뀐다(Hyprland 작업 공간 알약처럼). 봇이 음성 채널에 있으면 오른쪽 아래에 상태 표시 -->
  <span class="relative shrink-0 inline-flex" :class="sizeClass">
    <img v-if="guild.icon" :src="guild.icon" :alt="guild.name" draggable="false" class="size-full object-cover transition-[border-radius] effects" :class="active ? 'rounded-[32%]' : 'rounded-[50%]'" />
    <span v-else class="size-full flex items-center justify-center font-round font-semibold motion-shape" :class="[active ? 'rounded-[32%] bg-primary text-on-primary' : 'rounded-[50%] bg-secondary-container text-on-secondary-container', textClass]">{{ guild.name[0] }}</span>
    <GuildStatusDot v-if="status && guild.hasPlayer" :state="guild.state" />
  </span>
</template>

<script setup lang="ts">
import type { GuildRow } from "../../../src/dashboard/contract/guilds.ts";
import GuildStatusDot from "./GuildStatusDot.vue";

withDefaults(defineProps<{ guild: Pick<GuildRow, "name" | "icon" | "hasPlayer"> & Partial<Pick<GuildRow, "state">>; active?: boolean; status?: boolean; sizeClass?: string; textClass?: string }>(), {
  active: false,
  status: true,
  sizeClass: "size-10",
  textClass: "text-body",
});
</script>
