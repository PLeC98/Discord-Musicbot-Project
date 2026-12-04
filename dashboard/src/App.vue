<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 로그인 전(잠금 화면)은 세션 틀 없이. 틀 없이 여는 화면(meta.bare)도 -->
  <!-- 로그인했는지 알 수 없으면 라우터가 화면을 열지 않는다. 빈 화면 대신 원인과 다시 시도를 표시한다 -->
  <div v-if="session.unverified" class="min-h-dvh flex items-center justify-center p-4">
    <div class="w-full max-w-md"><SessionNotice /></div>
  </div>
  <router-view v-else-if="!user.isLoggedIn || route.meta.bare" />

  <!-- 틀(frame)은 막대가 있는 쪽에만 있고 바탕화면(desk)만 스크롤된다. 배경화면은 화면 전체에 깔고, 틀은 바탕화면 바깥을 덮는 반투명한 막이다.
       --player: 떠 있는 재생 바가 차지하는 높이(화면 아래 여백) -->
  <!-- 휴대폰은 세로 스크롤, 확대만 브라우저에 맡긴다(가로로 쓸기는 사이드 드로어가 받는다) -->
  <div v-else class="relative h-dvh flex flex-col overflow-hidden [touch-action:pan-y_pinch-zoom] md:touch-auto">
    <AppWallpaper />
    <!-- 권한 수준 오버라이드 중임을 놓치지 않게 틀과 다른 색의 줄로 계속 알린다 -->
    <div v-if="user.viewAs" role="status" class="relative z-10 shrink-0 h-7 px-4 flex items-center justify-center gap-1.5 text-xs bg-tertiary text-on-tertiary">
      <Icon name="visibility" :size="16" class="shrink-0" />
      <span class="min-w-0 truncate"
        ><strong class="font-semibold">{{ user.viewAsLabel }}</strong> {{ T.viewingAs }}</span
      >
      <button type="button" class="tap state-layer shrink-0 h-5 px-2.5 rounded-full text-xs font-semibold bg-on-tertiary/16 cursor-pointer" @click="clearViewAs">{{ T.clearViewAs }}</button>
    </div>

    <div class="relative flex-1 min-h-0 flex flex-col md:flex-row">
      <SessionBar vertical class="relative z-10 hidden md:flex" />
      <!-- 휴대폰: 세로 막대를 모달 사이드 드로어로 연다. 닫힌 동안에도 붙여 두고 화면 밖으로 밀어 둔다(inert).
           들어올 때 공간 스프링이 넘친 만큼 왼쪽이 비지 않게 같은 색 그림자를 왼쪽에 깐다. 드로어 자체의 폭 움직임과 섞이지 않게 바깥 상자가 움직인다 -->
      <template v-if="isPhone">
        <div class="fixed inset-0 z-250 bg-black/40" :class="[drawerDrag === null && (drawerOpen ? 'transition-opacity effects' : 'transition-opacity effects-fast'), drawerShown === 0 && 'pointer-events-none']" :style="{ opacity: drawerShown }" @click="drawerOpen = false"></div>
        <div
          ref="drawerEl"
          class="fixed inset-y-0 left-0 z-260 w-72 max-w-[85vw] bg-surface-container-low [touch-action:pan-y_pinch-zoom] **:[touch-action:pan-y_pinch-zoom]"
          :class="[drawerDrag === null && (drawerOpen ? 'transition-[translate] spring' : 'transition-[translate] duration-200 ease-accelerate'), drawerShown > 0 && 'shadow-[-2rem_0_0_0_var(--md-surface-container-low),0_8px_24px_rgb(0_0_0/0.25)]']"
          :style="{ translate: `${(drawerShown - 1) * 100}% 0` }"
          :inert="!drawerOpen && drawerDrag === null"
        >
          <SessionBar vertical drawer class="h-full" @close="drawerOpen = false" />
        </div>
      </template>

      <!-- --desk-h: 바탕화면 높이(px). 운영자 레일과 알림 서랍이 기댄다 -->
      <div class="relative flex-1 min-h-0 min-w-0 flex flex-col" :style="{ '--desk-h': `${deskHeight}px` }">
        <!-- 위 막대. 가운데에 보고 있는 서버, 모든 서버 화면이면 "서버 목록", 운영자 패널이면 그 이름 -->
        <header class="relative z-10 flex shrink-0 h-(--topbar) items-center justify-center px-4 text-on-surface" :aria-label="T.topBar">
          <div v-if="viewedGuild" class="flex items-center gap-2 min-w-0 max-w-[48%] md:max-w-[60%]">
            <GuildAvatar :guild="viewedGuild" active :status="false" size-class="size-6" text-class="text-2xs" />
            <MarqueeText class="min-w-0 text-sm font-semibold" :text="viewedGuild.name" />
            <span v-if="route.path.endsWith('/settings')" class="shrink-0 text-sm text-on-surface-variant font-medium">{{ T.serverSettingsSuffix }}</span>
            <span v-else-if="route.path.endsWith('/stats')" class="shrink-0 text-sm text-on-surface-variant font-medium">{{ T.serverStatsSuffix }}</span>
          </div>
          <span v-else-if="route.path === '/servers'" class="text-sm font-semibold">{{ T.serverList }}</span>
          <span v-else-if="route.meta.title" class="text-sm font-semibold">{{ route.meta.title() }}</span>
          <div v-else-if="route.path === '/admin'" class="flex items-center gap-2 min-w-0 max-w-[48%] md:max-w-none">
            <span class="size-6 rounded-[30%] bg-tertiary-container text-on-tertiary-container flex items-center justify-center"><Icon name="admin_panel_settings" :size="16" fill /></span>
            <span class="text-sm font-semibold truncate"
              >{{ T.adminPanel }}<span v-if="shell.subtitle" class="md:hidden ml-1 text-on-surface-variant font-medium">- {{ shell.subtitle }}</span></span
            >
          </div>
          <!-- 양 끝은 화면이 채우는 슬롯이다. 휴대폰은 왼쪽 맨 앞에 드로어 메뉴, 오른쪽 맨 끝은 늘 알림함 -->
          <div class="absolute left-1 inset-y-0 flex items-center gap-1 max-w-[26%] md:max-w-[35%]">
            <button type="button" :class="TOPBAR_BTN" class="md:hidden" :aria-label="T.openMenu" :aria-expanded="drawerOpen" @click="drawerOpen = true"><Icon name="menu" :size="24" /></button>
            <div id="topbar-start" class="flex items-center gap-1 min-w-0"></div>
          </div>
          <!-- 운영자 패널은 가운데 제목이 짧아 저장 바가 제목 옆까지 차지한다.
               휴대폰은 왼쪽과 같은 가장자리, 사이(4)로 아이콘이 바탕화면 글과 같은 12 안쪽에 선다. 넓으면 글이 섞여(음성 상태, 저장 표시) 12씩 띄운다 -->
          <div class="absolute right-1 md:right-3 inset-y-0 flex items-center gap-1 md:gap-3 max-w-[26%]" :class="route.path === '/admin' ? 'md:max-w-[calc(50%-5rem)]' : 'md:max-w-[35%]'">
            <div id="topbar-end" class="flex items-center gap-1 md:gap-3 min-w-0"></div>
            <NotificationInbox />
          </div>
        </header>
        <div ref="deskEl" class="relative flex-1 min-h-0 overflow-hidden rounded-tl-(--r-desk) rounded-tr-(--r-desk) md:rounded-bl-(--r-desk) shadow-[0_0_0_100vmax_var(--frame-color)]" :class="np.visible ? '[--player:3.5rem] md:[--player:4.5rem]' : '[--player:0px]'">
          <!-- 화면이 내용 뒤에 까는 레이어의 위치. 스크롤 컨테이너 안에 두면 스크롤바 자리를 덮지 못해 그 띠만 색이 다르다 -->
          <div id="desk-back" class="absolute inset-0 pointer-events-none"></div>
          <!-- 스크롤바 트랙은 위를 바탕화면 둥근 모서리만큼 비운다(WebKit 계열만).
               스크롤바 자리는 늘 비워 둔다. 화면마다 스크롤바가 생기고 사라지면 내용이 옆으로 밀린다(바탕화면에 딱 맞는 화면은 빼고) -->
          <div class="@container/desk absolute inset-0 overflow-y-auto overscroll-contain [touch-action:pan-y_pinch-zoom] md:touch-auto [&::-webkit-scrollbar-track]:mt-(--sb-inset-desk)" :class="!shell.fitsDesk && 'scrollbar-gutter-stable'">
            <router-view v-slot="{ Component, route: r }">
              <component :is="Component" v-if="r.meta.workspace" :key="r.fullPath" />
              <!-- 그 밖의 화면은 바탕화면 위에 카드를 놓는다. 쿼리만 바뀌면 새로 그리지 않게 경로를 키로 쓴다 -->
              <div v-else :key="r.path" class="px-(--gap-out) pt-(--gap-out) md:pt-0 pb-[calc(var(--gap-out)+var(--player))]">
                <component :is="Component" />
              </div>
            </router-view>
          </div>
          <NowPlayingDock />
        </div>
        <!-- 세션 띠, 알림, 알림함의 서랍. 라우터 화면 밖이라 페이지를 옮겨도 남는다.
             바탕화면 안에 두면 둥근 오른쪽 위 모서리에 잘려 틀과 서랍 사이에 틈이 비친다 -->
        <NoticeDrawer />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { useMediaQuery, useResizeObserver } from "@vueuse/core";
import { useCloseLayer } from "./composables/close-layer.ts";
import { useDrawerSwipe } from "./composables/drawer-swipe.ts";
import { PHONE_QUERY } from "./utils/breakpoints.ts";
import { useRoute, useRouter } from "vue-router";
import Icon from "./components/BaseIcon.vue";
import SessionNotice from "./components/SessionNotice.vue";
import { session } from "./composables/session.ts";
import NoticeDrawer from "./shell/NoticeDrawer.vue";
import AppWallpaper from "./components/AppWallpaper.vue";
import NowPlayingDock from "./shell/NowPlayingDock.vue";
import NotificationInbox from "./shell/NotificationInbox.vue";
import { useNowPlayingStore } from "./stores/now-playing.ts";
import SessionBar from "./shell/SessionBar.vue";
import { shell } from "./shell/shell-state.ts";
import { TOPBAR_BTN } from "./utils/topbar.ts";
import GuildAvatar from "./components/GuildAvatar.vue";
import MarqueeText from "./components/MarqueeText.vue";
import { useGuildsStore } from "./stores/guilds.ts";
import { useUserStore } from "./stores/user.ts";
import { setReportUrl } from "./utils/problem.ts";
import { setDocsRepo } from "./composables/docs.ts";
import { setBrandColor } from "./theme/theme.ts";
import { useYtdlpNotice } from "./composables/ytdlp-notice.ts";
import { followBotInfo } from "./composables/bot-info.ts";
import { text } from "./text/index.ts";
const T = text.shell;

const user = useUserStore();
const np = useNowPlayingStore();
const deskEl = ref<HTMLElement | null>(null);
const deskHeight = ref(0);
useResizeObserver(deskEl, ([entry]) => (deskHeight.value = shell.deskHeight = entry.contentRect.height));
const router = useRouter();
const route = useRoute();
// 휴대폰의 세로 막대 사이드 드로어. 화면을 옮기면(서버를 선택하면) 닫는다
const drawerOpen = ref(false);
const drawerEl = ref<HTMLElement | null>(null);
const isPhone = useMediaQuery(PHONE_QUERY);
const { drag: drawerDrag } = useDrawerSwipe(drawerOpen, drawerEl, () => isPhone.value);
// 사이드 드로어가 열린 정도(0 ~ 1)
const drawerShown = computed(() => drawerDrag.value ?? (drawerOpen.value ? 1 : 0));
watch(isPhone, (phone) => !phone && (drawerOpen.value = false));
watch(
  () => route.fullPath,
  () => (drawerOpen.value = false),
);
useCloseLayer(drawerOpen, () => (drawerOpen.value = false));

const guilds = useGuildsStore();
useYtdlpNotice();

// 위 막대 가운데에 표시할, 지금 보고 있는 서버
const viewedGuild = computed(() => {
  const id = route.params.guildId;
  return typeof id === "string" ? (guilds.guilds.find((g) => g.id === id) ?? null) : null;
});

// 해제에 실패하면 오류를 제대로 보여주는 운영자 패널로 넘긴다
async function clearViewAs() {
  try {
    await user.setViewAs(null);
  } catch {
    await router.push("/admin");
  }
}

// 오류 문장의 "봇 개발자에게 보고"가 가리킬 곳(소스 저장소). 봇이 준비되기 전이면 준비될 때까지 다시 읽는다
onMounted(() => {
  followBotInfo(
    (info) => {
      setReportUrl(info.sourceRepo);
      // 화면에서 저장소 설명서(docs/)로 가는 링크도 같은 저장소로
      setDocsRepo(info.sourceRepo);
      // 곡이 없을 때의 화면 색은 운영자가 지정한 임베드 색에서(theme)
      setBrandColor(info.brandColor);
      shell.botAvatar = info.avatarUrl;
      shell.botName = info.name;
    },
    { quietSession: true },
  ).catch(() => {
    /* 못 불러오면 보고할 곳 없이 글만 보인다 */
  });
});
</script>
