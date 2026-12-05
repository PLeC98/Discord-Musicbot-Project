// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { defineStore } from "pinia";
import axios from "axios";
import { session } from "../composables/session.ts";
import { failureKind, statusOf } from "../utils/request.ts";
import { TIERS, type Me, type Tier, type ViewAsReply } from "../../../src/dashboard/contract/identity.ts";
import { text } from "../text/index.ts";

// 권한 수준 오버라이드 계층의 라벨. 계층과 순서는 서버의 것(contract/identity의 TIERS)
const TIER_TEXT: Record<Tier, { label: string; desc: string }> = text.admin.tiers;
// null(해제)은 목록에 넣지 않는다. 선택지가 아니라 "오버라이드 없음"(운영자 그대로) 상태다
export const viewAsTiers = () => TIERS.map((id) => ({ id, ...TIER_TEXT[id] }));

// 봇이 로그인 확인을 거절한 상태(401은 로그인하지 않은 것이라 뺀다). 봇이 응답하지 않았으면 null
function refusedStatus(error: unknown): number | null {
  const status = statusOf(error);
  return status === undefined || status === 401 || failureKind(error) !== null ? null : status;
}

export const useUserStore = defineStore("user", {
  state: () => ({
    data: null as Me | null,
    fetched: false,
  }),
  getters: {
    isLoggedIn: (s) => !!s.data,
    // 오버라이드가 반영된 값. UI가 그 계층으로 보이게 한다
    isOwner: (s) => s.data?.isOwner ?? false,
    // 오버라이드와 무관한 실제 값. 해제 수단을 계속 노출하기 위한 것
    isRealOwner: (s) => s.data?.isRealOwner ?? false,
    viewAs: (s) => s.data?.viewAs ?? null,
    viewAsLabel: (s) => (s.data?.viewAs ? TIER_TEXT[s.data.viewAs].label : null),
    displayName: (s) => s.data?.globalName || s.data?.username || "",
    avatarUrl: (s) => s.data?.avatarUrl ?? null,
    // 대시보드에서 봇을 초대할 수 있나(사이드바 ⊕, 초대 화면)
    canInvite: (s) => s.data?.canInvite ?? false,
    // 봇이 멤버 갱신, 탈퇴를 받나(Server Members Intent). 꺼지면 서버 화면을 쓸 수 없다
    tracksMembers: (s) => s.data?.intents.guildMembers ?? true,
    // 봇이 전용 채널의 메시지 내용을 읽나(Message Content Intent). 꺼지면 채팅으로 곡을 넣을 수 없다
    readsMessages: (s) => s.data?.intents.messageContent ?? true,
  },
  actions: {
    // 401이면 로그인하지 않았다(처음 들어온 사람이라 세션 끝 대화상자는 열지 않는다).
    // 그 밖의 실패(응답 없음, 서버 오류)는 모른다: fetched를 두지 않아 다음에 다시 요청한다
    async fetchMe() {
      try {
        const res = await axios.get<Me>("/api/me", { quietSession: true });
        this.data = res.data;
        this.fetched = true;
        session.unverified = false;
        session.meStatus = null;
      } catch (error) {
        session.meStatus = refusedStatus(error);
        if (statusOf(error) !== 401) return;
        this.data = null;
        this.fetched = true;
        session.unverified = false;
      }
    },

    // 세션이 만료된 뒤 다시 로그인했는지 확인한다. 다른 계정으로 로그인했으면 화면 전체가 이전 계정의 상태이므로 막는다(새로고침하면 새 계정으로 열린다).
    // quiet: 401이어도 세션 만료로 처리하지 않는다(기본값). false면 401일 때 평소처럼 세션 만료로 처리한다
    async resumeSession({ quiet = true }: { quiet?: boolean } = {}) {
      try {
        const res = await axios.get<Me>("/api/me", { quietSession: quiet });
        if (this.data && res.data.id !== this.data.id) {
          session.switched = true;
          return false;
        }
        this.data = res.data;
        session.ended = false;
        session.meStatus = null;
        return true;
      } catch (error) {
        session.meStatus = refusedStatus(error);
        return false;
      }
    },

    // tier가 null이면 해제.
    async setViewAs(tier: Tier | null) {
      await axios.post<ViewAsReply>("/api/admin/view-as", { tier });
      // 계층이 바뀌면 서버 목록, 플레이어 상태, 버튼 노출이 전부 달라진다. 부분 갱신으로 맞추기보다
      // 통째로 다시 읽는다. 점검용 기능이라 어중간하게 남은 상태가 더 헷갈린다.
      window.location.reload();
    },
  },
});

/** 스트림 주소에 이 탭의 사용자 ID를 붙인다(EventSource는 커스텀 헤더를 보낼 수 없다) */
export function withUid(url: string): string {
  const id = useUserStore().data?.id;
  return id ? `${url}${url.includes("?") ? "&" : "?"}uid=${encodeURIComponent(id)}` : url;
}

/**
 * 스트림을 다시 열어도 되는지 확인한다(로그인이 유효한지, utils/event-link의 check). 다른 계정으로 로그인했으면 계정 변경 상태로 막는다(resumeSession).
 * quiet면 401이어도 세션 만료로 처리하지 않는다
 */
export function checkSession(quiet: boolean): Promise<boolean> {
  return useUserStore().resumeSession({ quiet });
}
