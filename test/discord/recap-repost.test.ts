// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/discord/interactions/recap-handler.ts: 리캡을 채널에 올리는 간격. 같은 채널, 같은 리캡은 10분, 한 사람은 1분, 한 채널은 15초 안에 다시 올리지 못하고,
// 올린 뒤에만 기억한다(못 올린 시도는 남지 않는다)

import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { ButtonInteraction } from "discord.js";
import { _internals } from "../../src/discord/interactions/recap-handler.ts";
import type { RecapState } from "../../src/discord/commands/recap.ts";

const MINUTE = 60_000;
const press = (user: string, channel = "c1") => ({ channelId: channel, user: { id: user } }) as unknown as ButtonInteraction;
const guildOct = { scope: "guild" as const, mode: "image" as const, period: { kind: "month" as const, y: 2026, m: 10 }, shared: true };
const guildSep = { ...guildOct, period: { kind: "month" as const, y: 2026, m: 9 } };
// 올려도 되면 올린 것으로 기억하고 참
const tryPost = (who: ButtonInteraction, state: RecapState, now: number) => {
  if (!_internals.mayPost(who, state, now)) return false;
  _internals.markPosted(who, state, now);
  return true;
};

beforeEach(() => _internals.reset());

test("같은 채널에 같은 리캡은 10분 동안 다시 올리지 못한다(다른 사람이어도)", () => {
  assert.equal(tryPost(press("a"), guildOct, 0), true);
  assert.equal(tryPost(press("b"), guildOct, 2 * MINUTE), false, "같은 리캡");
  assert.equal(tryPost(press("b"), guildSep, 2 * MINUTE), true, "다른 기간");
  assert.equal(tryPost(press("c", "c2"), guildOct, 3 * MINUTE), true, "다른 채널");
  assert.equal(tryPost(press("d"), guildOct, 10 * MINUTE), true, "10분 뒤");
});

test("한 사람은 1분, 한 채널은 15초 안에 다른 리캡도 올리지 못하고, 개인 리캡은 사람마다 따로 센다", () => {
  assert.equal(tryPost(press("a"), guildOct, 0), true);
  assert.equal(tryPost(press("a", "c2"), guildSep, 30_000), false, "해당 사용자 1분 안");
  assert.equal(tryPost(press("b"), guildSep, 10_000), false, "그 채널 15초 안");
  assert.equal(tryPost(press("b"), guildSep, 15_000), true, "15초 뒤 다른 사람");
  const mine = { ...guildOct, scope: "me" as const };
  assert.equal(tryPost(press("x", "c3"), mine, 0), true);
  assert.equal(tryPost(press("y", "c3"), mine, 20_000), true, "다른 사람의 개인 리캡(채널 간격 뒤)");
});

test("확인만으로는 기억하지 않는다(못 올린 시도가 같은 리캡을 막지 않는다)", () => {
  assert.equal(_internals.mayPost(press("a"), guildOct, 0), true);
  assert.equal(_internals.mayPost(press("b"), guildOct, 1000), true);
});
