<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 서버 카드의 안: 아이콘, 이름, 멤버 수, 그 아래 지금 곡 한 줄. 겉(링크, 끌기 속성)은 쓰는 쪽이 둔다 -->
  <div class="flex items-center gap-3">
    <!-- 끌 때 손가락을 따라오는 것은 아이콘만(카드째면 놓을 곳을 가린다) -->
    <span data-drag-face class="inline-flex rounded-full"><GuildAvatar :guild="guild" size-class="size-13" text-class="text-lg" /></span>
    <div class="min-w-0 flex-1">
      <div class="text-base font-semibold truncate">{{ guild.name }}</div>
      <div class="text-xs text-on-surface-variant nums">{{ T.members(guild.memberCount) }}</div>
    </div>
    <!-- 칩은 나와의 관계("듣는 중")만. 서버 상태는 아이콘의 상태 점과 아래 줄이 말한다 -->
    <span v-if="guild.listening" class="h-6 px-3 rounded-full bg-primary text-on-primary text-xs font-semibold inline-flex items-center gap-1 shrink-0"><Icon name="headphones" :size="14" fill />{{ T.listening }}</span>
  </div>
  <!-- 지금 곡. 없으면 같은 높이로 비워 둔다(카드 높이를 맞춘다) -->
  <div class="flex items-center gap-3 h-14 rounded-(--r-inner) bg-surface-container-high px-2">
    <template v-if="guild.nowPlaying">
      <TrackArt :track="guild.nowPlaying" size-class="size-10 rounded-sm" :icon-size="20" />
      <div class="min-w-0 flex-1">
        <div class="text-sm font-medium truncate">{{ songTitle(guild.nowPlaying.title) }}</div>
        <div class="text-xs text-on-surface-variant truncate">{{ guild.nowPlaying.artist }}</div>
      </div>
      <!-- 누구나 아는 기호라 툴팁은 두지 않는다 -->
      <Icon :name="guild.state === 'paused' ? 'pause' : 'play_arrow'" :size="20" fill class="shrink-0 mr-1" :class="guild.state === 'paused' ? 'text-on-surface-variant' : 'text-primary'" />
    </template>
    <span v-else class="flex items-center gap-1 pl-2 text-xs text-on-surface-variant"><Icon :name="guild.hasPlayer ? 'headphones' : 'bedtime'" :size="14" />{{ guild.hasPlayer ? T.waitingInVoiceLong : T.resting }}</span>
  </div>
</template>

<script setup lang="ts">
import Icon from "./BaseIcon.vue";
import GuildAvatar from "./GuildAvatar.vue";
import TrackArt from "./TrackArt.vue";
import { text } from "../text/index.ts";
import type { GuildRow } from "../../../src/dashboard/contract/guilds.ts";

defineProps<{ guild: GuildRow }>();
const T = text.servers;
const songTitle = (title: string | null | undefined) => text.bot.labels.songTitle(title);
</script>
