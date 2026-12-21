<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 공유 메뉴의 미리보기: 나갈 이미지 크기(FRAME)로 짠 장을 scale만큼 줄여 그린다. 위에 누구의 어느 기간 띠, 아래에 서명 띠 -->
<template>
  <div class="share-card relative overflow-hidden rounded-(--r-inner) ring-1 ring-outline-variant" :style="{ width: `${FRAME.w * scale}px`, height: `${FRAME.h * scale}px` }">
    <div class="absolute left-0 top-0 origin-top-left" :style="{ width: `${FRAME.w}px`, height: `${FRAME.h}px`, transform: `scale(${scale})`, ...model.paint }">
      <StagePage :m="model" :active="false" />
      <div class="absolute inset-x-0 top-0 flex items-center gap-2.5 px-5 card-ink" :class="{ 'on-hero': bare }" :style="{ height: `${HEAD_PX}px` }">
        <img v-if="shareArt(icon)" :src="icon!" alt="" class="size-8 rounded-full object-cover" />
        <div class="min-w-0 leading-tight">
          <div class="text-sm font-semibold truncate">{{ title }}</div>
          <div class="text-xs opacity-80 truncate">{{ period }}</div>
        </div>
      </div>
      <div class="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1.5 text-xs font-semibold card-ink opacity-80" :class="{ 'on-hero': bare }" :style="{ height: `${FOOT_PX}px` }"><img v-if="brandArt" :src="brandArt" alt="" class="size-4 rounded-full object-cover" />{{ brand }}</div>
    </div>
  </div>
</template>

<script lang="ts">
/** 나갈 이미지의 틀(px, 9:16). HEAD_PX: 위의 누구의 어느 기간 띠, FOOT_PX: 아래 서명 띠. 장면은 그 사이에 짠다 */
export const FRAME = { w: 405, h: 720 };
export const HEAD_PX = 60;
export const FOOT_PX = 40;
</script>

<script setup lang="ts">
import { computed } from "vue";
import { useShareArt } from "../utils/big-art.ts";
import StagePage, { type PageModel } from "./stage/StagePage.vue";

/** model: 미리 보일 장(FRAME 크기로 짠 것), scale: 줄이는 배율, title, period, icon: 누구의 어느 기간 리캡과 그 그림, brand, brandArt: 서명(봇 이름과 아바타) */
const props = defineProps<{ model: PageModel; scale: number; title: string; period: string; icon: string | null; brand: string; brandArt: string | null }>();
const shareArt = useShareArt();
// 1위 공개 장은 판 없이 바탕 전체가 주인공 색이라 위아래 띠도 주인공 글자색을 쓴다
const bare = computed(() => props.model.view.layout === "hero");
</script>

<style scoped>
.share-card {
  box-shadow: 0 6px 20px rgb(0 0 0 / 0.22);
}
/* 위아래 띠의 글자는 장면의 글자색 */
.card-ink {
  color: var(--on-surface);
}
.card-ink.on-hero {
  color: var(--on-hero);
}
</style>
