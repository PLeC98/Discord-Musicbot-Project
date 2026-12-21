<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 서버 목록의 폴더 카드를 누르면 뜨는 폴더 팝업: 머리(폴더 색 기호, 이름, 서버 수, 폴더 메뉴, 닫기)와 안의 서버 카드.
       끌기는 서버 목록이 맡는다(안에서 끌면 폴더 안 순서를 바꾸고, 밖으로 끌고 나가면 팝업이 닫히고 목록에 놓는다). 폴더가 없어지면(해제하거나 마지막 서버를 빼면) 닫힌다 -->
  <BaseDialog ref="dialog" :open="entry !== null" width="4xl" scroll padding="none" :aria-label="label" :from="from" :frame="frame" @close="emit('close')">
    <template v-if="shown">
      <header class="flex items-center gap-2 pl-6 pr-3 pt-4 pb-2">
        <Icon name="folder" :size="24" fill class="shrink-0" :style="{ color: tint }" />
        <h2 class="min-w-0 truncate text-lg font-semibold">{{ name }}</h2>
        <span class="shrink-0 text-sm text-on-surface-variant nums">{{ T.count(shown.rows.length) }}</span>
        <span class="flex-1"></span>
        <button ref="moreEl" type="button" :class="[ICON_BTN, 'size-10 shrink-0']" aria-haspopup="menu" :aria-label="text.editor.more" v-tooltip="text.editor.more" @click="openFolderMenu" @keydown.enter.space="byKeyboard = true"><Icon name="more_vert" :size="22" /></button>
        <button type="button" :class="[ICON_BTN, 'size-10 shrink-0']" :aria-label="text.common.close" @click="emit('close')"><Icon name="close" :size="22" /></button>
      </header>
      <div ref="gridEl" class="relative grid gap-(--gap-in) grid-cols-[repeat(auto-fill,minmax(min(19rem,100%),1fr))] px-4 pb-4">
        <TransitionGroup name="guild-card">
          <RouterLink v-for="g in shown.rows" :key="g.id" :to="`/servers/${g.id}`" :aria-label="g.name" draggable="false" data-tip-mouse :data-drag-key="g.id" data-drag-kind="guild" :data-drag-parent="shown.folder.folder" data-drag-open="0" data-drag-axis="x" :class="[DRAG_ITEM, CARD, dragging === g.id && 'opacity-40', combining(g.id) && COMBINE_RING]">
            <GuildCardBody :guild="g" />
          </RouterLink>
        </TransitionGroup>
        <span v-if="marker" class="absolute rounded-full bg-primary pointer-events-none" :style="marker"></span>
      </div>
      <span class="sr-only" aria-live="polite">{{ said }}</span>
    </template>
  </BaseDialog>
  <GuildItemMenu :at="menuAt" @close="menuAt = null" @done="onDone" />
</template>

<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from "vue";
import { useEventListener } from "@vueuse/core";
import { RouterLink } from "vue-router";
import BaseDialog from "./BaseDialog.vue";
import Icon from "./BaseIcon.vue";
import GuildCardBody from "./GuildCardBody.vue";
import GuildItemMenu from "./GuildItemMenu.vue";
import { useGuildsStore } from "../stores/guilds.ts";
import type { MenuAt } from "../composables/guild-drag.ts";
import { folderNameOf, type Outcome } from "../composables/guild-layout-ops.ts";
import { useDropMarker } from "../composables/drop-marker.ts";
import type { DropHit } from "../utils/guild-drop.ts";
import { folderColor } from "../utils/folder-color.ts";
import { CARD, COMBINE_RING, DRAG_ITEM } from "../utils/guild-card.ts";
import { ICON_BTN } from "../utils/icon-button.ts";
import { text } from "../text/index.ts";

/**
 * folder: 펼친 폴더 ID(null 이면 닫혀 있다), from: 팝업이 커져 나오고 줄어들어 돌아갈 폴더 카드(BaseDialog),
 * dragging: 끄는 항목의 키, hit: 이 팝업 격자에서의 지금 판정(서버 목록의 끌기가 넘겨준다)
 */
const props = defineProps<{ folder: string | null; from: () => HTMLElement | null; dragging: string | null; hit: DropHit | null }>();
/** close: 닫는다(바깥, Esc, 닫기 버튼, 폴더가 없어짐) */
const emit = defineEmits<{ close: [] }>();
const T = text.servers;

const store = useGuildsStore();
const entry = computed(() => {
  const found = props.folder ? store.arranged.find((one) => one.kind === "folder" && one.folder.folder === props.folder) : undefined;
  return found?.kind === "folder" ? found : null;
});
// 닫히는 동안에도 마지막 내용을 그린다(팝업이 폴더 카드로 줄어드는 동안 비지 않게)
const shown = shallowRef(entry.value);
watch(entry, (now) => {
  if (now) shown.value = now;
});
const names = computed(() => new Map(store.guilds.map((g) => [g.id, g.name])));
const name = computed(() => (shown.value ? folderNameOf(shown.value.folder, names.value) : ""));
const label = computed(() => (shown.value ? T.layout.folderLabel(name.value, shown.value.rows.length) : undefined));
const tint = computed(() => folderColor(shown.value?.folder.color ?? null));

// 팝업은 본문 칸 안쪽에 둔다. 사이드바가 늘 보이고 위아래에도 카드를 끌어낼 자리가 남는다
const ROOM_PX = 40; // 넓은 화면에서 본문 칸 끝에서 띄우는 거리(px)
const ROOM_PHONE = { side: 16, edge: 48 }; // 휴대폰에서 양옆, 위아래(px)
const frame = ref<Record<string, string>>();
function measureFrame() {
  const desk = document.getElementById("desk-back")?.getBoundingClientRect();
  if (!desk) return;
  const phone = desk.left < 1;
  const side = phone ? ROOM_PHONE.side : ROOM_PX;
  const edge = phone ? ROOM_PHONE.edge : ROOM_PX;
  frame.value = { padding: `${Math.round(desk.top + edge)}px ${Math.round(innerWidth - desk.right + side)}px ${Math.round(innerHeight - desk.bottom + edge)}px ${Math.round(desk.left + side)}px` };
}
watch(
  () => props.folder,
  (now) => now && measureFrame(),
  { immediate: true },
);
useEventListener(window, "resize", () => props.folder && measureFrame());

// 펼치려던 폴더가 없어지면 닫는다
watch(entry, (now) => {
  if (props.folder && !now) emit("close");
});

const dialog = ref<InstanceType<typeof BaseDialog> | null>(null);
const gridEl = ref<HTMLElement | null>(null);
const moreEl = ref<HTMLElement | null>(null);
const menuAt = ref<MenuAt | null>(null);
const byKeyboard = ref(false);
const said = ref("");

const { marker, combining } = useDropMarker(gridEl, () => props.hit);

function openFolderMenu() {
  if (!moreEl.value || !props.folder) return;
  menuAt.value = { key: props.folder, kind: "folder", el: moreEl.value, point: null, icon: null, keyboard: byKeyboard.value };
  byKeyboard.value = false;
}

// 같은 문장이 이어져도 다시 읽게 비운 뒤 넣는다
function announce(outcome: Outcome) {
  said.value = "";
  void nextTick(() => (said.value = outcome.said));
}

async function onDone(outcome: Outcome) {
  announce(outcome);
  await nextTick();
  gridEl.value?.querySelector<HTMLElement>(`[data-drag-key="${outcome.focus}"]`)?.focus();
}

// 열리면 대화상자 안의 첫 서버 카드로 포커스를 옮긴다
watch(
  () => entry.value !== null,
  async (open) => {
    if (!open) return;
    await nextTick();
    gridEl.value?.querySelector<HTMLElement>("[data-drag-key]")?.focus({ preventScroll: true });
  },
);

/** grid: 서버 카드 격자(끌기를 붙인다), panel: 팝업 레이어(손가락이 안에 있는지 잰다) */
defineExpose({ grid: gridEl, panel: computed(() => dialog.value?.panel ?? null) });
</script>
