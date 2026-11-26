<template>
  <!-- 통계의 시간대. 비우면 봇 시스템의 시간대(defaultZone). 정하지 않았고 이 기기의 시간대가 다르면 그 시간대로 바꾸는 버튼을 보인다 -->
  <div class="flex flex-col gap-2">
    <span class="text-label text-on-surface-variant">{{ T.label }}</span>
    <SingleSelect :model-value="modelValue ?? ''" :options="options" :empty-label="T.auto(defaultZone)" :disabled="disabled" @update:model-value="emit('update:modelValue', $event === '' ? null : String($event))" />
    <BaseButton v-if="suggested" variant="text" size="sm" class="self-start" :disabled="disabled" @click="emit('update:modelValue', suggested)">{{ T.suggest(suggested) }}</BaseButton>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import SingleSelect from "./SingleSelect.vue";
import BaseButton from "./BaseButton.vue";
import { deviceTimeZone, timeZoneNames, utcOffsetOf } from "../utils/locale.ts";
import { text } from "../text/index.ts";
const T = text.settings.timeZone;

const props = defineProps<{ modelValue: string | null; defaultZone: string; disabled?: boolean }>();
const emit = defineEmits<{ "update:modelValue": [value: string | null] }>();

const browserZone = deviceTimeZone();
const options = computed(() => timeZoneNames().map((zone) => ({ value: zone, label: `${zone} (${utcOffsetOf(zone)})` })));

const suggested = computed(() => (props.modelValue === null && browserZone && browserZone !== props.defaultZone ? browserZone : null));
</script>
