// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 앱의 사용자 설치 끄기. 새로 만든 앱은 사용자 설치가 켜져 있어 개인 계정에도 추가할 수 있지만, 봇은 서버에서만 재생한다.
// 운영자의 디스코드 앱 설정을 바꾸는 일이라 앱을 새로 설정할 때만 한다

import { ApplicationIntegrationType, Routes } from "discord.js";
import type { AppRest } from "./intent-enable.ts";

const { GuildInstall, UserInstall } = ApplicationIntegrationType;

/** 앱 설정(GET /applications/@me)의 설치 환경. 켜진 환경만 키로 있다. 디스코드가 알려 주지 않으면 null */
function contextsOf(app: unknown): Record<string, unknown> | null {
  const contexts = (app as { integration_types_config?: unknown } | null)?.integration_types_config;
  return contexts && typeof contexts === "object" ? (contexts as Record<string, unknown>) : null;
}

const userInstallable = (app: unknown) => Object.hasOwn(contextsOf(app) ?? {}, UserInstall);

/**
 * 사용자 설치가 켜져 있으면 끄고, 서버 설치의 기본 권한은 그대로 둔다. app: 앞서 읽은 앱 설정.
 * off: 껐다, already: 이미 꺼져 있거나 알 수 없다, kept: 디스코드가 요청을 받고도 끄지 않았다. 디스코드가 거절하면 예외를 던진다
 */
async function disableUserInstall(rest: AppRest, app: unknown): Promise<"off" | "already" | "kept"> {
  if (!userInstallable(app)) return "already";
  const guild = contextsOf(app)?.[GuildInstall] ?? {};
  const now = await rest.patch(Routes.currentApplication(), { body: { integration_types_config: { [GuildInstall]: guild } } });
  return userInstallable(now) ? "kept" : "off";
}

export { disableUserInstall };
