<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 설정 페이지의 로그인한 기기 목록. 접속 지역을 IP 지역 DB로 표시했으면 맨 아래 줄 왼쪽에 출처 링크(DB-IP 라이선스가 요구한다) -->
  <div class="flex flex-col">
    <p v-if="loadError" class="text-label text-error py-2">{{ loadError }}</p>
    <!-- 읽는 동안: 기기 줄의 뼈대 -->
    <div v-if="skeletonShown" class="flex flex-col" role="progressbar" :aria-label="text.common.loading">
      <div v-for="i in 2" :key="i" class="py-2 min-h-14 flex items-center gap-4">
        <span class="bone size-5 rounded-full" :style="{ '--i': i - 1 }"></span>
        <span class="flex-1 flex flex-col gap-1.5"><span class="bone h-3.5 w-40 rounded-full" :style="{ '--i': i - 0.5 }"></span><span class="bone h-3 w-28 rounded-full" :style="{ '--i': i }"></span></span>
      </div>
    </div>
    <template v-else-if="loaded">
      <div v-for="d in devices" :key="d.id" class="-mx-3 px-3 py-2 min-h-14 rounded-2xl flex items-center gap-4">
        <Icon :name="ICON[d.kind ?? 'unknown']" :size="20" class="text-on-surface-variant" />
        <span class="flex-1 min-w-0">
          <span class="flex items-center gap-2 text-body font-medium"
            ><span class="truncate">{{ d.known ? T.name(d.browser, d.os) || T.unknown : T.unknown }}</span
            ><span v-if="d.current" class="shrink-0 px-2 rounded-full text-label font-semibold bg-secondary-container text-on-secondary-container">{{ T.current }}</span></span
          >
          <span class="block text-label text-on-surface-variant truncate" v-tooltip="cityOf(d)">{{ subOf(d) }}</span>
        </span>
        <BaseButton v-if="!d.current" variant="ghost" size="sm" :disabled="busy" @click="signOut(d)">{{ T.signOut }}</BaseButton>
      </div>
    </template>
    <!-- 목록을 못 읽었어도 다른 기기 로그아웃은 할 수 있다. 읽는 동안만 숨긴다 -->
    <div v-if="!skeletonShown && (loaded || loadError)" class="flex flex-wrap items-center gap-x-3 gap-y-2 pt-2">
      <a v-if="geoip" href="https://db-ip.com" target="_blank" rel="noopener noreferrer" class="whitespace-nowrap text-xs text-on-surface-variant hover:underline">{{ T.attribution }}</a>
      <BaseButton variant="danger" size="sm" class="ml-auto" :disabled="busy" @click="askOthers">{{ T.signOutOthers }}</BaseButton>
    </div>
    <ConfirmDialog v-model="asking" icon="logout" :title="T.confirmTitle" :body="T.confirmBody" :confirm-label="T.signOutOthers" :busy="busy" @confirm="signOutOthers" />
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from "vue";
import axios from "axios";
import Icon from "./BaseIcon.vue";
import BaseButton from "./BaseButton.vue";
import ConfirmDialog from "./ConfirmDialog.vue";
import { useDelayedBusy } from "../composables/delayed-busy.ts";
import { notifyDone, notifyProblem } from "../composables/toasts.ts";
import { announceSignedIn, ensureRecentLogin, loginWindow } from "../composables/session.ts";
import { problemText } from "../utils/problem.ts";
import { relativeTime } from "../utils/locale.ts";
import type { IconName } from "../icons.ts";
import { SIGN_OUT_LOGIN_MS, type LoginDevice, type LoginDevices, type SignedOut } from "../../../src/dashboard/contract/identity.ts";
import { text } from "../text/index.ts";
const T = text.settings.devices;

const ICON: Record<NonNullable<LoginDevice["kind"]> | "unknown", IconName> = { desktop: "computer", mobile: "smartphone", tablet: "tablet", unknown: "help" };

const devices = ref<LoginDevice[]>([]);
const geoip = ref(false);
const loadError = ref("");
const loaded = ref(false);
const { shown: skeletonShown } = useDelayedBusy(() => !loaded.value && !loadError.value);
const busy = ref(false);
const asking = ref(false);

// 마지막 활동: 5분 안이면 지금(서버가 5분마다 적는다), 그 밖은 "3시간 전"
const UNITS: Array<[Intl.RelativeTimeFormatUnit, number]> = [
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
];
function agoText(at: number | null) {
  if (at === null) return "";
  const diff = Date.now() - at;
  if (diff < 5 * 60_000) return T.now;
  const [unit, size] = UNITS.find(([, ms]) => diff >= ms) ?? UNITS[UNITS.length - 1];
  return relativeTime.format(-Math.floor(diff / size), unit);
}

/** 둘째 줄: 접속 지역(지역, 나라, 내부망), 마지막 활동. 기록이 없는 기기는 안내 문구 */
function subOf(d: LoginDevice) {
  if (!d.known) return T.unknownDesc;
  const place = d.place?.kind === "private" ? T.private : d.place?.kind === "geo" ? [d.place.region, d.place.country].filter(Boolean).join(", ") : "";
  return [place, agoText(d.seenAt)].filter(Boolean).join(" · ");
}
/** 도시(동 단위까지라 툴팁으로) */
const cityOf = (d: LoginDevice) => (d.place?.kind === "geo" && d.place.city ? d.place.city : null);

async function load() {
  try {
    const { data } = await axios.get<LoginDevices>("/api/me/devices");
    devices.value = data.devices;
    geoip.value = data.geoip;
    loadError.value = "";
    loaded.value = true;
  } catch (e) {
    loadError.value = problemText(e, T.loadFailed);
  }
}

// 다른 기기 로그아웃은 최근 로그인이 있어야 해서 오래됐으면 로그인 창부터 연다. 다시 로그인하면 이 기기의 세션 id도 바뀌어 쿠키를 복제한 쪽도 끊긴다
async function signOut(d: LoginDevice) {
  if (!(await ensureRecentLogin(SIGN_OUT_LOGIN_MS))) return;
  busy.value = true;
  try {
    const { data } = await axios.delete<SignedOut>(`/api/me/devices/${d.id}`);
    notifyDone(T.done(data.count));
  } catch (e) {
    notifyProblem(e, T.failed);
  } finally {
    busy.value = false;
    void load();
  }
}

async function askOthers() {
  if (await ensureRecentLogin(SIGN_OUT_LOGIN_MS)) asking.value = true;
}

// 이 기기도 새 세션 id로 옮겨 쿠키를 복사해 간 쪽도 끊긴다. 그사이 옛 세션으로 나간 요청의 401은 로그인 창을 기다릴 때처럼 모아 두었다 확인하고,
// 다른 탭에도 알려 늦은 401을 세션 끝으로 보지 않게 한다(실패해도 알린다)
async function signOutOthers() {
  busy.value = true;
  loginWindow.opened();
  try {
    const { data } = await axios.post<SignedOut>("/api/me/devices/sign-out-others");
    notifyDone(T.done(data.count));
  } catch (e) {
    notifyProblem(e, T.failed);
  } finally {
    announceSignedIn();
    void loginWindow.signedIn();
    busy.value = false;
    asking.value = false;
    void load();
  }
}

onMounted(load);
</script>
