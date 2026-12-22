<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 탭 페이지(운영자 패널, 설정)의 검색 팝업. 레이어는 반투명에 뒤를 블러 처리한다(레이어 크기만큼만 블러 처리해 가볍다). 화면 위쪽에 붙어 결과가 늘고 줄어도 검색칸이 움직이지 않는다.
       열면 검색칸에 바로 입력한다. 결과는 위아래 화살표로 고르고 Enter로 연다(검색칸에 포커스를 둔 채 고른 줄을 aria-activedescendant로 알린다) -->
  <BaseDialog ref="dialog" :open="open" width="lg" padding="none" place="top" :aria-label="title" :style="{ maxHeight: `min(76dvh, ${room}px)` }" class="dialog-glass flex flex-col rounded-[2.25rem]! bg-surface-container/50! backdrop-blur-xs backdrop-saturate-115 backdrop-contrast-90" @close="close">
    <!-- 알약 검색칸: 반투명 레이어 위에 따로 그린다. 레이어 모서리 36 = 알약(48의 절반 24) + 간격 12라 같은 중심이다(36은 단계표 밖이다) -->
    <SearchInput ref="input" v-model="term" :placeholder="T.label" :aria-label="title" role="combobox" aria-autocomplete="list" :aria-expanded="results.length > 0" :aria-controls="LIST_ID" :aria-activedescendant="results.length ? optionId(active) : undefined" :input-class="[SEARCH_FIELD, 'w-full h-12! pl-12! rounded-[1.5rem]! bg-surface-container-highest/40! backdrop-contrast-80 text-body']" class="m-3 shrink-0" @keydown="onKey">
      <template #leading><Icon name="search" :size="24" class="absolute left-3.5 top-1/2 -translate-y-1/2 text-on-surface-variant pointer-events-none" /></template>
    </SearchInput>
    <!-- 결과 줄: 모서리 24는 레이어의 아래 모서리(36)와 간격 12의 같은 중심이다 -->
    <ul v-if="results.length" :id="LIST_ID" ref="listEl" role="listbox" :aria-label="T.results" class="min-h-0 overflow-y-auto overscroll-contain px-3 pb-3 flex flex-col">
      <li v-for="(entry, i) in results" :id="optionId(i)" :key="entry.id" role="option" :aria-selected="i === active" class="state-layer shrink-0 flex items-center gap-4 min-h-14 px-4 py-2 rounded-[1.5rem] cursor-pointer" :class="i === active && 'bg-on-surface/8'" @click="pick(entry)" @pointermove="active = i">
        <Icon :name="entry.icon" :size="24" class="shrink-0 text-on-surface-variant" />
        <span class="min-w-0 flex-1">
          <span class="block truncate text-body font-medium text-on-surface">{{ entry.label }}</span>
          <span v-if="entry.where.length" class="block truncate text-label text-on-surface-variant">{{ entry.where.join(" › ") }}</span>
        </span>
      </li>
    </ul>
    <p v-else-if="term.trim()" class="px-6 pt-5 pb-8 text-center text-body text-on-surface-variant">{{ T.empty }}</p>
  </BaseDialog>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import BaseDialog from "./BaseDialog.vue";
import SearchInput from "./SearchInput.vue";
import Icon from "./BaseIcon.vue";
import { SEARCH_FIELD } from "../utils/field.ts";
import { composing } from "../utils/dom.ts";
import { searchAmong, type SearchEntry } from "../composables/panel-search.ts";
import { text } from "../text/index.ts";
const T = text.shell.panelSearch;

/** title: 팝업의 이름(읽어 준다), entries: 찾을 항목(composables/admin-search, settings-search). pick: 고른 항목(팝업은 닫힌다) */
const props = defineProps<{ title: string; entries: readonly SearchEntry[] }>();
const emit = defineEmits<{ pick: [entry: SearchEntry] }>();
const open = defineModel<boolean>({ required: true });

const LIST_ID = "panel-search-results";
const optionId = (i: number) => `${LIST_ID}-${i}`;
const term = ref("");
const input = ref<InstanceType<typeof SearchInput> | null>(null);
const listEl = ref<HTMLElement | null>(null);
const dialog = ref<InstanceType<typeof BaseDialog> | null>(null);

// 레이어의 최대 높이: 레이어 위 끝부터 보이는 화면의 바닥까지(휴대폰 키보드가 올라오면 그 위까지, QueueAddBox와 같다).
// 레이어는 열릴 때 커지며 나타나 처음 잰 위치가 어긋나므로 다 나타난 뒤 한 번 더 잰다
const room = ref(10_000);
function measure() {
  const panel = dialog.value?.panel;
  if (!panel) return;
  const view = window.visualViewport;
  const bottom = view ? view.offsetTop + view.height : window.innerHeight;
  room.value = Math.max(160, Math.floor(bottom - panel.getBoundingClientRect().top - 16));
}
let settle: ReturnType<typeof setTimeout> | undefined;
function watchViewport(on: boolean) {
  const view = window.visualViewport;
  for (const type of ["resize", "scroll"] as const) (on ? view?.addEventListener : view?.removeEventListener)?.call(view, type, measure);
}
onBeforeUnmount(() => {
  watchViewport(false);
  clearTimeout(settle);
});
const results = computed(() => searchAmong(props.entries, term.value));
// 고른 줄(키보드, 마우스). 검색어가 바뀌면 첫 줄부터
const active = ref(0);
watch(results, () => (active.value = 0));

// 열 때마다 빈 검색칸에서 시작한다
watch(open, async (now) => {
  watchViewport(now);
  clearTimeout(settle);
  if (!now) return;
  term.value = "";
  await nextTick();
  input.value?.focus();
  measure();
  settle = setTimeout(measure, 400);
});

function close() {
  open.value = false;
}

function pick(entry: SearchEntry) {
  open.value = false;
  emit("pick", entry);
}

// 고른 줄을 목록 안에서 보이게 한다
function moveTo(i: number) {
  active.value = i;
  void nextTick(() => listEl.value?.querySelector(`#${optionId(i)}`)?.scrollIntoView({ block: "nearest" }));
}

// 한글을 조합하는 동안의 Enter, 화살표는 입력기가 처리하므로 건너뛴다
function onKey(event: KeyboardEvent) {
  if (composing(event) || !results.value.length) return;
  const last = results.value.length - 1;
  if (event.key === "ArrowDown") moveTo(active.value >= last ? 0 : active.value + 1);
  else if (event.key === "ArrowUp") moveTo(active.value <= 0 ? last : active.value - 1);
  else if (event.key === "Enter") {
    const entry = results.value[active.value];
    if (entry) pick(entry);
  } else return;
  event.preventDefault();
}
</script>
