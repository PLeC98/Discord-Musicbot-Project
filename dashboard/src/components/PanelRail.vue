<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 탭 페이지(운영자 패널, 설정)의 왼쪽 탭 레일. 태블릿, PC에서만 보인다(휴대폰은 PanelTabList). 맨 위는 검색, 그 아래 탭 묶음(구분선으로 나눈다).
       내용이 길어도 제자리에 붙어 있다. 선택 표시(알약)는 하나를 두고 선택한 탭으로 미끄러뜨린다.
       높이는 바탕화면 위아래 틈 사이 전부(재생 바 노치는 가운데에 떠 있어 레일과 겹치지 않는다).
       페이지 아래 여백에 든 재생 바 높이만큼은 음수 여백으로 돌려줘 레일 때문에 페이지가 스크롤되지 않게 한다.
       탭이 많아 넘치면 레일 안에서 스크롤되고 가장자리가 페이드로 사라진다 -->
  <nav class="pane hidden md:flex sticky top-(--gap-out) shrink-0 w-(--rail) flex-col overflow-hidden rounded-(--r-window) h-[calc(var(--desk-h)-var(--gap-out)*2)] -mb-(--player)" :aria-label="label">
    <div ref="railEl" class="relative min-h-0 flex flex-col items-stretch gap-1 py-3 overflow-y-auto overscroll-contain scrollbar-none" :style="railFade">
      <span aria-hidden="true" class="absolute top-0 left-1/2 w-14 h-8 rounded-2xl bg-secondary-container" :class="railReady && 'transition-transform spring'" :style="{ transform: `translate(-50%, ${pillY}px)` }"></span>
      <button type="button" class="group relative shrink-0 flex flex-col items-center gap-1 py-1 cursor-pointer" aria-haspopup="dialog" @click="emit('search')">
        <span class="w-14 h-8 rounded-2xl flex items-center justify-center text-on-surface-variant transition-colors effects group-hover:bg-on-surface/8"><Icon name="search" :size="24" /></span>
        <span class="px-1 text-2xs leading-4 text-center font-medium text-on-surface-variant">{{ text.shell.panelSearch.label }}</span>
      </button>
      <template v-for="(group, gi) in groups" :key="gi">
        <span aria-hidden="true" class="shrink-0 h-px mx-5 my-1 bg-outline-variant"></span>
        <button v-for="t in group" :key="t.id" :ref="(el) => railItem(t.id, el)" type="button" class="group relative shrink-0 flex flex-col items-center gap-1 py-1 cursor-pointer" :aria-current="current === t.id ? 'page' : undefined" @click="emit('select', t.id)">
          <span data-ind class="relative w-14 h-8 rounded-2xl flex items-center justify-center transition-colors effects" :class="current === t.id ? 'text-on-secondary-container' : 'text-on-surface-variant group-hover:bg-on-surface/8'">
            <Icon :name="t.icon" :size="24" :fill="current === t.id" />
            <span v-if="dot?.(t.id)" class="absolute top-1 right-3 size-1.5 rounded-full bg-warning" v-tooltip="dot(t.id)"></span>
          </span>
          <span class="px-1 text-2xs leading-4 text-center" :class="current === t.id ? 'font-semibold text-on-surface' : 'font-medium text-on-surface-variant'">{{ t.label }}</span>
        </button>
      </template>
    </div>
  </nav>
</template>

<script setup lang="ts">
import { nextTick, ref, watch } from "vue";
import Icon from "./BaseIcon.vue";
import { useScrollFade } from "../composables/scroll-fade.ts";
import { scrollMotion } from "../utils/motion.ts";
import type { PanelTab } from "../utils/panel-tabs.ts";
import { text } from "../text/index.ts";

/** groups: 탭 묶음(순서대로), current: 선택한 탭, label: 레일의 이름(읽어 준다), dot: 탭 아이콘에 점을 찍을 까닭(툴팁, 없으면 null) */
const props = defineProps<{ groups: readonly (readonly PanelTab[])[]; current: string | null; label: string; dot?: (id: string) => string | null }>();
const emit = defineEmits<{ select: [id: string]; search: [] }>();

// 선택 표시. 선택한 탭 아이콘 위치(data-ind)의 높이로 옮긴다. 처음 위치를 잡기 전에는 미끄러지지 않게 railReady로 막는다
const railEl = ref<HTMLElement | null>(null);
const railItems = new Map<string, HTMLElement>();
const pillY = ref(0);
const railReady = ref(false);
function railItem(id: string, el: unknown) {
  if (el instanceof HTMLElement) railItems.set(id, el);
  else railItems.delete(id);
}
function placePill() {
  const item = props.current ? railItems.get(props.current) : undefined;
  const ind = item?.querySelector<HTMLElement>("[data-ind]");
  if (!item || !ind) return;
  pillY.value = item.offsetTop + ind.offsetTop;
  if (!railReady.value) requestAnimationFrame(() => (railReady.value = true));
  // 레일이 스크롤되어 선택한 탭이 가려져 있으면 보이게 한다(바탕화면은 건드리지 않게 레일만 스크롤한다)
  const rail = railEl.value;
  if (rail) {
    const top = item.offsetTop - 12;
    const bottom = item.offsetTop + item.offsetHeight + 12;
    if (top < rail.scrollTop) rail.scrollTo({ top, behavior: scrollMotion() });
    else if (bottom > rail.scrollTop + rail.clientHeight) rail.scrollTo({ top: bottom - rail.clientHeight, behavior: scrollMotion() });
  }
}
// 레일은 스크롤바가 없어 페이드가 더 스크롤된다는 유일한 표시다. 탭 하나(64px)만큼 넓게
const railFade = useScrollFade(railEl, () => true, 64);
watch([() => props.current, () => props.groups, railEl], () => void nextTick(placePill), { flush: "post" });
</script>
