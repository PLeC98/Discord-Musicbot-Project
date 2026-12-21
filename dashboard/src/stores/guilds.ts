// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { defineStore } from "pinia";
import axios from "axios";
import { watch } from "vue";
import { session, live, blocked } from "../composables/session.ts";
import { eventLink } from "../utils/event-link.ts";
import { checkSession, useUserStore, withUid } from "./user.ts";
import type { GuildEvent, GuildLayoutConflict, GuildLayoutSaved, GuildList, GuildRow, GuildsUnavailable } from "../../../src/dashboard/contract/guilds.ts";
import { arrange, checkLayout, settle, type LayoutItem } from "../../../src/rules/guild-layout.ts";
import { asking, conflicted, createSync, enqueue, failed, nextSave, received, saved, takeRefresh, viewOf, type LayoutOp } from "../utils/layout-sync.ts";
import { notifyProblem } from "../composables/toasts.ts";
import { codeLineOf } from "../utils/problem.ts";
import { problemCodeOf, replyOf, statusOf } from "../utils/request.ts";
import { text } from "../text/index.ts";

// 탭 하나에 SSE 연결 하나. 이 연결이 사용자가 볼 수 있는 모든 서버의 "바뀜" 신호를 담고,
// 서버 목록, 사이드바, 재생 바, 서버 화면이 같이 쓴다(연결 상한이 사용자당이라 화면마다 열면 넘친다).
// 받는 쪽은 바뀐 서버 ID를 받는다. null이면 어느 서버인지 모른다(끊긴 동안 놓쳤을 수 있다): 전부 다시 읽는다
type NudgeHandler = (guildId: string | null) => void;
const nudgeHandlers = new Set<NudgeHandler>();

export function onGuildNudge(fn: NudgeHandler): () => boolean {
  nudgeHandlers.add(fn);
  return () => nudgeHandlers.delete(fn);
}
const nudgeAll = (guildId: string | null) => nudgeHandlers.forEach((fn) => fn(guildId));

/** SSE 알림 한 건. layout: 내 서버 배치가 바뀜, 그 밖은 바뀐 서버 ID. 형식이 바뀌었더라도 "뭔가 바뀜"이라는 신호는 살린다(null) */
function eventOf(data: unknown): "layout" | string | null {
  try {
    const event = JSON.parse(String(data)) as Partial<Record<keyof GuildEvent | "g", unknown>> | null;
    if (event?.t === "layout") return "layout";
    return typeof event?.g === "string" ? event.g : null;
  } catch {
    return null;
  }
}

/** 배치 저장이 다른 탭의 저장과 부딪쳤으면 그 응답에 실린 지금 배치 */
function conflictOf(error: unknown): GuildLayoutConflict["layout"] | null {
  const reply = replyOf(error);
  if (problemCodeOf(reply) !== "guild-layout-conflict" || !reply || typeof reply !== "object") return null;
  return checkLayout((reply as Partial<GuildLayoutConflict>).layout);
}

/** 서버가 SSE 연결을 받아 줄지 묻는다. 거절이면 그 원인을 띠에 적고 열지 않는다. 묻지 못했으면 열어 본다 */
async function mayOpen(): Promise<boolean> {
  try {
    await axios.get("/api/guilds/events/check", { quietSession: true });
    session.streamRefused = "";
    return true;
  } catch (error) {
    const status = statusOf(error);
    const code = problemCodeOf(replyOf(error));
    session.streamRefused = status === undefined ? "" : code ? codeLineOf(code, status) : `HTTP ${status}`;
    return status === undefined;
  }
}

// 연결, 타이머 핸들은 반응성이 필요 없으므로 모듈 스코프에 둔다
let subscribers = 0;
let link: ReturnType<typeof eventLink> | null = null;
let fallbackTimer: ReturnType<typeof setInterval> | undefined;
let nudgeTimer: ReturnType<typeof setTimeout> | undefined;
let visHandler: (() => void) | null = null;
let stopSessionWatch: (() => void) | null = null;
let missed = false; // 열리지 않은 동안이 있었다. 다시 열리면 놓친 변화를 따라잡는다

const FALLBACK_MS = 30_000;

// 서버 배치의 저장 줄(utils/layout-sync). 반응성은 store 의 layout 이 맡고 이 상태는 바뀔 때마다 layout 으로 옮긴다
const sync = createSync();

// 상호(사용자∩봇) 서버 목록. 구독 카운팅으로 연결을 하나로: 첫 구독자가 열고, 마지막 구독자가 닫는다.
export const useGuildsStore = defineStore("guilds", {
  state: () => ({
    guilds: [] as GuildRow[],
    loading: true,
    /** 디스코드에서 서버 목록을 받지 못해 이미 확인한 서버만 보이는 까닭(없으면 모두 받았다) */
    unavailable: null as GuildsUnavailable | null,
    /** 봇의 서버 목록 요청이 실패해 있다(다음에 성공하면 풀린다) */
    failed: false,
    /** 화면에 보일 서버 배치(저장 중인 조작까지). 정한 적 없으면 null(서버 ID 순) */
    layout: null as LayoutItem[] | null,
  }),
  getters: {
    /** 사이드바, 서버 목록이 그리는 차례 */
    arranged: (state) => arrange(state.guilds, state.layout),
  },
  actions: {
    async refresh() {
      const seq = asking(sync);
      try {
        const res = await axios.get<GuildList>("/api/guilds");
        // 뒤늦게 온 이전 요청의 응답은 목록까지 버린다(목록이 과거로 돌아가지 않게)
        if (!received(sync, seq, res.data.layout ?? null)) return;
        this.guilds = res.data.guilds;
        this.unavailable = res.data.unavailable ?? null;
        this.layout = viewOf(sync);
        this.failed = false;
      } catch (error) {
        if (sync.accepted > seq) return;
        // 지금 목록을 그대로 두고, 실패가 이어지는 동안 처음 한 번만 알린다(세션 만료와 연결 끊김은 notifyProblem 이 세션 대화상자와 띠에 맡긴다). 다음 신호나 주기적 갱신에서 복구된다
        if (!this.failed) notifyProblem(error, text.servers.loadFailed.title);
        this.failed = true;
      } finally {
        this.loading = false;
        this.flushRefresh();
      }
    },

    /** 배치 조작 하나를 줄에 세우고 저장한다. op 는 지금 보이는 서버를 모두 들인 배치를 받는다 */
    apply(op: LayoutOp) {
      const rows = this.guilds.map((row) => row.id);
      enqueue(sync, (items) => op(settle(items, rows)));
      this.layout = viewOf(sync);
      void this.save();
    },

    async save() {
      const body = nextSave(sync);
      if (!body) return;
      try {
        const res = await axios.put<GuildLayoutSaved>("/api/me/guild-layout", body);
        const layout = checkLayout(res.data.layout);
        if (!layout) throw new Error("guild-layout: invalid layout in save response");
        saved(sync, layout);
      } catch (error) {
        const current = conflictOf(error);
        if (current) conflicted(sync, current);
        else failed(sync);
        notifyProblem(error, text.servers.layout.saveFailed);
      }
      this.layout = viewOf(sync);
      if (sync.pending.length) void this.save();
      else this.flushRefresh();
    },

    /** 끄는 동안 받은 배치로 바꾸지 않는다. 놓으면 미룬 다시 읽기를 한다 */
    hold(on: boolean) {
      sync.held = on;
      if (!on) this.flushRefresh();
    },

    flushRefresh() {
      if (takeRefresh(sync)) void this.refresh();
    },

    subscribe() {
      if (++subscribers > 1) return;
      // 서버 화면을 쓸 수 없으면(Server Members Intent 꺼짐) 목록도 신호도 받지 않는다. 요청해도 거절만 되풀이된다
      if (!useUserStore().tracksMembers) {
        this.loading = false;
        return;
      }
      void this.refresh();

      // 열리지 않은 동안만 30초마다 전부 다시 읽는다
      const startFallback = () => {
        fallbackTimer ??= setInterval(() => {
          void this.refresh();
          nudgeAll(null);
        }, FALLBACK_MS);
      };
      const stopFallback = () => {
        clearInterval(fallbackTimer);
        fallbackTimer = undefined;
      };

      const opened = eventLink({
        url: () => withUid("/api/guilds/events"),
        open: (url) => new EventSource(url, { withCredentials: true }),
        check: async (quiet) => (await checkSession(quiet)) && mayOpen(),
        events: {
          message: (e) => {
            const event = eventOf(e.data);
            // 배치 신호는 목록만 다시 읽는다(재생 바, 서버 화면은 바뀐 것이 없다)
            if (event !== "layout") nudgeAll(event);
            clearTimeout(nudgeTimer);
            nudgeTimer = setTimeout(() => void this.refresh(), 150);
          },
        },
        onState: (state) => {
          session.streamDown = state !== "open";
          if (state === "open") session.streamRefused = "";
          if (state !== "open") {
            missed = true;
            startFallback();
            return;
          }
          stopFallback();
          if (missed) {
            missed = false;
            void this.refresh();
            nudgeAll(null);
          }
        },
      });
      link = opened;

      // 탭이 숨거나 세션이 끝나면 접는다(끝난 세션으로 401을 거듭 받지 않게). 다시 보이거나 다시 로그인하면 열고 따라잡는다
      const onVisibility = () => {
        if (live()) {
          opened.start();
          return;
        }
        opened.stop();
        stopFallback();
        clearTimeout(nudgeTimer);
        session.streamDown = false;
        session.streamRefused = "";
        missed = true;
      };
      visHandler = onVisibility;
      document.addEventListener("visibilitychange", onVisibility);
      stopSessionWatch = watch(blocked, onVisibility);
      missed = false;
      if (live()) opened.start();
    },

    unsubscribe() {
      if (--subscribers > 0) return;
      if (visHandler) document.removeEventListener("visibilitychange", visHandler);
      visHandler = null;
      stopSessionWatch?.();
      stopSessionWatch = null;
      link?.stop();
      link = null;
      clearInterval(fallbackTimer);
      fallbackTimer = undefined;
      clearTimeout(nudgeTimer);
      session.streamDown = false;
      session.streamRefused = "";
      this.loading = true; // 다음 첫 구독 때 로딩 표시부터 시작
    },
  },
});
