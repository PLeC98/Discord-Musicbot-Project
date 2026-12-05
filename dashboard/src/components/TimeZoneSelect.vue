<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 통계의 시간대. 비우면 봇 시스템의 시간대(defaultZone). 정하지 않았고 이 기기 시간대의 지금 시각이 봇 시스템과 다르면 그 시간대로 바꾸는 버튼을 표시한다 -->
  <div class="flex flex-col gap-2">
    <span class="text-label text-on-surface-variant">{{ T.label }}</span>
    <SingleSelect :model-value="modelValue ?? ''" :options="options" :empty-label="T.auto(zoneName(defaultZone))" :disabled="disabled" @update:model-value="emit('update:modelValue', $event === '' ? null : String($event))" />
    <BaseButton v-if="suggested" variant="text" size="sm" class="self-start" :disabled="disabled" @click="emit('update:modelValue', suggested)">{{ T.suggest(zoneName(suggested)) }}</BaseButton>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import SingleSelect from "./SingleSelect.vue";
import BaseButton from "./BaseButton.vue";
import { deviceTimeZone } from "../utils/locale.ts";
import { groupOf, zoneName, zoneOptions } from "../utils/time-zones.ts";
import { text } from "../text/index.ts";
const T = text.settings.timeZone;

const props = defineProps<{ modelValue: string | null; defaultZone: string; disabled?: boolean }>();
const emit = defineEmits<{ "update:modelValue": [value: string | null] }>();

const browserZone = deviceTimeZone();
const options = computed(() => zoneOptions([props.modelValue, browserZone, props.defaultZone]));

const suggested = computed(() => (props.modelValue === null && browserZone && groupOf(browserZone)?.key !== groupOf(props.defaultZone)?.key ? browserZone : null));
</script>
