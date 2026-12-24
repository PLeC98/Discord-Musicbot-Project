// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/dashboard/app-switches.ts: 앱 설정의 스위치 중 적은 것만 한 요청으로 바꾸고, 나머지 설정은 그대로 둔다

import { test } from "node:test";
import assert from "node:assert/strict";
import { FLAGS } from "../../src/infra/gateway-intents.ts";
import { changeSwitches, userInstallOf } from "../../src/dashboard/app-switches.ts";
import { RECOMMENDED } from "../../src/dashboard/contract/setup.ts";
import type { AppRest } from "../../src/dashboard/intent-enable.ts";

const BADGE = 1 << 23; // API로 바꿀 수 없는 다른 비트(앱 명령 배지)
const BOTH = FLAGS.messageContent.limited + FLAGS.guildMembers.limited;
const GUILD = { oauth2_install_params: { scopes: ["bot", "applications.commands"], permissions: "2048" } };
const USER = { oauth2_install_params: { scopes: ["applications.commands"], permissions: "0" } };
const APP = { flags: BADGE, approximate_guild_count: 2, integration_types_config: { 0: GUILD, 1: USER } };

/** 보낸 본문을 적는 디스코드. refuse: 그 본문을 거절할 상태 코드(받아들이면 undefined) */
function discord(app: object, refuse: (body: { flags?: number }) => number | undefined = () => undefined) {
  const sent: unknown[] = [];
  const rest: AppRest = {
    get: async () => app,
    patch: async (_route, { body }) => {
      sent.push(body);
      const status = refuse(body as { flags?: number });
      if (status) throw Object.assign(new Error(`HTTP ${status}`), { status });
      return {};
    },
  };
  return { rest, sent };
}

test("권장대로 맞추면 인텐트 켜기와 사용자 설치 끄기를 한 요청으로 보내고, 서버 설치의 기본 권한은 그대로 둔다", async () => {
  const { rest, sent } = discord(APP);
  await changeSwitches(rest, RECOMMENDED);
  assert.deepEqual(sent, [{ flags: BADGE + BOTH, integration_types_config: { 0: GUILD } }]);
});

test("적은 것만 바꾸고, 켜고 끌 수 있다", async () => {
  const on = { ...APP, flags: BADGE + BOTH, integration_types_config: { 0: GUILD } };
  const { rest, sent } = discord(on);
  await changeSwitches(rest, { messageContent: false });
  await changeSwitches(rest, { userInstall: true });
  assert.deepEqual(sent, [{ flags: BADGE + FLAGS.guildMembers.limited }, { integration_types_config: { 0: GUILD, 1: USER } }]);
});

test("이미 그 상태거나 바꿀 수 없는 것은 보내지 않는다", async () => {
  for (const app of [{ ...APP, flags: BOTH, integration_types_config: { 0: GUILD } }, { approximate_guild_count: 2 }]) {
    const { rest, sent } = discord(app);
    await changeSwitches(rest, RECOMMENDED);
    assert.deepEqual(sent, []);
  }
  const big = discord({ ...APP, approximate_guild_count: 120 });
  await changeSwitches(big.rest, RECOMMENDED);
  assert.deepEqual(big.sent, [{ integration_types_config: { 0: GUILD } }], "승인이 필요한 인텐트는 빼고 보낸다");
});

test("flags를 400으로 거절하면 바꿀 수 있는 비트만 보내고, 그 밖의 거절에는 요청을 다시 보내지 않는다", async () => {
  const strict = discord(APP, ({ flags = 0 }) => (flags >= BADGE ? 400 : undefined));
  await changeSwitches(strict.rest, RECOMMENDED);
  assert.deepEqual(strict.sent.at(-1), { flags: BOTH, integration_types_config: { 0: GUILD } });
  const down = discord(APP, () => 503);
  await assert.rejects(changeSwitches(down.rest, RECOMMENDED), /503/);
  assert.equal(down.sent.length, 1);
});

test("사용자 설치의 상태를 모르면 null이다", () => {
  assert.deepEqual([userInstallOf(APP), userInstallOf({ integration_types_config: { 0: GUILD } }), userInstallOf({}), userInstallOf(null)], [true, false, null, null]);
});
