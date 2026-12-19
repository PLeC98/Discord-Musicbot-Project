<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 모든 서버. 서버마다 같은 크기의 카드: 아이콘, 이름, 상태, 그 아래 지금 곡 한 줄. 내가 듣는 서버는 맨 앞에 두고 테두리로 구분한다 -->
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

      <div v-else class="grid gap-(--gap-in) grid-cols-[repeat(auto-fill,minmax(min(19rem,100%),1fr))]">
        <router-link v-for="g in ordered" :key="g.id" :to="`/servers/${g.id}`" class="group state-layer flex flex-col gap-3 rounded-(--r-window) bg-surface-container p-4 no-underline text-on-surface transition-[border-radius,box-shadow] effects hover:rounded-xl" :class="g.listening ? 'ring-2 ring-primary/70' : ''">
          <div class="flex items-center gap-3">
            <GuildAvatar :guild="g" size-class="size-13" text-class="text-lg" />
            <div class="min-w-0 flex-1">
              <div class="text-base font-semibold truncate">{{ g.name }}</div>
              <div class="text-xs text-on-surface-variant nums">{{ T.members(g.memberCount) }}</div>
            </div>
            <!-- 칩은 나와의 관계("듣는 중")만. 서버 상태는 아이콘의 상태 점과 아래 줄이 말한다 -->
            <span v-if="g.listening" class="h-6 px-3 rounded-full bg-primary text-on-primary text-xs font-semibold inline-flex items-center gap-1 shrink-0"><Icon name="headphones" :size="14" fill />{{ T.listening }}</span>
          </div>
          <!-- 지금 곡. 없으면 같은 높이로 비워 둔다(카드 높이를 맞춘다) -->
          <div class="flex items-center gap-3 h-14 rounded-(--r-inner) bg-surface-container-high px-2">
            <template v-if="g.nowPlaying">
              <TrackArt :track="g.nowPlaying" size-class="size-10 rounded-sm" :icon-size="20" />
              <div class="min-w-0 flex-1">
                <div class="text-sm font-medium truncate">{{ songTitle(g.nowPlaying.title) }}</div>
                <div class="text-xs text-on-surface-variant truncate">{{ g.nowPlaying.artist }}</div>
              </div>
              <!-- 누구나 아는 기호라 툴팁은 두지 않는다 -->
              <Icon :name="g.state === 'paused' ? 'pause' : 'play_arrow'" :size="20" fill class="shrink-0 mr-1" :class="g.state === 'paused' ? 'text-on-surface-variant' : 'text-primary'" />
            </template>
            <span v-else class="flex items-center gap-1 pl-2 text-xs text-on-surface-variant"><Icon :name="g.hasPlayer ? 'headphones' : 'bedtime'" :size="14" />{{ g.hasPlayer ? T.waitingInVoiceLong : T.resting }}</span>
          </div>
        </router-link>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted } from "vue";
import { useDelayedBusy } from "../composables/delayed-busy.ts";
import { useGuildsStore } from "../stores/guilds.ts";
import { useUserStore } from "../stores/user.ts";
import Icon from "../components/BaseIcon.vue";
import GuildAvatar from "../components/GuildAvatar.vue";
import TrackArt from "../components/TrackArt.vue";
import RecapBanner from "../components/RecapBanner.vue";
import { recapBannerSettled } from "../composables/recap-announce.ts";
import { text } from "../text/index.ts";
import { openLoginWindow } from "../composables/session.ts";
const songTitle = (title: string | null | undefined) => text.bot.labels.songTitle(title);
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
// 내가 듣는 서버를 맨 앞에
const ordered = computed(() => [...store.guilds].sort((a, b) => Number(b.listening) - Number(a.listening)));

const greeting = computed(() => {
  return T.greeting(new Date().getHours(), user.displayName);
});

onMounted(() => store.subscribe());
onUnmounted(() => store.unsubscribe());
</script>
