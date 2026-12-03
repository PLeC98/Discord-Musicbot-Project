// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 새 리캡 알림. 분기, 연간 리캡만 알린다.
// 점: 이 브라우저에서 아직 안 본 새 리캡이 있으면 리캡 버튼과 계정 메뉴에. 리캡 이야기를 그 기간으로 열면 본 것으로 기억한다(다른 기기에서는 다시 보인다).
// 배너: 서버 목록 위에 그 기간의 내 리캡과 내가 들은 서버의 리캡을 한곳에. 손으로 닫으면 그 기간의 배너는 이 브라우저에서 다시 띄우지 않는다.
// 묻기는 페이지를 연 동안 범위마다 한 번(배너도 한 번)

import axios from "axios";
import { computed, ref, watch } from "vue";
import { parseRecap, type RecapPeriod } from "../../../src/rules/local-clock.ts";
import { readStored, writeStored } from "../utils/storage.ts";
import type { RecapAnnounceReply } from "../../../src/dashboard/contract/guilds.ts";
import type { RecapBannerReply } from "../../../src/dashboard/contract/identity.ts";

type Scope = "guild" | "me";

const replies = new Map<string, Promise<RecapAnnounceReply | null>>();
// 본 것, 닫은 것을 기억하면 하나씩 늘어난다(점과 배너가 다시 계산되게)
const storedTick = ref(0);

const seenKey = (scope: Scope, guildId: string | null, period: string) => `recap:seen:${scope}:${guildId ?? "me"}:${period}`;
const seen = (scope: Scope, guildId: string | null, period: string) => readStored(seenKey(scope, guildId, period)) === "1";
const closedKey = (period: string) => `recap:banner-closed:${period}`;

/** 그 기간의 리캡을 봤다고 이 브라우저에 기억한다 */
export function markRecapSeen(scope: Scope, guildId: string | null, period: string) {
  if (seen(scope, guildId, period)) return;
  writeStored(seenKey(scope, guildId, period), "1");
  storedTick.value++;
}

function ask(scope: Scope, guildId: string | null): Promise<RecapAnnounceReply | null> {
  const key = `${scope}:${guildId ?? ""}`;
  let reply = replies.get(key);
  if (!reply) {
    const url = scope === "me" ? "/api/me/listening/recap/announce" : `/api/guilds/${guildId ?? ""}/listening/recap/announce`;
    // 알림은 덤이라 못 받으면 조용히 넘어간다
    reply = axios.get<RecapAnnounceReply>(url).then(
      (res) => res.data,
      () => null,
    );
    replies.set(key, reply);
  }
  return reply;
}

/** dot: 아직 안 본 새 리캡이 있다 */
export function useRecapAnnounce(scope: Scope, guildId: string | null) {
  const reply = ref<RecapAnnounceReply | null>(null);
  void ask(scope, guildId).then((value) => (reply.value = value));
  const dot = computed(() => {
    void storedTick.value;
    const period = reply.value?.ready;
    return Boolean(period && !seen(scope, guildId, period));
  });
  return { dot };
}

/** 배너 한 칸. guildId가 null이면 내 리캡 */
type BannerItem = { guildId: string | null; to: string };
/** key: 기간 키, period: 그 기간, items: 내 리캡이 먼저, 서버는 내가 들은 시간이 많은 차례 */
type Banner = { key: string; period: RecapPeriod; items: BannerItem[] };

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
    const key = reply.value?.period;
    const period = key ? parseRecap(key) : null;
    if (!reply.value || !key || !period || readStored(closedKey(key)) === "1") return null;
    const query = `?period=${encodeURIComponent(key)}`;
    const items: BannerItem[] = [...(reply.value.me ? [{ guildId: null, to: `/me/recap${query}` }] : []), ...reply.value.guilds.map((id) => ({ guildId: id, to: `/servers/${id}/recap${query}` }))];
    return items.length ? { key, period, items } : null;
  });
  function close() {
    if (!banner.value) return;
    writeStored(closedKey(banner.value.key), "1");
    storedTick.value++;
  }
  return { banner, close };
}

export type { BannerItem };
