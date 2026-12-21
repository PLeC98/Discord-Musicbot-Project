<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 서버 배치 항목(서버, 폴더)의 메뉴. 목록마다 하나를 두고 대상 항목을 바꿔 연다. 끌기와 같은 조작을 메뉴에서 고른다(키보드, 끌기가 어려운 사람) -->
  <MenuPanel v-model:open="shown" :items="items" :anchor="anchor" :title="title" :focus-first="at?.keyboard ?? false" />
  <GuildFolderDialog v-model:open="dialogOpen" :folder="editing" :fallback="editingFallback" @save="onSave" />
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import MenuPanel, { type MenuItem } from "./MenuPanel.vue";
import GuildFolderDialog from "./GuildFolderDialog.vue";
import { folderNameOf, useGuildLayoutOps, type Outcome } from "../composables/guild-layout-ops.ts";
import { folderColor } from "../utils/folder-color.ts";
import type { MenuAt } from "../composables/guild-drag.ts";
import type { FolderColor, LayoutFolder } from "../../../src/rules/guild-layout.ts";
import { useGuildsStore } from "../stores/guilds.ts";
import { isFolder } from "../../../src/rules/guild-layout.ts";
import { text } from "../text/index.ts";

const props = defineProps<{ at: MenuAt | null }>();
/** close: 메뉴를 닫는다, done: 조작했다(포커스와 읽어 줄 문장) */
const emit = defineEmits<{ close: []; done: [outcome: Outcome] }>();
const T = computed(() => text.servers.layout);
const ops = useGuildLayoutOps();
const store = useGuildsStore();

const shown = computed({ get: () => props.at !== null, set: (now) => !now && emit("close") });
const anchor = computed(() => (props.at ? { el: props.at.el, point: props.at.point, icon: props.at.icon, place: "beside" as const } : null));
const state = computed(() => (props.at ? ops.menuState(props.at.key) : null));
const title = computed(() => state.value?.name ?? "");

const done = (run: () => Outcome) => () => emit("done", run());

const items = computed<MenuItem[]>(() => {
  const at = props.at;
  const now = state.value;
  if (!at || !now) return [];
  const key = at.key;
  // 끌기를 대신하는 옮기기(한 자리씩, 폴더에 넣고 빼기). 끌 수 있으면 쓸 일이 드물어 하위 메뉴로 접는다. 폴더 안이면 맨 위로, 맨 아래로가 폴더 맨 앞, 폴더 맨 뒤다
  const inFolder = Boolean(now.parent);
  const folderItems: MenuItem[] = [...(now.parent ? [{ key: "out", label: T.value.takeOut, icon: "logout" as const, select: done(() => ops.takeOut(key)) }] : []), ...now.folders.map((one, i) => ({ key: `to-${one.folder}`, label: now.folderName(one), icon: "folder" as const, tint: folderColor(one.color), divider: i === 0 && inFolder, select: done(() => ops.toFolder(key, one.folder)) }))];
  const moveItems: MenuItem[] = [
    ...(folderItems.length ? [{ key: "folders", label: T.value.folders, icon: "folder" as const, items: folderItems }] : []),
    { key: "top", label: inFolder ? T.value.folderFirst : T.value.top, icon: "vertical_align_top", divider: folderItems.length > 0, disabled: !now.steps.up, select: done(() => ops.step(key, "top")) },
    { key: "up", label: T.value.up, icon: "arrow_upward", disabled: !now.steps.up, select: done(() => ops.step(key, "up")) },
    { key: "down", label: T.value.down, icon: "arrow_downward", disabled: !now.steps.down, select: done(() => ops.step(key, "down")) },
    { key: "bottom", label: inFolder ? T.value.folderLast : T.value.bottom, icon: "vertical_align_bottom", disabled: !now.steps.down, select: done(() => ops.step(key, "bottom")) },
  ];
  const moves: MenuItem = { key: "move", label: T.value.move, icon: "drag_indicator", disabled: !now.steps.up && !now.steps.down && folderItems.length === 0, items: moveItems };
  if (now.folder) {
    const id = now.folder.folder;
    return [{ key: "edit", label: T.value.editFolder, icon: "settings", select: () => openDialog(id) }, moves, { key: "dissolve", label: T.value.dissolve, icon: "folder_off", danger: true, select: done(() => ops.dissolve(id)) }];
  }
  // 맨 위에 옮기기만 남으면 접지 않고 펼친다
  if (!now.canWrap) return moveItems;
  const wrap: MenuItem = {
    key: "new",
    label: T.value.newFolder,
    icon: "create_new_folder",
    select: () => {
      const outcome = ops.wrap(key);
      emit("done", outcome);
      if (outcome.made) openDialog(outcome.made);
    },
  };
  return [moves, wrap];
});

// 폴더 설정 창. 메뉴를 닫은 뒤에도 남는다
const dialogOpen = ref(false);
const editingId = ref<string | null>(null);
const editing = computed(() => (store.layout ?? []).find((one): one is LayoutFolder => isFolder(one) && one.folder === editingId.value) ?? null);
const editingFallback = computed(() => (editing.value ? folderNameOf({ name: "", guilds: editing.value.guilds }, new Map(store.guilds.map((row) => [row.id, row.name]))) : ""));

function openDialog(id: string) {
  editingId.value = id;
  dialogOpen.value = true;
}

function onSave(change: { name: string; color: FolderColor | null }) {
  if (!editingId.value) return;
  emit("done", ops.edit(editingId.value, change));
}
</script>
