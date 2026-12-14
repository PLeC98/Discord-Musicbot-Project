<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 설정 페이지(/setting, 계정 메뉴의 설정). 운영자 패널과 같은 틀: 태블릿, PC는 왼쪽 탭 레일과 검색, 휴대폰은 탭을 고르지 않았으면 탭 선택 화면.
       화면 설정(밝기, 테마, 화면)은 이 브라우저에만 기억하고, 언어, 새 리캡 알림, 내 청취 기록, 로그인한 기기, 개인 데이터는 계정의 값이라 각 카드가 읽는다.
       선택한 탭은 주소 ?tab= 에 두고 옮길 때마다 방문 기록을 쌓는다(뒤로가기 = 앞의 탭, 휴대폰은 선택 화면) -->
  <div class="md:pt-(--gap-out) md:flex md:items-start md:gap-(--gap-in)">
    <Teleport to="#topbar-start" defer>
      <button v-if="isPhone && tab" type="button" :class="TOPBAR_BTN" :aria-label="text.common.back" @click="goBack"><Icon name="arrow_back" /></button>
    </Teleport>

    <PanelTabList v-if="isPhone && !tab" :groups="GROUPS" @select="setTab" @search="searchOpen = true" />
    <PanelRail :groups="GROUPS" :current="tab" :label="T.tabsLabel" @select="setTab" @search="searchOpen = true" />

    <div v-show="tab" class="@container/content flex-1 min-w-0" :data-dir="pageDir">
      <!-- 화면: 밝기, 테마, 화면 -->
      <div v-show="tab === 'display'" class="admin-page flex flex-col gap-(--gap-in)">
        <BaseCard icon="dark_mode" :title="text.shell.brightness" data-search="brightness">
          <div class="flex gap-0.5" role="group" :aria-label="text.shell.brightness">
            <button v-for="(m, i) in MODE_ITEMS" :key="m.mode" type="button" class="state-layer flex-1 h-10 flex items-center justify-center gap-2 text-label font-semibold cursor-pointer" :class="[segmentShape(mode === m.mode, i, MODE_ITEMS.length), mode === m.mode ? 'bg-secondary text-on-secondary' : 'bg-surface-highest text-on-surface-variant']" @click="setMode(m.mode)"><Icon :name="m.icon" :size="18" :fill="mode === m.mode" />{{ m.label }}</button>
          </div>
        </BaseCard>
        <BaseCard v-for="group in PREF_GROUPS" :key="group.title" :icon="group.icon" :title="group.title">
          <div class="flex flex-col">
            <label v-for="row in group.rows" :key="row.key" :data-search="`pref:${row.key}`" class="state-layer -mx-3 px-3 py-2 min-h-14 rounded-2xl flex items-center gap-4 cursor-pointer">
              <Icon :name="row.icon" :size="20" class="text-on-surface-variant" />
              <span class="flex-1 min-w-0">
                <span class="block text-body font-medium">{{ row.label }}</span>
                <span class="block text-label text-on-surface-variant">{{ row.desc }}</span>
              </span>
              <BaseSwitch :model-value="prefs[row.key]" @update:model-value="setPref(row.key, $event)" />
            </label>
          </div>
        </BaseCard>
      </div>

      <!-- 언어: 화면과 디스코드의 본인 응답이 같이 쓰는 계정 값. 언어가 하나면 탭이 없다 -->
      <div v-if="canChoose" v-show="tab === 'language'" class="admin-page">
        <BaseCard icon="language" :title="L.title" data-search="language">
          <div class="flex flex-wrap items-center gap-4">
            <span class="flex-1 min-w-48">
              <span class="block text-body font-medium">{{ L.mine }}</span>
              <span class="block text-label text-on-surface-variant">{{ L.appliesToDiscord }}</span>
            </span>
            <SingleSelect :model-value="wanted" :options="languageOptions" :disabled="saving" class="w-40 shrink-0" @update:model-value="pickLanguage" />
          </div>
        </BaseCard>
      </div>

      <!-- 알림: 새 리캡 알림(대시보드의 배너와 점) -->
      <div v-show="tab === 'notify'" class="admin-page">
        <BaseCard icon="music_history" :title="T.recapAnnounce.title" data-search="recap-announce"><RecapAnnounceSetting /></BaseCard>
      </div>

      <!-- 개인정보보호: 내 청취 기록, 로그인한 기기, 개인 데이터(받기, 계정 삭제) -->
      <div v-show="tab === 'privacy'" class="admin-page flex flex-col gap-(--gap-in)">
        <BaseCard icon="bar_chart" :title="T.listening.title" data-search="listening"><MyListening /></BaseCard>
        <BaseCard icon="computer" :title="T.devices.title" data-search="devices"><AccountDevices /></BaseCard>
        <BaseCard icon="person" :title="T.account.title" data-search="account"><AccountData /></BaseCard>
      </div>
    </div>

    <PanelSearchDialog v-model="searchOpen" :title="T.searchTitle" :entries="searchList" @pick="goSearch" />
  </div>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref, watch, watchEffect } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useMediaQuery } from "@vueuse/core";
import BaseCard from "../components/BaseCard.vue";
import BaseSwitch from "../components/BaseSwitch.vue";
import Icon from "../components/BaseIcon.vue";
import SingleSelect from "../components/SingleSelect.vue";
import MyListening from "../components/MyListening.vue";
import RecapAnnounceSetting from "../components/RecapAnnounceSetting.vue";
import AccountDevices from "../components/AccountDevices.vue";
import AccountData from "../components/AccountData.vue";
import PanelRail from "../components/PanelRail.vue";
import PanelTabList from "../components/PanelTabList.vue";
import PanelSearchDialog from "../components/PanelSearchDialog.vue";
import type { SearchEntry } from "../composables/panel-search.ts";
import { prefGroups, settingsSearchEntries } from "../composables/settings-search.ts";
import { canChoose, chooseLanguage, languageOptions, wanted, type Wanted } from "../composables/screen-language.ts";
import { notifyProblem } from "../composables/toasts.ts";
import { mode, prefs, setMode, setPref, type Mode } from "../theme/theme.ts";
import { segmentShape } from "../utils/segment.ts";
import { TOPBAR_BTN } from "../utils/topbar.ts";
import { PHONE_QUERY } from "../utils/breakpoints.ts";
import { ringWhenShown } from "../utils/focus-ring.ts";
import { goUp, pushDown } from "../utils/up-nav.ts";
import { readStored, writeStored } from "../utils/storage.ts";
import { shell } from "../shell/shell-state.ts";
import type { OptionValue } from "../utils/options.ts";
import type { PanelTab } from "../utils/panel-tabs.ts";
import type { IconName } from "../icons.ts";
import { text } from "../text/index.ts";
const T = text.settings;
const L = text.language;

const TABS = computed<PanelTab[]>(() => [{ id: "display", label: T.tabs.display, icon: "palette" }, ...(canChoose.value ? [{ id: "language", label: L.title, icon: "language" as const }] : []), { id: "notify", label: T.tabs.notify, icon: "notifications" }, { id: "privacy", label: T.tabs.privacy, icon: "lock" }]);
// 레일, 탭 목록의 묶음(구분선으로 나눈다)
const GROUPS = computed(() => [TABS.value.filter((t) => t.id !== "privacy"), TABS.value.filter((t) => t.id === "privacy")]);

const MODE_ITEMS = computed<Array<{ mode: Mode; label: string; icon: IconName }>>(() => [
  { mode: "dark", label: text.shell.modeDark, icon: "dark_mode" },
  { mode: "light", label: text.shell.modeLight, icon: "light_mode" },
  { mode: "system", label: text.shell.modeSystem, icon: "contrast" },
]);
const PREF_GROUPS = computed(prefGroups);

// 언어: 저장하는 동안 드롭다운을 막는다. 저장이 되어야 표시 언어가 바뀐다
const saving = ref(false);
async function pickLanguage(value: OptionValue) {
  saving.value = true;
  try {
    await chooseLanguage(value as Wanted, { signedIn: true });
  } catch (error) {
    notifyProblem(error, L.saveFailed);
  } finally {
    saving.value = false;
  }
}

// 탭: 주소 ?tab=. 휴대폰은 고르지 않았으면 탭 선택 화면, 태블릿과 PC는 지난번에 본 탭(없으면 첫 탭)
const route = useRoute();
const router = useRouter();
const isPhone = useMediaQuery(PHONE_QUERY);
const TAB_KEY = "settings:tab";
const savedTab = readStored(TAB_KEY);
const tab = computed<string | null>(() => {
  const q = route.query.tab;
  if (typeof q === "string" && TABS.value.some((t) => t.id === q)) return q;
  if (isPhone.value) return null;
  return savedTab && TABS.value.some((t) => t.id === savedTab) ? savedTab : "display";
});
watch(tab, (id) => id && writeStored(TAB_KEY, id), { immediate: true });
function setTab(id: string) {
  if (id !== tab.value) void pushDown(router, route, { query: { ...route.query, tab: id } });
}
// 위 막대 ←: 탭 선택 화면으로(휴대폰)
function goBack() {
  void goUp(router, { query: Object.fromEntries(Object.entries(route.query).filter(([k]) => k !== "tab")) });
}
watchEffect(() => (shell.subtitle = TABS.value.find((t) => t.id === tab.value)?.label ?? ""));
onUnmounted(() => (shell.subtitle = ""));

// 탭을 옮기면 내용이 레일 순서 방향에서 미끄러져 들어온다(운영자 패널과 같다)
const pageDir = ref<"down" | "up">("down");
watch(tab, (now, before) => {
  if (!now || !before || now === before) return;
  const list = TABS.value.map((t) => t.id);
  pageDir.value = list.indexOf(now) < list.indexOf(before) ? "up" : "down";
});

// 검색: 팝업이 열려 있는 동안만 목록을 만든다. 고르면 그 탭으로 가서 항목을 표시한다
const searchOpen = ref(false);
const searchList = computed(() => (searchOpen.value ? settingsSearchEntries(TABS.value) : []));
function goSearch(entry: SearchEntry) {
  setTab(entry.tab);
  if (entry.target) ringWhenShown(entry.target, { offset: "auto" });
}
</script>
