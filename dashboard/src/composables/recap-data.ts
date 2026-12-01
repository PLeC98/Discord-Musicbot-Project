// 리캡 화면의 데이터: 기간 종류와 기간 고르기, 불러오기(기간을 바꾸면 다시), 리캡에서 제외할 것 바꾸기, 내 리캡의 서버 고르기.
// 이야기 모드(RecapStory)의 표지가 고르고 페이지가 읽는다

import { computed, onMounted, ref, watch } from "vue";
import axios from "axios";
import { problemText } from "../utils/problem.ts";
import { notifyProblem } from "./toasts.ts";
import { parseRecap, recapBefore, recapKey, type RecapPeriod } from "../../../src/rules/local-clock.ts";
import type { GuildRecap, RecapExcludedReply } from "../../../src/dashboard/contract/guilds.ts";
import type { MyRecap } from "../../../src/dashboard/contract/identity.ts";
import { text } from "../text/index.ts";
const T = text.listeningRecap;

type Kind = RecapPeriod["kind"];
/** 고를 수 있는 기간 수(이번 기간 포함) */
const CHOICES: Record<Kind, number> = { month: 13, quarter: 5, year: 3 };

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

// 브라우저의 날짜로 이번 기간을 정한다(경계는 봇 서버가 그 서버나 사용자의 시간대로 다시 정한다)
function currentOf(kind: Kind): RecapPeriod {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  if (kind === "month") return { kind, y, m };
  if (kind === "year") return { kind, y };
  return { kind, y, q: Math.ceil(m / 3) };
}

function choicesOf(kind: Kind): RecapPeriod[] {
  const out = [currentOf(kind)];
  while (out.length < CHOICES[kind]) out.push(recapBefore(out[out.length - 1] as RecapPeriod));
  return out;
}

/** scope: 서버 리캡이나 내 리캡, guildId: 서버 리캡의 서버, initial: 처음 열 기간의 키(새 리캡 알림에서 왔을 때, 틀리면 무시) */
export function useRecapData(scope: "guild" | "me", guildId: string | null, initial: string | null = null) {
  const first = initial ? parseRecap(initial) : null;
  const kind = ref<Kind>(first?.kind ?? "month");
  // 처음은 받은 기간, 없으면 지난달(API의 기본값과 같다)
  const periodKey = ref(first ? recapKey(first) : recapKey(recapBefore(currentOf("month"))));
  const guildFilter = ref<string | null>(null);
  const choices = computed(() => choicesOf(kind.value));
  const period = computed(() => parseRecap(periodKey.value));

  // 종류를 바꾸면 그 종류의 가장 최근에 끝난 기간(연은 올해)
  function pickKind(one: Kind) {
    kind.value = one;
    periodKey.value = recapKey(one === "year" ? currentOf(one) : recapBefore(currentOf(one)));
  }

  const data = ref<GuildRecap | MyRecap | null>(null);
  const loading = ref(true);
  const loadError = ref<string | null>(null);
  let asked = 0;

  async function load() {
    const turn = ++asked;
    loading.value = true;
    try {
      const url = scope === "me" ? "/api/me/listening/recap" : `/api/guilds/${guildId ?? ""}/listening/recap`;
      const params = scope === "me" && guildFilter.value ? { period: periodKey.value, guild: guildFilter.value } : { period: periodKey.value };
      const reply = (await axios.get<GuildRecap | MyRecap>(url, { params })).data;
      if (turn !== asked) return;
      data.value = reply;
      loadError.value = null;
    } catch (e) {
      if (turn !== asked) return;
      data.value = null;
      loadError.value = problemText(e, T.states.loadFailed);
    } finally {
      if (turn === asked) loading.value = false;
    }
  }
  watch([periodKey, guildFilter], () => void load());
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
