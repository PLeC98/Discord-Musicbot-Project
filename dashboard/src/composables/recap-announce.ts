// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 새 리캡 알림. 어떤 기간을 알릴지는 봇이 내 알림 주기(설정의 알림)로 거른다.
// 점: 이 브라우저에서 아직 안 본 새 리캡이 있으면 리캡 버튼과 계정 메뉴에, 리캡 화면에서는 그 기간의 종류 버튼과 칸에 단다. 리캡 이야기로 연 기간만 본 것으로 기억한다(다른 기기에서는 다시 보인다).
// 배너: 서버 목록 위에 그 기간들의 내 리캡과 내가 들은 서버의 리캡을 한곳에 모은다. 직접 닫으면 그 기간들의 배너는 이 브라우저에서 다시 띄우지 않는다.
// 묻기는 페이지를 연 동안 범위마다 한 번(배너도 한 번)

import axios from "axios";
import { computed, ref, watch, type Ref } from "vue";
import { parseRecap, type RecapPeriod } from "../../../src/rules/local-clock.ts";
import { readStored, writeStored } from "../utils/storage.ts";
import type { RecapAnnounceReply } from "../../../src/dashboard/contract/guilds.ts";
import type { RecapBannerReply } from "../../../src/dashboard/contract/identity.ts";

type Scope = "guild" | "me";

// 범위마다 받은 응답. 알림 주기를 바꾸면 다시 조회한다(refreshRecapAnnounces)
const replies = new Map<string, Ref<RecapAnnounceReply | null>>();
// 본 것, 닫은 것을 기억하면 하나씩 늘어난다(점과 배너가 다시 계산되게)
const storedTick = ref(0);

const seenKey = (scope: Scope, guildId: string | null, period: string) => `recap:seen:${scope}:${guildId ?? "me"}:${period}`;
const seen = (scope: Scope, guildId: string | null, period: string) => readStored(seenKey(scope, guildId, period)) === "1";
const closedKey = (period: string) => `recap:banner-closed:${period}`;

const replyKey = (scope: Scope, guildId: string | null) => `${scope}:${guildId ?? ""}`;

/** 그 기간의 리캡을 봤다고 이 브라우저에 기억한다 */
export function markRecapSeen(scope: Scope, guildId: string | null, period: string) {
  if (seen(scope, guildId, period)) return;
  writeStored(seenKey(scope, guildId, period), "1");
  storedTick.value++;
}

// key의 응답을 조회한다. 알림은 덤이라 실패하면 조용히 넘어간다(알릴 것이 없는 것으로 본다)
function fetchReply(key: string, reply: Ref<RecapAnnounceReply | null>) {
  const [scope, guildId] = key.split(":");
  const url = scope === "me" ? "/api/me/listening/recap/announce" : `/api/guilds/${guildId ?? ""}/listening/recap/announce`;
  void axios.get<RecapAnnounceReply>(url).then(
    (res) => (reply.value = res.data),
    () => (reply.value = null),
  );
}

function ask(scope: Scope, guildId: string | null): Ref<RecapAnnounceReply | null> {
  const key = replyKey(scope, guildId);
  let reply = replies.get(key);
  if (!reply) {
    reply = ref<RecapAnnounceReply | null>(null);
    replies.set(key, reply);
    fetchReply(key, reply);
  }
  return reply;
}

/** 내 알림 주기를 바꾼 뒤 점과 배너의 응답을 다시 조회한다 */
export function refreshRecapAnnounces() {
  for (const [key, reply] of replies) fetchReply(key, reply);
  if (bannerAsked) {
    bannerAsked = false;
    askBanner();
  }
}

/** dot: 아직 안 본 새 리캡이 있다 */
export function useRecapAnnounce(scope: Scope, guildId: string | null) {
  const reply = ask(scope, guildId);
  const dot = computed(() => {
    void storedTick.value;
    return (reply.value?.ready ?? []).some((period) => !seen(scope, guildId, period));
  });
  return { dot };
}

/** 아직 안 본 새 리캡의 기간 키 */
export function useRecapFresh(scope: Scope, guildId: string | null) {
  const reply = ask(scope, guildId);
  return computed(() => {
    void storedTick.value;
    return new Set((reply.value?.ready ?? []).filter((period) => !seen(scope, guildId, period)));
  });
}

/** 배너 한 칸. guildId가 null이면 내 리캡 */
type BannerItem = { guildId: string | null; to: string };
/** key: 닫기를 기억하는 키(기간 키들), periods: 알리는 기간(해, 분기, 달 순서), items: 내 리캡이 먼저, 서버는 내가 들은 시간이 긴 순서 */
type Banner = { key: string; periods: RecapPeriod[]; items: BannerItem[] };

// 배너의 답은 페이지를 연 동안 한 번 묻고 기억한다(서버 목록으로 돌아올 때마다 다시 물으면 답이 목록보다 늦게 와 목록을 밀어낸다)
const bannerReply = ref<RecapBannerReply | null>(null);
const bannerSettled = ref(false);
let bannerAsked = false;
function askBanner() {
  if (bannerAsked) return;
  bannerAsked = true;
  // 알림은 덤이라 못 받으면 조용히 넘어간다(배너가 없다)
  void axios
    .get<RecapBannerReply>("/api/me/listening/recap/banner")
    .then(
      (res) => (bannerReply.value = res.data),
      () => (bannerReply.value = null),
    )
    .finally(() => (bannerSettled.value = true));
}

/**
 * 배너의 답을 기다렸나. 서버 목록은 이것이 참이 될 때까지 불러오는 중으로 두어 배너와 목록을 같이 띄운다.
 * waitMs 가 지나면 답이 없어도 참(배너는 늦게 뜬다)
 */
export function recapBannerSettled(waitMs: number) {
  askBanner();
  const settled = ref(bannerSettled.value);
  if (!settled.value) {
    const timer = window.setTimeout(() => (settled.value = true), waitMs);
    const stop = watch(bannerSettled, (now) => {
      if (!now) return;
      settled.value = true;
      window.clearTimeout(timer);
      stop();
    });
  }
  return settled;
}

/** 서버 목록 위 배너 */
export function useRecapBanner() {
  askBanner();
  const reply = bannerReply;
  const banner = computed<Banner | null>(() => {
    void storedTick.value;
    const r = reply.value;
    const periods = (r?.periods ?? []).map(parseRecap).filter((p): p is RecapPeriod => p !== null);
    const key = r?.periods.join("+") ?? "";
    if (!r || !periods.length || readStored(closedKey(key)) === "1") return null;
    const query = (period: string) => `?period=${encodeURIComponent(period)}`;
    const items: BannerItem[] = [...(r.me ? [{ guildId: null, to: `/me/recap${query(r.me)}` }] : []), ...r.guilds.map((g) => ({ guildId: g.id, to: `/servers/${g.id}/recap${query(g.period)}` }))];
    return items.length ? { key, periods, items } : null;
  });
  function close() {
    if (!banner.value) return;
    writeStored(closedKey(banner.value.key), "1");
    storedTick.value++;
  }
  return { banner, close };
}

export type { BannerItem };
