<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 리캡 카드의 바탕 고르기와 공유 조작 한 묶음(공유 창과 이야기 끝 페이지가 같이 쓴다). 바탕은 이어 붙은 버튼 묶음, 그 아래 결과 문장,
     조작은 두 칸씩: 저장(주 조작)과 이미지 복사, 기기가 파일 공유를 할 수 있으면 그 아래 한 줄에 다른 앱으로. 좁은 스테이지에서도 글자가 버튼 안에 들어간다 -->
<template>
  <div class="flex flex-col gap-3">
    <div class="flex gap-0.5" role="radiogroup" :aria-label="T.style">
      <button v-for="(one, i) in CARD_STYLES" :key="one" type="button" role="radio" :aria-checked="share.style.value === one" :class="segment(share.style.value === one, i, CARD_STYLES.length)" @click.stop="share.pick(one)">{{ T.styles[one] }}</button>
    </div>
    <p v-if="share.status.value" class="text-sm" aria-live="polite">{{ share.status.value }}</p>
    <div class="grid grid-cols-2 gap-2">
      <BaseButton variant="primary" class="w-full! px-3" :disabled="!share.ready.value" @click.stop="share.save()"><Icon name="download" :size="18" />{{ T.save }}</BaseButton>
      <BaseButton variant="secondary" class="w-full! px-3" :disabled="!share.ready.value" @click.stop="share.copy()"><Icon name="content_copy" :size="18" />{{ T.copy }}</BaseButton>
      <BaseButton v-if="share.canShareFiles" variant="secondary" class="col-span-2 w-full! px-3" :disabled="!share.ready.value" @click.stop="share.shareOut()"><Icon name="ios_share" :size="18" />{{ T.other }}</BaseButton>
    </div>
  </div>
</template>

<script setup lang="ts">
import BaseButton from "./BaseButton.vue";
import Icon from "./BaseIcon.vue";
import { segment } from "../utils/segment.ts";
import type { useCardShare } from "../composables/recap-card-image.ts";
import { CARD_STYLES } from "../../../src/rules/recap-look.ts";
import { text } from "../text/index.ts";
const T = text.listeningRecap.story.shareSheet;

/** share: 카드 공유 조작(composables/recap-card-image의 useCardShare) */
defineProps<{ share: ReturnType<typeof useCardShare> }>();
</script>
