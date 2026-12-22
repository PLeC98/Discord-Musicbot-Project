// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 봇 토큰의 앱 설정(GET /applications/@me)을 읽어 앱 ID를 넣는다. 특권 인텐트 고르기도 같은 결과를 쓴다.
// 앱 ID는 토큰이 정하는 값이라 .env에 따로 적지 않는다. Discord가 토큰 형식을 보장하지 않아 토큰을 디코딩하지 않는다.
// 디스코드가 답할 때까지 로그인과 같은 간격으로 재시도하고(app/login), 토큰이 틀리면(401) 멈춘다

import { REST, Routes } from "discord.js";
import { codedError } from "../rules/error-kind.ts";
import { useAppId } from "../infra/app-id.ts";
import type { AppFlags } from "../infra/gateway-intents.ts";
import { untilDiscordAnswers, type Retry } from "./login.ts";
import { L } from "../infra/log/text.ts";

/** 조회 한 번의 타임아웃. 재시도는 간격을 두고 따로 한다 */
const READ_TIMEOUT_MS = 5000;

async function readApp(token: string): Promise<AppFlags> {
  // 요청 헤더에 넣지 못하는 글자가 있으면 fetch가 토큰이 담긴 오류를 던진다
  if (!/^[\x21-\x7e]+$/.test(token)) throw codedError("TokenInvalid", L.core.discordTokenInvalid());
  const rest = new REST({ version: "10", timeout: READ_TIMEOUT_MS, retries: 0 }).setToken(token);
  return (await rest.get(Routes.currentApplication())) as AppFlags;
}

/** 앱 설정을 읽어 앱 ID를 넣고 반환한다. 앱 ID가 없는 응답은 빈 값으로 넣지 않고 예외를 던진다. read, retry: 테스트가 넘긴다 */
async function loadApp(read: () => Promise<AppFlags>, retry: Retry = {}): Promise<AppFlags> {
  const app = await untilDiscordAnswers(L.core.appSettingsFetch(), read, retry);
  if (typeof app.id !== "string" || !app.id) throw codedError("app-id-missing", L.core.appIdMissing());
  useAppId(app.id);
  return app;
}

export { readApp, loadApp, READ_TIMEOUT_MS };
