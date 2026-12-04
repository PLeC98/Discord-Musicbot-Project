// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 대시보드 로그인의 앱 자격(클라이언트 ID, CLIENT_SECRET)을 디스코드에 보내는 곳. 로그아웃 때의 토큰 폐기, 기동 때의 시크릿 확인(client-secret-check), 토큰 갱신(discord-tokens).
// 자격은 로그인 콜백의 토큰 교환과 같은 본문 방식(client_secret_post)으로 보낸다. 시크릿은 요청 본문에만 담고 로그에 남기지 않는다

import config from "../config/index.ts";
import { appIdOf } from "../infra/app-id.ts";
import { DISCORD_API, type DiscordHttp } from "./discord-api.ts";

const FORM = { headers: { "Content-Type": "application/x-www-form-urlencoded" } };
const credentials = () => ({ client_id: appIdOf(), client_secret: config.discord.clientSecret ?? "" });

/** 디스코드에 토큰 폐기를 요청한다(RFC 7009). 로그아웃, 다른 기기 로그아웃, 시크릿 확인(가짜 토큰) */
function revokeToken(http: DiscordHttp, token: string, hint: "access_token" | "refresh_token" = "access_token") {
  return http.post(`${DISCORD_API}/oauth2/token/revoke`, new URLSearchParams({ ...credentials(), token, token_type_hint: hint }), FORM);
}

/** 로그인 세션의 토큰을 폐기한다. 접근 토큰이 만료됐을 수 있어 갱신 토큰이 있으면 그것으로(디스코드는 어느 쪽이든 그 승인의 토큰을 모두 폐기한다) */
const revokeTokens = (http: DiscordHttp, { access, refresh }: { access: string; refresh: string | null }) => (refresh ? revokeToken(http, refresh, "refresh_token") : revokeToken(http, access));

/** 갱신 토큰을 새 토큰으로 바꾼다(RFC 6749 6절) */
const exchangeRefresh = (http: DiscordHttp, refresh: string) => http.post<{ access_token: string; refresh_token?: unknown; expires_in?: unknown }>(`${DISCORD_API}/oauth2/token`, new URLSearchParams({ ...credentials(), grant_type: "refresh_token", refresh_token: refresh }), FORM);

/** 디스코드가 봇의 앱 자격(클라이언트 ID, 시크릿)을 거절한 응답인가(RFC 6749 5.2 invalid_client) */
const isBadClient = (response: { status?: number; data?: unknown } | undefined) => (response?.data as { error?: unknown } | undefined)?.error === "invalid_client";

export { revokeToken, revokeTokens, exchangeRefresh, isBadClient };
