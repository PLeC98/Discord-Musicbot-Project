<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <button ref="triggerEl" type="button" aria-haspopup="menu" :aria-expanded="open" class="relative state-layer flex items-center cursor-pointer text-on-surface transition-[background-color] effects" :class="[labeled ? 'w-full rounded-full py-1 pl-1.5 pr-3.5 gap-3 -my-1' : 'rounded-full gap-3', open && labeled ? 'bg-on-surface/8' : '']" @click="toggle">
    <!-- labeled: 위아래 여백만큼 바깥으로 넘쳐(-my-1) 접었을 때와 높이가 같다(시계, 프로필 이미지가 움직이지 않게).
         점과 가면 표시는 프로필 이미지 칸에 붙인다(버튼의 안쪽 여백이 바뀌어도 이미지 위 같은 자리) -->
    <span class="relative shrink-0 flex">
      <img v-if="user.avatarUrl" :src="user.avatarUrl" alt="" class="size-9 rounded-full" />
      <span v-else class="size-9 rounded-full bg-tertiary-container text-on-tertiary-container font-round font-semibold text-body flex items-center justify-center">{{ initial }}</span>
      <!-- 비공개 세션 중이면 프로필 이미지 오른쪽 아래에 가면 표시 -->
      <span v-if="incognitoUntil !== null" class="absolute top-5 left-5 size-5 rounded-full bg-tertiary-container text-on-tertiary-container ring-2 ring-surface flex items-center justify-center" aria-hidden="true"><Icon name="domino_mask" :size="14" /></span>
      <!-- 아직 안 본 내 새 리캡이 있거나 메뉴에 청취 기록을 켜라는 안내가 있으면 프로필 이미지 오른쪽 위에 점(다른 새 리캡 점과 같은 자리, 그림 위라 크게 하고 바탕색 테두리) -->
      <span v-if="recapDot || offered" class="absolute top-0 right-0 size-2.5 rounded-full bg-error ring-2 ring-surface" aria-hidden="true"></span>
    </span>
    <span v-if="incognitoUntil !== null" class="sr-only">{{ T.incognito.label }}</span>
    <span v-if="recapDot" class="sr-only">{{ text.listeningRecap.announce.dot }}</span>
    <span v-if="offered" class="sr-only">{{ T.listeningOffer.dot }}</span>
    <span v-if="labeled" class="flex-1 min-w-0 text-left whitespace-nowrap">
      <span class="block text-sm leading-4.5 font-semibold fade-end">{{ user.displayName }}</span>
      <span v-if="handle" class="block text-xs leading-4 text-on-surface-variant fade-end">@{{ handle }}</span>
    </span>
  </button>

  <!-- 레일이 overflow-hidden이라 메뉴를 body로 빼고 좌표로 붙인다. 휴대폰의 사이드 드로어(z 260)보다 위, 알림과 대화상자(z 300)보다 아래 -->
  <Teleport to="body">
    <div v-if="open" class="fixed inset-0 z-270" @click="open = false" @contextmenu="open = false"></div>
    <Transition name="menu">
      <div v-if="open" ref="menuEl" role="menu" :style="pos" class="fixed z-280 w-70 p-2 rounded-3xl pane-menu" :class="placeAbove ? 'origin-bottom-left' : 'origin-top-right'" @pointerover="onOver">
        <div class="flex items-center gap-3 px-2 pt-2 pb-3">
          <img v-if="user.avatarUrl" :src="user.avatarUrl" alt="" class="size-11 rounded-full shrink-0" />
          <span v-else class="size-11 rounded-full shrink-0 bg-tertiary-container text-on-tertiary-container font-round font-semibold text-title flex items-center justify-center">{{ initial }}</span>
          <div class="min-w-0">
            <div class="text-title font-semibold truncate">{{ user.displayName }}</div>
            <div v-if="handle" class="text-label text-on-surface-variant truncate">@{{ handle }}</div>
          </div>
        </div>
        <div v-if="user.viewAs" class="mx-2 mb-2 px-3 py-2 rounded-xl text-label font-semibold bg-tertiary-container text-on-tertiary-container">{{ user.viewAsLabel }} {{ T.viewingAs }}</div>
        <div class="mx-2 mb-2 h-px bg-outline-variant/60"></div>

        <!-- 더 알아보기는 옆에 공간이 있으면 옆에 뜨는 메뉴로, 없으면(휴대폰) 같은 메뉴 안에서 한 단계 들어간다(← 로 돌아온다) -->
        <div ref="pagesEl" class="overflow-hidden [transition:height_460ms_var(--ease-spring)]">
          <Transition :name="page === 'more' ? 'menu-forward' : 'menu-back'" mode="out-in" @before-leave="holdHeight" @enter="growTo" @after-enter="releaseHeight">
            <div v-if="page === 'more'" key="more">
              <button type="button" role="menuitem" :class="[item, 'w-full text-on-surface-variant']" @click="page = 'main'"><Icon name="arrow_back" :size="20" />{{ T.learnMore }}</button>
              <a v-if="repo" :href="repo.url" target="_blank" rel="noopener noreferrer" role="menuitem" :class="item" @click="open = false"
                ><Icon name="code" :size="20" /><span class="flex-1">{{ repo.host ?? T.sourceCode }}</span
                ><Icon name="open_in_new" :size="18" class="text-on-surface-variant"
              /></a>
              <button type="button" role="menuitem" :class="[item, 'w-full']" @click="openLicense"><Icon name="license" :size="20" />{{ T.licenses }}</button>
            </div>
            <div v-else key="main">
              <!-- 켜져 있으면 둘째 줄에 끝나는 시각을 적어 그만큼 높이를 늘린다 -->
              <button v-if="incognitoReady" type="button" role="menuitem" :class="[item, 'w-full', incognitoUntil !== null && 'h-auto! py-1 bg-tertiary-container text-on-tertiary-container']" @click="openIncognito">
                <Icon name="domino_mask" :size="20" />
                <span class="min-w-0 text-left">
                  <span class="block">{{ T.incognito.label }}</span>
                  <span v-if="incognitoUntil !== null" class="block text-label font-normal">{{ T.incognito.activeUntil(untilText(incognitoUntil)) }}</span>
                </span>
              </button>
              <router-link to="/me/recap" role="menuitem" :class="item" @click="open = false"><Icon name="music_history" :size="20" />{{ T.myRecap }}<span v-if="recapDot" class="ml-auto size-2.5 rounded-full bg-error" :aria-label="text.listeningRecap.announce.dot" role="img"></span></router-link>
              <!-- 청취 기록을 켜라는 안내. 누르면 설정의 청취 기록 카드로 간다. 닫기 확인 창이 떠도 메뉴는 열어 두어, 닫으면 배너가 접히는 모습이 보인다 -->
              <CollapseTransition>
                <div v-if="offered">
                  <div class="relative">
                    <router-link to="/setting?tab=privacy" role="menuitem" class="state-layer block rounded-(--r-inner) bg-primary-container text-on-primary-container pl-2.5 pr-8.5 py-2 no-underline text-sm font-medium text-balance break-keep" @click="goOffer">{{ T.listeningOffer.banner }}</router-link>
                    <button type="button" role="menuitem" :class="[iconButton(32, 'plain'), 'absolute! top-1 right-1 text-on-primary-container']" :aria-label="text.common.close" aria-haspopup="dialog" @click="offerClosing = true"><Icon name="close" :size="18" /></button>
                  </div>
                </div>
              </CollapseTransition>
              <router-link to="/setting" role="menuitem" :class="item" @click="open = false"><Icon name="settings" :size="20" />{{ T.settings }}</router-link>
              <!-- 권한 보기(오버라이드) 중에도 그대로 둔다(디스코드의 "역할 적용해서 서버 보기"도 서버 설정 메뉴는 그대로다. 오버라이드 중이라는 것은 위 띠가 알린다) -->
              <router-link v-if="user.isRealOwner" to="/admin" role="menuitem" :class="item" @click="open = false"><Icon name="admin_panel_settings" :size="20" />{{ T.adminPanel }}</router-link>
              <button type="button" role="menuitem" data-more aria-haspopup="menu" :aria-expanded="flyout !== null" :class="[item, 'w-full', flyout && 'bg-on-surface/8']" @click="openMore($event.currentTarget as HTMLElement)">
                <Icon name="info" :size="20" /><span class="flex-1 text-left">{{ T.learnMore }}</span
                ><Icon name="chevron_right" :size="20" class="text-on-surface-variant" />
              </button>
              <div class="mx-2 my-2 h-px bg-outline-variant/60"></div>
              <button type="button" role="menuitem" :class="[item, 'w-full text-error']" @click="logout"><Icon name="logout" :size="20" />{{ T.logout }}</button>
            </div>
          </Transition>
        </div>
      </div>
    </Transition>
    <Transition name="menu">
      <div v-if="open && flyout" role="menu" :aria-label="T.learnMore" :style="flyout" class="fixed z-280 w-60 p-2 rounded-3xl pane-menu origin-top-left">
        <a v-if="repo" :href="repo.url" target="_blank" rel="noopener noreferrer" role="menuitem" :class="item" @click="open = false"
          ><Icon name="code" :size="20" /><span class="flex-1">{{ repo.host ?? T.sourceCode }}</span
          ><Icon name="open_in_new" :size="18" class="text-on-surface-variant"
        /></a>
        <button type="button" role="menuitem" :class="[item, 'w-full']" @click="openLicense"><Icon name="license" :size="20" />{{ T.licenses }}</button>
      </div>
    </Transition>
  </Teleport>
  <IncognitoDialog v-model="incognitoOpen" />
  <LicenseDialog v-model="licenseOpen" />
  <ListeningOfferDialog v-model="offerClosing" />
</template>

<script setup lang="ts">
import { rem } from "../utils/rem.ts";
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useCloseLayer } from "../composables/close-layer.ts";
import { useRecapAnnounce } from "../composables/recap-announce.ts";
import axios from "axios";
import { problemCodeOf, replyOf, statusOf } from "../utils/request.ts";
import { notifyProblem } from "../composables/toasts.ts";
import { loginFailed } from "../../../src/dashboard/contract/identity.ts";
import CollapseTransition from "./CollapseTransition.vue";
import Icon from "./BaseIcon.vue";
import IncognitoDialog from "./IncognitoDialog.vue";
import { useMyListening } from "../composables/my-listening.ts";
import { repoLink } from "../composables/docs.ts";
import LicenseDialog from "./LicenseDialog.vue";
import ListeningOfferDialog from "./ListeningOfferDialog.vue";
import { iconButton } from "../utils/icon-button.ts";
import { ringWhenShown } from "../utils/focus-ring.ts";
import { useUserStore } from "../stores/user.ts";
import { text } from "../text/index.ts";
const T = text.shell;
// 아직 안 본 새 내 리캡(프로필 이미지와 메뉴의 내 리캡에 점)
const { dot: recapDot } = useRecapAnnounce("me", null);

// labeled: 펼친 세로 막대(프로필 이미지 + 이름, 아이디). 아니면 프로필 이미지 동그라미만(휴대폰 위 막대, 접은 세로 막대)
const props = withDefaults(defineProps<{ labeled?: boolean }>(), { labeled: false });

const user = useUserStore();
const triggerEl = ref<HTMLElement | null>(null);
const open = ref(false);
useCloseLayer(open, () => (open.value = false));
const pos = ref<Record<string, string>>({});
const placeAbove = ref(true);
const licenseOpen = ref(false);
const MENU_WIDTH_REM = 17.5; // w-70

const incognitoOpen = ref(false);
// 메뉴의 쪽: main(기본), more(더 알아보기, 옆에 띄울 공간이 없을 때). 열 때마다 기본 쪽부터
const page = ref<"main" | "more">("main");
watch(open, (now) => {
  page.value = "main";
  if (!now) flyout.value = null;
});

// 더 알아보기를 옆에 띄우는 자리(메뉴 오른쪽, 모자라면 왼쪽). 양쪽 다 모자라면 null
const menuEl = ref<HTMLElement | null>(null);
const flyout = ref<Record<string, string> | null>(null);
const FLYOUT_WIDTH_REM = 15; // w-60
const FLYOUT_GAP = 4;
function flyoutAt(row: HTMLElement): Record<string, string> | null {
  const menu = menuEl.value?.getBoundingClientRect();
  if (!menu) return null;
  const width = rem(FLYOUT_WIDTH_REM);
  const left = menu.right + FLYOUT_GAP + width <= window.innerWidth - 8 ? menu.right + FLYOUT_GAP : menu.left - FLYOUT_GAP - width >= 8 ? menu.left - FLYOUT_GAP - width : null;
  if (left === null) return null;
  // 항목과 위를 맞추되(메뉴 안쪽 여백만큼 올린다) 화면 아래로 넘치지 않게
  const top = Math.max(8, Math.min(row.getBoundingClientRect().top - 8, window.innerHeight - 8 - rem(7)));
  return { left: `${Math.round(left)}px`, top: `${Math.round(top)}px` };
}
// 메뉴 안에서 쪽을 바꾸는 동안 레이어의 높이를 새 쪽에 맞춰 늘이고 줄인다(공간 스프링). 끝나면 다시 내용에 맡긴다
const pagesEl = ref<HTMLElement | null>(null);
function holdHeight() {
  if (pagesEl.value) pagesEl.value.style.height = `${pagesEl.value.offsetHeight}px`;
}
function growTo(el: Element) {
  if (pagesEl.value) pagesEl.value.style.height = `${(el as HTMLElement).offsetHeight}px`;
}
function releaseHeight() {
  if (pagesEl.value) pagesEl.value.style.height = "";
}
function openMore(row: HTMLElement) {
  const at = flyoutAt(row);
  if (at) flyout.value = at;
  else page.value = "more";
}
// 마우스는 올리기만 해도 연다. 다른 항목에 올리면 닫는다
function onOver(e: PointerEvent) {
  if (e.pointerType !== "mouse") return;
  const target = e.target as Element;
  const more = target.closest<HTMLElement>("[data-more]");
  if (more) flyout.value ??= flyoutAt(more);
  else if (target.closest("[role=menuitem]")) flyout.value = null;
}
const repo = computed(() => (open.value ? repoLink() : null));

// 비공개 세션: 프로필 이미지의 표시와 메뉴 항목. 개인 기록이 켜져 있을 때만 항목을 보여 준다. 메뉴를 열 때 다시 읽는다(디스코드에서 바꿨을 수 있다)
const { mine, loadMine, untilText } = useMyListening();
const incognitoUntil = computed(() => (mine.value?.state.kind === "incognito" ? mine.value.state.until : null));
const incognitoReady = computed(() => mine.value?.state.kind === "on" || mine.value?.state.kind === "incognito");
const offered = computed(() => mine.value?.offer === true);
const offerClosing = ref(false);
function goOffer() {
  open.value = false;
  ringWhenShown('[data-search="listening"]', { offset: "auto" });
}
const refreshMine = () => void loadMine().catch(() => undefined);
watch(open, (now) => now && refreshMine());
// 끝나는 때가 지나면 표시를 거두게 다시 읽는다
let incognitoTimer: ReturnType<typeof setTimeout> | undefined;
watch(incognitoUntil, (until) => {
  clearTimeout(incognitoTimer);
  if (until !== null) incognitoTimer = setTimeout(refreshMine, Math.max(0, until - Date.now()) + 1000);
});
function openIncognito() {
  open.value = false;
  incognitoOpen.value = true;
}

const initial = computed(() => user.displayName[0] || "?");
const handle = computed(() => (user.data?.username !== user.displayName ? user.data?.username : null));
// 항목 행: 높이 36, 좌우 10(M3 메뉴보다 한 단계 작게)
const item = "state-layer flex items-center gap-3 h-9 px-2.5 rounded-full no-underline cursor-pointer text-body font-medium text-on-surface";

function toggle() {
  if (open.value) {
    open.value = false;
    return;
  }
  const r = triggerEl.value?.getBoundingClientRect();
  if (!r) return;
  placeAbove.value = r.top > window.innerHeight / 2;
  const left = Math.round(Math.max(8, Math.min(!props.labeled ? r.right - rem(MENU_WIDTH_REM) : r.left, window.innerWidth - rem(MENU_WIDTH_REM) - 8)));
  pos.value = placeAbove.value ? { left: `${left}px`, bottom: `${Math.round(window.innerHeight - r.top + 8)}px` } : { left: `${left}px`, top: `${Math.round(r.bottom + 8)}px` };
  open.value = true;
}

function openLicense() {
  open.value = false;
  licenseOpen.value = true;
}

// 세션이 이미 끝났으면(401) 로그아웃된 것으로 보고 로그인 화면으로 간다. 연결하지 못했으면 이 화면에 남아 다시 시도할 수 있게 알린다
async function logout() {
  open.value = false;
  try {
    await axios.post("/auth/logout", undefined, { quietSession: true });
  } catch (error) {
    if (problemCodeOf(replyOf(error)) === "sign-out-unsaved") return window.location.assign(loginFailed("sign_out_unsaved"));
    if (statusOf(error) !== 401) return notifyProblem(error, T.logoutFailed);
  }
  window.location.assign("/");
}

// 창 크기가 바뀌면 좌표가 어긋난다. 다시 계산하는 대신 닫는다.
const onResize = () => (open.value = false);
onMounted(() => {
  window.addEventListener("resize", onResize);
  refreshMine();
});
onUnmounted(() => {
  window.removeEventListener("resize", onResize);
  clearTimeout(incognitoTimer);
});
</script>
