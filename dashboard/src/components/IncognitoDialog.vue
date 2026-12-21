<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 비공개 세션(계정 메뉴): 고른 시간 동안 내 청취 기록을 남기지 않는다. 켜져 있으면 끝나는 때와 끝내기, 아니면 길이(기본 6시간)를 골라 시작 -->
  <BaseDialog :open="open" :aria-labelledby="titleId" @close="close">
    <span class="size-12 rounded-full flex items-center justify-center mx-auto mb-4 bg-secondary-container text-on-secondary-container"><Icon name="domino_mask" :size="24" /></span>
    <h3 :id="titleId" class="text-xl font-round font-semibold text-center mb-4">{{ T.title }}</h3>
    <template v-if="shownUntil !== null">
      <p class="text-sm text-on-surface-variant text-center mb-6">{{ T.activeBody(untilText(shownUntil)) }}</p>
      <div class="flex gap-2 justify-end">
        <BaseButton variant="ghost" :disabled="busy" @click="close">{{ text.common.close }}</BaseButton>
        <BaseButton variant="primary" :loading="busy" @click="end">{{ T.end }}</BaseButton>
      </div>
    </template>
    <template v-else>
      <p class="text-sm text-on-surface-variant text-center mb-4">{{ T.body }}</p>
      <div class="flex justify-center gap-2" :class="custom ? 'mb-4' : 'mb-6'" role="radiogroup" :aria-label="T.length">
        <button v-for="m in CHIPS" :key="m" type="button" role="radio" :aria-checked="!custom && minutes === m" :class="[FILTER_CHIP, !custom && minutes === m ? FILTER_CHIP_ON : FILTER_CHIP_OFF]" @click="pick(m)">{{ T.minutes(m) }}</button>
        <button type="button" role="radio" :aria-checked="custom" :class="[FILTER_CHIP, custom ? FILTER_CHIP_ON : FILTER_CHIP_OFF]" @click="custom = true">{{ T.custom }}</button>
      </div>
      <!-- 직접 입력: 날짜 선택기와 같은 시, 분 휠(0 ~ 24시간) -->
      <div v-if="custom" class="flex items-center justify-center gap-2 mb-6">
        <WheelPicker v-model="hours" :count="25" :label="T.hours" class="w-14" />
        <span class="text-sm font-semibold text-on-surface-variant">{{ T.hours }}</span>
        <WheelPicker v-model="mins" :count="60" :label="T.mins" class="w-14 ml-2" />
        <span class="text-sm font-semibold text-on-surface-variant">{{ T.mins }}</span>
      </div>
      <div class="flex gap-2 justify-end">
        <BaseButton variant="ghost" :disabled="busy" @click="close">{{ text.common.cancel }}</BaseButton>
        <BaseButton variant="primary" :loading="busy" :disabled="chosen === null" @click="start">{{ T.start }}</BaseButton>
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
import WheelPicker from "./WheelPicker.vue";
import { notifyDone } from "../composables/toasts.ts";
import { useMyListening } from "../composables/my-listening.ts";
import { INCOGNITO_DEFAULT_MINUTES, isIncognitoMinutes } from "../../../src/rules/listening.ts";
import { text } from "../text/index.ts";
const T = text.shell.incognito;

const open = defineModel<boolean>({ required: true });
const titleId = useId();
const { mine, busy, saveIncognito, untilText } = useMyListening();
const until = computed(() => (mine.value?.state.kind === "incognito" ? mine.value.state.until : null));
// 창에 그리는 상태는 열 때의 것으로 고정한다(시작, 종료가 저장되면 닫히는 움직임 동안 반대 화면으로 바뀌지 않게)
const shownUntil = ref<number | null>(null);
// 고를 수 있는 길이(분, 창 폭에 한 줄로 들어가는 만큼). 그 밖은 직접 입력(1분 ~ 24시간)
const CHIPS = [60, 180, 360, 1440];
const minutes = ref<number>(INCOGNITO_DEFAULT_MINUTES);
const custom = ref(false);
const hours = ref(1);
const mins = ref(30);
// 휠의 길이. 24시간을 넘거나 0분이면 시작할 수 없다
const customMinutes = computed(() => {
  const m = hours.value * 60 + mins.value;
  return isIncognitoMinutes(m) ? m : null;
});
// 시작할 길이. 직접 입력을 읽지 못했으면 null
const chosen = computed(() => (custom.value ? customMinutes.value : minutes.value));
function pick(m: number) {
  custom.value = false;
  minutes.value = m;
}
// 열 때마다 기본 길이부터
watch(open, (now) => {
  if (!now) return;
  shownUntil.value = until.value;
  minutes.value = INCOGNITO_DEFAULT_MINUTES;
  custom.value = false;
  hours.value = 1;
  mins.value = 30;
});

function close() {
  if (!busy.value) open.value = false;
}

async function start() {
  if (chosen.value === null || !(await saveIncognito(chosen.value))) return;
  open.value = false;
  if (until.value !== null) notifyDone(T.started(untilText(until.value)));
}

async function end() {
  if (!(await saveIncognito(null))) return;
  open.value = false;
  notifyDone(T.ended);
}
</script>
