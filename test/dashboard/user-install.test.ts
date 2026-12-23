// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/dashboard/user-install.ts: 앱의 사용자 설치만 끄고, 서버 설치의 기본 권한은 그대로 둔다

import { test } from "node:test";
import assert from "node:assert/strict";
import type { AppRest } from "../../src/dashboard/intent-enable.ts";
import { disableUserInstall } from "../../src/dashboard/user-install.ts";

const GUILD = { oauth2_install_params: { scopes: ["bot", "applications.commands"], permissions: "2048" } };
const USER = { oauth2_install_params: { scopes: ["applications.commands"], permissions: "0" } };

/** 보낸 본문을 적고 그 값이 반영된 앱으로 답하는 디스코드. ignores: 요청을 받고도 바꾸지 않는다 */
function discord(app: object, ignores = false) {
  const sent: unknown[] = [];
  const rest: AppRest = {
    get: () => assert.fail("앞서 읽은 앱 설정을 쓴다"),
    patch: async (_route, { body }) => (sent.push(body), { ...app, ...(ignores ? {} : (body as object)) }),
  };
  return { rest, sent };
}

test("사용자 설치가 켜져 있으면 서버 설치만 그대로 보내 끈다", async () => {
  const app = { id: "1", integration_types_config: { 0: GUILD, 1: USER } };
  const { rest, sent } = discord(app);
  assert.equal(await disableUserInstall(rest, app), "off");
  assert.deepEqual(sent, [{ integration_types_config: { 0: GUILD } }]);
});

test("이미 꺼져 있거나 디스코드가 알려 주지 않으면 요청하지 않는다", async () => {
  for (const app of [{ integration_types_config: { 0: GUILD } }, { integration_types_config: null }, {}, null]) {
    const { rest, sent } = discord(app ?? {});
    assert.equal(await disableUserInstall(rest, app), "already");
    assert.deepEqual(sent, []);
  }
});

test("디스코드가 요청을 받고도 끄지 않으면 껐다고 하지 않는다", async () => {
  const app = { integration_types_config: { 0: GUILD, 1: USER } };
  assert.equal(await disableUserInstall(discord(app, true).rest, app), "kept");
});
