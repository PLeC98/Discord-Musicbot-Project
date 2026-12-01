// 새 리캡 알림: 서버(또는 나)에게 지금 알릴 새 리캡을 묻고, 이 브라우저에서 아직 보지 않은 것만 점과 알림으로 보여 준다.
// 리캡 이야기를 그 기간으로 열면 본 것으로 이 브라우저에 기억한다(다른 기기에서는 다시 보인다). 묻기와 알림은 페이지를 연 동안 범위마다 한 번

import axios from "axios";
import { computed, ref, watch } from "vue";
import { notify } from "./toasts.ts";
import { periodName } from "./recap-data.ts";
import { parseRecap } from "../../../src/rules/local-clock.ts";
import { text } from "../text/index.ts";
import { readStored, writeStored } from "../utils/storage.ts";
import type { RecapAnnounceReply } from "../../../src/dashboard/contract/guilds.ts";

type Scope = "guild" | "me";

const replies = new Map<string, Promise<RecapAnnounceReply | null>>();
const toasted = new Set<string>();
// 본 것을 기억하면 하나씩 늘어난다(점과 알림이 다시 계산되게)
const seenTick = ref(0);

const seenKey = (scope: Scope, guildId: string | null, period: string) => `recap:seen:${scope}:${guildId ?? "me"}:${period}`;
const seen = (scope: Scope, guildId: string | null, period: string) => readStored(seenKey(scope, guildId, period)) === "1";

/** 그 기간의 리캡을 봤다고 이 브라우저에 기억한다 */
export function markRecapSeen(scope: Scope, guildId: string | null, period: string) {
  if (seen(scope, guildId, period)) return;
  writeStored(seenKey(scope, guildId, period), "1");
  seenTick.value++;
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

/** ready: 아직 안 본 새 분기, 연간 리캡의 기간 키, dot: 아직 안 본 새 리캡이 있다(분기, 연, 월). toast면 ready를 알림 하나로(보기를 누르면 그 기간의 이야기) */
export function useRecapAnnounce(scope: Scope, guildId: string | null, { toast = false } = {}) {
  const reply = ref<RecapAnnounceReply | null>(null);
  void ask(scope, guildId).then((value) => (reply.value = value));
  const fresh = (period: string | null | undefined) => {
    void seenTick.value;
    return period && !seen(scope, guildId, period) ? period : null;
  };
  const ready = computed(() => fresh(reply.value?.ready));
  const dot = computed(() => Boolean(ready.value ?? fresh(reply.value?.month)));
  if (toast)
    watch(
      ready,
      (key) => {
        const period = key ? parseRecap(key) : null;
        const id = `${scope}:${guildId ?? ""}:${key ?? ""}`;
        if (!key || !period || toasted.has(id)) return;
        toasted.add(id);
        const T = text.listeningRecap.announce;
        const path = scope === "me" ? "/me/recap" : `/servers/${guildId ?? ""}/recap`;
        notify({ severity: "info", title: scope === "me" ? T.me(periodName(period)) : T.guild(periodName(period)), actions: [{ label: T.open, icon: "music_history", to: `${path}?period=${encodeURIComponent(key)}` }] });
      },
      { immediate: true },
    );
  return { ready, dot };
}
