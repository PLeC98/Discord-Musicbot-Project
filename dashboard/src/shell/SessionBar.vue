<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 틀에 붙은 막대. 태블릿, PC는 왼쪽 세로, 휴대폰은 위 막대의 메뉴로 여는 사이드 드로어(drawer, 늘 펼친 모양)다.
       서버 아이콘은 동그라미이고, 선택한 서버는 둥근 네모로 바뀌며 막대 가장자리에 표시가 선다(올리면 작게 튀어나온다).
       세로 막대를 펼치면 아이콘 옆에 서버 이름이 나온다. 아이콘은 막대 폭(--bar)의 영역에 그대로 있어 펼쳐도 움직이지 않는다.
       접은 막대는 아이콘 영역 양옆에 --bar-x를 더한 폭이고, 그 여백과 늘 잡아 둔 스크롤바 칸(rail-list) 덕에 상태 표시가 잘리지 않는다 -->
  <nav class="shrink-0 flex text-on-surface" :class="vertical ? ['relative flex-col pb-3 gap-3 overflow-hidden [--bar-x:6px]', resizing ? '' : 'transition-[width] spring', open ? '' : 'w-[calc(var(--bar)+2*var(--bar-x))]'] : 'flex-row items-center h-(--bar) px-2 gap-2'" :style="vertical && !drawer && open ? { width: `${shell.sidebarWidth}px` } : undefined" :aria-label="T.serverRail">
    <!-- 펼친 막대의 오른쪽 가장자리를 드래그해서 폭을 바꾼다(두 번 누르면 기본 폭). 잡는 곳은 가장자리 전체,
         보이는 것은 가운데의 짧은 막대(M3 드래그 핸들). 올리면 나타나고 드래그하는 동안 길어진다 -->
    <span v-if="vertical && open && !drawer" class="group/resize absolute top-0 right-0 bottom-0 z-10 w-3 cursor-col-resize touch-none select-none flex items-center justify-center" role="separator" aria-orientation="vertical" :aria-label="T.sidebarWidth" @pointerdown="startResize" @dblclick="setSidebarWidth(SIDEBAR_WIDTH.initial, true)">
      <span class="w-1 rounded-full [transition:height_390ms_var(--ease-spring-fast),opacity_250ms_var(--ease-effects),background-color_250ms_var(--ease-effects)]" :class="resizing ? 'h-16 opacity-100 bg-primary' : 'h-10 opacity-0 bg-on-surface-variant group-hover/resize:opacity-70'"></span>
    </span>
    <!-- 펼치기 버튼은 아이콘 영역(막대 폭)에 그대로 있고, 펼치면 옆에 "사이드바 접기"가 붙는다(글도 누를 수 있다) -->
    <div v-if="vertical" class="shrink-0 h-(--topbar) -mb-2 w-full flex items-center">
      <span class="ml-(--bar-x) w-(--bar) shrink-0 flex justify-center">
        <button type="button" class="tap state-layer h-6 w-11 rounded-lg bg-on-surface/8 flex items-center justify-center cursor-pointer text-on-surface-variant" v-tooltip="open ? null : T.sidebarExpand" :aria-label="drawer ? T.closeMenu : open ? T.sidebarCollapse : T.sidebarExpand" :aria-expanded="open" @click="onToggle">
          <Icon :name="open ? 'left_panel_close' : 'left_panel_open'" :size="20" />
        </button>
      </span>
      <span v-if="open" class="min-w-0 flex-1 pr-3 truncate whitespace-nowrap text-xs text-on-surface-variant cursor-pointer select-none" aria-hidden="true" @click="onToggle">{{ drawer ? text.common.close : T.sidebarCollapse }}</span>
    </div>

    <router-link to="/servers" v-tooltip="vertical && !open ? T.allServers : null" :class="item" :aria-label="T.allServers">
      <span :class="pip(isHome)"></span>
      <span :class="slot" data-tooltip-anchor>
        <!-- 봇 아바타(로그인 화면과 같은 아바타). 없거나 못 불러오면 기호 -->
        <span class="size-11 overflow-hidden flex items-center justify-center motion-shape" :class="isHome ? 'rounded-[32%] bg-primary text-on-primary' : 'rounded-[50%] bg-surface-container-high text-on-surface group-hover:rounded-[32%]'">
          <img v-if="shell.botAvatar && !avatarBroken" :src="shell.botAvatar" alt="" class="size-full object-cover" @error="avatarBroken = true" />
          <Icon v-else name="graphic_eq" :size="24" :weight="600" />
        </span>
      </span>
      <span v-if="vertical" :class="label">{{ T.allServers }}</span>
    </router-link>

    <!-- 구분선: 양옆을 "접었을 때 선이 아이콘 영역 가운데 24px이 되는 만큼" 비우고 선은 그 안을 채운다. 펼치면 막대 폭을 따라 길어진다 -->
    <span :class="vertical ? 'w-full flex shrink-0 px-[calc(var(--bar-x)+(var(--bar)-1.5rem)/2)]' : 'contents'"><span class="shrink-0 rounded-full bg-outline-variant/70" :class="vertical ? 'h-0.5 w-full' : 'w-0.5 h-6'"></span></span>

    <!-- 서버가 많으면 스크롤된다. 잘리는 가장자리는 곧은 선 대신 페이드로 사라진다(더 있는 쪽만, composables/scroll-fade).
         세로 막대의 스크롤바는 올렸을 때, 스크롤하는 동안만 보인다(sb-auto-hide).
         세로 막대는 아래 끝을 다음 칸과의 틈(gap-3) 쪽으로 조금 내려(-mb-0.5, 안쪽 여백으로 상쇄함) 아래 페이드가 틈까지 걸쳐 사라진다. 목록 안에서만 사라지면 시계 위 틈이 넓어 보인다 -->
    <div ref="listEl" class="flex gap-2 min-w-0 min-h-0" :class="vertical ? ['flex-col flex-1 w-full rail-list overflow-y-auto overflow-x-hidden scrollbar-gutter-stable pt-0.5 pb-1 -mb-0.5 sb-auto-hide', (listScrolling || listHovered) && 'sb-show'] : 'flex-row items-center flex-1 overflow-x-auto px-0.5 scrollbar-none'" :style="listFade" @scroll.passive="onListScroll" @pointerenter="listHovered = $event.pointerType === 'mouse'" @pointerleave="onListLeave">
      <template v-if="guildsDone">
        <router-link v-for="g in store.guilds" :key="g.id" :to="`/servers/${g.id}`" v-tooltip="vertical && !open ? g.name : null" :aria-label="g.name" :class="item">
          <span :class="pip(isGuild(g.id))"></span>
          <span :class="slot" data-tooltip-anchor><GuildAvatar :guild="g" :active="isGuild(g.id)" size-class="size-11" text-class="text-base" /></span>
          <span v-if="vertical" :class="label">{{ g.name }}</span>
        </router-link>
      </template>
      <!-- 서버 목록을 처음 읽는 동안: 아이콘 자리의 뼈대 -->
      <template v-else-if="guildsShown">
        <span v-for="n in 4" :key="n" :class="item" aria-hidden="true">
          <span :class="pip(false)"></span>
          <span :class="slot"><span class="bone size-11 rounded-full" :style="{ '--i': n * 0.5 }"></span></span>
          <span v-if="vertical" :class="label"><span class="bone h-3.5 w-24 rounded-full" :style="{ '--i': n * 0.5 + 0.3 }"></span></span>
        </span>
      </template>
      <!-- 봇 초대(디스코드의 "서버 추가"처럼 목록 끝). 서버 아이콘과 같은 크기, 누르면 초대 화면. 초대할 수 있는 사람만 -->
      <router-link v-if="user.canInvite" to="/invite" v-tooltip="vertical && !open ? text.invite.title : null" :aria-label="text.invite.title" :class="item">
        <span :class="pip(isInvite)"></span>
        <span :class="slot" data-tooltip-anchor>
          <span class="size-11 flex items-center justify-center motion-shape" :class="isInvite ? 'rounded-[32%] bg-primary text-on-primary' : 'rounded-[50%] bg-surface-container-high text-primary group-hover:rounded-[32%] group-hover:bg-primary group-hover:text-on-primary'">
            <Icon name="add" :size="26" :weight="600" />
          </span>
        </span>
        <span v-if="vertical" :class="label">{{ text.invite.title }}</span>
      </router-link>
    </div>

    <!-- 시계는 마우스로 쓰는 기기(PC)에만 둔다. 휴대폰, 태블릿은 OS의 위 막대에 늘 있다 -->
    <SidebarClock v-if="vertical && prefs.clock" class="hidden pointer-fine:block" />
    <span :class="vertical ? (open ? 'w-full shrink-0 flex px-[calc(var(--bar-x)+(var(--bar)-2.25rem)/2-0.375rem)]' : 'ml-(--bar-x) w-(--bar) flex justify-center shrink-0') : 'contents'"><AccountMenu :labeled="vertical && open" /></span>
  </nav>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useDelayedBusy } from "../composables/delayed-busy.ts";
import { useRoute } from "vue-router";
import Icon from "../components/BaseIcon.vue";
import AccountMenu from "../components/AccountMenu.vue";
import SidebarClock from "./SidebarClock.vue";
import GuildAvatar from "../components/GuildAvatar.vue";
import { useGuildsStore } from "../stores/guilds.ts";
import { useUserStore } from "../stores/user.ts";
import { prefetchArt, prefs } from "../theme/theme.ts";
import { shell, toggleSidebar, setSidebarWidth, SIDEBAR_WIDTH } from "./shell-state.ts";
import { useScrollFade } from "../composables/scroll-fade.ts";
import { text } from "../text/index.ts";
const T = text.shell;

// drawer: 휴대폰의 사이드 드로어(늘 펼친 모양, 폭 조절 없음, 접기 버튼이 닫기)
const props = withDefaults(defineProps<{ vertical?: boolean; drawer?: boolean }>(), { vertical: false, drawer: false });
const emit = defineEmits<{ close: [] }>();
const open = computed(() => props.drawer || shell.sidebarOpen);
const onToggle = () => (props.drawer ? emit("close") : toggleSidebar());

const listEl = ref<HTMLElement | null>(null);
// 페이드 48px: 서버 아이콘(44px)보다 짧으면 끝에 걸린 아이콘이 반원으로 잘려 보인다
const listFade = useScrollFade(listEl, () => props.vertical, 48);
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

// 서버, 모든 서버 한 항목. 세로면 [아이콘 영역(막대 폭) | 이름], 가로면 아이콘만
const item = computed(() => (props.vertical ? "group relative shrink-0 w-full flex items-center no-underline text-on-surface" : "group relative shrink-0 no-underline"));
const slot = computed(() => (props.vertical ? "ml-(--bar-x) w-(--bar) shrink-0 flex justify-center" : "contents"));
const label = "min-w-0 flex-1 pr-4 fade-end text-sm font-medium";

// 막대 가장자리(화면 가장자리 쪽)의 표시. 선택하면 길게, 올리면 짧게. 세로 막대는 왼쪽 끝, 가로 막대는 위 끝
function pip(active: boolean) {
  const base = "absolute rounded-full bg-on-surface [transition:height_390ms_var(--ease-spring-fast),width_390ms_var(--ease-spring-fast),opacity_250ms_var(--ease-effects)]";
  if (props.vertical) return `${base} left-0 top-1/2 -translate-y-1/2 w-1 rounded-l-none ${active ? "h-8 opacity-100" : "h-2 opacity-0 group-hover:opacity-100 group-hover:h-4"}`;
  return `${base} left-1/2 -top-2.5 -translate-x-1/2 h-1 rounded-t-none ${active ? "w-6 opacity-100" : "w-2 opacity-0"}`;
}

// 서버마다 지금 곡의 앨범 아트를 미리 읽어 색을 추출해 둔다. 서버를 옮기는 순간 색이 바로 옮겨 간다(theme)
watch(
  () => store.guilds.map((g) => g.nowPlaying?.thumbnail),
  (urls) => urls.forEach(prefetchArt),
  { immediate: true },
);

onMounted(() => store.subscribe());
onUnmounted(() => store.unsubscribe());
</script>
