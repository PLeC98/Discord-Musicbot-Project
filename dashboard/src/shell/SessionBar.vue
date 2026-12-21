<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 틀에 붙은 세로 막대. 태블릿, PC는 왼쪽, 휴대폰은 위 막대의 메뉴로 여는 사이드 드로어(drawer, 늘 펼친 모양)다.
       서버 아이콘은 동그라미이고, 선택한 서버는 둥근 네모로 바뀌며 막대 가장자리에 표시가 선다(올리면 작게 튀어나온다).
       막대를 펼치면 아이콘 옆에 서버 이름이 나온다. 아이콘은 막대 폭(--bar)의 영역에 그대로 있어 펼쳐도 움직이지 않는다.
       접은 막대는 아이콘 영역 양옆에 --bar-x를 더한 폭이고, 그 여백과 늘 잡아 둔 스크롤바 칸(rail-list) 덕에 상태 표시가 잘리지 않는다 -->
  <nav class="relative shrink-0 flex flex-col pb-3 gap-3 overflow-hidden [--bar-x:6px] text-on-surface" :class="[resizing ? '' : 'transition-[width] spring', open ? '' : 'w-[calc(var(--bar)+2*var(--bar-x))]']" :style="!drawer && open ? { width: `${shell.sidebarWidth}px` } : undefined" :aria-label="T.serverRail">
    <!-- 펼친 막대의 오른쪽 가장자리를 드래그해서 폭을 바꾼다(두 번 누르면 기본 폭). 잡는 곳은 가장자리 전체,
         보이는 것은 가운데의 짧은 막대(M3 드래그 핸들). 올리면 나타나고 드래그하는 동안 길어진다 -->
    <span v-if="open && !drawer" class="group/resize absolute top-0 right-0 bottom-0 z-10 w-3 cursor-col-resize touch-none select-none flex items-center justify-center" role="separator" aria-orientation="vertical" :aria-label="T.sidebarWidth" @pointerdown="startResize" @dblclick="setSidebarWidth(SIDEBAR_WIDTH.initial, true)">
      <span class="w-1 rounded-full [transition:height_390ms_var(--ease-spring-fast),opacity_250ms_var(--ease-effects),background-color_250ms_var(--ease-effects)]" :class="resizing ? 'h-16 opacity-100 bg-primary' : 'h-10 opacity-0 bg-on-surface-variant group-hover/resize:opacity-70'"></span>
    </span>
    <!-- 펼치기 버튼은 아이콘 영역(막대 폭)에 그대로 있고, 펼치면 옆에 "사이드바 접기"가 붙는다(글도 누를 수 있다) -->
    <div class="shrink-0 h-(--topbar) -mb-2 w-full flex items-center">
      <span class="ml-(--bar-x) w-(--bar) shrink-0 flex justify-center">
        <button type="button" class="tap state-layer h-6 w-11 rounded-lg bg-on-surface/8 flex items-center justify-center cursor-pointer text-on-surface-variant" v-tooltip="open ? null : T.sidebarExpand" :aria-label="drawer ? T.closeMenu : open ? T.sidebarCollapse : T.sidebarExpand" :aria-expanded="open" @click="onToggle">
          <Icon :name="open ? 'left_panel_close' : 'left_panel_open'" :size="20" />
        </button>
      </span>
      <span v-if="open" class="min-w-0 flex-1 pr-3 truncate whitespace-nowrap text-xs text-on-surface-variant cursor-pointer select-none" aria-hidden="true" @click="onToggle">{{ drawer ? text.common.close : T.sidebarCollapse }}</span>
    </div>

    <router-link to="/servers" v-tooltip="!open ? T.allServers : null" :class="ITEM" :aria-label="T.allServers">
      <span :class="pip(isHome)"></span>
      <span :class="SLOT" data-tooltip-anchor>
        <!-- 봇 아바타(로그인 화면과 같은 아바타). 없거나 못 불러오면 기호 -->
        <span class="size-11 overflow-hidden flex items-center justify-center motion-shape" :class="isHome ? 'rounded-[32%] bg-primary text-on-primary' : 'rounded-[50%] bg-surface-container-high text-on-surface group-hover:rounded-[32%]'">
          <img v-if="shell.botAvatar && !avatarBroken" :src="shell.botAvatar" alt="" class="size-full object-cover" @error="avatarBroken = true" />
          <Icon v-else name="graphic_eq" :size="24" :weight="600" />
        </span>
      </span>
      <span :class="LABEL">{{ T.allServers }}</span>
    </router-link>

    <!-- 구분선: 양옆을 "접었을 때 선이 아이콘 영역 가운데 24px이 되는 만큼" 비우고 선은 그 안을 채운다. 펼치면 막대 폭을 따라 길어진다 -->
    <span class="w-full flex shrink-0 px-[calc(var(--bar-x)+(var(--bar)-1.5rem)/2)]"><span class="shrink-0 rounded-full bg-outline-variant/70 h-0.5 w-full"></span></span>

    <!-- 서버가 많으면 스크롤된다. 잘리는 가장자리는 곧은 선 대신 페이드로 사라진다(더 있는 쪽만, composables/scroll-fade).
         스크롤바는 올렸을 때, 스크롤하는 동안만 보인다(sb-auto-hide).
         아래 끝을 다음 칸과의 틈(gap-3) 쪽으로 조금 내려(-mb-0.5, 안쪽 여백으로 상쇄함) 아래 페이드가 틈까지 걸쳐 사라진다. 목록 안에서만 사라지면 시계 위 틈이 넓어 보인다.
         서버와 폴더는 한 줄의 행(열린 폴더는 머리 행 아래에 안의 서버 행)이고, 끌기 판정이 행의 자리를 이 목록 기준으로 잰다(relative) -->
    <div ref="listEl" class="relative flex flex-col gap-2 flex-1 w-full min-w-0 min-h-0 rail-list overflow-y-auto overflow-x-hidden scrollbar-gutter-stable pt-0.5 pb-1 -mb-0.5 sb-auto-hide" :class="(listScrolling || listHovered) && 'sb-show'" :style="listFade" @scroll.passive="onListScroll" @pointerenter="listHovered = $event.pointerType === 'mouse'" @pointerleave="onListLeave">
      <!-- 열린 폴더의 옅은 칸: 폴더마다 한 장을 머리 행 위에서 마지막 서버 행 아래까지 깐다. 행은 그 위를 미끄러지므로 폴더 안에서 순서를 바꿔도 칸이 끊기지 않는다.
           접으면 아이콘(44px) 양옆 4px씩만 감싸고, 펼치면 줄 끝까지 깐다. 다른 곳의 항목을 끌어 이 폴더 안에 넣으려 할 때는 진해진다 -->
      <span v-for="b in folderBlocks" :key="b.key" :data-folder-block="b.key" aria-hidden="true" class="absolute rounded-[18px] pointer-events-none [transition:height_200ms_var(--ease-smooth),opacity_160ms_var(--ease-effects),background-color_350ms_var(--ease-effects)]" :style="b.style"></span>
      <TransitionGroup v-if="guildsDone" name="guild-row" @before-leave="pinLeaving">
        <component
          :is="r.kind === 'folder' ? 'button' : RouterLink"
          v-for="r in rows"
          :key="r.key"
          v-bind="r.kind === 'folder' ? { type: 'button', 'aria-expanded': r.open } : { to: `/servers/${r.key}` }"
          v-tooltip="open ? null : r.name"
          :aria-label="r.label"
          :class="[ITEM, DRAG_ITEM, r.kind === 'folder' && 'cursor-pointer text-left', r.seg === 'head' && 'mt-0.5 -mb-1', r.seg === 'last' && 'mb-1.5']"
          draggable="false"
          data-tip-mouse
          :data-drag-key="r.key"
          :data-drag-kind="r.kind"
          :data-drag-parent="r.parent ?? ''"
          :data-drag-open="r.open ? '1' : '0'"
          data-drag-axis="y"
          @click="r.kind === 'folder' && toggleFolder(r.key)"
        >
          <span :class="pip(r.active)"></span>
          <!-- 끄는 행은 아이콘과 이름만 흐리게 한다(폴더 칸은 그대로 이어진다) -->
          <span :class="[SLOT, dimOf(r.key)]" data-tooltip-anchor>
            <span data-drag-face class="relative inline-flex" :class="[ringOf(r.key), r.kind === 'folder' ? 'rounded-[32%]' : 'rounded-full']">
              <GuildFolderTile v-if="r.kind === 'folder'" :folder="r.folder!" :rows="r.rows" :open="r.open" />
              <GuildAvatar v-else :guild="r.guild!" :active="r.active" size-class="size-11" text-class="text-base" />
            </span>
          </span>
          <span v-if="r.kind === 'folder'" :class="[LABEL, dimOf(r.key)]" class="flex items-center gap-1"
            ><span class="min-w-0 flex-1 fade-end">{{ r.name }}</span
            ><Icon name="expand_more" :size="18" class="shrink-0 text-on-surface-variant transition-transform spring-fast" :class="r.open ? 'rotate-180' : ''"
          /></span>
          <span v-else :class="[LABEL, dimOf(r.key)]">{{ r.name }}</span>
        </component>
      </TransitionGroup>
      <!-- 서버 목록을 처음 읽는 동안: 아이콘 자리의 뼈대 -->
      <template v-else-if="guildsShown">
        <span v-for="n in 4" :key="n" :class="ITEM" aria-hidden="true">
          <span :class="pip(false)"></span>
          <span :class="SLOT"><span class="bone size-11 rounded-full" :style="{ '--i': n * 0.5 }"></span></span>
          <span :class="LABEL"><span class="bone h-3.5 w-24 rounded-full" :style="{ '--i': n * 0.5 + 0.3 }"></span></span>
        </span>
      </template>
      <!-- 봇 초대(디스코드의 "서버 추가"처럼 목록 끝). 서버 아이콘과 같은 크기, 누르면 초대 화면. 초대할 수 있는 사람만 -->
      <router-link v-if="user.canInvite" to="/invite" v-tooltip="!open ? text.invite.title : null" :aria-label="text.invite.title" :class="ITEM">
        <span :class="pip(isInvite)"></span>
        <span :class="SLOT" data-tooltip-anchor>
          <span class="size-11 flex items-center justify-center motion-shape" :class="isInvite ? 'rounded-[32%] bg-primary text-on-primary' : 'rounded-[50%] bg-surface-container-high text-primary group-hover:rounded-[32%] group-hover:bg-primary group-hover:text-on-primary'">
            <Icon name="add" :size="26" :weight="600" />
          </span>
        </span>
        <span :class="LABEL">{{ text.invite.title }}</span>
      </router-link>
    </div>

    <!-- 시계는 마우스로 쓰는 기기(PC)에만 둔다. 휴대폰, 태블릿은 OS의 위 막대에 늘 있다 -->
    <SidebarClock v-if="prefs.clock" class="hidden pointer-fine:block" />
    <span :class="open ? 'w-full shrink-0 flex px-[calc(var(--bar-x)+(var(--bar)-2.25rem)/2-0.375rem)]' : 'ml-(--bar-x) w-(--bar) flex justify-center shrink-0'"><AccountMenu :labeled="open" /></span>
    <GuildItemMenu :at="menuAt" @close="menuAt = null" @done="onDone" />
    <span class="sr-only" aria-live="polite">{{ said }}</span>
  </nav>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUpdate, onMounted, onUnmounted, onUpdated, ref, watch } from "vue";
import { RouterLink, useRoute } from "vue-router";
import { useDelayedBusy } from "../composables/delayed-busy.ts";
import Icon from "../components/BaseIcon.vue";
import AccountMenu from "../components/AccountMenu.vue";
import SidebarClock from "./SidebarClock.vue";
import GuildAvatar from "../components/GuildAvatar.vue";
import GuildFolderTile from "../components/GuildFolderTile.vue";
import GuildItemMenu from "../components/GuildItemMenu.vue";
import { useGuildsStore } from "../stores/guilds.ts";
import { useUserStore } from "../stores/user.ts";
import { prefetchArt, prefs } from "../theme/theme.ts";
import { shell, toggleSidebar, setSidebarWidth, setFolderOpen, SIDEBAR_WIDTH } from "./shell-state.ts";
import { useScrollFade } from "../composables/scroll-fade.ts";
import { measureBoxes, useGuildDrag, type MenuAt } from "../composables/guild-drag.ts";
import { folderNameOf, useGuildLayoutOps, type Outcome } from "../composables/guild-layout-ops.ts";
import { dropHit } from "../utils/guild-drop.ts";
import { folderColor } from "../utils/folder-color.ts";
import { DRAG_ITEM } from "../utils/guild-card.ts";
import { arrange, applyDrop, isFolder, settle, type DropIntent, type LayoutFolder } from "../../../src/rules/guild-layout.ts";
import type { GuildRow } from "../../../src/dashboard/contract/guilds.ts";
import { text } from "../text/index.ts";
const T = text.shell;

// drawer: 휴대폰의 사이드 드로어(늘 펼친 모양, 폭 조절 없음, 접기 버튼이 닫기)
const props = withDefaults(defineProps<{ drawer?: boolean }>(), { drawer: false });
const emit = defineEmits<{ close: [] }>();
const open = computed(() => props.drawer || shell.sidebarOpen);
const onToggle = () => (props.drawer ? emit("close") : toggleSidebar());

const listEl = ref<HTMLElement | null>(null);
// 페이드 48px: 서버 아이콘(44px)보다 짧으면 끝에 걸린 아이콘이 반원으로 잘려 보인다
const listFade = useScrollFade(listEl, () => true, 48);
// 스크롤바는 마우스를 올렸을 때와, 스크롤하는 동안, 멈춘 뒤 잠깐 보인다(터치는 스크롤할 때만)
const listHovered = ref(false);
const listScrolling = ref(false);
let listIdle = 0;
function onListScroll() {
  listScrolling.value = true;
  clearTimeout(listIdle);
  listIdle = window.setTimeout(() => (listScrolling.value = false), 1000);
}
// 마우스가 나가면 스크롤 뒤 남겨 두던 시간도 끝낸다(마우스는 올려 둔 동안 이미 보인다. 그 시간은 터치용이다).
// 핸들을 드래그하며 밖으로 나가도 스크롤이 이어지면 다시 보인다
function onListLeave() {
  listHovered.value = false;
  listScrolling.value = false;
  clearTimeout(listIdle);
}
onUnmounted(() => clearTimeout(listIdle));

const store = useGuildsStore();
const { shown: guildsShown, done: guildsDone } = useDelayedBusy(() => store.loading && !store.guilds.length);
const route = useRoute();

const isHome = computed(() => route.path === "/servers");
// 봇 아바타를 못 불러왔으면 기호로 그린다(아바타 주소가 바뀌면 다시 불러온다)
const avatarBroken = ref(false);
watch(
  () => shell.botAvatar,
  () => (avatarBroken.value = false),
);
const isGuild = (id: string) => route.params.guildId === id;
const isInvite = computed(() => route.path === "/invite");
const user = useUserStore();

// 폭 드래그. 드래그하는 동안은 트랜지션을 끄고 손을 바로 따라간다. 놓을 때 기억한다
const resizing = ref(false);
function startResize(e: PointerEvent) {
  const handle = e.currentTarget as HTMLElement;
  const startX = e.clientX;
  const startWidth = shell.sidebarWidth;
  handle.setPointerCapture(e.pointerId);
  resizing.value = true;
  const move = (ev: PointerEvent) => setSidebarWidth(startWidth + ev.clientX - startX);
  const end = () => {
    resizing.value = false;
    setSidebarWidth(shell.sidebarWidth, true);
    handle.removeEventListener("pointermove", move);
    handle.removeEventListener("pointerup", end);
    handle.removeEventListener("pointercancel", end);
  };
  handle.addEventListener("pointermove", move);
  handle.addEventListener("pointerup", end);
  handle.addEventListener("pointercancel", end);
}

// 한 항목: [아이콘 영역(막대 폭) | 이름]
const ITEM = "group relative shrink-0 w-full flex items-center no-underline text-on-surface";
const SLOT = "ml-(--bar-x) w-(--bar) shrink-0 flex justify-center";
const LABEL = "min-w-0 flex-1 pr-4 fade-end text-sm font-medium";

// 막대 바깥쪽 가장자리의 표시. 선택하면 길게, 호버하면 짧게 나온다
function pip(active: boolean) {
  const base = "absolute rounded-full bg-on-surface [transition:height_390ms_var(--ease-spring-fast),width_390ms_var(--ease-spring-fast),opacity_250ms_var(--ease-effects)]";
  return `${base} left-0 top-1/2 -translate-y-1/2 w-1 rounded-l-none ${active ? "h-8 opacity-100" : "h-2 opacity-0 group-hover:opacity-100 group-hover:h-4"}`;
}

// 서버마다 지금 곡의 앨범 아트를 미리 읽어 색을 추출해 둔다. 서버를 옮기는 순간 색이 바로 옮겨 간다(theme)
watch(
  () => store.guilds.map((g) => g.nowPlaying?.thumbnail),
  (urls) => urls.forEach(prefetchArt),
  { immediate: true },
);

// 서버 배치: 폴더, 메뉴, 끌기
const ops = useGuildLayoutOps();
const menuAt = ref<MenuAt | null>(null);
const said = ref("");
const names = computed(() => new Map(store.guilds.map((g) => [g.id, g.name])));

/** 그릴 행. seg: 열린 폴더 칸에서의 몫(머리, 가운데, 끝, 하나뿐) */
type RailRow = { key: string; kind: "guild" | "folder"; name: string; label: string; guild?: GuildRow; folder?: LayoutFolder; rows: GuildRow[]; parent: string | null; open: boolean; active: boolean; seg: "head" | "mid" | "last" | null; color: string | null };

// 끄는 동안의 미리 보기: 마지막 끼워 넣기 판정을 적용한 배치(겹치기 동안은 앞 끼워 넣기 그대로, 끄는 항목은 그 자리의 빈칸이 된다)
const lastInsert = ref<DropIntent | null>(null);
const shownItems = computed(() => {
  const dragged = drag.state.dragging;
  if (!dragged || !lastInsert.value) return store.layout;
  return applyDrop(
    settle(
      store.layout ?? [],
      store.guilds.map((g) => g.id),
    ),
    dragged.key,
    lastInsert.value,
    "",
  );
});
const isOpen = (id: string) => shell.openFolders.includes(id) && drag.state.dragging?.key !== id;

const rows = computed<RailRow[]>(() =>
  arrange(store.guilds, shownItems.value).flatMap((entry): RailRow[] => {
    if (entry.kind === "guild") {
      const g = entry.row;
      return [{ key: g.id, kind: "guild", name: g.name, label: g.name, guild: g, rows: [], parent: null, open: false, active: isGuild(g.id), seg: null, color: null }];
    }
    const { folder, rows: inside } = entry;
    const opened = isOpen(folder.folder);
    const name = folderNameOf(folder, names.value);
    const color = folderColor(folder.color);
    const head: RailRow = { key: folder.folder, kind: "folder", name, label: text.servers.layout.folderLabel(name, inside.length), folder, rows: inside, parent: null, open: opened, active: !opened && inside.some((g) => isGuild(g.id)), seg: opened ? "head" : null, color };
    if (!opened) return [head];
    return [head, ...inside.map((g, i): RailRow => ({ key: g.id, kind: "guild", name: g.name, label: g.name, guild: g, rows: [], parent: folder.folder, open: false, active: isGuild(g.id), seg: i === inside.length - 1 ? "last" : "mid", color }))];
  }),
);

// 끌어서 넣으려는 열린 폴더(없으면 null)
const intoFolder = computed(() => {
  const intent = drag.state.hit?.intent;
  if (!intent) return null;
  return "insert" in intent ? intent.insert.into : intent.combine;
});
// 폴더 칸의 자리(목록 기준 px). 행의 transform 이 아니라 놓일 자리(offsetTop)로 재므로 행이 미끄러지는 동안에도 칸은 한 번에 새 자리로 옮겨 간다
const LEAVING = ".guild-row-leave-active";
// 칸이 머리 행 위, 마지막 행 아래로 더 나오는 크기(px). 머리 행의 mt-0.5, 마지막 행의 mb-1.5와 같은 값이어야 칸 바깥 간격이 목록의 gap과 같다.
// 머리 행(높이 44px)에는 26px 기호만 있어 위아래가 비어 보이므로 위를 아래보다 좁게 두고, 첫 서버 행도 위로 당긴다(-mb-1)
const PAD_TOP = 2;
const PAD_BOTTOM = 6;
const folderRects = ref<Record<string, { top: number; height: number }>>({});
function measureFolders() {
  const list = listEl.value;
  if (!list) return;
  const next: Record<string, { top: number; height: number }> = {};
  for (const head of list.querySelectorAll<HTMLElement>('[data-drag-kind="folder"]')) {
    if (head.matches(LEAVING)) continue;
    const id = head.dataset.dragKey ?? "";
    const last = [...list.querySelectorAll<HTMLElement>(`[data-drag-parent="${id}"]`)].filter((row) => !row.matches(LEAVING)).at(-1) ?? head;
    const top = head.offsetTop - PAD_TOP;
    next[id] = { top, height: last.offsetTop + last.offsetHeight + PAD_BOTTOM - top };
  }
  folderRects.value = next;
}
// 칸의 자리 옮김은 행의 미끄러짐(transform, 합성기)과 같이 가도록 top 을 바로 바꾸고 translate 로 따라간다(top 을 전환하면 메인 스레드가 바쁠 때 행보다 늦다)
const blockWas = new Map<string, number>();
const blocksOf = () => [...(listEl.value?.querySelectorAll<HTMLElement>("[data-folder-block]") ?? [])];
onBeforeUpdate(() => {
  blockWas.clear();
  for (const el of blocksOf()) blockWas.set(el.dataset.folderBlock ?? "", el.getBoundingClientRect().top);
});
onUpdated(() => {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const easing = getComputedStyle(document.documentElement).getPropertyValue("--ease-smooth").trim() || "ease-out";
  for (const el of blocksOf()) {
    const was = blockWas.get(el.dataset.folderBlock ?? "");
    if (was === undefined) continue;
    for (const run of el.getAnimations()) if (!(run instanceof CSSTransition)) run.cancel();
    const dy = was - el.getBoundingClientRect().top;
    if (Math.abs(dy) > 0.5) el.animate([{ translate: `0 ${dy}px` }, { translate: "0 0" }], { duration: 200, easing });
  }
});
// 끄는 항목이 끌기 전에 들어 있던 폴더(미리 보기가 아니라 저장된 배치로 본다)
const homeOf = (key: string | undefined) => (store.layout ?? []).flatMap((item) => (isFolder(item) && key && item.guilds.includes(key) ? [item.folder] : []));
// 닫힌 폴더도 머리 행 자리에 투명한 칸을 둔다(열면 머리에서 아래로 자라고, 닫으면 머리로 줄며 사라진다)
const folderBlocks = computed(() =>
  rows.value.flatMap((r) => {
    const at = r.kind === "folder" ? folderRects.value[r.key] : undefined;
    if (!at) return [];
    // 이미 이 폴더 안에 있는 항목의 순서만 바꿀 때는 진하게 하지 않는다
    const into = intoFolder.value === r.key && !homeOf(drag.state.dragging?.key).includes(r.key);
    return [
      {
        key: r.key,
        style: {
          top: `${at.top}px`,
          height: `${at.height}px`,
          left: "calc(var(--bar-x) + (var(--bar) - 2.75rem) / 2 - 4px)",
          width: open.value ? "calc(100% - 2 * var(--bar-x) - (var(--bar) - 2.75rem) / 2 + 4px)" : "calc(2.75rem + 8px)",
          opacity: r.open ? "1" : "0",
          background: `color-mix(in srgb, ${r.color ?? folderColor(null)} ${into ? 30 : 14}%, transparent)`,
        },
      },
    ];
  }),
);
// 겹칠 대상: 키우면 목록 끝에서 잘리므로 크기는 그대로 두고 안쪽 테두리를 덧그린다
function ringOf(key: string) {
  const intent = drag.state.hit?.intent;
  if (!(intent && "combine" in intent && intent.combine === key)) return "";
  return "after:absolute after:inset-0 after:rounded-[inherit] after:pointer-events-none after:ring-[3px] after:ring-inset after:ring-primary after:bg-primary/20";
}
const dimOf = (key: string) => (drag.state.dragging?.key === key ? "opacity-35" : "");
// 사라지는 행은 absolute 로 흐름에서 빠진다. flex 목록에서 absolute 의 기본 위치는 목록 맨 위라 사라지기 전 위치를 고정해 둔다(top 에는 margin 이 더해진다).
// 앞 행이 먼저 빠지면 뒤 행이 당겨지므로 같은 갱신의 첫 호출에서 모든 행의 위치를 함께 잰다
let leaveAt: Map<Element, { top: number; left: number; width: number }> | null = null;
function pinLeaving(el: Element) {
  if (!leaveAt) {
    leaveAt = new Map([...(listEl.value?.children ?? [])].map((one) => [one, { top: (one as HTMLElement).offsetTop - parseFloat(getComputedStyle(one).marginTop), left: (one as HTMLElement).offsetLeft, width: (one as HTMLElement).offsetWidth }]));
    queueMicrotask(() => (leaveAt = null));
  }
  const at = leaveAt.get(el);
  if (!at) return;
  const row = el as HTMLElement;
  row.style.top = `${at.top}px`;
  row.style.left = `${at.left}px`;
  row.style.width = `${at.width}px`;
}

function toggleFolder(id: string) {
  setFolderOpen(id, !shell.openFolders.includes(id));
}

const drag = useGuildDrag({
  root: listEl,
  hit: (dragged, x, y) => (listEl.value ? dropHit(measureBoxes(listEl.value, { layout: true, skip: ".guild-row-leave-active" }), dragged, x, y) : null),
  keepOnSelf: true,
  scroller: () => listEl.value,
  dock: () => false,
  openMenu: (at) => (menuAt.value = at),
  closeMenu: () => (menuAt.value = null),
  drop: (dragged, intent) => announce(ops.drop(dragged.key, intent)),
  hold: (on) => {
    if (!on) lastInsert.value = null;
    store.hold(on);
  },
  openFolder: (id) => setFolderOpen(id, true),
});
// rows 가 drag 를 읽으므로 drag 뒤에 둔다
watch([rows, guildsDone], measureFolders, { flush: "post", immediate: true });
watch(
  () => drag.state.hit,
  (hit) => {
    if (hit && "insert" in hit.intent) lastInsert.value = hit.intent;
  },
);

// 같은 문장이 이어져도 다시 읽게 비운 뒤 넣는다
function announce(outcome: Outcome) {
  said.value = "";
  void nextTick(() => (said.value = outcome.said));
}

// 메뉴로 옮긴 뒤 옮긴 항목에 포커스한다(닫힌 폴더 안으로 갔으면 그 폴더 칸)
async function onDone(outcome: Outcome) {
  announce(outcome);
  await nextTick();
  const find = (key: string) => listEl.value?.querySelector<HTMLElement>(`[data-drag-key="${key}"]`);
  (find(outcome.focus) ?? find(ops.focusOf(outcome.focus)))?.focus({ preventScroll: false });
}

let detach: (() => void) | null = null;
watch(
  listEl,
  (el) => {
    detach?.();
    detach = el ? drag.attach(el) : null;
  },
  { immediate: true },
);
onUnmounted(() => detach?.());

onMounted(() => store.subscribe());
onUnmounted(() => store.unsubscribe());
</script>
