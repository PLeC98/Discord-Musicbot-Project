<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 태블릿, PC: 왼쪽 끝에 탭 레일, 오른쪽에 내용. 휴대폰: 탭을 선택하지 않았으면 탭 선택 화면, 선택하면 그 페이지.
       선택한 탭은 주소 ?tab= 에 두고 옮길 때마다 방문 기록을 쌓는다(뒤로가기 = 앞의 탭, 휴대폰은 선택 화면) -->
  <div class="md:pt-(--gap-out) md:flex md:items-start md:gap-(--gap-in)">
    <Teleport to="#topbar-start" defer>
      <button v-if="(isPhone && tab) || detailOpen" type="button" :class="TOPBAR_BTN" :aria-label="T.back" @click="goBack"><Icon name="arrow_back" /></button>
    </Teleport>

    <!-- 휴대폰: 탭 선택 화면. 태블릿, PC: 탭 레일(맨 위 검색) -->
    <PanelTabList v-if="isPhone && !tab" :groups="TAB_GROUPS" :dot="unsavedDot" @select="setTab" @search="searchOpen = true" />
    <PanelRail :groups="TAB_GROUPS" :current="tab" :label="T.tabsLabel" :dot="unsavedDot" @select="setTab" @search="searchOpen = true" />

    <!-- 새 페이지가 아래에서 미끄러져 들어오는 동안만 세로로 자른다. 자르지 않으면 아래로 삐져나간 부분이 스크롤바를 잠깐 만들어 화면이 덜컥인다(clip은 스크롤 영역을 만들지 않는다).
         늘 자르면 포커스 링까지 잘린다. 재생 바 밑으로 내려간 창 끝이 잘리지 않게 자르는 상자를 재생 바 높이만큼 아래로 넓힌다 -->
    <!-- 휴대폰의 탭 선택 화면 동안에도 제거하지 않고 숨긴다(저장하지 않은 편집, 로그, 스크롤을 지킨다) -->
    <div v-show="tab" class="@container/content flex-1 min-w-0" :class="sliding && pageDir === 'down' && 'overflow-y-clip pb-(--player) -mb-(--player)'" :data-dir="pageDir">
      <!-- 탭. 카드가 늘어나 한 화면에 다 두면 찾기 어렵다.
           v-if가 아니라 v-show인 이유: 로그 뷰어의 누적 로그와 스크롤 위치가 탭을 오갈 때 날아가면 안 된다. -->
      <div class="admin-page" v-show="tab === 'status'">
        <BotStatus v-if="status && statusDone" v-model:query="statusQuery" :status="status" :updated-at="statusAt" :stale="statusStale" @open-logs="setTab('logs')" @open-db="setTab('db')" @open-connection="openConnection" />
        <PageError v-else-if="!loading && !status" icon="cloud_off" :text="T.failed.status" class="min-h-96" />
        <!-- 봇 상태를 처음 읽는 동안: 요약 카드와 연결 카드의 뼈대(나머지 탭은 기다리지 않고 바로 연다) -->
        <div v-else-if="statusShown" class="flex flex-col gap-(--gap-in)" role="progressbar" :aria-label="text.common.loading">
          <section class="pane rounded-(--r-window) p-(--pad-window) flex flex-col gap-4">
            <div class="flex items-center gap-4">
              <span class="bone size-12 shrink-0 rounded-md"></span>
              <span class="flex-1 flex flex-col gap-2"><span class="bone h-5 w-1/3 rounded-full" style="--i: 0.5"></span><span class="bone h-3.5 w-1/4 rounded-full" style="--i: 1"></span></span>
            </div>
            <div class="flex flex-wrap gap-2"><span v-for="i in 5" :key="i" class="bone h-8 w-32 rounded-full" :style="{ '--i': 1 + i * 0.5 }"></span></div>
            <span class="bone h-24 rounded-(--r-inner)" style="--i: 3"></span>
          </section>
          <BaseCard icon="hub" :title="text.status.links">
            <div class="grid grid-cols-1 @4xl/content:grid-cols-2 gap-x-10 gap-y-3">
              <div v-for="i in 8" :key="i" class="flex items-center gap-3 h-6"><span class="bone size-5 shrink-0 rounded-full" :style="{ '--i': 2 + i * 0.5 }"></span><span class="bone h-3.5 w-28 rounded-full" :style="{ '--i': 2.5 + i * 0.5 }"></span><span class="bone h-3 w-12 ml-auto rounded-full" :style="{ '--i': 3 + i * 0.5 }"></span></div>
            </div>
          </BaseCard>
        </div>
      </div>

      <div class="admin-page" v-show="tab === 'info'">
        <BotInfo v-if="status && statusDone" :status="status" />
        <PageError v-else-if="!loading && !status" icon="cloud_off" :text="T.failed.status" class="min-h-96" />
        <section v-else-if="statusShown" class="term-border pane rounded-(--r-window) p-(--pad-window) min-h-[calc(var(--desk-h)-var(--gap-out)*2)] -mb-(--player)" role="progressbar" :aria-label="text.common.loading">
          <span class="bone block h-4 w-1/3 rounded-full"></span>
          <div class="mt-6 flex gap-6">
            <span class="bone size-40 shrink-0 rounded-md" style="--i: 0.5"></span>
            <span class="flex-1 grid grid-cols-1 @4xl/content:grid-cols-2 gap-4">
              <span v-for="i in 4" :key="i" class="bone h-36 rounded-md" :style="{ '--i': 1 + i * 0.5 }"></span>
            </span>
          </div>
        </section>
      </div>

      <div class="admin-page" v-show="tab === 'logs'">
        <LiveLogs :logs="logs" :connected="sseConnected" :connecting="logsConnecting" :server-level="status?.logLevel" :active="tab === 'logs'" @clear="logs = []" />
      </div>

      <div class="admin-page" v-show="tab === 'guilds'">
        <ServerManage v-model:query="guildQuery" :list="guilds" :failed="guildsFailed" @changed="onGuildsChanged" />
      </div>

      <!-- DB 브라우저(캐시 DB, 청취 기록). 저장공간 카드의 "캐시 DB" 버튼이 여기로 온다 -->
      <div class="admin-page" v-show="tab === 'db'">
        <DbBrowser v-if="opened.has('db')" ref="cacheDbEl" />
      </div>

      <div class="admin-page" v-show="tab === 'autoplay'">
        <!-- settings.db의 "genres" 문서 -->
        <ConfigGenres v-if="opened.has('autoplay')" />
      </div>

      <div class="admin-page" v-show="tab === 'presence'">
        <!-- settings.db의 "status" 문서 -->
        <ConfigPresence v-if="opened.has('presence')" />
      </div>

      <!-- 디스플레이: 디스코드에서 봇이 보이는 모습(운영 설정값의 표시 그룹), 파비콘 -->
      <div class="admin-page" v-show="tab === 'appearance'">
        <ConfigTunables v-if="opened.has('appearance')" :groups="groupsIn('appearance')" tab="appearance" :can-restart="status?.env.launcher ?? false" class="mb-(--gap-in)" />
        <ConfigAppearance v-if="opened.has('appearance')" />
      </div>

      <!-- 앱 이모지: 운영자가 올려 음성 상태, 자동재생 장르, 공지에 쓰는 이모지와 봇 아이콘 -->
      <div class="admin-page" v-show="tab === 'emojis'">
        <AppEmojiCard v-if="opened.has('emojis')" />
      </div>

      <div class="admin-page" v-show="tab === 'ai'">
        <!-- settings.db의 "ai", "ai-prompt" 문서. API 키는 비밀 테이블에 있고 여기로 내려오지 않는다 -->
        <ConfigAI v-if="opened.has('ai')" :active="tab === 'ai'" />
      </div>

      <!-- 설정: 봇 운영자, 운영 설정값(다른 탭에 둔 그룹은 빼고), 설정 표시, 연령 제한 콘텐츠, 디스코드 명령 -->
      <div class="admin-page" v-show="tab === 'settings'">
        <ConfigOperators v-if="opened.has('settings')" class="mb-(--gap-in)" />
        <ConfigConnection v-if="opened.has('settings')" class="mb-(--gap-in)" />
        <ConfigTunables v-if="opened.has('settings')" :groups="groupsIn('settings')" tab="settings" :can-restart="status?.env.launcher ?? false">
          <!-- 로그인 기기 접속 지역 데이터의 버전, 업데이트 -->
          <template v-if="LOG_LANGUAGES.length > 1" #in-language><ConfigLogLanguage class="mt-4" :can-restart="status?.env.launcher ?? false" /></template>
          <template #in-geoip><ConfigGeoip class="mt-4" /></template>
        </ConfigTunables>
        <ConfigVisibility v-if="opened.has('settings')" class="mt-(--gap-in)" />
        <ConfigAgeContent v-if="opened.has('settings')" class="mt-(--gap-in)" />
        <ConfigCommands v-if="opened.has('settings')" class="mt-(--gap-in)" />
      </div>

      <!-- 재생: 운영 설정값의 대기열 및 나가기, 오디오 캐시, 유튜브, SponsorBlock, 재생 스트림 그룹 -->
      <div class="admin-page" v-show="tab === 'playback'">
        <ConfigTunables v-if="opened.has('playback')" :groups="groupsIn('playback')" tab="playback" :can-restart="status?.env.launcher ?? false" />
      </div>

      <!-- 업데이트: 외부 도구(yt-dlp)의 버전, 업데이트, 외부 프로그램 이전 버전 삭제 -->
      <div class="admin-page" v-show="tab === 'update'">
        <ConfigYtdlp v-if="opened.has('update')" ref="ytdlpEl" />
        <ConfigBgutil v-if="opened.has('update')" ref="bgutilEl" :can-restart="status?.env.launcher ?? false" class="mt-(--gap-in)" />
        <ConfigToolVersions v-if="opened.has('update')" ref="versionsEl" class="mt-(--gap-in)" />
      </div>

      <!-- 연령 제한: 연령 제한 콘텐츠를 켰을 때만 있는 탭. 연령 제한 영상을 다운로드할 때 쓰는 쿠키, 계정 정보 -->
      <div class="admin-page" v-show="tab === 'age'">
        <ConfigTunables v-if="opened.has('age')" :groups="groupsIn('age')" tab="age" :can-restart="status?.env.launcher ?? false">
          <!-- 유튜브 쿠키는 쿠키 출처가 파일일 때만 쓸모가 있다. 쿠키 출처 항목에 선택한 값(저장 전 포함)을 따른다. 값은 쓰기 전용이라 여기로 내려오지 않는다 -->
          <template #in-ageyoutube><ConfigCookies v-if="cookieFile" class="mt-4" /></template>
        </ConfigTunables>
      </div>

      <!-- API 키: 바깥 서비스 키. 값은 쓰기 전용이라 여기로 내려오지 않는다 -->
      <div class="admin-page" v-show="tab === 'keys'">
        <ConfigServiceKeys v-if="opened.has('keys')" />
      </div>

      <!-- 백업: 설정 내보내기, 불러오기, 스냅샷. 비밀은 암호문 그대로만 오간다 -->
      <div class="admin-page" v-show="tab === 'backup'">
        <ConfigArchive v-if="opened.has('backup')" />
        <ConfigSnapshots v-if="opened.has('backup')" :can-restart="status?.env.launcher ?? false" class="mt-(--gap-in)" />
        <ConfigUserErase v-if="opened.has('backup')" class="mt-(--gap-in)" />
        <ConfigReset v-if="opened.has('backup')" class="mt-(--gap-in)" />
      </div>

      <div class="admin-page" v-show="tab === 'dev'">
        <DevOptions v-if="opened.has('dev')" />
      </div>
      <!-- 저장 바 하나. 어느 탭에서 고쳤든 떠 있고, 고친 편집기를 모두 저장하거나 되돌린다 -->
      <SaveDock :dirty="dockDirty" :saving="dockSaving" :blocked="blockedTabs.length > 0" :blocked-tip="blockedTabs.length ? text.editor.fixFirstIn(blockedTabs.join(', ')) : ''" :restart="dockRestart" @save="saveEverything()" @save-restart="saveEverythingAndRestart" @revert="revertAll" />
    </div>

    <!-- 봇 다시 시작 창(패널에 하나) -->
    <BotRestartDialog />
    <PanelSearchDialog v-model="searchOpen" :title="T.searchTitle" :entries="searchList" @pick="goSearch" />
    <ConfirmDialog :model-value="leaveOpen" icon="edit_off" :title="T.leaveConfirm.title" :body="T.leaveConfirm.body" :confirm-label="T.leaveConfirm.confirm" @update:model-value="(v) => !v && answerLeave(false)" @confirm="answerLeave(true)" />
  </div>
</template>

<script setup lang="ts">
import { live, blocked } from "../composables/session.ts";
import { checkSession, withUid } from "../stores/user.ts";
import { notifyProblem } from "../composables/toasts.ts";
import { ref, shallowRef, computed, watch, watchEffect, onMounted, onUnmounted, defineAsyncComponent } from "vue";
import { eventLink } from "../utils/event-link.ts";
import { unsaved, unsavedIn } from "../composables/unsaved.ts";
import { readStored, writeStored } from "../utils/storage.ts";
import { useMediaQuery } from "@vueuse/core";
import { shell } from "../shell/shell-state.ts";
import { TOPBAR_BTN } from "../utils/topbar.ts";
import { PHONE_QUERY } from "../utils/breakpoints.ts";
import { singlePane } from "../composables/list-detail.ts";
import { goUp, pushDown } from "../utils/up-nav.ts";
import { onBeforeRouteLeave, useRoute, useRouter } from "vue-router";
import axios from "axios";
import ConfirmDialog from "../components/ConfirmDialog.vue";
import Icon from "../components/BaseIcon.vue";
import BotStatus from "../components/BotStatus.vue";
import BotInfo from "../components/BotInfo.vue";
import BaseCard from "../components/BaseCard.vue";
import PageError from "../components/PageError.vue";
import { useDelayedBusy } from "../composables/delayed-busy.ts";
import ServerManage from "../components/ServerManage.vue";
import LiveLogs from "../components/LiveLogs.vue";
import ConfigCookies from "../components/ConfigCookies.vue";
import ConfigTunables from "../components/ConfigTunables.vue";
import SaveDock from "../components/SaveDock.vue";
import { revertAll, saveAll, saveTargets, tabAfterFailure } from "../composables/save-targets.ts";
import { askRestart } from "../composables/bot-restart.ts";
import { groupsIn } from "../../../src/rules/tunables.ts";
import { draft as tunableDraft } from "../composables/tunables.ts";
import { ringWhenShown } from "../utils/focus-ring.ts";
import ConfigGeoip from "../components/ConfigGeoip.vue";
import ConfigLogLanguage from "../components/ConfigLogLanguage.vue";
import { LOG_LANGUAGES } from "../../../src/infra/log/language.ts";
import type YtdlpPanel from "../components/ConfigYtdlp.vue";
import type ToolVersionsPanel from "../components/ConfigToolVersions.vue";
import type BgutilPanel from "../components/ConfigBgutil.vue";
import type { VendorReply } from "../../../src/dashboard/contract/admin.ts";
import type { BgutilCardStatus } from "../../../src/sources/bgutil/status-types.ts";
import type { RestartReason } from "../composables/bot-restart.ts";
import { autoplayOn, loadAutoplaySwitch } from "../composables/autoplay-switch.ts";
import { ageContent, loadAgeContent } from "../composables/age-content.ts";
import { loadPanelPrefs } from "../composables/advanced-settings.ts";
import type DbBrowserPanel from "../components/DbBrowser.vue";
import BotRestartDialog from "../components/BotRestartDialog.vue";
import PanelSearchDialog from "../components/PanelSearchDialog.vue";
import PanelRail from "../components/PanelRail.vue";
import PanelTabList from "../components/PanelTabList.vue";
import { searchEntries } from "../composables/admin-search.ts";
import type { SearchEntry } from "../composables/panel-search.ts";
import { DETAIL_PARAM } from "../utils/search-marks.ts";
import { devOptions } from "../composables/dev-options.ts";
import { SHOWN_LINES, type LogGap, type WireEntry } from "../../../src/infra/log/levels.ts";
import type { LogRow } from "../utils/log-rows.ts";
import { COUNTS_ONLY, GUILD_QUERY, STATUS_QUERY, guildParams, statusParams, type AdminGuilds, type AdminStatus, type GuildQuery, type StatusQuery } from "../../../src/dashboard/contract/admin.ts";
import { replyOrder } from "../utils/reply-order.ts";
import type { IconName } from "../icons.ts";
import { text } from "../text/index.ts";
const T = text.admin;

/** group: 레일에서 선으로(휴대폰 탭 선택 화면은 창으로) 나누는 그룹. 그룹 이름은 쓰지 않는다 */
type Tab = { id: string; label: string; icon: IconName; group: "status" | "config" | "outside" | "autoplay" | "watch" | "backup" | "dev" };

// ── 탭 ────────────────────────────────────────────────────────────────────────
// 선택은 새로고침을 넘겨 유지한다. 권한 수준을 바꾸면 페이지가 다시 로드되는데 그때마다
// 첫 탭으로 튕기면 쓰기 나쁘다.
const ALL_TABS = computed<Tab[]>(() => [
  { id: "status", label: T.tabs.status, icon: "smart_toy", group: "status" },
  { id: "settings", label: T.tabs.settings, icon: "tune", group: "config" },
  { id: "playback", label: T.tabs.playback, icon: "play_circle", group: "config" },
  { id: "keys", label: T.tabs.keys, icon: "key", group: "config" },
  { id: "age", label: T.tabs.age, icon: "no_adult_content", group: "config" },
  // id를 "status"로 못 쓴다. 맨 위 "봇 상태" 탭이 이미 쓰고 있다
  { id: "appearance", label: T.tabs.appearance, icon: "palette", group: "outside" },
  { id: "emojis", label: T.tabs.emojis, icon: "add_reaction", group: "outside" },
  { id: "presence", label: T.tabs.presence, icon: "headphones", group: "outside" },
  { id: "autoplay", label: T.tabs.autoplay, icon: "music_note", group: "autoplay" },
  { id: "ai", label: T.tabs.ai, icon: "campaign", group: "autoplay" },
  { id: "guilds", label: T.tabs.guilds, icon: "public", group: "watch" },
  { id: "db", label: T.tabs.db, icon: "database", group: "watch" },
  { id: "logs", label: T.tabs.logs, icon: "queue_music", group: "watch" },
  { id: "backup", label: T.tabs.backup, icon: "settings_backup_restore", group: "backup" },
  { id: "update", label: T.tabs.update, icon: "system_update_alt", group: "dev" },
  { id: "info", label: T.tabs.info, icon: "info", group: "dev" },
  { id: "dev", label: T.tabs.dev, icon: "build", group: "dev" },
]);
const TABS = computed(() => ALL_TABS.value.filter((t) => (t.id !== "age" || ageContent.value.enabled) && (t.id !== "ai" || aiTabShown.value) && (t.id !== "dev" || devOptions.value)));
// AI 보조는 자동재생에서만 쓴다. 자동재생을 꺼도 저장하지 않은 편집이 남아 있으면 저장하거나 되돌릴 수 있게 남긴다
const aiTabShown = computed(() => autoplayOn.value || targets.value.some((one) => one.tab === "ai" && one.dirty.value));
// 저장 바: 고친 편집기를 탭 순서대로 저장한다. 하나가 실패하면 멈추고 그 탭으로 이동한다.
// 지금 탭에 문제가 있으면 이동하지 않는다(setTab은 지금 탭을 받으면 상세를 닫는다)
const targets = computed(() => [...saveTargets]);
const savingAll = ref(false);
const dockDirty = computed(() => targets.value.some((one) => one.dirty.value));
const dockSaving = computed(() => savingAll.value || targets.value.some((one) => one.saving.value));
// 검사에 걸린 값이 있는 탭(고친 편집기만). 하나라도 있으면 일부만 저장하지 않게 저장을 막는다
const blockedTabs = computed(() => [...new Set(targets.value.filter((one) => one.dirty.value && one.blocked?.value).map((one) => ALL_TABS.value.find((t) => t.id === one.tab)?.label ?? one.tab))]);
const dockRestart = computed(() => (status.value?.env.launcher ?? false) && targets.value.some((one) => one.dirty.value && one.restart?.value));

async function saveEverything(restarting = false) {
  savingAll.value = true;
  try {
    const failed = await saveAll(
      ALL_TABS.value.map((t) => t.id),
      restarting,
    );
    const to = failed && tabAfterFailure(failed, tab.value);
    if (to) setTab(to);
    return !failed;
  } finally {
    savingAll.value = false;
  }
}

async function saveEverythingAndRestart() {
  if (!(await saveEverything(true))) return;
  const [why, bgutil] = await restartQuestion();
  askRestart(why, bgutil);
}

// 저장한 뒤의 물음. POToken 서버 사용이 켜져 있는데 bgutil이 없으면 설치를 시작(재시도)해 두고 bgutil 물음을,
// 아니면 보통의 저장 물음을 고른다. 상태를 읽거나 설치를 시작하지 못했으면 알리고 저장 물음으로 둔다
async function restartQuestion(): Promise<[RestartReason, BgutilCardStatus | null]> {
  try {
    const now = (await axios.get<VendorReply>("/api/admin/vendor")).data.status.bgutil;
    if (!now.enabled || now.installed) return ["save", null];
    const after = now.job ? now : (await axios.post<VendorReply>("/api/admin/vendor/bgutil/install")).data.status.bgutil;
    return ["bgutil", after];
  } catch (e) {
    notifyProblem(e, T.failed.bgutil);
    return ["save", null];
  }
}

// 연령 제한 탭의 쿠키 카드를 표시할지: 쿠키 출처 항목에 선택한 값이 파일인가
const cookieFile = computed(() => (tunableDraft.value.COOKIES_SOURCE ?? "").trim().toLowerCase() === "file");
// 패널 검색: 팝업이 열려 있는 동안만 목록을 만든다(보이는 탭, 운영 설정값의 표시 조건을 따른다). 고르면 그 탭으로 가서 항목을 표시한다
const searchList = computed(() => (searchOpen.value ? searchEntries(TABS.value) : []));
function goSearch(entry: SearchEntry) {
  const param = TAB_PARAM[entry.tab];
  // 상세 화면 안의 항목: 다른 탭의 상세 표식은 지우고 그 탭과 상세를 함께 연다
  if (entry.open && param) {
    const query = Object.fromEntries(Object.entries(route.query).filter(([k]) => !Object.values(TAB_PARAM).includes(k)));
    void pushDown(router, route, { query: { ...query, tab: entry.tab, [param]: entry.open } });
  } else setTab(entry.tab);
  // 안쪽 여백이 없는 행(설정 항목)은 표시기를 넓게 띄운다
  if (entry.target) ringWhenShown(entry.target, { offset: "auto" });
}
// 봇 상태 탭의 토큰 거절 안내에서 접속 정보 카드로
function openConnection() {
  setTab("settings");
  ringWhenShown('[data-search="connection"]', { offset: "auto" });
}
const TAB_KEY = "admin:tab";
const savedTab = readStored(TAB_KEY);
// 목록, 상세 편집기의 탭은 선택한 항목을 주소에 둔다(composables/list-detail). 주소에 그 표식이 있으면 그 탭으로 연다
const TAB_PARAM = DETAIL_PARAM;
const route = useRoute();
const router = useRouter();
// 휴대폰(md 아래)은 탭을 선택하지 않았으면 탭 선택 화면
const isPhone = useMediaQuery(PHONE_QUERY);
const searchOpen = ref(false);
const tab = computed<string | null>(() => {
  const q = route.query.tab;
  if (typeof q === "string" && TABS.value.some((t) => t.id === q)) return q;
  const byParam = Object.keys(TAB_PARAM).find((id) => route.query[TAB_PARAM[id]]);
  if (byParam && TABS.value.some((t) => t.id === byParam)) return byParam;
  if (isPhone.value) return null;
  return savedTab && TABS.value.some((t) => t.id === savedTab) ? savedTab : "status";
});
// 설정 편집기는 처음 연 때 만들고 그 뒤로는 숨기기만 한다. 탭을 옮겨도 저장하지 않은 편집이 남는다
const opened = ref(new Set(tab.value ? [tab.value] : []));
// 연 탭은 만들어 두고, 다음에 열 탭으로 기억한다
watch(
  tab,
  (id) => {
    if (id && !opened.value.has(id)) opened.value = new Set(opened.value).add(id);
    if (id) writeStored(TAB_KEY, id);
  },
  { immediate: true },
);
// 개발자 옵션 탭에서 개발자 옵션을 끄면 그 탭이 사라져 지난번 탭이나 첫 탭으로 넘어가므로, 켜는 곳(봇 정보 탭)으로 옮긴다
watch(tab, (now, before) => {
  if (before === "dev" && now !== "dev" && !devOptions.value) void router.replace({ query: { ...route.query, tab: "info" } });
});
// 언어를 바꾸면 탭 이름도 바뀐다
watchEffect(() => (shell.subtitle = ALL_TABS.value.find((t) => t.id === tab.value)?.label ?? ""));
onUnmounted(() => (shell.subtitle = ""));

// 탭을 옮기면 내용이 레일 순서 방향으로 미끄러져 들어온다(아래 탭이면 아래에서 위로). 숨겨 둔 탭이 다시 보일 때 애니메이션이 새로 돈다
const pageDir = ref<"down" | "up">("down");
// 미끄러지는 동안(page-in 460ms, style.css). 처음 열 때도 한 번 돈다
const sliding = ref(true);
let slideTimer = window.setTimeout(() => (sliding.value = false), 520);
function slide() {
  sliding.value = true;
  clearTimeout(slideTimer);
  slideTimer = window.setTimeout(() => (sliding.value = false), 520);
}

// 탭을 옮기면 방문 기록을 하나 쌓는다. 떠나는 탭의 표식(?genre= 등)은 제거한다(남기면 뒤로가기가 다른 탭에서 그 편집을 되살린다)
function setTab(id: string) {
  // 지금 탭을 다시 누르면 상세를 닫고 그 탭의 첫 화면으로 간다
  if (id === tab.value) return closeDetail();
  const query = Object.fromEntries(Object.entries(route.query).filter(([k]) => !Object.values(TAB_PARAM).includes(k) || k === TAB_PARAM[id]));
  void pushDown(router, route, { query: { ...query, tab: id } });
}
// 위 막대 ← (화면 안에 따로 "목록으로"를 두지 않는다): 늘 상위로(utils/up-nav). 상세 표식(?genre= 등)이 있으면 그것을 제거해 목록으로,
// 없으면 탭을 제거해 선택 화면으로 간다.
// 누른 뒤 화면이 바뀔 때까지 다시 누른 것은 무시한다(두 단계 건너뜀 막기)
let backing = false;
watch(
  () => route.fullPath,
  () => (backing = false),
);
function goBack() {
  if (backing) return;
  backing = true;
  // 화면이 안 바뀌는 경우(되돌릴 기록이 없는 등)에도 다시 누를 수 있게
  window.setTimeout(() => (backing = false), 1000);
  if (detailParam.value && route.query[detailParam.value]) return closeDetail();
  const drop = ["tab", ...Object.values(TAB_PARAM)];
  void goUp(router, { query: Object.fromEntries(Object.entries(route.query).filter(([k]) => !drop.includes(k))) });
}
// 지금 탭의 상세 표식(?genre= 등)
const detailParam = computed(() => (tab.value ? TAB_PARAM[tab.value] : undefined));
// 1열로 상세를 보고 있는지(태블릿에서도 위 막대 ← 를 표시한다, composables/list-detail의 singlePane)
const detailOpen = computed(() => Boolean(detailParam.value && route.query[detailParam.value] && singlePane[detailParam.value]));
// 상세를 닫고 목록(첫 화면)으로: 늘 상위로(목록에서 연 상세면 기록을 무르고, 아니면 표식만 제거한다)
function closeDetail() {
  const param = detailParam.value;
  if (!param || !route.query[param]) return;
  void goUp(router, { query: Object.fromEntries(Object.entries(route.query).filter(([k]) => k !== param)) });
}
watch(tab, (now, before) => {
  if (!now || !before || now === before) return;
  const list = ALL_TABS.value.map((t) => t.id);
  pageDir.value = list.indexOf(now) < list.indexOf(before) ? "up" : "down";
  slide();
});

// 저장하지 않은 설정이 있으면 페이지를 떠날 때 묻는다. 다른 화면으로는 대시보드의 확인 대화상자로, 창 닫기, 새로고침은 브라우저가 묻는다(beforeunload)
const leaveOpen = ref(false);
let leaveAnswer: ((go: boolean) => void) | null = null;
onBeforeRouteLeave(() => {
  if (!unsaved.size) return;
  leaveOpen.value = true;
  return new Promise<boolean>((resolve) => (leaveAnswer = resolve));
});
/** 확인 대화상자의 답(떠나기, 취소, 바깥 누르기) */
function answerLeave(go: boolean) {
  leaveOpen.value = false;
  leaveAnswer?.(go);
  leaveAnswer = null;
}
function onBeforeUnload(e: BeforeUnloadEvent) {
  if (!unsaved.size) return;
  e.preventDefault();
  e.returnValue = "";
}

// ── 봇 상태 ───────────────────────────────────────────────

// 봇 상태를 처음 읽는 중(상태, 정보 탭만 기다린다)
const loading = ref(true);
const { shown: statusShown, done: statusDone } = useDelayedBusy(loading);
// 봇 상태. 불러오기 전에는 없다. statusAt: 마지막으로 불러온 때, statusStale: 마지막 요청이 실패했다(아래 값은 statusAt의 것)
const status = ref<AdminStatus | null>(null);
const statusAt = ref<number | null>(null);
const statusStale = ref(false);
// 상태 탭 목록(플레이어, 자식 프로세스)의 구간, 필터링, 정렬. 정보 탭은 개수만 받는다
const statusQuery = shallowRef<StatusQuery>(STATUS_QUERY);
const statusAsk = () => (tab.value === "info" ? COUNTS_ONLY : statusQuery.value);
const statusOrder = replyOrder();

const TAB_GROUPS = computed(() => (["status", "config", "outside", "autoplay", "watch", "backup", "dev"] as const).map((g) => TABS.value.filter((t) => t.group === g)).filter((g) => g.length > 0));

// 탭 아이콘의 점: 저장하지 않은 편집이 있는 탭
const unsavedDot = (id: string) => (unsavedIn(id) ? T.unsavedTab : null);

// 최신 요청의 응답만 반영한다. 보낸 뒤 쿼리가 바뀌었으면(정보 탭의 개수만 받기가 상태 탭으로 바꾼 뒤 도착) 그 응답도 반영하지 않는다.
// poll: 3초 폴링이면 받는 중일 때 건너뛴다(그 밖의 받기는 기다리지 않는다)
async function fetchStatus(poll = false) {
  if (poll && statusOrder.busy()) return;
  const asked = statusAsk();
  const n = statusOrder.send();
  try {
    const res = await axios.get<AdminStatus>("/api/admin/status", { params: statusParams(asked) });
    if (!statusOrder.settle(n, asked === statusAsk())) return;
    status.value = res.data;
    statusAt.value = Date.now();
    statusStale.value = false;
    loading.value = false;
  } catch (e) {
    if (!statusOrder.settle(n, asked === statusAsk())) return;
    statusStale.value = true;
    // 3초마다 요청한다. 같은 원인으로 실패하면 알림은 하나만 남는다
    notifyProblem(e, T.failed.status);
    loading.value = false;
  }
}
watch(statusQuery, () => {
  if (tab.value === "status" && live()) void fetchStatus();
});

// ── 서버 관리 ─────────────────────────────────────────
// 서버 목록은 쿼리(구간, 검색, 재생 중만, 정렬)로 필터링된 구간만 받는다
// 처음 읽기 전에는 null(서버 없음으로 보이지 않게)
const guilds = ref<AdminGuilds | null>(null);
const guildsFailed = ref(false);
const guildQuery = shallowRef<GuildQuery>(GUILD_QUERY);
const guildOrder = replyOrder();
async function fetchGuilds(poll = false) {
  if (poll && guildOrder.busy()) return;
  const asked = guildQuery.value;
  const n = guildOrder.send();
  try {
    const res = await axios.get<AdminGuilds>("/api/admin/guilds", { params: guildParams(asked) });
    if (guildOrder.settle(n, asked === guildQuery.value)) {
      guilds.value = res.data;
      guildsFailed.value = false;
    }
  } catch (e) {
    if (guildOrder.settle(n, asked === guildQuery.value)) {
      notifyProblem(e, T.failed.guilds);
      if (!guilds.value) guildsFailed.value = true;
    }
  }
}
watch(guildQuery, () => {
  if (tab.value === "guilds" && live()) void fetchGuilds();
});

// 서버에서 나갔으면 목록과 봇 상태(서버 수, 플레이어)를 다시 읽는다
function onGuildsChanged() {
  void Promise.all([fetchGuilds(), fetchStatus()]);
}

// ── 로그 보기 ──────────────────────────────────────────────
const logs = ref<LogRow[]>([]);
const sseConnected = ref(false);
// 연결을 열고 첫 응답(열림, 끊김)을 아직 받지 못했다
const logsConnecting = ref(false);
// 마지막으로 받은 줄의 SSE id("기동표.번호"). 다시 열 때 그 뒤부터 받는다
let lastLogEventId = "";
let lastLogId = 0;
// 연결할 때 쌓인 줄(KEPT_LINES)이 줄마다 따로 온다. 줄마다 목록을 다시 그리면 그만큼 그려 브라우저가 멎는다.
// 한 프레임 동안 모았다가 한 번에 반영한다
let pendingLogs: LogRow[] = [];
// 표시 줄(받지 못함, 다시 시작)의 key
let markSeq = 0;
let flushFrame: number | null = null;
function queueLog(entry: LogRow) {
  pendingLogs.push(entry);
  flushFrame ??= requestAnimationFrame(flushLogs);
}
function flushLogs() {
  flushFrame = null;
  const next = logs.value.concat(pendingLogs);
  pendingLogs = [];
  logs.value = next.length > SHOWN_LINES ? next.slice(-SHOWN_LINES) : next;
}

watch(tab, () => {
  poll(true); // 새 탭이 최대 한 주기 동안 옛 값을 보여주지 않도록
  syncLogs();
});

// 로그 연결은 로그 탭이 보일 때만 연다. 닫았다 다시 열면 마지막으로 받은 줄 뒤부터 받는다(서버가 KEPT_LINES 줄까지 들고 있고, 그 밖으로 밀려난 줄은 수만 받는다, infra/log/levels)
const wantLogs = () => tab.value === "logs" && live();
const logLink = eventLink({
  url: () => withUid(`/api/admin/logs/stream?after=${encodeURIComponent(lastLogEventId)}`),
  open: (url) => new EventSource(url, { withCredentials: true }),
  check: (quiet) => checkSession(quiet),
  onState: (state) => {
    sseConnected.value = state === "open";
    logsConnecting.value = false;
  },
  events: {
    // 봇을 다시 시작해 줄 번호가 처음부터다. 옛 실행의 줄은 두고 그 자리에 표시 줄을 넣는다
    reset: () => {
      lastLogId = 0;
      queueLog({ key: `mark-${++markSeq}`, mark: "restart" });
    },
    // 재연결했는데 이어 받을 줄이 서버가 쌓아 둔 줄 밖으로 밀려났다. 그 수를 표시 줄로
    gap: (e) => {
      const { missed } = JSON.parse(String(e.data)) as LogGap;
      queueLog({ key: `mark-${++markSeq}`, mark: "gap", missed });
    },
    message: (e) => {
      const entry = JSON.parse(String(e.data)) as WireEntry;
      lastLogEventId = e.lastEventId || lastLogEventId;
      if (entry.id <= lastLogId) return; // 이미 받은 줄
      lastLogId = entry.id;
      queueLog({ ...entry, key: e.lastEventId || String(entry.id) });
    },
  },
});
function syncLogs() {
  if (wantLogs()) {
    if (!sseConnected.value) logsConnecting.value = true;
    logLink.start();
  } else closeLogs();
}
function closeLogs() {
  logLink.stop();
  sseConnected.value = false;
  logsConnecting.value = false;
}

// ── 수명 ────────────────────────────────────────────────
// status는 실시간 값(uptime, 메모리, 자식 프로세스)이라 폴링한다. 디스코드 rate limit과 무관하고 보는 사람이 운영자 한 명이라
// 자식 프로세스가 뜨고 지는 것이 보이게 주기를 짧게 둔다. 탭이 숨겨지면 멈추고, 보이는 탭이 쓰지 않는 데이터는 받지 않는다.
const POLL_MS = 3000;
// 캐시 DB 탭은 크고 열 때만 그린다: 코드를 따로 불러온다
const DbBrowser = defineAsyncComponent(() => import("../components/DbBrowser.vue"));
const cacheDbEl = ref<InstanceType<typeof DbBrowserPanel> | null>(null);
// 관리 화면 청크에 크기 경고가 뜨지 않게, 탭을 열 때만 그리는 카드는 따로 불러온다. 첫 탭(봇 상태)과 여러 탭이 같이 쓰는 카드는 그대로 둔다
const ConfigGenres = defineAsyncComponent(() => import("../components/ConfigGenres.vue"));
const ConfigPresence = defineAsyncComponent(() => import("../components/ConfigPresence.vue"));
const ConfigAI = defineAsyncComponent(() => import("../components/ConfigAI.vue"));
const ConfigArchive = defineAsyncComponent(() => import("../components/ConfigArchive.vue"));
const ConfigSnapshots = defineAsyncComponent(() => import("../components/ConfigSnapshots.vue"));
const ConfigUserErase = defineAsyncComponent(() => import("../components/ConfigUserErase.vue"));
const ConfigReset = defineAsyncComponent(() => import("../components/ConfigReset.vue"));
const ConfigCommands = defineAsyncComponent(() => import("../components/ConfigCommands.vue"));
const ConfigVisibility = defineAsyncComponent(() => import("../components/ConfigVisibility.vue"));
const ConfigOperators = defineAsyncComponent(() => import("../components/ConfigOperators.vue"));
const ConfigConnection = defineAsyncComponent(() => import("../components/ConfigConnection.vue"));
const ConfigAgeContent = defineAsyncComponent(() => import("../components/ConfigAgeContent.vue"));
const ConfigAppearance = defineAsyncComponent(() => import("../components/ConfigAppearance.vue"));
const AppEmojiCard = defineAsyncComponent(() => import("../components/AppEmojiCard.vue"));
const DevOptions = defineAsyncComponent(() => import("../components/DevOptions.vue"));
const ConfigYtdlp = defineAsyncComponent(() => import("../components/ConfigYtdlp.vue"));
const ytdlpEl = ref<InstanceType<typeof YtdlpPanel> | null>(null);
const ConfigToolVersions = defineAsyncComponent(() => import("../components/ConfigToolVersions.vue"));
const versionsEl = ref<InstanceType<typeof ToolVersionsPanel> | null>(null);
const ConfigBgutil = defineAsyncComponent(() => import("../components/ConfigBgutil.vue"));
const ConfigServiceKeys = defineAsyncComponent(() => import("../components/ConfigServiceKeys.vue"));
const bgutilEl = ref<InstanceType<typeof BgutilPanel> | null>(null);
let timer: ReturnType<typeof setInterval> | null = null;
let visHandler: (() => void) | null = null;
// now: 탭을 바꿨거나 다시 보였다(받는 중이어도 바로 보낸다)
function poll(now = false) {
  if (tab.value === "status" || tab.value === "info") void fetchStatus(!now);
  else if (tab.value === "guilds") void fetchGuilds(!now);
  else if (tab.value === "db") void cacheDbEl.value?.checkChanged();
  // yt-dlp는 자동 업데이트로 봇이 켜진 채 버전이 바뀐다. 이전 버전 카드는 폴더 크기를 세느라 탭을 열거나 다시 보일 때만 읽는다
  else if (tab.value === "update") {
    void ytdlpEl.value?.refresh();
    // bgutil 설치가 백그라운드에서 끝났는지 다시 읽는다
    void bgutilEl.value?.refresh();
    if (now) void versionsEl.value?.refresh();
  }
}
function startPoll() {
  if (!timer) timer = setInterval(() => poll(), POLL_MS);
}
function stopPoll() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
let stopSessionWatch: (() => void) | null = null;
onMounted(() => {
  void loadPanelPrefs();
  void loadAgeContent();
  void loadAutoplaySwitch();
  // 첫 진입만은 탭과 무관하게 둘 다 받는다. 상태, 정보 탭의 뼈대가 fetchStatus를 기다린다.
  void fetchStatus();
  void fetchGuilds();
  // 탭이 숨거나 세션이 끝나면 폴링, 로그 연결을 접는다
  const onVisibility = () => {
    if (!live()) stopPoll();
    else {
      poll(true);
      startPoll();
    }
    syncLogs();
  };
  visHandler = onVisibility;
  document.addEventListener("visibilitychange", onVisibility);
  stopSessionWatch = watch(blocked, onVisibility);
  window.addEventListener("beforeunload", onBeforeUnload);
  if (live()) startPoll();
  syncLogs();
});
onUnmounted(() => {
  window.removeEventListener("beforeunload", onBeforeUnload);
  if (visHandler) {
    document.removeEventListener("visibilitychange", visHandler);
    visHandler = null;
  }
  stopSessionWatch?.();
  stopPoll();
  closeLogs();
});
</script>
