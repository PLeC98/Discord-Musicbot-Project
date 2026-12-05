<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 리캡 카드 공유 창(이야기 도중 넓은 화면의 공유 버튼). 봇이 그린 카드(ui/recap-card, 디스코드 /recap과 같은 이미지)를 그대로 미리 보여 주고
     바탕 고르기, 저장, 이미지 복사, 다른 앱으로(RecapCardActions). 데스크톱의 OS 공유 창에는 저장이 없고 복사도 이미지를 담지 못해 OS 공유를 먼저 열지 않는다.
     미리보기 아래에 바탕 고르기와 조작이 이어진다 -->
<template>
  <BaseDialog :open="open" width="sm" class="flex flex-col gap-4" :aria-label="T.title" @close="emit('close')">
    <h2 class="text-xl font-round font-semibold text-on-surface">{{ T.title }}</h2>
    <div class="relative mx-auto h-[min(48dvh,28rem)] aspect-9/16 rounded-(--r-inner) overflow-hidden bg-surface-container-highest">
      <Transition enter-from-class="opacity-0" leave-to-class="opacity-0" enter-active-class="transition-opacity effects" leave-active-class="transition-opacity effects">
        <img v-if="shown" :key="shown" :src="shown" :alt="T.title" class="absolute inset-0 size-full object-cover" />
      </Transition>
      <div v-if="!shown || share.loading.value" class="absolute inset-0 flex flex-col items-center justify-center gap-3 text-on-surface-variant text-sm" aria-live="polite"><Icon name="progress_activity" :size="28" class="animate-spin" />{{ T.making }}</div>
    </div>
    <RecapCardActions :share="share" class="text-on-surface" />
  </BaseDialog>
</template>

<script setup lang="ts">
import { computed } from "vue";
import BaseDialog from "./BaseDialog.vue";
import Icon from "./BaseIcon.vue";
import RecapCardActions from "./RecapCardActions.vue";
import { useCardShare } from "../composables/recap-card-image.ts";
import type { CardStyle } from "../../../src/rules/recap-look.ts";
import { text } from "../text/index.ts";
const T = text.listeningRecap.story.shareSheet;

/** open: 열림, cardUrl: 리캡 카드 주소(바탕은 style 쿼리로 붙인다), fileName: 저장할 파일 이름. 고른 바탕(v-model:card-style)은 이야기의 끝 페이지 카드와 같이 쓴다 */
const props = defineProps<{ open: boolean; cardUrl: string; fileName: string }>();
const emit = defineEmits<{ close: [] }>();
const cardStyle = defineModel<CardStyle>("cardStyle", { default: "art" });

const share = useCardShare(
  () => props.cardUrl,
  () => props.fileName,
  () => props.open,
  () => ({ saved: T.saved, copied: T.copied, copyFailed: T.copyFailed, failed: text.listeningRecap.story.shareFailed }),
  cardStyle,
);
const shown = computed(() => share.ready.value?.url ?? null);
</script>
