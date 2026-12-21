<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 서버 아이콘 오른쪽 아래의 봇 상태 표시(서버 아이콘, 닫힌 폴더 칸). 배경은 상태 색: 곡이 걸려 있으면(재생 중, 일시정지) 초록, 음성 채널에 있지만 곡이 없으면 노랑.
       막대는 재생 중에만 두고 일시정지, 대기 중은 기호로 표시한다(멈춘 막대는 움직임 줄이기의 재생 중과 같아진다).
       재생 중의 막대는 이미지(18×16px, 2배 해상도)를 마스크(mask)로 써 색은 상태 색을 따른다. 요소로 그리면 1.5px 간격이 화면 배율에 따라 들쭉날쭉해진다.
       재생 중 움직이는 이미지(14fps)는 제 프레임이 바뀔 때만 다시 그린다(CSS 애니메이션은 매 프레임). 같은 이미지는 모든 아이콘이 한 타이머로 돈다 -->
  <span v-tooltip="playing ? T.playing : paused ? T.paused : T.waitingInVoice" class="absolute -right-1 -bottom-1 size-4 rounded-full ring-2 ring-surface flex items-center justify-center" :class="playing || paused ? 'bg-(--status-play) text-(--on-status-play)' : 'bg-(--status-wait) text-(--on-status-wait)'">
    <template v-if="playing">
      <i class="block w-2.25 h-2 bg-current motion-reduce:hidden" :style="mask(eqBars)"></i>
      <!-- 움직임 줄이기: 멈춘 재생 막대 -->
      <i class="hidden motion-reduce:block w-2.25 h-2 bg-current" :style="mask(eqStill)"></i>
    </template>
    <Icon v-else :name="paused ? 'pause' : 'schedule'" :size="12" fill :weight="600" />
  </span>
</template>

<script setup lang="ts">
import { computed } from "vue";
import Icon from "./BaseIcon.vue";
import eqBars from "../assets/eq-bars.webp";
import eqStill from "../assets/eq-still.webp";
import type { ListState } from "../../../src/dashboard/contract/guilds.ts";
import { text } from "../text/index.ts";
const T = text.servers;

/** state: 봇이 음성 채널에 있는 서버의 상태(idle 은 쓰는 쪽이 걸러 그리지 않는다) */
const props = defineProps<{ state: ListState | undefined }>();
const playing = computed(() => props.state === "playing");
const paused = computed(() => props.state === "paused");
const mask = (url: string) => ({ maskImage: `url(${url})`, maskSize: "100% 100%" });
</script>
