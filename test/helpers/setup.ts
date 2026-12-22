// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 첫 설정(app/setup)의 테스트가 쓰는 가짜 디스코드. 토큰은 "<앱>.<아무 글자>", 시크릿은 "<앱>-<아무 글자>"가 맞는 값이다

import type { Checks, Known } from "../../src/app/setup/draft.ts";
import type { FoundApp } from "../../src/dashboard/connection-checks.ts";
import type { AddressView, Basics } from "../../src/dashboard/contract/setup.ts";

/** 정해져 있는 값이 없는 첫 실행 */
export const NONE: Known = { token: null, appId: null, secret: null, address: null, port: null, basics: false };
export const BASICS: Basics = { bot: "ko", log: "ko", sponsorblock: true, invite: true };

/** 그 앱의 응답. 돌아올 주소는 http://localhost:33333만 등록했다 */
export const foundOf = (id: string): FoundApp => ({
  app: { id, name: `봇 ${id}`, iconUrl: null, operator: "owner", team: null },
  intents: { messageContent: false, guildMembers: false, approval: false },
  redirects: ["http://localhost:33333/auth/callback"],
  operatorIds: ["1"],
  raw: { id },
});

export function checksOf(): Checks {
  const enabled = new Set<string>();
  const appOf = (id: string): FoundApp => ({ ...foundOf(id), intents: { messageContent: enabled.has(id), guildMembers: enabled.has(id), approval: false } });
  return {
    token: async (value, appId) => {
      const [id, rest] = value.split(".");
      if (!rest) return { reason: "token-wrong", status: 401 };
      return appId && appId !== id ? { reason: "other-app" } : appOf(id);
    },
    intents: async (token) => {
      const [id] = token.split(".");
      enabled.add(id);
      return appOf(id);
    },
    address: async (raw, port): Promise<AddressView | { reason: "address-bad" }> => {
      if (raw && !URL.canParse(raw)) return { reason: "address-bad" };
      return raw && !raw.includes("localhost") ? { url: raw, port: port ?? 0, kind: "https" } : { url: `http://localhost:${port}`, port: port ?? 0, kind: "local" };
    },
    secret: async (value, appId) => (value.startsWith(`${appId}-`) ? null : { reason: "secret-wrong", status: 401 }),
  };
}
