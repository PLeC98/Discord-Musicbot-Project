<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- ⋯ 버튼과 그 메뉴. 메뉴는 카드의 overflow에 잘리지 않게 body로 빼고 좌표로 붙인다. 기본 슬롯을 주면 기호 대신 그것을 버튼 안에 그린다(글이 있는 버튼, 툴팁 없음).
       keepFocus: 입력란이 포커스를 잃으면 닫히는 것이 있어 버튼, 메뉴를 누르는 동안 포커스를 옮기지 않는다 -->
  <button ref="triggerEl" type="button" :class="buttonClass" :disabled="disabled" aria-haspopup="menu" :aria-expanded="open" :aria-label="label" v-tooltip="open || $slots.default ? null : label" @mousedown="keepFocus && $event.preventDefault()" @click="toggle">
    <slot><Icon :name="icon ?? 'more_vert'" :size="iconSize ?? 20" /></slot>
  </button>
  <Teleport to="body">
    <div v-if="open" class="fixed inset-0" :style="{ zIndex: layer - 1 }" @mousedown="keepFocus && $event.preventDefault()" @click="open = false" @contextmenu="open = false"></div>
    <Transition name="menu">
      <div v-if="open" role="menu" :style="{ ...pos, zIndex: layer }" class="fixed min-w-48 p-2 rounded-3xl pane-menu overflow-y-auto overscroll-contain [&::-webkit-scrollbar-track]:my-[calc(var(--radius-3xl)-5px)]" :class="placeAbove ? 'origin-bottom-right' : 'origin-top-right'" @mousedown="keepFocus && $event.preventDefault()">
        <button v-for="one in items" :key="one.label" type="button" role="menuitem" class="state-layer w-full flex items-center gap-3 px-3 cursor-pointer text-body font-medium text-left" :class="[one.danger ? 'text-error' : 'text-on-surface', one.sub ? 'py-2 rounded-2xl max-w-72' : 'h-10 rounded-full']" @click="pick(one)">
          <Icon :name="one.icon" :size="20" />
          <span v-if="one.sub" class="min-w-0"
            ><span class="block">{{ one.label }}</span
            ><span class="block text-label font-normal text-on-surface-variant">{{ one.sub }}</span></span
          >
          <template v-else>{{ one.label }}</template>
          <span v-if="one.dot" class="ml-auto size-2 rounded-full bg-error" aria-hidden="true"></span>
        </button>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from "vue";
import { useCloseLayer } from "../composables/close-layer.ts";
import { layerAbove } from "../composables/anchored-panel.ts";
import Icon from "./BaseIcon.vue";
import type { IconName } from "../icons.ts";

/** sub: 이름 아래 한 줄 설명(무엇이 되는지), dot: 항목 끝의 빨간 점(새 항목 표시) */
type Item = { label: string; sub?: string; icon: IconName; danger?: boolean; dot?: boolean; select: () => void };
/** icon: 버튼의 기호(기본 ⋮), iconSize: 버튼 기호 크기(px, 기본 20), keepFocus: 누르는 동안 포커스를 옮기지 않는다 */
defineProps<{ items: Item[]; label: string; buttonClass?: string | string[]; icon?: IconName; iconSize?: number; disabled?: boolean; keepFocus?: boolean }>();
/** 메뉴가 열리고 닫힐 때(부모 컴포넌트가 키 입력을 메뉴에 양보한다) */
const emit = defineEmits<{ open: [open: boolean] }>();

const triggerEl = ref<HTMLElement | null>(null);
const open = ref(false);
useCloseLayer(open, () => (open.value = false));
watch(open, (now) => emit("open", now));
const pos = ref<Record<string, string>>({});
const placeAbove = ref(false);
// 쌓임 순서: 보통은 서랍(z 260) 위, 대화상자 안이면 그 대화상자보다 위
const MENU_Z = 280;
const layer = ref(MENU_Z);

function toggle() {
  if (open.value) return void (open.value = false);
  const r = triggerEl.value?.getBoundingClientRect();
  if (!r) return;
  layer.value = Math.max(MENU_Z, layerAbove(triggerEl.value!));
  placeAbove.value = r.bottom > window.innerHeight * 0.7;
  const right = `${Math.round(Math.max(8, window.innerWidth - r.right))}px`;
  // 레이어는 버튼에서 8, 화면 끝에서 8 떨어지고 그 사이에 들지 않으면 레이어 안에서 스크롤한다
  const room = placeAbove.value ? r.top - 16 : window.innerHeight - r.bottom - 16;
  const maxHeight = `${Math.max(0, Math.round(room))}px`;
  pos.value = placeAbove.value ? { right, bottom: `${Math.round(window.innerHeight - r.top + 8)}px`, maxHeight } : { right, top: `${Math.round(r.bottom + 8)}px`, maxHeight };
  open.value = true;
}

function pick(one: Item) {
  open.value = false;
  one.select();
}

// 창 크기가 바뀌면 좌표가 어긋난다. 다시 계산하는 대신 닫는다
const onResize = () => (open.value = false);
onMounted(() => window.addEventListener("resize", onResize));
onUnmounted(() => window.removeEventListener("resize", onResize));
</script>
