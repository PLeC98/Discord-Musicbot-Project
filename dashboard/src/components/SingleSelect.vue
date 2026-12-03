<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <SelectPanel v-model:open="open" v-model:term="term" :summary="summary" :summary-color="pickedColor" :muted="!picked" :count="options.length" :searchable="searchable" :empty="!shown.length" :disabled="disabled" :small="small" :trigger-class="triggerClass" :label="label" :panel-width="panelWidth" :panel-min-width="panelMinWidth">
    <template v-if="$slots.trigger" #trigger><slot name="trigger" /></template>
    <button v-if="emptyLabel" type="button" :class="[rowCls, picked ? '' : rowOn]" @click="choose('')">
      <span class="truncate" :class="picked && 'text-on-surface-variant'">{{ emptyLabel }}</span>
    </button>
    <template v-for="(opt, i) in shown" :key="String(opt.value)">
      <p v-if="opt.group && opt.group !== shown[i - 1]?.group" :class="SELECT_GROUP">{{ opt.group }}</p>
      <button type="button" :class="[rowCls, opt.value === modelValue ? rowOn : '']" @click="choose(opt.value)">
        <span v-if="opt.color" class="size-2 shrink-0 rounded-full mr-2" :style="{ backgroundColor: opt.color }"></span><span class="truncate">{{ opt.label }}</span>
      </button>
    </template>
  </SelectPanel>
</template>

<script setup lang="ts">
import { ref, computed } from "vue";
import SelectPanel from "./SelectPanel.vue";
import { filterOptions, type Option, type OptionValue } from "../utils/options.ts";
import { SELECT_GROUP, SELECT_ROW, SELECT_ROW_ON } from "../utils/select-row.ts";
import { text } from "../text/index.ts";

const props = withDefaults(
  defineProps<{
    modelValue?: OptionValue | null;
    options?: Option[];
    placeholder?: string;
    /** 있으면 목록 맨 위에 "비우기" 항목이 선다. 비울 수 없는 항목에서는 넘기지 않는다 */
    emptyLabel?: string;
    searchFrom?: number;
    disabled?: boolean;
    /** 작은 버튼(도구 줄) */
    small?: boolean;
    /** 버튼 모양을 넣을 때(trigger 슬롯) 그 버튼의 클래스, 이름, 패널 폭(SelectPanel) */
    triggerClass?: string;
    label?: string;
    panelWidth?: number;
    /** 패널의 최소 폭(px, SelectPanel) */
    panelMinWidth?: number;
  }>(),
  { modelValue: "", options: () => [], emptyLabel: "", searchFrom: 12, disabled: false, small: false },
);
const emit = defineEmits<{ "update:modelValue": [value: OptionValue] }>();

const rowCls = SELECT_ROW;
const rowOn = SELECT_ROW_ON;

const open = ref(false);
const term = ref("");

const picked = computed(() => props.modelValue !== "" && props.modelValue != null);
const searchable = computed(() => props.options.length > props.searchFrom);
const shown = computed(() => filterOptions(props.options, term.value));

const pickedColor = computed(() => (picked.value ? props.options.find((one) => one.value === props.modelValue)?.color : undefined));
const summary = computed(() => {
  if (!picked.value) return props.emptyLabel || (props.placeholder ?? text.fields.pick);
  return props.options.find((one) => one.value === props.modelValue)?.label || String(props.modelValue);
});

function choose(value: OptionValue) {
  emit("update:modelValue", value);
  open.value = false;
}
</script>
