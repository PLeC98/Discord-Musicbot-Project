<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 기록 보관 기간(13, 25개월, 무기한). 줄이면 다음 정리 때 보관 기간이 지난 기록이 지워진다는 것을 아래에 적는다 -->
  <div class="flex flex-col gap-2">
    <span class="text-label text-on-surface-variant">{{ T.label }}</span>
    <SingleSelect :model-value="modelValue === null ? FOREVER : modelValue" :options="options" :disabled="disabled" @update:model-value="emit('update:modelValue', $event === FOREVER ? null : Number($event))" />
    <span class="text-label text-on-surface-variant">{{ note }}</span>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import SingleSelect from "./SingleSelect.vue";
import { RETENTIONS } from "../../../src/rules/listening.ts";
import { text } from "../text/index.ts";
const T = text.settings.retention;

defineProps<{ modelValue: number | null; note: string; disabled?: boolean }>();
const emit = defineEmits<{ "update:modelValue": [value: number | null] }>();

const FOREVER = "forever";
const options = computed(() => [{ value: FOREVER, label: T.forever }, ...RETENTIONS.map((months) => ({ value: months, label: T.months(months) }))]);
</script>
