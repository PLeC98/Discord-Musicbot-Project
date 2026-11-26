<template>
  <div class="md:pt-(--gap-out)">
    <Teleport to="#topbar-start" defer>
      <router-link :to="`/servers/${guildId}`" :class="TOPBAR_TEXT_BTN" :aria-label="T.backToPlayer"
        ><Icon name="arrow_back" /><span class="hidden md:inline text-sm font-semibold truncate">{{ T.back }}</span></router-link
      >
    </Teleport>

    <StatsBoard scope="guild" :guild-id="guildId" :guild-name="guildName" class="mb-(--gap-in)" />

    <div v-if="loading" class="flex items-center justify-center p-20"><Icon name="progress_activity" :size="40" class="animate-spin text-primary" /></div>

    <!-- 서버가 없거나 멤버가 아니면 다시 해도 같다: 서버 목록으로. 그 밖은 다시 시도 -->
    <PageError v-else-if="loadError" :icon="loadGone ? 'block' : 'cloud_off'" :text="loadError" class="min-h-96">
      <BaseButton v-if="loadGone" variant="secondary" @click="router.push('/servers')"><Icon name="dns" :size="20" />{{ text.common.toServerList }}</BaseButton>
      <BaseButton v-else variant="secondary" @click="retryLoad"><Icon name="refresh" :size="20" />{{ text.shell.retry }}</BaseButton>
    </PageError>

    <BaseCard v-else icon="history" :title="T.recent.title">
      <p v-if="plays.length === 0" class="text-on-surface-variant text-sm py-2">{{ T.recent.empty }}</p>
      <ul v-else class="flex flex-col">
        <li v-for="p in plays" :key="p.id" class="flex items-center gap-3 py-2 min-w-0">
          <img v-if="p.thumbnail" :src="p.thumbnail" alt="" class="size-12 shrink-0 rounded-(--r-inner) object-cover" loading="lazy" />
          <div v-else class="size-12 shrink-0 rounded-(--r-inner) bg-surface-container-high flex items-center justify-center"><Icon name="music_note" class="text-on-surface-variant" /></div>
          <div class="flex-1 min-w-0">
            <div class="text-sm font-medium truncate">{{ text.bot.labels.songTitle(p.title) }}</div>
            <div class="text-xs text-on-surface-variant truncate">{{ [p.uploader, startedText(p.startedAt)].filter(Boolean).join(" · ") }}</div>
            <div class="text-xs text-on-surface-variant truncate">{{ heardText(p) }} · {{ p.listenersMax > 0 ? T.recent.listeners(p.listenersMax, p.over30s) : T.recent.nobody }}</div>
          </div>
          <span class="shrink-0 text-xs px-2 py-1 rounded-full" :class="p.endReason ? 'bg-surface-container-high text-on-surface-variant' : 'bg-primary-container text-on-primary-container'">{{ p.endReason ? T.endReasons[p.endReason] : T.recent.playing }}</span>
        </li>
      </ul>
      <div v-if="more" class="flex justify-center pt-2">
        <BaseButton variant="secondary" :disabled="loadingMore" @click="loadMore"><Icon name="expand_more" :size="20" />{{ T.recent.more }}</BaseButton>
      </div>
    </BaseCard>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import axios from "axios";
import BaseCard from "../components/BaseCard.vue";
import StatsBoard from "../components/StatsBoard.vue";
import { useGuildsStore } from "../stores/guilds.ts";
import BaseButton from "../components/BaseButton.vue";
import PageError from "../components/PageError.vue";
import Icon from "../components/BaseIcon.vue";
import { TOPBAR_TEXT_BTN } from "../utils/topbar.ts";
import { problemText } from "../utils/problem.ts";
import { notifyProblem } from "../composables/toasts.ts";
import { problemCodeOf, replyOf } from "../utils/request.ts";
import { formatDateTime } from "../utils/locale.ts";
import { formatMs } from "../../../src/ui/format.ts";
import type { RecentPlayRow, RecentPlays } from "../../../src/dashboard/contract/guilds.ts";
import { text } from "../text/index.ts";
const T = text.serverStats;

const route = useRoute();
const router = useRouter();
const guildId = String(route.params.guildId);
const guilds = useGuildsStore();
const guildName = computed(() => guilds.guilds.find((g) => g.id === guildId)?.name ?? null);

const loading = ref(true);
const loadError = ref<string | null>(null);
// 읽기 실패가 서버가 없거나 멤버가 아니어서다(다시 해도 같다)
const loadGone = ref(false);
const GONE = ["guild-not-found", "no-guild-access"];

const plays = ref<RecentPlayRow[]>([]);
const more = ref(false);
const next = ref<number | null>(null);
const loadingMore = ref(false);

const startedText = (at: number) => formatDateTime(at);
// 초는 반올림한다(버리면 139.0초 곡을 138.9초 들었을 때 1초 모자라 보인다)
const roundedMs = (ms: number) => Math.round(ms / 1000) * 1000;
const heardText = (p: RecentPlayRow) => T.recent.heard(formatMs(roundedMs(p.heardMs), "0:00"), p.lengthMs ? formatMs(roundedMs(p.lengthMs), "") : null);

const fetchPage = async (before: number | null) => (await axios.get<RecentPlays>(`/api/guilds/${guildId}/listening/recent`, { params: before === null ? {} : { before } })).data;

function take(page: RecentPlays) {
  plays.value.push(...page.plays);
  more.value = page.more;
  next.value = page.next;
}

async function load() {
  try {
    plays.value = [];
    take(await fetchPage(null));
  } catch (e) {
    loadError.value = problemText(e, T.recent.loadFailed);
    loadGone.value = GONE.includes(problemCodeOf(replyOf(e)) ?? "");
  } finally {
    loading.value = false;
  }
}

async function loadMore() {
  if (loadingMore.value) return;
  loadingMore.value = true;
  try {
    take(await fetchPage(next.value));
  } catch (e) {
    notifyProblem(e, T.recent.loadFailed);
  } finally {
    loadingMore.value = false;
  }
}

function retryLoad() {
  loading.value = true;
  loadError.value = null;
  void load();
}

onMounted(() => void load());
</script>
