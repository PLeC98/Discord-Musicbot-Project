<template>
  <div class="md:pt-(--gap-out)">
    <Teleport to="#topbar-start" defer>
      <router-link to="/me/recap" :class="TOPBAR_TEXT_BTN" :aria-label="text.serverStats.backToRecap"
        ><Icon name="arrow_back" /><span class="hidden md:inline text-sm font-semibold truncate">{{ text.serverStats.back }}</span></router-link
      >
    </Teleport>
    <StatsBoard scope="me" class="mb-(--gap-in)" />

    <div v-if="loading" class="flex items-center justify-center p-20"><Icon name="progress_activity" :size="40" class="animate-spin text-primary" /></div>

    <PageError v-else-if="loadError" icon="cloud_off" :text="loadError" class="min-h-96">
      <BaseButton variant="secondary" @click="retryLoad"><Icon name="refresh" :size="20" />{{ text.shell.retry }}</BaseButton>
    </PageError>

    <BaseCard v-else icon="history" :title="T.recent.title">
      <p v-if="plays.length === 0" class="text-on-surface-variant text-sm py-2">{{ state?.kind === "on" ? T.recent.empty : T.recent.off }}</p>
      <ul v-else class="flex flex-col">
        <li v-for="p in plays" :key="p.playId" class="flex items-center gap-3 py-2 min-w-0">
          <img v-if="p.thumbnail" :src="p.thumbnail" alt="" class="size-12 shrink-0 rounded-(--r-inner) object-cover" loading="lazy" />
          <div v-else class="size-12 shrink-0 rounded-(--r-inner) bg-surface-container-high flex items-center justify-center"><Icon name="music_note" class="text-on-surface-variant" /></div>
          <div class="flex-1 min-w-0">
            <div class="text-sm font-medium truncate">{{ text.bot.labels.songTitle(p.title) }}</div>
            <div class="text-xs text-on-surface-variant truncate">{{ [p.uploader, p.guildName ?? T.recent.unknownServer, formatDateTime(p.startedAt)].filter(Boolean).join(" · ") }}</div>
            <div class="text-xs text-on-surface-variant truncate">{{ detailText(p) }}</div>
          </div>
          <span class="shrink-0 text-xs px-2 py-1 rounded-full" :class="p.endReason ? 'bg-surface-container-high text-on-surface-variant' : 'bg-primary-container text-on-primary-container'">{{ endText(p) }}</span>
        </li>
      </ul>
      <div v-if="more" class="flex justify-center pt-2">
        <BaseButton variant="secondary" :disabled="loadingMore" @click="loadMore"><Icon name="expand_more" :size="20" />{{ T.recent.more }}</BaseButton>
      </div>
    </BaseCard>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from "vue";
import axios from "axios";
import BaseCard from "../components/BaseCard.vue";
import StatsBoard from "../components/StatsBoard.vue";
import BaseButton from "../components/BaseButton.vue";
import PageError from "../components/PageError.vue";
import Icon from "../components/BaseIcon.vue";
import { problemText } from "../utils/problem.ts";
import { notifyProblem } from "../composables/toasts.ts";
import { formatDateTime } from "../utils/locale.ts";
import { TOPBAR_TEXT_BTN } from "../utils/topbar.ts";
import { formatMs } from "../../../src/ui/format.ts";
import type { MyListening, MyPlayRow, MyPlays } from "../../../src/dashboard/contract/identity.ts";
import type { PersonalState } from "../../../src/rules/listening.ts";
import { text } from "../text/index.ts";
const T = text.myStats;

const loading = ref(true);
const loadError = ref<string | null>(null);
const state = ref<PersonalState | null>(null);
const plays = ref<MyPlayRow[]>([]);
const more = ref(false);
const next = ref<number | null>(null);
const loadingMore = ref(false);

// 초는 반올림한다(버리면 139.0초 곡을 138.9초 들었을 때 1초 모자라 보인다)
const roundedMs = (ms: number) => Math.round(ms / 1000) * 1000;
function detailText(p: MyPlayRow) {
  const heard = T.recent.heard(formatMs(roundedMs(p.heardMs), "0:00"), p.lengthMs ? formatMs(roundedMs(p.lengthMs), "") : null);
  return [heard, p.togetherMs >= 1000 ? T.recent.together(formatMs(roundedMs(p.togetherMs), "0:00")) : null, p.mine ? T.recent.mine : null].filter(Boolean).join(" · ");
}
function endText(p: MyPlayRow) {
  if (!p.endReason) return T.recent.playing;
  return p.endReason === "paused" ? T.recent.paused : text.serverStats.endReasons[p.endReason];
}

const fetchPage = async (before: number | null) => (await axios.get<MyPlays>("/api/me/listening/recent", { params: before === null ? {} : { before } })).data;

function take(page: MyPlays) {
  plays.value.push(...page.plays);
  more.value = page.more;
  next.value = page.next;
}

async function load() {
  try {
    plays.value = [];
    const [mine, page] = await Promise.all([axios.get<MyListening>("/api/me/listening"), fetchPage(null)]);
    state.value = mine.data.state;
    take(page);
  } catch (e) {
    loadError.value = problemText(e, T.recent.loadFailed);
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
