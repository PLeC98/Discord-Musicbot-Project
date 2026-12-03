<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 떠 있는 알림. 위치는 알림 서랍이 잡는다(라우터 화면 밖이라 페이지를 옮겨도 남는다).
       밀어 치운 알림만 오른쪽으로 빠지고, 마우스를 올린 동안은 사라지는 시간을 멈춘다 -->
  <TransitionGroup tag="div" class="contents" aria-live="polite" name="notice" leave-active-class="notice-leave-active absolute! inset-x-0" @after-leave="swipe.onLeft">
    <div v-for="t in toasts" :key="t.id" role="status" class="relative touch-pan-y select-none cursor-grab active:cursor-grabbing [transition:opacity_250ms_var(--ease-effects),translate_460ms_var(--ease-spring)]" :style="swipe.styleOf(t.id)" @pointerdown="swipe.onDown($event, t.id)" @pointermove="swipe.onMove" @pointerup="swipe.onUp" @pointercancel="swipe.onUp" @click.capture="swipe.onClickCapture">
      <NoticeCard :item="t" :ms="t.ms" :round="t.round" :held="t.paused !== null" :close-label="text.common.close" @close="dismiss(t.id)" @hold="holdToast(t.id, $event)" />
    </div>
  </TransitionGroup>
</template>

<script setup lang="ts">
import NoticeCard from "./NoticeCard.vue";
import { toasts, dismiss, holdToast } from "../composables/toasts.ts";
import { useSwipeDismiss } from "../composables/swipe-dismiss.ts";
import { text } from "../text/index.ts";

// 밀어 치운 알림은 민 자리에서 오른쪽으로 마저 빠진다(나가는 전환이 translate를 옮긴다)
const swipe = useSwipeDismiss(dismiss, () => ({ translate: "calc(100% + var(--gap-out)) 0" }));
</script>
