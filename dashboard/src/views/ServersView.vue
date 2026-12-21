<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 모든 서버. 서버마다 같은 크기의 카드: 아이콘, 이름, 상태, 그 아래 지금 곡 한 줄. 사용자가 정한 차례(사이드바와 같은 배치)이고 내가 듣는 서버는 칩으로 구분한다.
       폴더는 서버 카드와 같은 크기의 폴더 카드로 섞여 있고, 누르면 안의 서버 카드가 팝업으로 펼쳐진다 -->
  <div class="min-h-full px-(--gap-out) pt-2 md:pt-0 pb-[calc(var(--gap-out)+var(--player))]">
    <!-- 바탕화면의 둥근 모서리에 맞춰 글을 조금 안쪽으로 민다 -->
    <header class="flex items-center justify-between gap-4 h-12 md:h-(--strip) mb-1 md:mb-0 px-[calc((var(--r-desk)-var(--gap-out))/2)]">
      <div class="flex items-baseline gap-3 min-w-0">
        <h1 class="text-xl md:text-lg font-semibold">{{ T.title }}</h1>
        <span v-if="ready" class="text-sm text-on-surface-variant nums">{{ T.count(guilds.length) }}</span>
      </div>
      <span class="hidden @2xl/desk:block text-sm text-on-surface-variant truncate">{{ greeting }}</span>
    </header>

    <!-- 서버 멤버 인텐트가 꺼져 서버 화면을 쓸 수 없다. 사용자에게는 할 수 있는 것, 운영자에게는 고칠 방법과 운영자 패널 -->
    <div v-if="!user.tracksMembers" class="rounded-(--r-window) bg-surface-container flex flex-col items-center text-center gap-3 px-6 py-16">
      <span class="size-20 rounded-[30%] bg-secondary-container text-on-secondary-container flex items-center justify-center"><Icon name="person_off" :size="40" /></span>
      <p class="text-xl font-round font-semibold">{{ T.membersOff.title }}</p>
      <p v-if="!user.isRealOwner" class="text-sm text-on-surface-variant max-w-md">{{ T.membersOff.body }}</p>
      <template v-else>
        <p class="text-sm text-on-surface-variant max-w-md">{{ T.membersOff.owner }}</p>
        <router-link to="/admin" class="tap state-layer h-10 px-5 rounded-full bg-primary text-on-primary text-sm font-semibold no-underline inline-flex items-center gap-1.5"><Icon name="admin_panel_settings" :size="18" />{{ T.membersOff.action }}</router-link>
      </template>
    </div>
    <template v-else>
      <!-- 디스코드에서 목록을 받지 못했다. 다시 로그인하면 해결되는 경우와 디스코드 쪽 문제(요청 한도, 장애)를 가른다 -->
      <div v-if="ready && store.unavailable" class="mb-(--gap-in) rounded-(--r-window) bg-surface-container flex flex-wrap items-center gap-3 px-4 py-3">
        <Icon :name="relogin ? 'login' : 'error'" :size="20" class="text-on-surface-variant shrink-0" />
        <div class="flex-1 min-w-48">
          <p class="text-sm text-on-surface-variant">{{ relogin ? T.relogin.body : T.unavailable.body }}</p>
          <p class="text-label text-on-surface-variant/70">{{ T.upstream(store.unavailable.status) }}</p>
        </div>
        <button v-if="relogin" type="button" class="tap state-layer h-9 px-4 rounded-full bg-primary text-on-primary text-sm font-semibold cursor-pointer" @click="openLoginWindow">{{ T.relogin.action }}</button>
      </div>

      <!-- 새 리캡 배너. 목록을 받은 뒤에 이름과 아이콘을 찾는다 -->
      <RecapBanner v-if="ready && guilds.length" :guilds="guilds" />

      <div v-if="loading || !listDone" class="grid gap-(--gap-in) grid-cols-[repeat(auto-fill,minmax(min(19rem,100%),1fr))]" role="progressbar" :aria-label="text.common.loading">
        <template v-if="listShown">
          <div v-for="n in 3" :key="n" class="flex flex-col gap-3 rounded-(--r-window) bg-surface-container p-4">
            <div class="flex items-center gap-3">
              <span class="bone size-13 shrink-0 rounded-full" :style="{ '--i': n }"></span>
              <span class="flex-1 flex flex-col gap-1.5"><span class="bone h-4 w-2/5 rounded-full" :style="{ '--i': n + 0.5 }"></span><span class="bone h-3 w-1/4 rounded-full" :style="{ '--i': n + 1 }"></span></span>
            </div>
            <span class="bone h-14 rounded-(--r-inner)" :style="{ '--i': n + 1.5 }"></span>
          </div>
        </template>
      </div>

      <!-- 목록 요청이 실패했다(받은 것도 없다). 빈 목록과 다르다 -->
      <div v-else-if="store.failed && guilds.length === 0" class="rounded-(--r-window) bg-surface-container flex flex-col items-center text-center gap-3 px-6 py-16">
        <span class="size-20 rounded-[30%] bg-error-container text-on-error-container flex items-center justify-center"><Icon name="error" :size="40" /></span>
        <p class="text-xl font-round font-semibold">{{ T.loadFailed.title }}</p>
        <p class="text-sm text-on-surface-variant max-w-sm">{{ T.loadFailed.body }}</p>
        <button type="button" class="tap state-layer h-10 px-5 rounded-full bg-primary text-on-primary text-sm font-semibold cursor-pointer" @click="void store.refresh()">{{ T.loadFailed.retry }}</button>
      </div>

      <div v-else-if="guilds.length === 0" class="rounded-(--r-window) bg-surface-container flex flex-col items-center text-center gap-3 px-6 py-16">
        <span class="size-20 rounded-[30%] bg-secondary-container text-on-secondary-container flex items-center justify-center"><Icon name="music_off" :size="40" /></span>
        <p class="text-xl font-round font-semibold">{{ T.empty.title }}</p>
        <p class="text-sm text-on-surface-variant max-w-sm">{{ T.empty.body }}</p>
        <router-link v-if="user.canInvite" to="/invite" class="tap state-layer h-10 px-5 rounded-full bg-primary text-on-primary text-sm font-semibold no-underline inline-flex items-center gap-1.5"><Icon name="add" :size="18" :weight="600" />{{ text.invite.goInvite }}</router-link>
      </div>

      <!-- 서버 카드와 폴더 카드를 배치 차례로 한 격자에 둔다. 끄는 동안은 카드를 제자리에 두고 끼워 넣을 틈에 선, 겹칠 카드에 테두리를 그린다.
           서버를 서버에 겹치면 새 폴더가 생기고, 폴더 카드에 겹쳐 놓으면 그 폴더 맨 뒤에 들어간다. 겹친 채 기다리면 폴더 팝업이 열려 그 안에 놓을 수 있다.
           놓으면 카드가 새 자리로 미끄러진다 -->
      <div v-else ref="gridEl" class="relative grid gap-(--gap-in) grid-cols-[repeat(auto-fill,minmax(min(19rem,100%),1fr))]">
        <TransitionGroup name="guild-card">
          <component
            :is="cell.kind === 'folder' ? 'button' : RouterLink"
            v-for="cell in cells"
            :key="cell.key"
            v-bind="cell.kind === 'folder' ? { type: 'button', 'aria-haspopup': 'dialog', style: { background: `color-mix(in srgb, ${folderColor(cell.folder!.color)} 22%, var(--md-surface-container))` } } : { to: `/servers/${cell.key}` }"
            :aria-label="cell.label"
            draggable="false"
            data-tip-mouse
            :data-drag-key="cell.key"
            :data-drag-kind="cell.kind"
            data-drag-parent=""
            data-drag-open="0"
            data-drag-axis="x"
            :class="[DRAG_ITEM, CARD, drag.state.dragging?.key === cell.key && 'opacity-40', combining(cell.key) && COMBINE_RING]"
            @click="cell.kind === 'folder' && openPopup(cell.key)"
          >
            <GuildFolderCardBody v-if="cell.kind === 'folder'" :folder="cell.folder!" :rows="cell.rows" :name="cell.name" />
            <GuildCardBody v-else :guild="cell.guild!" />
          </component>
        </TransitionGroup>
        <span v-if="marker" class="absolute rounded-full bg-primary pointer-events-none" :style="marker"></span>
      </div>
      <GuildFolderPopup ref="popup" :folder="openFolder" :from="folderCard" :dragging="drag.state.dragging?.key ?? null" :hit="zone === 'popup' ? drag.state.hit : null" @close="closeFolder" />
      <GuildItemMenu :at="menuAt" @close="menuAt = null" @done="onDone" />
      <span class="sr-only" aria-live="polite">{{ said }}</span>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { RouterLink } from "vue-router";
import { useDelayedBusy } from "../composables/delayed-busy.ts";
import { useGuildsStore } from "../stores/guilds.ts";
import { useUserStore } from "../stores/user.ts";
import Icon from "../components/BaseIcon.vue";
import GuildCardBody from "../components/GuildCardBody.vue";
import GuildFolderCardBody from "../components/GuildFolderCardBody.vue";
import GuildFolderPopup from "../components/GuildFolderPopup.vue";
import RecapBanner from "../components/RecapBanner.vue";
import { recapBannerSettled } from "../composables/recap-announce.ts";
import { text } from "../text/index.ts";
import { openLoginWindow } from "../composables/session.ts";
import GuildItemMenu from "../components/GuildItemMenu.vue";
import { measureBoxes, useGuildDrag, type Dragged, type MenuAt } from "../composables/guild-drag.ts";
import { MORPH_MS } from "../utils/container-transform.ts";
import { folderNameOf, useGuildLayoutOps, type Outcome } from "../composables/guild-layout-ops.ts";
import { useDropMarker } from "../composables/drop-marker.ts";
import { scrollerOf } from "../composables/drag-scroll.ts";
import { dropHit, type DropHit } from "../utils/guild-drop.ts";
import { folderColor } from "../utils/folder-color.ts";
import { CARD, COMBINE_RING, DRAG_ITEM } from "../utils/guild-card.ts";
import type { GuildRow } from "../../../src/dashboard/contract/guilds.ts";
import type { LayoutFolder } from "../../../src/rules/guild-layout.ts";
const T = text.servers;

// 목록은 막대와 함께 쓰는 guilds 스토어에서 받는다
const store = useGuildsStore();
const user = useUserStore();
const guilds = computed(() => store.guilds);
/** 목록이 새 리캡 배너의 답을 기다리는 상한(ms). 답이 목록보다 늦으면 목록을 밀어내 같이 띄운다 */
const BANNER_WAIT_MS = 1500;
const bannerSettled = recapBannerSettled(BANNER_WAIT_MS);
const loading = computed(() => store.loading || !bannerSettled.value);
const { shown: listShown, done: listDone } = useDelayedBusy(loading);
// 다 읽고 뼈대의 최소 표시 시간도 지났다(목록과 그 위 배너, 안내를 함께 띄운다)
const ready = computed(() => !loading.value && listDone.value);
// 다시 로그인하면 해결되는 경우(토큰이 없거나 거절됨)
const relogin = computed(() => store.unavailable?.reason === "no-token" || store.unavailable?.reason === "rejected");

// 격자의 칸: 서버 카드 또는 폴더 카드(rows: 폴더 안에서 보이는 서버)
type Cell = { key: string; kind: "guild" | "folder"; label: string; name: string; guild?: GuildRow; folder?: LayoutFolder; rows: GuildRow[] };
const names = computed(() => new Map(store.guilds.map((g) => [g.id, g.name])));
const cells = computed<Cell[]>(() =>
  store.arranged.map((entry): Cell => {
    if (entry.kind === "guild") return { key: entry.row.id, kind: "guild", label: entry.row.name, name: entry.row.name, guild: entry.row, rows: [] };
    const name = folderNameOf(entry.folder, names.value);
    return { key: entry.folder.folder, kind: "folder", label: T.layout.folderLabel(name, entry.rows.length), name, folder: entry.folder, rows: entry.rows };
  }),
);

// 펼친 폴더(팝업). 닫으면 그 폴더 카드로 포커스를 돌려준다
const openFolder = ref<string | null>(null);
// 팝업이 닫히며 줄어들어 돌아갈 카드는 openFolder 를 비운 뒤에 찾으므로 마지막에 연 폴더를 따로 둔다
let lastFolder: string | null = null;
function openPopup(key: string) {
  openFolder.value = lastFolder = key;
  entered = true;
  readyAt = 0;
}
const folderCard = () => (lastFolder ? (gridEl.value?.querySelector<HTMLElement>(`[data-drag-key="${lastFolder}"]`) ?? null) : null);
function closeFolder() {
  const key = openFolder.value;
  openFolder.value = null;
  if (key) void nextTick(() => gridEl.value?.querySelector<HTMLElement>(`[data-drag-key="${key}"]`)?.focus({ preventScroll: true }));
}

// 서버 배치: 메뉴, 끌기
const ops = useGuildLayoutOps();
const gridEl = ref<HTMLElement | null>(null);
const menuAt = ref<MenuAt | null>(null);
const said = ref("");
const popup = ref<InstanceType<typeof GuildFolderPopup> | null>(null);

// 끌기 하나가 목록 격자와 폴더 팝업을 오간다(안드로이드 런처의 폴더처럼).
// 팝업이 열려 있고 손가락이 팝업 안이면 팝업 격자에서, 팝업 밖으로 끌고 나가면 팝업을 닫고 목록 격자에서 판정한다.
// 서버를 폴더 카드에 겹친 채 기다리면 그 폴더 팝업이 열린다(openFolder)
const zone = ref<"grid" | "popup">("grid");
// 기다려서 연 팝업은 손가락이 폴더 카드 자리(팝업 밖)에 있을 수 있다. 팝업 안에 한 번 들어오기 전에는 폴더 카드를 벗어날 때만 닫는다
let entered = true;
// 이 시각(performance.now 기준 ms)까지는 팝업 격자를 판정하지 않는다. 기다려서 연 팝업이 커지는 동안은 안의 카드 자리가 움직인다
let readyAt = 0;

function within(el: HTMLElement | null | undefined, x: number, y: number) {
  const r = el?.getBoundingClientRect();
  return Boolean(r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);
}

function popupHit(dragged: Dragged, x: number, y: number) {
  entered = true;
  zone.value = "popup";
  const grid = popup.value?.grid;
  const wait = readyAt - performance.now();
  if (wait > 0) {
    setTimeout(() => drag.retrack(), wait);
    return folderEnd();
  }
  return grid ? dropHit(measureBoxes(grid, { layout: false }), dragged, x, y) : null;
}

function gridHit(dragged: Dragged, x: number, y: number) {
  zone.value = "grid";
  return gridEl.value ? dropHit(measureBoxes(gridEl.value, { layout: false }), dragged, x, y) : null;
}

// 기다려서 연 폴더의 맨 뒤 판정. 팝업에 들어가기 전이나 팝업이 커지는 동안 놓으면 폴더 카드에 바로 놓은 것처럼 맨 뒤에 넣는다
function folderEnd(): DropHit | null {
  const key = openFolder.value;
  const box = key && gridEl.value ? measureBoxes(gridEl.value, { layout: false }).find((one) => one.key === key) : undefined;
  return box ? { intent: { combine: box.key }, box, side: null } : null;
}

function openByDwell(key: string) {
  openPopup(key);
  entered = false;
  readyAt = performance.now() + MORPH_MS;
}

function hitAt(dragged: Dragged, x: number, y: number) {
  if (openFolder.value) {
    if (within(popup.value?.panel, x, y)) return popupHit(dragged, x, y);
    if (!entered && within(folderCard(), x, y)) {
      zone.value = "grid";
      return folderEnd();
    }
    closeFolder();
  }
  return gridHit(dragged, x, y);
}

const drag = useGuildDrag({
  root: gridEl,
  hit: hitAt,
  keepOnSelf: false,
  scroller: () => scrollerOf(zone.value === "popup" ? (popup.value?.grid ?? null) : gridEl.value),
  dock: () => zone.value === "grid",
  openMenu: (at) => (menuAt.value = at),
  closeMenu: () => (menuAt.value = null),
  drop: (dragged, intent) => announce(ops.drop(dragged.key, intent)),
  hold: (on) => store.hold(on),
  openFolder: openByDwell,
});
watch(
  () => drag.state.dragging,
  (now) => !now && (zone.value = "grid"),
);

const { marker, combining } = useDropMarker(gridEl, () => (zone.value === "grid" ? drag.state.hit : null));

// 같은 문장이 이어져도 다시 읽게 비운 뒤 넣는다
function announce(outcome: Outcome) {
  said.value = "";
  void nextTick(() => (said.value = outcome.said));
}

async function onDone(outcome: Outcome) {
  announce(outcome);
  await nextTick();
  // 팝업 안이면 그 카드, 목록에서 폴더 안으로 갔으면 그 폴더 카드
  const inPopupGrid = popup.value?.grid?.querySelector<HTMLElement>(`[data-drag-key="${outcome.focus}"]`);
  (inPopupGrid ?? gridEl.value?.querySelector<HTMLElement>(`[data-drag-key="${ops.focusOf(outcome.focus)}"]`))?.focus();
}

// 목록 격자와 팝업 격자에 같은 끌기를 붙인다
let detach: (() => void) | null = null;
watch(
  gridEl,
  (el) => {
    detach?.();
    detach = el ? drag.attach(el) : null;
  },
  { immediate: true },
);
let detachPopup: (() => void) | null = null;
watch(
  () => popup.value?.grid ?? null,
  (el) => {
    detachPopup?.();
    detachPopup = el ? drag.attach(el) : null;
  },
);
onUnmounted(() => {
  detach?.();
  detachPopup?.();
});

const greeting = computed(() => {
  return T.greeting(new Date().getHours(), user.displayName);
});

onMounted(() => store.subscribe());
onUnmounted(() => store.unsubscribe());
</script>
