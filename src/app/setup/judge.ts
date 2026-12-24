// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 첫 설정이 필요한지. 봇을 켤 때마다 DB를 열기 전에 저장된 토큰을 디스코드에 확인하고, 없는 값과 거절된 값만 다시 묻게 한다

import fs from "node:fs";
import path from "node:path";
import config from "../../config/index.ts";
import { configSource, isPreset, savedConnection } from "../../config/connection.ts";
import { foundApp, readAddress, refused } from "../../dashboard/connection-checks.ts";
import type { AppFlags } from "../../infra/gateway-intents.ts";
import type { LogText } from "../../infra/log/log-text.ts";
import { L } from "../../infra/log/text.ts";
import { PROJECT } from "../../infra/project-paths.ts";
import { codeOf } from "../../rules/error-kind.ts";
import type { AddressView } from "../../dashboard/contract/setup.ts";
import type { Known } from "./draft.ts";

/** 설정을 시작하는 까닭. token: 토큰이 없다, rejected: 디스코드가 저장된 토큰을 거절했다, secret: 클라이언트 시크릿이 없다 */
type Why = "token" | "rejected" | "secret";
/** ready: 봇을 켤 수 있다, setup: known에 없는 것을 물어야 한다, stop: 사람이 파일이나 환경 변수를 고쳐야 한다 */
type Judged = { kind: "ready"; app: AppFlags } | { kind: "setup"; why: Why; known: Known } | { kind: "stop"; line: LogText };

/** 이미 정해진 대시보드 주소. 주소를 넣은 적이 없어도 봇을 써 온 폴더면 기본 주소로 정해진 것이다 */
function knownAddress(used: boolean): AddressView | null {
  const { url, port } = config.dashboard;
  if (!used && !configSource().DASHBOARD_URL?.trim()) return null;
  const address = readAddress(url, port);
  return refused(address) ? null : address;
}

/** 앱 설정 응답에서 첫 설정이 쓰는 것. 앱 ID가 없으면 null */
const foundOf = (app: AppFlags) => foundApp(app, config.dashboard.ownerId);

/** 봇을 써 온 폴더인가. 설정 DB는 봇이 처음 켜질 때 생긴다 */
const usedBefore = (database: string = PROJECT.database) => fs.existsSync(path.join(database, "settings.db"));

/** 토큰 말고 이미 정해진 값 */
function knownBesidesToken(used: boolean): Omit<Known, "token" | "appId"> {
  const secret = config.discord.clientSecret;
  return {
    secret: secret ? { value: secret, fixed: isPreset("CLIENT_SECRET") } : null,
    address: knownAddress(used),
    port: configSource().DASHBOARD_PORT?.trim() ? config.dashboard.port : null,
    basics: used,
  };
}

/** read: 토큰의 앱 설정을 읽는다(app/app-info의 loadApp). 디스코드가 답하지 않으면 그 예외를 그대로 던진다 */
async function judge(read: (token: string) => Promise<AppFlags>, used = usedBefore()): Promise<Judged> {
  const { token, clientSecret } = config.discord;
  const saved = savedConnection();
  const rest = () => knownBesidesToken(used);
  if (!token) return { kind: "setup", why: "token", known: { ...rest(), token: null, appId: null } };

  let app: AppFlags;
  try {
    app = await read(token);
  } catch (error) {
    if (codeOf(error) !== "TokenInvalid") throw error;
    if (isPreset("DISCORD_TOKEN")) return { kind: "stop", line: L.config.tokenPresetRejected() };
    return { kind: "setup", why: "rejected", known: { ...rest(), token: null, appId: saved?.appId ?? null } };
  }
  const found = foundOf(app);
  if (!clientSecret && found) return { kind: "setup", why: "secret", known: { ...rest(), token: { value: token, found }, appId: null } };
  // 토큰만 환경 변수로 바꾸면 저장해 둔 시크릿은 다른 앱의 것이라 로그인이 되지 않는다
  if (found && saved?.appId && saved.appId !== found.app.id && !isPreset("CLIENT_SECRET")) return { kind: "stop", line: L.config.connectionAppMismatch({ app: found.app.id, stored: saved.appId }) };
  return { kind: "ready", app };
}

export { judge, foundOf, knownBesidesToken, usedBefore };
export type { Judged, Why };
