<template>
  <!-- 비공개 세션(계정 메뉴): 고른 시간 동안 내 청취 기록을 남기지 않는다. 켜져 있으면 끝나는 때와 끝내기, 아니면 길이(기본 6시간)를 골라 시작 -->
  <BaseDialog :open="open" :aria-labelledby="titleId" @close="close">
    <span class="size-12 rounded-full flex items-center justify-center mx-auto mb-4 bg-secondary-container text-on-secondary-container"><Icon name="domino_mask" :size="24" /></span>
    <h3 :id="titleId" class="text-xl font-round font-semibold text-center mb-4">{{ T.title }}</h3>
    <template v-if="until !== null">
      <p class="text-sm text-on-surface-variant text-center mb-6">{{ T.activeBody(untilText(until)) }}</p>
      <div class="flex gap-2 justify-end">
        <BaseButton variant="ghost" :disabled="busy" @click="close">{{ text.common.close }}</BaseButton>
        <BaseButton variant="primary" :disabled="busy" @click="end">{{ T.end }}</BaseButton>
      </div>
    </template>
    <template v-else>
      <p class="text-sm text-on-surface-variant text-center mb-4">{{ T.body }}</p>
      <div class="flex flex-wrap justify-center gap-2 mb-6" role="radiogroup" :aria-label="T.length">
        <button v-for="m in INCOGNITO_MINUTES" :key="m" type="button" role="radio" :aria-checked="minutes === m" :class="[FILTER_CHIP, minutes === m ? FILTER_CHIP_ON : FILTER_CHIP_OFF]" @click="minutes = m">{{ T.minutes(m) }}</button>
      </div>
      <div class="flex gap-2 justify-end">
        <BaseButton variant="ghost" :disabled="busy" @click="close">{{ text.common.cancel }}</BaseButton>
        <BaseButton variant="primary" :disabled="busy" @click="start">{{ T.start }}</BaseButton>
      </div>
    </template>
  </BaseDialog>
</template>

<script setup lang="ts">
import { computed, ref, useId, watch } from "vue";
import BaseDialog from "./BaseDialog.vue";
import BaseButton from "./BaseButton.vue";
import Icon from "./BaseIcon.vue";
import { FILTER_CHIP, FILTER_CHIP_OFF, FILTER_CHIP_ON } from "../utils/filter-chip.ts";
import { notifyDone } from "../composables/toasts.ts";
import { useMyListening } from "../composables/my-listening.ts";
import { INCOGNITO_DEFAULT_MINUTES, INCOGNITO_MINUTES } from "../../../src/rules/listening.ts";
import { text } from "../text/index.ts";
const T = text.shell.incognito;

const open = defineModel<boolean>({ required: true });
const titleId = useId();
const { mine, busy, saveIncognito, untilText } = useMyListening();
const until = computed(() => (mine.value?.state.kind === "incognito" ? mine.value.state.until : null));
const minutes = ref<number>(INCOGNITO_DEFAULT_MINUTES);
// 열 때마다 기본 길이부터
watch(open, (now) => now && (minutes.value = INCOGNITO_DEFAULT_MINUTES));

function close() {
  if (!busy.value) open.value = false;
}

async function start() {
  if (!(await saveIncognito(minutes.value))) return;
  open.value = false;
  if (until.value !== null) notifyDone(T.started(untilText(until.value)));
}

async function end() {
  if (!(await saveIncognito(null))) return;
  open.value = false;
  notifyDone(T.ended);
}
</script>
