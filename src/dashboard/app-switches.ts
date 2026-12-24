// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 디스코드 앱 설정의 스위치(특권 인텐트, 사용자 설치)를 원하는 상태로 맞춘다. 운영자의 앱 설정을 바꾸는 일이라 운영자가 직접 눌렀을 때만 한다.
// 새로 만든 앱은 사용자 설치가 켜져 있어 개인 계정에도 추가할 수 있지만, 이 봇은 서버에서만 재생한다

import { ApplicationIntegrationType, Routes } from "discord.js";
import { needsApproval, switchesOf, type AppFlags } from "../infra/gateway-intents.ts";
import type { Permissions } from "./contract/setup.ts";
import { flagsToSet, rejectedValue, type AppRest } from "./intent-enable.ts";

const { GuildInstall, UserInstall } = ApplicationIntegrationType;
/** 개발자 포털이 사용자 설치를 켤 때의 기본값 */
const USER_DEFAULT = { oauth2_install_params: { scopes: ["applications.commands"], permissions: "0" } };

/** 앱 설정(GET /applications/@me)의 설치 환경. 켜진 환경만 키로 들어 있다. 디스코드가 알려 주지 않으면 null */
function contextsOf(app: unknown): Record<string, unknown> | null {
  const contexts = (app as { integration_types_config?: unknown } | null)?.integration_types_config;
  return contexts && typeof contexts === "object" ? (contexts as Record<string, unknown>) : null;
}

/** 사용자 설치가 켜져 있는지. 모르면 null */
function userInstallOf(app: unknown): boolean | null {
  const contexts = contextsOf(app);
  return contexts && Object.hasOwn(contexts, UserInstall);
}

/** 보낼 flags 후보. 바꿀 것이 없거나 API로 바꿀 수 없는 앱이면 비어 있다 */
function flagsFor(app: AppFlags, want: Partial<Permissions>): number[] {
  const now = switchesOf(app);
  if (!now || typeof app.flags !== "number" || needsApproval(app)) return [];
  const changed = (["messageContent", "guildMembers"] as const).filter((name) => want[name] !== undefined && want[name] !== now[name]);
  return changed.length ? flagsToSet(app.flags, Object.fromEntries(changed.map((name) => [name, want[name]]))) : [];
}

/** 보낼 설치 환경. 서버 설치의 기본 권한은 그대로 둔다. 바꿀 것이 없으면 null */
function contextsFor(app: AppFlags, on: boolean | undefined) {
  const now = userInstallOf(app);
  if (on === undefined || now === null || now === on) return null;
  return { [GuildInstall]: contextsOf(app)?.[GuildInstall] ?? {}, ...(on && { [UserInstall]: USER_DEFAULT }) };
}

/** want에 적은 스위치만 바꾼다. 한 요청으로 보내 일부만 바뀌는 일이 없다. 바꿀 수 없는 것은 그대로 두고, 디스코드가 거절하면 예외를 던진다 */
async function changeSwitches(rest: AppRest, want: Partial<Permissions>): Promise<void> {
  const app = (await rest.get(Routes.currentApplication())) as AppFlags;
  const [flags, limitedOnly] = flagsFor(app, want);
  const contexts = contextsFor(app, want.userInstall);
  if (flags === undefined && !contexts) return;
  const send = (value?: number) => rest.patch(Routes.currentApplication(), { body: { ...(value !== undefined && { flags: value }), ...(contexts && { integration_types_config: contexts }) } });
  try {
    await send(flags);
  } catch (error) {
    if (limitedOnly === undefined || !rejectedValue(error)) throw error;
    await send(limitedOnly);
  }
}

export { changeSwitches, userInstallOf };
