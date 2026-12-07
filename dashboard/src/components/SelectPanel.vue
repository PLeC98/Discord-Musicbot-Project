<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <div ref="root" class="relative">
    <!-- 쓰는 쪽이 버튼 모양을 넣으면(trigger, 위 막대의 아이콘 버튼) 그 모양에 이름과 툴팁을 단다 -->
    <button v-if="$slots.trigger" ref="anchor" v-tooltip="label" type="button" :class="triggerClass" :aria-label="label" :aria-expanded="open" :disabled="disabled" @click="open = !open"><slot name="trigger" /></button>
    <button v-else ref="anchor" type="button" :class="boxCls" :aria-expanded="open" :disabled="disabled" @click="open = !open">
      <span class="min-w-0 flex items-center gap-2" :class="muted ? 'text-on-surface-variant' : 'text-on-surface'"
        ><span v-if="summaryColor" class="size-2 shrink-0 rounded-full" :style="{ backgroundColor: summaryColor }"></span><span class="truncate">{{ summary }}</span></span
      >
      <svg class="shrink-0 text-on-surface-variant transition-transform spring-fast" :class="open && 'rotate-180'" width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M7 10l5 5 5-5z" /></svg>
    </button>

    <Teleport to="body">
      <Transition name="menu">
        <div v-if="open" ref="panel" :class="panelCls" :style="style">
          <div v-if="searchable" class="shrink-0 p-1 border-b border-outline-variant/50">
            <SearchInput ref="box" v-model="term" :placeholder="text.fields.searchAmong(count)" :input-class="searchCls" />
          </div>
          <!-- 스크롤바 트랙은 둥근 모서리가 있는 끝만 비운다(검색창 아래 위쪽 끝은 곧은 선이라 비우지 않는다) -->
          <!-- 넘치면 오른쪽 안쪽 여백을 1px로 줄인다(useOverflowing) -->
          <div ref="listEl" class="min-h-0 overflow-auto flex flex-col [&::-webkit-scrollbar-track]:mb-(--sb-inset-menu) [&>button]:rounded-xs [&>button:first-of-type]:rounded-t-md [&>button:last-of-type]:rounded-b-md" :class="[overflowing ? 'py-1 pl-1 pr-px' : 'p-1', !searchable && '[&::-webkit-scrollbar-track]:mt-(--sb-inset-menu)']" :style="{ maxHeight: `${LIST_MAX_REM}rem` }">
            <slot />
            <p v-if="empty" class="px-4 py-3 text-xs text-on-surface-variant">{{ text.common.noMatch }}</p>
          </div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
// 드롭다운의 겉: 누르는 버튼, body로 내보낸 목록, 검색창. 단일 선택(SingleSelect)과 다중 선택(MultiSelect)이 같이 쓴다.
// 목록의 항목은 쓰는 쪽이 넣는다(slot). 검색어(term)로 필터링하는 것도 쓰는 쪽이 한다(utils/options)
import { computed, ref, nextTick, watch } from "vue";
import { useAnchoredPanel } from "../composables/anchored-panel.ts";
import { useOverflowing } from "../composables/overflowing.ts";
import { rem } from "../utils/rem.ts";
import SearchInput from "./SearchInput.vue";
import { SEARCH_FIELD } from "../utils/field.ts";
import { text } from "../text/index.ts";

const props = defineProps<{
  /** 닫혀 있을 때 버튼에 보일 글 */
  summary: string;
  /** 있으면 닫혀 있을 때 글 앞에 그 색 점(선택한 선택지의 color) */
  summaryColor?: string;
  /** 선택한 것이 없다(흐리게 보인다) */
  muted: boolean;
  /** 선택지의 수(검색창 안내) */
  count: number;
  /** 검색창을 표시하는지 */
  searchable: boolean;
  /** 필터링된 것이 없다 */
  empty: boolean;
  /** 고칠 수 없다(누르는 버튼을 막는다) */
  disabled?: boolean;
  /** 목록이 보일 항목 수(넘으면 스크롤된다). 기본 6.5. 그룹 이름이 있는 짧은 메뉴(필터)는 다 보이게 늘린다 */
  rows?: number;
  /** 작은 버튼(높이 32px, 아이콘 버튼이 늘어선 도구 줄) */
  small?: boolean;
  /** 버튼 모양을 넣을 때(trigger) 그 버튼의 클래스, 이름(화면 읽기, 툴팁) */
  triggerClass?: string;
  label?: string;
  /** 패널 폭(px). 없으면 버튼 폭. 버튼이 작을 때(아이콘 버튼) 준다 */
  panelWidth?: number;
  /** 패널의 최소 폭(px). 옆에 다른 조작이 있어 버튼이 이보다 좁아지면 패널만 넓게 연다 */
  panelMinWidth?: number;
}>();
const open = defineModel<boolean>("open", { default: false });
const term = defineModel<string>("term", { default: "" });

const boxBase = "w-full flex items-center justify-between gap-2 bg-surface-container-highest border border-transparent rounded-(--r-inner) text-on-surface font-[inherit] text-left cursor-pointer outline-none transition-[border-color] effects-fast focus-visible:border-primary disabled:opacity-38 disabled:cursor-not-allowed";
const boxCls = computed(() => `${boxBase} ${props.small ? "h-8 pl-3 pr-2 text-xs" : "h-10 pl-4 pr-3 text-sm"}`);
// M3E 세로 메뉴(Compose SegmentedMenuTokens, StandardMenuTokens)의 레이어. 항목 사이 틈은 그룹 사이에만 두고 스크롤되는 메뉴에는 두지 않는다
const panelCls = "pane-menu bg-surface-container-low! flex flex-col overflow-hidden rounded-lg";
const searchCls = `${SEARCH_FIELD} w-full`;

const root = ref<HTMLElement | null>(null);
const anchor = ref<HTMLElement | null>(null);
const panel = ref<HTMLElement | null>(null);
const box = ref<InstanceType<typeof SearchInput> | null>(null);

// 항목 높이는 M3E 세로 메뉴(44px)에서 한 단계 촘촘하게(density -1, 40px = 2.5rem). 목록은 6.5개까지 보인다(마지막 항목이 반쯤 걸려 스크롤된다는 것이 보인다).
// 패널은 검색창 높이까지 더해 잡고, 화면 남는 공간이 모자라면 목록이 줄어든다. 항목 높이가 rem이라 높이도 rem으로 계산한다
const ROW_REM = 2.5;
const LIST_MAX_REM = 0.25 + ROW_REM * (props.rows ?? 6.5);
const PANEL_MAX = rem(LIST_MAX_REM + 3) + 1; // 검색창 높이: 위아래 여백 0.25rem, 입력란 2.5rem, 아래 선 1px

const listEl = ref<HTMLElement | null>(null);
const overflowing = useOverflowing(listEl);

const { style } = useAnchoredPanel({ root, anchor, panel, open, maxHeight: PANEL_MAX, width: props.panelWidth, minWidth: props.panelMinWidth });

// 바깥 누름과 Esc, 기기의 뒤로 가기는 패널 위치를 잡는 쪽이 같이 본다(검색어가 있으면 Esc는 SearchInput이 먼저 비운다)
watch(open, (now) => {
  if (now && props.searchable) void nextTick(() => box.value?.focus({ preventScroll: true }));
  if (!now) term.value = "";
});
</script>
