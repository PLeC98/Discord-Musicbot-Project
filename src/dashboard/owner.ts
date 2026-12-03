// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Request } from "express";
import { isBotOwner } from "../usecases/permissions.ts";

/**
 * 봇 운영자(앱 소유자, OWNER_ID 가 있으면 그것. usecases/app-owners) 여부를 요청마다 현재 값으로 다시 판정한다.
 * 디스코드 서버 쪽 권한(서버 관리)과는 다른 개념이다(그쪽은 `isServerManager`).
 *
 * 로그인 시점 값을 세션에 굳혀두면 운영자에서 빠져도 기존 세션의 권한이 철회되지 않는다.
 * 세션은 SQLite에 남고 쿠키 수명이 7일이며 서명 비밀은 SECRETS_KEY에서 파생하므로 다시 시작해도 유지된다.
 */
function isRealOwner<P>(req: Request<P>) {
  const id = req.session?.user?.id;
  return !!id && isBotOwner(id);
}

export { isRealOwner };
