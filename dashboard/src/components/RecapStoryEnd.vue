<!-- 리캡 이야기의 끝 쪽: 끝까지 봤다는 표시와 다음 할 일(처음부터 다시, 같은 기간의 통계, 리캡에서 뺄 항목, 닫기) -->
<template>
  <div class="flex flex-col items-center text-center gap-6">
    <span class="story-pop size-24 rounded-[50%] story-fill-15 flex items-center justify-center" style="--i: 0"><Icon name="check_circle" :size="48" /></span>
    <div class="flex flex-col gap-2">
      <h2 class="text-4xl font-round font-semibold"><StoryWords :text="S.end" :start="1" /></h2>
      <p class="story-rise text-base" style="--i: 3">{{ S.endNote(period) }}</p>
    </div>
    <div class="story-rise flex flex-col items-stretch gap-2 w-full max-w-64" style="--i: 4">
      <BaseButton variant="primary" @click.stop="emit('close')">{{ S.close }}</BaseButton>
      <BaseButton variant="secondary" @click.stop="emit('details')"><Icon name="bar_chart" :size="20" />{{ S.details }}</BaseButton>
      <BaseButton variant="secondary" @click.stop="emit('replay')"><Icon name="replay" :size="20" />{{ S.replay }}</BaseButton>
      <BaseButton v-if="canEdit" variant="text" class="text-current!" @click.stop="emit('edit')"><Icon name="visibility_off" :size="20" />{{ S.edit }}</BaseButton>
    </div>
  </div>
</template>

<script setup lang="ts">
import BaseButton from "./BaseButton.vue";
import Icon from "./BaseIcon.vue";
import StoryWords from "./StoryWords.vue";
import { text } from "../text/index.ts";
const S = text.listeningRecap.story;

/** period: 짧은 기간 이름, canEdit: 리캡에서 뺄 항목을 바꿀 수 있다 */
defineProps<{ period: string; canEdit: boolean }>();
const emit = defineEmits<{ close: []; details: []; replay: []; edit: [] }>();
</script>
