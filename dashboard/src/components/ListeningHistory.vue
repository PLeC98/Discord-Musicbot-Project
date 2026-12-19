<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 청취 기록 칸(서버 통계의 재생 기록, 내 통계의 들은 기록). 구글 내 활동처럼 찾고 기간, 서버로 거른 뒤 하나씩 또는 결과를 모두 지운다.
       서버 기록은 서버 관리자만 지운다. 재생 중인 줄은 끝난 뒤에 지울 수 있다 -->
  <!-- 처음 읽는 동안: 찾기 줄과 날짜별 줄의 뼈대 -->
  <BaseCard v-if="(loading && !touched) || !firstDone" icon="history" :title="T.title[scope]">
    <div v-if="firstShown" role="progressbar" :aria-label="text.common.loading">
      <div class="flex gap-2 mb-3"><span class="bone h-10 flex-1 rounded-full"></span><span class="bone h-10 w-36 rounded-full" style="--i: 0.5"></span></div>
      <span class="bone h-3 w-24 mt-4 mb-2 rounded-full" style="--i: 1"></span>
      <div v-for="i in 5" :key="i" class="flex items-center gap-3 py-2">
        <span class="bone size-12 shrink-0 rounded-(--r-inner)" :style="{ '--i': 1 + i }"></span>
        <span class="flex-1 flex flex-col gap-1.5">
          <span class="bone h-3.5 w-1/3 rounded-full" :style="{ '--i': 1.5 + i }"></span>
          <span class="bone h-3 w-1/4 rounded-full" :style="{ '--i': 2 + i }"></span>
          <span class="bone h-3 w-1/5 rounded-full" :style="{ '--i': 2.5 + i }"></span>
        </span>
        <span class="bone h-6 w-14 shrink-0 rounded-full" :style="{ '--i': 3 + i }"></span>
      </div>
    </div>
  </BaseCard>

  <PageError v-else-if="loadError && !touched" :icon="gone ? 'block' : 'cloud_off'" :text="loadError" class="min-h-96">
    <BaseButton v-if="gone" variant="secondary" @click="router.push('/servers')"><Icon name="dns" :size="20" />{{ text.common.toServerList }}</BaseButton>
    <BaseButton v-else variant="secondary" @click="reload"><Icon name="refresh" :size="20" />{{ text.shell.retry }}</BaseButton>
  </PageError>

  <BaseCard v-else icon="history" :title="T.title[scope]">
    <!-- 거르기를 바꿔 다시 읽는 동안: 칸 위 가장자리 막대, 옛 줄은 흐리게 두고 누를 수 없게 -->
    <Transition name="fade"><LinearProgress v-if="reloadShown" class="absolute! inset-x-(--r-window) top-1 w-auto!" /></Transition>
    <template v-if="canDelete" #actions>
      <BaseButton variant="ghost" size="sm" :disabled="removing || !rows.length" @click="askRemove"><Icon name="delete" :size="18" />{{ filtered ? T.remove.matches : T.remove.all }}</BaseButton>
    </template>

    <div class="flex flex-wrap gap-2 mb-3">
      <SearchInput :model-value="q" :placeholder="T.search" :aria-label="T.search" :input-class="[SEARCH_FIELD, 'w-full pl-10!']" class="flex-1 min-w-48" @update:model-value="typed">
        <template #leading><Icon name="search" :size="20" class="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant pointer-events-none" /></template>
      </SearchInput>
      <SingleSelect :model-value="range" class="w-36" :options="rangeOptions" :empty-label="T.ranges.all" v-tooltip="T.rangeLabel" @update:model-value="range = $event as HistoryRange | ''" />
      <SingleSelect v-if="scope === 'me' && guildOptions.length > 0" :model-value="guild" class="w-44" :options="guildOptions" :empty-label="T.allServers" v-tooltip="T.serverLabel" @update:model-value="guild = String($event)" />
    </div>

    <div class="transition-opacity effects" :class="reloadShown && 'opacity-38 pointer-events-none'" :inert="reloadShown || undefined">
      <p v-if="loadError" class="text-sm text-error py-2">{{ loadError }}</p>
      <p v-else-if="!rows.length && !loading" class="text-on-surface-variant text-sm py-2">{{ filtered ? T.noMatch : off ? T.off : T.empty[scope] }}</p>
      <template v-for="day in days" :key="day.key">
        <h3 class="text-label font-semibold text-on-surface-variant pt-3 pb-1">{{ day.label }}</h3>
        <ul class="flex flex-col">
          <li v-for="r in day.rows" :key="r.id" class="flex items-center gap-3 py-2 min-w-0">
            <img v-if="liveArt(r.thumbnail, false)" :src="r.thumbnail!" alt="" class="size-12 shrink-0 rounded-(--r-inner) object-cover" loading="lazy" @load="seeArt" />
            <div v-else class="size-12 shrink-0 rounded-(--r-inner) bg-surface-container-high flex items-center justify-center"><Icon name="music_note" class="text-on-surface-variant" /></div>
            <div class="flex-1 min-w-0">
              <div class="text-sm font-medium truncate">{{ text.bot.labels.songTitle(r.title) }}</div>
              <div class="text-xs text-on-surface-variant truncate">{{ r.meta }}</div>
              <div class="text-xs text-on-surface-variant truncate">{{ r.detail }}</div>
            </div>
            <span class="shrink-0 text-xs px-2 py-1 rounded-full" :class="r.ended ? 'bg-surface-container-high text-on-surface-variant' : 'bg-primary-container text-on-primary-container'">{{ r.badge }}</span>
            <button v-if="canDelete" type="button" :class="iconButton(32, 'plain')" :disabled="!r.ended || removing" :aria-label="r.ended ? T.remove.one : T.remove.playing" v-tooltip="r.ended ? T.remove.one : T.remove.playing" @click="removeOne(r.id)"><Icon name="close" :size="18" /></button>
          </li>
        </ul>
      </template>
      <div v-if="more" class="flex justify-center pt-2">
        <BaseButton variant="secondary" :loading="reading === 'more'" :disabled="reading === 'page'" @click="loadMore"><Icon name="expand_more" :size="20" />{{ T.more }}</BaseButton>
      </div>
    </div>
  </BaseCard>

  <ConfirmDialog v-model="confirming" icon="delete" :title="T.remove.confirmTitle(count)" :body="T.remove.confirmBody[scope]" :confirm-label="T.remove.confirmOk" :busy="removing" @confirm="removeMatches" />
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useRouter } from "vue-router";
import axios from "axios";
import BaseCard from "./BaseCard.vue";
import BaseButton from "./BaseButton.vue";
import LinearProgress from "./LinearProgress.vue";
import { useDelayedBusy } from "../composables/delayed-busy.ts";
import ConfirmDialog from "./ConfirmDialog.vue";
import PageError from "./PageError.vue";
import SearchInput from "./SearchInput.vue";
import SingleSelect from "./SingleSelect.vue";
import Icon from "./BaseIcon.vue";
import { liveArt, seeArt } from "../utils/big-art.ts";
import { iconButton } from "../utils/icon-button.ts";
import { SEARCH_FIELD } from "../utils/field.ts";
import { problemText } from "../utils/problem.ts";
import { problemCodeOf, replyOf } from "../utils/request.ts";
import { notifyDone, notifyProblem } from "../composables/toasts.ts";
import { formatClock, formatDate } from "../utils/locale.ts";
import { formatMs } from "../../../src/ui/format.ts";
import { HISTORY_RANGES, type HistoryRange } from "../../../src/rules/local-clock.ts";
import type { HistoryCount, HistoryDeleted, RecentPlayRow, RecentPlays } from "../../../src/dashboard/contract/guilds.ts";
import type { MyPlayRow, MyPlays } from "../../../src/dashboard/contract/identity.ts";
import { text } from "../text/index.ts";
const T = text.listeningHistory;

/** scope: 서버 기록(guildId의) 또는 내 기록. off: 내 청취 기록이 꺼져 있다(빈 목록의 안내) */
const props = withDefaults(defineProps<{ scope: "guild" | "me"; guildId?: string | null; off?: boolean }>(), { guildId: null, off: false });
/** deleted: 기록을 지웠다(통계를 다시 읽는다) */
const emit = defineEmits<{ deleted: [] }>();

const router = useRouter();
const base = computed(() => (props.scope === "me" ? "/api/me/listening/recent" : `/api/guilds/${props.guildId ?? ""}/listening/recent`));

// 찾기와 거르기. 글은 치는 동안 잠시 기다렸다 찾는다
const SEARCH_WAIT_MS = 300;
const q = ref("");
const query = ref("");
// 거르기 칸의 값. 빈 값은 거르지 않음(드롭다운 맨 위의 전체 항목)
const range = ref<HistoryRange | "">("");
const guild = ref("");
const rangeOf = () => range.value || null;
const guildOf = () => (props.scope === "me" && guild.value ? guild.value : null);
let typing: ReturnType<typeof setTimeout> | undefined;
function typed(value: string) {
  q.value = value;
  clearTimeout(typing);
  typing = setTimeout(() => (query.value = value.trim()), SEARCH_WAIT_MS);
}
onUnmounted(() => clearTimeout(typing));
const filtered = computed(() => Boolean(query.value || rangeOf() || guildOf()));
const rangeOptions = computed(() => HISTORY_RANGES.map((one) => ({ value: one, label: T.ranges[one] })));
// 내 기록이 있는 서버(봇이 없는 서버는 이름 대신 알림)
const myGuilds = ref<MyPlays["guilds"]>([]);
const guildOptions = computed(() => myGuilds.value.map((g) => ({ value: g.id, label: g.name ?? T.row.unknownServer })));
const params = (before: string | null) => ({ ...(before !== null ? { before } : {}), ...(query.value ? { q: query.value } : {}), ...(rangeOf() ? { range: rangeOf() } : {}), ...(guildOf() ? { guild: guildOf() } : {}) });

// 화면의 줄(서버 재생과 내 기록을 같은 모양으로)
type Row = { id: string; title: string | null; thumbnail: string | null; startedAt: number; meta: string; detail: string; badge: string; ended: boolean };
// 초는 반올림한다(버리면 139.0초 곡을 138.9초 들었을 때 1초 모자라 보인다)
const roundedMs = (ms: number) => Math.round(ms / 1000) * 1000;
const heardText = (heardMs: number, lengthMs: number | null) => T.row.heard(formatMs(roundedMs(heardMs), "0:00"), lengthMs ? formatMs(roundedMs(lengthMs), "") : null);
const join = (parts: Array<string | null | false>) => parts.filter(Boolean).join(" · ");
const guildRow = (p: RecentPlayRow): Row => ({
  id: p.id,
  title: p.title,
  thumbnail: p.thumbnail,
  startedAt: p.startedAt,
  meta: join([p.uploader, formatClock(p.startedAt)]),
  detail: join([heardText(p.heardMs, p.lengthMs), p.listenersMax > 0 ? T.row.listeners(p.listenersMax) : T.row.nobody]),
  badge: p.endReason ? text.serverStats.endReasons[p.endReason] : T.row.playing,
  ended: p.endReason !== null,
});
const myRow = (p: MyPlayRow): Row => ({
  id: p.playId,
  title: p.title,
  thumbnail: p.thumbnail,
  startedAt: p.startedAt,
  meta: join([p.uploader, p.guildName ?? T.row.unknownServer, formatClock(p.startedAt)]),
  detail: join([heardText(p.heardMs, p.lengthMs), p.togetherMs >= 1000 && T.row.together(formatMs(roundedMs(p.togetherMs), "0:00")), p.mine && T.row.mine]),
  badge: !p.endReason ? T.row.playing : p.endReason === "paused" ? T.row.paused : text.serverStats.endReasons[p.endReason],
  ended: p.endReason !== null,
});

const rows = ref<Row[]>([]);
const more = ref(false);
const next = ref<string | null>(null);
const loading = ref(true);
const loadError = ref<string | null>(null);
// 처음 읽기가 서버가 없거나 멤버가 아니어서 실패했다(다시 해도 같다)
const gone = ref(false);
// 한 번이라도 읽었다(그 뒤의 실패, 읽는 중은 칸 안에서 보인다)
const touched = ref(false);
// 읽는 쪽: 처음부터(page), 이어서(more)
const reading = ref<"" | "page" | "more">("");
const { shown: firstShown, done: firstDone } = useDelayedBusy(() => loading.value && !touched.value);
const { shown: reloadShown } = useDelayedBusy(() => reading.value === "page" && touched.value);
const canDelete = ref(props.scope === "me");
let asked = 0;

// 날짜별 묶음(보는 브라우저의 날짜)
const days = computed(() => {
  const out: Array<{ key: string; label: string; rows: Row[] }> = [];
  const todayKey = new Date().toDateString();
  const yesterdayKey = new Date(Date.now() - 86_400_000).toDateString();
  for (const r of rows.value) {
    const key = new Date(r.startedAt).toDateString();
    let day = out.at(-1);
    if (day?.key !== key) {
      day = { key, label: key === todayKey ? T.today : key === yesterdayKey ? T.yesterday : formatDate(r.startedAt, { month: "long", day: "numeric", weekday: "short" }), rows: [] };
      out.push(day);
    }
    day.rows.push(r);
  }
  return out;
});

async function fetchPage(before: string | null) {
  if (props.scope === "me") {
    const page = (await axios.get<MyPlays>(base.value, { params: params(before) })).data;
    myGuilds.value = page.guilds;
    return { rows: page.plays.map(myRow), more: page.more, next: page.next, canDelete: true };
  }
  const page = (await axios.get<RecentPlays>(base.value, { params: params(before) })).data;
  return { rows: page.plays.map(guildRow), more: page.more, next: page.next, canDelete: page.canDelete };
}

// 처음부터(before 없음) 또는 이어서 읽는다. 늦게 온 옛 답은 버린다
async function load(before: string | null) {
  const turn = ++asked;
  loading.value = true;
  reading.value = before === null ? "page" : "more";
  try {
    const page = await fetchPage(before);
    if (turn !== asked) return;
    rows.value = before === null ? page.rows : [...rows.value, ...page.rows];
    more.value = page.more;
    next.value = page.next;
    canDelete.value = page.canDelete;
    loadError.value = null;
    touched.value = true;
  } catch (e) {
    if (turn !== asked) return;
    if (before !== null) return notifyProblem(e, T.loadFailed);
    loadError.value = problemText(e, T.loadFailed);
    gone.value = ["guild-not-found", "no-guild-access"].includes(problemCodeOf(replyOf(e)) ?? "");
  } finally {
    if (turn === asked) {
      loading.value = false;
      reading.value = "";
    }
  }
}
const reload = () => void load(null);
const loadMore = () => void load(next.value);
watch([query, range, guild], reload);
onMounted(reload);

// 지우기
const removing = ref(false);
const confirming = ref(false);
const count = ref(0);

async function post(body: { ids: string[] } | { query: { q: string | null; range: HistoryRange | null }; guild?: string }): Promise<number | null> {
  removing.value = true;
  try {
    return (await axios.post<HistoryDeleted>(`${base.value}/delete`, body)).data.deleted;
  } catch (e) {
    notifyProblem(e, T.remove.failed);
    return null;
  } finally {
    removing.value = false;
  }
}

async function removeOne(id: string) {
  if (removing.value) return;
  const deleted = await post({ ids: [id] });
  if (deleted === null) return;
  rows.value = rows.value.filter((r) => r.id !== id);
  notifyDone(T.remove.done(deleted));
  emit("deleted");
}

// 결과를 모두 지우기 전에 몇 개인지 물어 확인 창에 적는다
async function askRemove() {
  if (removing.value) return;
  removing.value = true;
  try {
    count.value = (await axios.get<HistoryCount>(`${base.value}/count`, { params: params(null) })).data.count;
  } catch (e) {
    return notifyProblem(e, T.remove.failed);
  } finally {
    removing.value = false;
  }
  if (count.value === 0) return notifyDone(T.remove.nothing);
  confirming.value = true;
}

async function removeMatches() {
  const guildId = guildOf();
  const deleted = await post({ query: { q: query.value || null, range: rangeOf() }, ...(guildId ? { guild: guildId } : {}) });
  confirming.value = false;
  if (deleted === null) return;
  notifyDone(T.remove.done(deleted));
  emit("deleted");
  reload();
}
</script>
