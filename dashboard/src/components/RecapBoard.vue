<!-- 리캡 보드(서버 리캡, 내 리캡). 기간(월, 계절, 연)을 고르면 다시 불러오고, 카드를 한 장씩 넘겨 본다 -->
<template>
  <div class="flex flex-col gap-(--gap-in)">
    <BaseCard>
      <div class="flex flex-col gap-4 @2xl/card:flex-row @2xl/card:items-end">
        <div class="flex items-center gap-4 min-w-0 flex-1">
          <span class="size-20 shrink-0 rounded-md bg-secondary-container flex items-center justify-center"><Icon name="auto_awesome" :size="40" class="text-on-secondary-container" /></span>
          <div class="min-w-0">
            <p class="text-xs text-on-surface-variant truncate">{{ subtitle }}</p>
            <h1 class="text-2xl @2xl/card:text-3xl font-round font-semibold text-on-surface truncate">{{ scope === "me" ? T.head.mine : T.head.server }}</h1>
            <p class="mt-1 text-xs text-on-surface-variant">
              {{ periodName }}<span v-if="data?.ongoing"> ({{ T.head.ongoing }})</span>
            </p>
          </div>
        </div>
        <div class="flex flex-col gap-2 @2xl/card:items-end min-w-0">
          <div class="flex gap-0.5" role="radiogroup" :aria-label="T.head.period">
            <button v-for="(one, i) in RECAP_KINDS" :key="one" type="button" role="radio" :aria-checked="kind === one" :class="kindClass(kind === one, i)" @click="pickKind(one)">{{ T.head.kinds[one] }}</button>
          </div>
          <div class="w-full @2xl/card:w-56">
            <SingleSelect :model-value="periodKey" :options="periodOptions" :label="T.head.period" small @update:model-value="periodKey = String($event)" />
          </div>
          <div v-if="scope === 'me' && guildOptions.length > 1" class="w-full @2xl/card:w-56">
            <SingleSelect :model-value="guildFilter ?? ''" :options="guildOptions" :empty-label="S.head.allServers" small @update:model-value="guildFilter = $event === '' ? null : String($event)" />
          </div>
        </div>
      </div>
    </BaseCard>

    <div v-if="!data && loading" class="flex items-center justify-center p-20"><Icon name="progress_activity" :size="40" class="animate-spin text-primary" /></div>

    <PageError v-else-if="!data && loadError" icon="cloud_off" :text="loadError" class="min-h-96">
      <BaseButton variant="secondary" @click="load()"><Icon name="refresh" :size="20" />{{ text.shell.retry }}</BaseButton>
    </PageError>

    <BaseCard v-else-if="data && (!data.recording || !data.recap.opened)">
      <div class="flex flex-col items-center gap-2 py-12 text-center">
        <span class="size-20 rounded-[50%] bg-surface-container-highest flex items-center justify-center"><Icon name="hourglass_empty" :size="40" class="text-on-surface-variant" /></span>
        <p class="mt-2 text-base font-semibold text-on-surface">{{ data.recording ? T.states.closed : T.states.off }}</p>
        <p v-if="data.recording" class="text-sm text-on-surface-variant">{{ T.states.need(heardText(data.recap.needMs)) }}</p>
      </div>
    </BaseCard>

    <div v-else-if="data" class="flex flex-col items-center gap-3 transition-opacity effects" :class="loading && 'opacity-60'">
      <div class="w-full max-w-xl" @keydown.left.prevent="move(-1)" @keydown.right.prevent="move(1)" @pointerdown="swipeStart" @pointerup="swipeEnd">
        <RecapCardView v-if="current" :key="`${periodKey}|${index}`" :card="current" :scope="scope" :time-zone="data.timeZone" :heard-ms="data.recap.heardMs" :can-exclude="data.canExclude" @exclude="(keys) => change({ add: keys })" />
      </div>
      <div class="flex items-center gap-3">
        <button type="button" :class="iconButton(40, 'tonal')" :disabled="index === 0" :aria-label="T.head.prev" v-tooltip="T.head.prev" @click="move(-1)"><Icon name="chevron_left" /></button>
        <span class="text-xs text-on-surface-variant nums" aria-live="polite">{{ T.head.position(index + 1, cards.length) }}</span>
        <button type="button" :class="iconButton(40, 'tonal')" :disabled="index >= cards.length - 1" :aria-label="T.head.next" v-tooltip="T.head.next" @click="move(1)"><Icon name="chevron_right" /></button>
      </div>
    </div>

    <!-- 리캡에서 뺀 것. 다시 넣을 수 있다 -->
    <BaseCard v-if="data && data.excluded.length" icon="visibility_off" :title="X.title">
      <p class="text-xs text-on-surface-variant">{{ X.note }}</p>
      <ul class="mt-2 flex flex-col">
        <li v-for="one in data.excluded" :key="one.key" class="flex items-center gap-3 py-1.5 min-w-0">
          <span class="flex-1 text-sm truncate" v-tooltip="one.title ?? one.key">{{ one.title ?? X.unknown }}</span>
          <BaseButton v-if="data.canExclude" variant="text" size="sm" @click="change({ remove: [one.key] })"><Icon name="undo" :size="18" />{{ X.restore }}</BaseButton>
        </li>
      </ul>
    </BaseCard>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import axios from "axios";
import BaseCard from "./BaseCard.vue";
import BaseButton from "./BaseButton.vue";
import PageError from "./PageError.vue";
import Icon from "./BaseIcon.vue";
import SingleSelect from "./SingleSelect.vue";
import RecapCardView from "./RecapCardView.vue";
import { segmentShape } from "../utils/segment.ts";
import { iconButton } from "../utils/icon-button.ts";
import { heardText } from "../utils/stats-format.ts";
import { problemText } from "../utils/problem.ts";
import { notifyProblem } from "../composables/toasts.ts";
import { RECAP_KINDS, parseRecap, recapBefore, recapKey, type RecapPeriod } from "../../../src/rules/local-clock.ts";
import type { GuildRecap, RecapExcludedReply } from "../../../src/dashboard/contract/guilds.ts";
import type { MyRecap } from "../../../src/dashboard/contract/identity.ts";
import { text } from "../text/index.ts";
const T = text.listeningRecap;
const X = text.listeningRecap.excluded;
const S = text.listeningStats;

/** scope: 서버 리캡(guild)이나 내 리캡(me), guildId: 서버 리캡의 서버, guildName: 머리 카드의 부제 */
const props = defineProps<{ scope: "guild" | "me"; guildId?: string; guildName?: string | null }>();

type Kind = RecapPeriod["kind"];
/** 고를 수 있는 기간 수(이번 기간 포함) */
const CHOICES: Record<Kind, number> = { month: 13, season: 5, year: 3 };

// 기간의 이름
function nameOf(p: RecapPeriod): string {
  if (p.kind === "month") return T.periods.month(p.y, p.m);
  if (p.kind === "season") return T.periods.season(p.y, p.s);
  return T.periods.year(p.y);
}

// 브라우저의 날짜로 이번 기간을 정한다(경계는 봇 서버가 그 서버나 사용자의 시간대로 다시 정한다)
function currentOf(kind: Kind): RecapPeriod {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  if (kind === "month") return { kind, y, m };
  if (kind === "year") return { kind, y };
  return m < 3 ? { kind, y: y - 1, s: 3 } : { kind, y, s: Math.floor((m - 3) / 3) };
}

function choicesOf(kind: Kind): RecapPeriod[] {
  const out = [currentOf(kind)];
  while (out.length < CHOICES[kind]) out.push(recapBefore(out[out.length - 1] as RecapPeriod));
  return out;
}

const kind = ref<Kind>("month");
// 처음은 지난달(API의 기본값과 같다)
const periodKey = ref(recapKey(recapBefore(currentOf("month"))));
const guildFilter = ref<string | null>(null);
const periodOptions = computed(() => choicesOf(kind.value).map((p) => ({ value: recapKey(p), label: nameOf(p) })));
const periodName = computed(() => {
  const p = parseRecap(periodKey.value);
  return p ? nameOf(p) : "";
});

const kindClass = (active: boolean, i: number) => `tap state-layer shrink-0 h-8 px-3 flex items-center justify-center whitespace-nowrap text-xs font-medium cursor-pointer ${active ? "bg-secondary-container text-on-secondary-container" : "bg-surface-container-highest text-on-surface-variant"} ${segmentShape(active, i, RECAP_KINDS.length, 32)}`;

// 종류를 바꾸면 그 종류의 가장 최근에 끝난 기간(연은 올해)
function pickKind(one: Kind) {
  kind.value = one;
  periodKey.value = recapKey(one === "year" ? currentOf(one) : recapBefore(currentOf(one)));
}

const data = ref<GuildRecap | MyRecap | null>(null);
const loading = ref(true);
const loadError = ref<string | null>(null);
const index = ref(0);
let asked = 0;

// keep: 보던 카드에 머문다(뺄 항목을 바꾼 뒤)
async function load({ keep = false }: { keep?: boolean } = {}) {
  const turn = ++asked;
  loading.value = true;
  try {
    const url = props.scope === "me" ? "/api/me/listening/recap" : `/api/guilds/${props.guildId ?? ""}/listening/recap`;
    const params = props.scope === "me" && guildFilter.value ? { period: periodKey.value, guild: guildFilter.value } : { period: periodKey.value };
    const reply = (await axios.get<GuildRecap | MyRecap>(url, { params })).data;
    if (turn !== asked) return;
    data.value = reply;
    index.value = keep ? Math.min(index.value, Math.max(0, reply.recap.cards.length - 1)) : 0;
    loadError.value = null;
  } catch (e) {
    if (turn !== asked) return;
    if (data.value) notifyProblem(e, T.states.loadFailed);
    else loadError.value = problemText(e, T.states.loadFailed);
  } finally {
    if (turn === asked) loading.value = false;
  }
}
watch([periodKey, guildFilter], () => void load());
onMounted(() => void load());

// 뺄 키를 바꾸고 리캡을 다시 계산한다
async function change(body: { add?: string[]; remove?: string[] }) {
  const url = props.scope === "me" ? "/api/me/listening/recap/excluded" : `/api/guilds/${props.guildId ?? ""}/listening/recap/excluded`;
  try {
    await axios.put<RecapExcludedReply>(url, body);
    await load({ keep: true });
  } catch (e) {
    notifyProblem(e, X.saveFailed);
  }
}

const cards = computed(() => data.value?.recap.cards ?? []);
const current = computed(() => cards.value[index.value] ?? null);
const move = (step: number) => (index.value = Math.min(Math.max(0, index.value + step), Math.max(0, cards.value.length - 1)));

// 손가락으로 옆으로 밀면 넘긴다(40px 넘게)
let swipeX: number | null = null;
const swipeStart = (e: PointerEvent) => (swipeX = e.pointerType === "mouse" ? null : e.clientX);
function swipeEnd(e: PointerEvent) {
  if (swipeX === null) return;
  const dx = e.clientX - swipeX;
  swipeX = null;
  if (Math.abs(dx) > 40) move(dx < 0 ? 1 : -1);
}

const subtitle = computed(() => (props.scope === "me" ? (guildOptions.value.find((one) => one.value === guildFilter.value)?.label ?? S.head.allServers) : (props.guildName ?? "")));
const guildOptions = computed(() => (data.value && "guilds" in data.value ? data.value.guilds.map((g) => ({ value: g.id, label: g.name ?? S.head.unknownServer })) : []));
</script>
