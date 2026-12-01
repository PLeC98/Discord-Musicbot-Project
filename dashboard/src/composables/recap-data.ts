// 리캡 화면의 데이터: 기간 종류와 기간 고르기, 불러오기(기간을 바꾸면 다시), 리캡에서 제외할 것 바꾸기, 내 리캡의 서버 고르기.
// 이야기 모드(RecapStory)의 표지가 고르고 페이지가 읽는다

import { computed, onMounted, ref, watch } from "vue";
import axios from "axios";
import { problemText } from "../utils/problem.ts";
import { notifyProblem } from "./toasts.ts";
import { clockOf, parseRecap, recapDefault, recapKey, type RecapPeriod } from "../../../src/rules/local-clock.ts";
import type { GuildRecap, RecapExcludedReply } from "../../../src/dashboard/contract/guilds.ts";
import type { MyRecap } from "../../../src/dashboard/contract/identity.ts";
import { text } from "../text/index.ts";
const T = text.listeningRecap;

type Kind = RecapPeriod["kind"];

/** 기간의 이름(2026년 10월, 2026년 4분기, 2026년) */
export function periodName(p: RecapPeriod): string {
  if (p.kind === "month") return T.periods.month(p.y, p.m);
  if (p.kind === "quarter") return T.periods.quarter(p.y, p.q);
  return T.periods.year(p.y);
}

/** 문장 안에 넣는 짧은 이름(10월, 4분기, 2026년) */
export function shortName(p: RecapPeriod): string {
  if (p.kind === "month") return T.periods.short.month(p.m);
  if (p.kind === "quarter") return T.periods.short.quarter(p.q);
  return T.periods.short.year(p.y);
}

// 브라우저 날짜 기준 지난달(봇이 처음 기간을 알려 주기 전에 표지에 보일 기간. 경계는 봇이 그 디스코드 서버나 사용자의 시간대로 다시 정한다)
function lastMonth(): RecapPeriod {
  const now = new Date();
  const m = now.getMonth();
  return m === 0 ? { kind: "month", y: now.getFullYear() - 1, m: 12 } : { kind: "month", y: now.getFullYear(), m };
}

// 고를 수 있는 기간: 기록이 있는 기간(서버가 알려 준 키) 중 그 종류의 것, 최근 것부터. 지금 보는 기간은 기록이 없어도 넣는다
function choicesOf(kind: Kind, available: readonly string[], current: string): RecapPeriod[] {
  const keys = new Set(available.filter((key) => key.startsWith(`${kind}:`)));
  if (current.startsWith(`${kind}:`)) keys.add(current);
  return [...keys]
    .sort()
    .reverse()
    .map((key) => parseRecap(key))
    .filter((p): p is RecapPeriod => p !== null);
}

/** scope: 서버 리캡이나 내 리캡, guildId: 서버 리캡의 서버, initial: 처음 열 기간의 키(새 리캡 알림에서 왔을 때, 틀리면 무시) */
export function useRecapData(scope: "guild" | "me", guildId: string | null, initial: string | null = null) {
  const first = initial ? parseRecap(initial) : null;
  const kind = ref<Kind>(first?.kind ?? "month");
  // 처음엔 넘겨받은 기간을 쓴다. 없으면 지난달을 보이며 봇에 처음 열 기간을 묻는다(가장 최근에 끝난 월, 기록이 없으면 기록이 있는 가장 최근 월)
  const periodKey = ref(recapKey(first ?? lastMonth()));
  let askLatest = !first;
  const guildFilter = ref<string | null>(null);
  const data = ref<GuildRecap | MyRecap | null>(null);
  const choices = computed(() => choicesOf(kind.value, data.value?.available ?? [], periodKey.value));
  const period = computed(() => parseRecap(periodKey.value));

  // 종류를 바꾸면 그 종류에서 처음 열 기간(가장 최근에 끝난 기간, 기록이 없으면 기록이 있는 가장 최근 기간). 경계는 리캡의 시간대로
  function pickKind(one: Kind) {
    kind.value = one;
    periodKey.value = recapKey(recapDefault(one, new Set(data.value?.available ?? []), Date.now(), clockOf(data.value?.timeZone ?? "UTC")));
  }

  const loading = ref(true);
  const loadError = ref<string | null>(null);
  let asked = 0;
  // 서버가 정해 준 처음 기간(그 키로 바뀐 것은 다시 불러오지 않는다)
  let adopted: string | null = null;

  async function load() {
    const turn = ++asked;
    loading.value = true;
    try {
      const url = scope === "me" ? "/api/me/listening/recap" : `/api/guilds/${guildId ?? ""}/listening/recap`;
      // 처음 열 기간을 물을 때는 기간을 보내지 않는다(봇이 정한다)
      const params = { ...(askLatest ? {} : { period: periodKey.value }), ...(scope === "me" && guildFilter.value ? { guild: guildFilter.value } : {}) };
      const reply = (await axios.get<GuildRecap | MyRecap>(url, { params })).data;
      if (turn !== asked) return;
      data.value = reply;
      // 서버가 정한 처음 기간을 따른다(같은 기간을 다시 불러오지 않게 표시해 둔다)
      askLatest = false;
      if (periodKey.value !== reply.period) {
        adopted = reply.period;
        periodKey.value = reply.period;
        kind.value = parseRecap(reply.period)?.kind ?? kind.value;
      }
      loadError.value = null;
    } catch (e) {
      if (turn !== asked) return;
      data.value = null;
      loadError.value = problemText(e, T.states.loadFailed);
    } finally {
      if (turn === asked) loading.value = false;
    }
  }
  watch([periodKey, guildFilter], () => {
    if (periodKey.value === adopted) return void (adopted = null);
    askLatest = false;
    void load();
  });
  onMounted(() => void load());

  /** 제외할 키를 바꾸고 리캡을 다시 계산한다 */
  async function change(body: { add?: string[]; remove?: string[] }) {
    const url = scope === "me" ? "/api/me/listening/recap/excluded" : `/api/guilds/${guildId ?? ""}/listening/recap/excluded`;
    try {
      await axios.put<RecapExcludedReply>(url, body);
      await load();
    } catch (e) {
      notifyProblem(e, T.excluded.saveFailed);
    }
  }

  const opened = computed(() => Boolean(data.value?.recording && data.value.recap.opened));
  const chapters = computed(() => (opened.value ? (data.value?.recap.chapters ?? []) : []));
  // 비교한 지난 기간의 이름. 끝나지 않은 기간은 지난 기간의 같은 날까지와 비교한다
  const beforeName = computed(() => (data.value?.ongoing ? text.bot.recapCards.beforeSoFar : text.bot.recapCards.before)[period.value?.kind ?? "month"] ?? "");
  const guildOptions = computed(() => (data.value && "guilds" in data.value ? data.value.guilds.map((g) => ({ value: g.id, label: g.name ?? text.listeningStats.head.unknownServer })) : []));
  /** 소리 구간 주소(줄 키마다). 없으면 그 곡은 소리 없이 */
  const clipUrl = (key: string | null | undefined) => {
    const token = key ? data.value?.clips[key]?.token : undefined;
    return token ? `/api/me/listening/clip/${token}` : null;
  };

  // 이 리캡의 카드 이미지(공유용). 리캡과 같은 기간, 같은 서버 거르기
  const cardUrl = computed(() => {
    const params = new URLSearchParams(scope === "me" && guildFilter.value ? { period: periodKey.value, guild: guildFilter.value } : { period: periodKey.value });
    return `${scope === "me" ? "/api/me/listening/recap/card" : `/api/guilds/${guildId ?? ""}/listening/recap/card`}?${params.toString()}`;
  });

  return { kind, periodKey, guildFilter, choices, period, pickKind, data, loading, loadError, load, change, opened, chapters, beforeName, guildOptions, clipUrl, cardUrl };
}
