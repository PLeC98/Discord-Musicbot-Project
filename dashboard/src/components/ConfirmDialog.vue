<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 되돌리기 어려운 일을 하기 전에 묻는 M3 대화상자. 바깥을 누르면 취소한다.
       설명에 문단, 굵은 글이 섞이면 body 대신 기본 슬롯을 쓴다(같은 글자 모양 안에 그린다) -->
  <BaseDialog :open="open" role="alertdialog" :aria-labelledby="titleId" @close="cancel">
    <span class="size-12 rounded-full flex items-center justify-center mx-auto mb-4" :class="tone === 'danger' ? 'bg-error-container text-on-error-container' : 'bg-secondary-container text-on-secondary-container'"><Icon :name="icon" :size="24" /></span>
    <h3 :id="titleId" class="text-xl font-round font-semibold text-center mb-4">{{ title }}</h3>
    <p class="text-sm text-on-surface-variant text-center whitespace-pre-line" :class="actions && 'mb-6'">
      <slot>{{ body }}</slot>
    </p>
    <WorkProgress v-if="progress !== undefined" :busy="busy" :note="progress" :edge="false" :hide-note="progressBarOnly" class="mb-6 text-center" />
    <div v-if="actions" class="flex gap-2 justify-end">
      <BaseButton variant="ghost" :disabled="busy" @click="open = false">{{ cancelLabel ?? text.common.cancel }}</BaseButton>
      <BaseButton :variant="tone" :loading="busy" @click="emit('confirm')">{{ confirmLabel }}</BaseButton>
    </div>
  </BaseDialog>
</template>

<script setup lang="ts">
import { useId } from "vue";
import BaseDialog from "./BaseDialog.vue";
import BaseButton from "./BaseButton.vue";
import Icon from "./BaseIcon.vue";
import WorkProgress from "./WorkProgress.vue";
import type { IconName } from "../icons.ts";
import { text } from "../text/index.ts";

/** tone: danger(되돌릴 수 없는 일, 오류 색), primary(크게 퍼지는 일). busy: 확인한 일을 기다리는 중(확인 버튼에 로딩 표시, 취소는 막는다). actions: false면 버튼 없이 알리기만(바깥을 눌러도 닫지 않는다). cancelLabel: 없으면 "취소" */
const props = withDefaults(defineProps<{ icon: IconName; title: string; body?: string; confirmLabel: string; cancelLabel?: string; tone?: "danger" | "primary"; busy?: boolean; actions?: boolean; progress?: string; progressBarOnly?: boolean }>(), { body: "", cancelLabel: undefined, tone: "danger", busy: false, actions: true, progress: undefined, progressBarOnly: false });
const open = defineModel<boolean>({ required: true });
const titleId = useId();
// 바깥 누름, Esc, 기기의 뒤로 가기는 취소와 같다. 버튼이 없거나(기다리는 중) 요청 중이면 닫지 않는다
function cancel() {
  if (props.actions && !props.busy) open.value = false;
}
const emit = defineEmits<{ confirm: [] }>();
</script>
