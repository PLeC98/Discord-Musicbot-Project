<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- ⋯ 버튼과 그 메뉴(MenuPanel). 기본 슬롯을 주면 기호 대신 그것을 버튼 안에 그린다(글이 있는 버튼, 툴팁 없음).
       keepFocus: 입력란이 포커스를 잃으면 닫히는 것이 있어 버튼, 메뉴를 누르는 동안 포커스를 옮기지 않는다 -->
  <button ref="triggerEl" type="button" :class="buttonClass" :disabled="disabled" aria-haspopup="menu" :aria-expanded="open" :aria-label="label" v-tooltip="open || $slots.default ? null : label" @mousedown="keepFocus && $event.preventDefault()" @click="toggle" @keydown.enter.space="byKeyboard = true">
    <slot><Icon :name="icon ?? 'more_vert'" :size="iconSize ?? 20" /></slot>
  </button>
  <MenuPanel v-model:open="open" :items="items" :anchor="anchor" :keep-focus="keepFocus" :focus-first="byKeyboard" />
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import Icon from "./BaseIcon.vue";
import MenuPanel, { type MenuItem } from "./MenuPanel.vue";
import type { IconName } from "../icons.ts";

/** icon: 버튼의 기호(기본 ⋮), iconSize: 버튼 기호 크기(px, 기본 20), keepFocus: 누르는 동안 포커스를 옮기지 않는다 */
defineProps<{ items: MenuItem[]; label: string; buttonClass?: string | string[]; icon?: IconName; iconSize?: number; disabled?: boolean; keepFocus?: boolean }>();
/** 메뉴가 열리고 닫힐 때(부모 컴포넌트가 키 입력을 메뉴에 양보한다) */
const emit = defineEmits<{ open: [open: boolean] }>();

const triggerEl = ref<HTMLElement | null>(null);
const open = ref(false);
// 키보드로 열면 첫 항목에 포커스한다(마우스, 터치로 열면 포커스를 옮기지 않는다)
const byKeyboard = ref(false);
watch(open, (now) => {
  emit("open", now);
  if (!now) byKeyboard.value = false;
});
const anchor = computed(() => (triggerEl.value ? { el: triggerEl.value, point: null, place: "below-end" as const } : null));

function toggle() {
  open.value = !open.value;
}
</script>
