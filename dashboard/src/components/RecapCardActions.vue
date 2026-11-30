<!-- 리캡 카드의 바탕 고르기와 공유 조작 한 묶음(공유 창과 이야기 끝 쪽이 같이 쓴다). 바탕은 이어 붙은 버튼 묶음, 그 아래 결과 문장,
     조작은 한 줄에 같은 폭으로: 저장(주 조작), 이미지 복사, 기기가 파일 공유를 할 수 있으면 다른 앱으로. 좁아도 줄을 넘기지 않는다 -->
<template>
  <div class="flex flex-col gap-3">
    <div class="flex gap-0.5" role="radiogroup" :aria-label="T.style">
      <button v-for="(one, i) in CARD_STYLES" :key="one" type="button" role="radio" :aria-checked="share.style.value === one" :class="segment(share.style.value === one, i, CARD_STYLES.length)" @click.stop="share.pick(one)">{{ T.styles[one] }}</button>
    </div>
    <p v-if="share.status.value" class="text-sm" aria-live="polite">{{ share.status.value }}</p>
    <div class="grid gap-2" :class="share.canShareFiles ? 'grid-cols-3' : 'grid-cols-2'">
      <BaseButton variant="primary" class="w-full! px-2" :disabled="!share.ready.value" @click.stop="share.save()"><Icon name="download" :size="18" />{{ T.save }}</BaseButton>
      <BaseButton variant="secondary" class="w-full! px-2" :disabled="!share.ready.value" @click.stop="share.copy()"><Icon name="content_copy" :size="18" />{{ T.copy }}</BaseButton>
      <BaseButton v-if="share.canShareFiles" variant="secondary" class="w-full! px-2" :disabled="!share.ready.value" @click.stop="share.shareOut()"><Icon name="ios_share" :size="18" />{{ T.other }}</BaseButton>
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
