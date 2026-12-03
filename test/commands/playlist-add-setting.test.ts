// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/store/guild-settings.ts, src/discord/commands/setplaylistlimit.ts: 재생목록을 한 번에 넣는 곡 수(서버 설정의 범위 계산과 /setplaylistlimit).
// 진짜 서버 설정을 임시 DB로 쓴다.

import { test, beforeEach, after } from "node:test";
import { LIFETIME, lifetimesOf } from "../../src/ui/delivery.ts";
import assert from "node:assert/strict";
import { openTempStore, whenSettingsBroken } from "../helpers/temp-store.ts";
import { command as commandNamed, run } from "../helpers/commands.ts";
import { screenOf, textOf } from "../helpers/cv2.ts";
import { MessageFlags } from "discord.js";
import { PLAYLIST_ADD_DEFAULT } from "../../src/rules/limits.ts";
import { TEST_LANGUAGE, useTestLanguage } from "../../src/rules/languages.ts";

const store = openTempStore("playlist-add-");
after(() => store.close());
const guildTable = (await import("../../src/store/guild-settings.ts")).table;
const stored = { get: (g: string) => guildTable.getPlaylistAddMax(g), set: (g: string, n: number) => guildTable.setPlaylistAddMax(g, n), has: (g: string) => guildTable.getPlaylistAddMax(g) !== null };

const config = (await import("../../src/config/index.ts")).default;
const guildSettings = await import("../../src/store/guild-settings.ts");
const command = await commandNamed("setplaylistlimit");

const G = "g1";
const savedQueueMax = config.bot.maxQueueSize;

beforeEach(() => {
  store.settings().exec("DELETE FROM guild_settings");
  guildSettings.forgetCache();
  config.bot.maxQueueSize = savedQueueMax;
});

async function withQueueMax(max: number, fn: () => Promise<void>) {
  config.bot.maxQueueSize = max;
  try {
    await fn();
  } finally {
    config.bot.maxQueueSize = savedQueueMax;
  }
}

test("범위: 위쪽 끝은 대기열 상한과 1000 중 작은 쪽, 상한이 꺼져 있으면 1000", () =>
  withQueueMax(250, async () => {
    assert.deepEqual(guildSettings.playlistAddLimits(), { min: 1, max: 250, default: PLAYLIST_ADD_DEFAULT });
    config.bot.maxQueueSize = 0;
    assert.equal(guildSettings.playlistAddLimits().max, 1000);
    config.bot.maxQueueSize = 5000;
    assert.equal(guildSettings.playlistAddLimits().max, 1000);
  }));

test("실제 값: 미설정이면 기본값, 설정하면 그 값", async () => {
  assert.equal(guildSettings.resolvePlaylistAddMax(G), PLAYLIST_ADD_DEFAULT);
  await guildSettings.setPlaylistAddMax(G, 120);
  assert.equal(guildSettings.resolvePlaylistAddMax(G), 120);
  await guildSettings.setPlaylistAddMax(G, null);
  assert.equal(guildSettings.resolvePlaylistAddMax(G), PLAYLIST_ADD_DEFAULT);
});

test("실제 값: 저장 뒤 대기열 상한이 줄면 읽을 때 상한으로 자른다", async () => {
  stored.set(G, 200);
  await withQueueMax(100, async () => {
    assert.equal(guildSettings.resolvePlaylistAddMax(G), 100);
  });
});

// ── /setplaylistlimit ────────────────────────────────────────

// 보낸 응답. 여기서 보는 필드만
type Payload = { content?: string; embeds?: Array<{ data: { description?: string } }>; components?: unknown[]; flags?: unknown };

function interaction({ count = null, action = null }: { count?: number | null; action?: string | null } = {}) {
  const replies: Payload[] = [];
  return {
    guild: { id: G },
    options: { getInteger: () => count, getString: () => action },
    reply: async (payload: Payload) => replies.push(payload),
    replies,
  };
}
const text = (payload: Payload) => payload.content ?? payload.embeds?.[0].data.description ?? textOf(payload);

test("/setplaylistlimit: 값을 주면 저장", async () => {
  const i = interaction({ count: 30 });
  await run(command, i);
  assert.equal(stored.get(G), 30);
  assert.match(text(i.replies[0]), /30곡/);
  assert.equal(screenOf(i.replies[0]).done, true, "저장했으면 완료 색");
});

test("/setplaylistlimit: 값 없이 실행하면 현재 값만 보여 준다 (기본값 표시)", async () => {
  const i = interaction();
  await run(command, i);
  assert.equal(stored.has(G), false);
  assert.match(text(i.replies[0]), new RegExp(`${PLAYLIST_ADD_DEFAULT}곡.*기본값`));
  assert.deepEqual([screenOf(i.replies[0]).done, i.replies[0].flags], [false, [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral]], "현재 값은 본인에게만");
  assert.deepEqual(lifetimesOf(i), [LIFETIME.glance], "잠깐 보는 값");
});

test("/setplaylistlimit: 대기열 상한을 넘으면 거부하고 저장하지 않는다", () =>
  withQueueMax(100, async () => {
    const i = interaction({ count: 150 });
    await run(command, i);
    assert.equal(stored.has(G), false);
    assert.match(text(i.replies[0]), /대기열 상한치인 100곡을 넘을 수 없고, 1에서 100곡 사이여야 해요/);
  }));

test("/setplaylistlimit: reset은 기본값으로 되돌린다", async () => {
  stored.set(G, 80);
  const i = interaction({ action: "reset" });
  await run(command, i);
  assert.equal(stored.get(G), null);
  assert.equal(guildSettings.resolvePlaylistAddMax(G), PLAYLIST_ADD_DEFAULT);
});

test("/setplaylistlimit: 저장에 실패하면 바꾸지 않고 실패를 알린다(설정, 기본값 모두)", async () => {
  stored.set(G, 80);
  for (const options of [{ count: 30 }, { action: "reset" }]) {
    const i = interaction(options);
    await whenSettingsBroken(() => run(command, i));
    assert.match(text(i.replies[0]), /설정을 저장하지 못했어요/);
  }
  assert.equal(stored.get(G), 80);
});

// ── 누가 보는가로 고르는 언어 ──
// 테스트 언어를 켜면(GUILD_ID가 없을 때) 모든 서버의 서버 언어가 테스트 언어다. 공개 메시지는 서버 언어, 본인에게만 보이는 응답은 디스코드 앱 언어(지원하지 않으면 서버 언어)

// 서버 언어를 테스트 언어로 고른 동안
async function withTestLanguage(fn: () => Promise<void>) {
  useTestLanguage(true);
  guildSettings.setLanguage(G, TEST_LANGUAGE);
  try {
    await fn();
  } finally {
    guildSettings.setLanguage(G, null);
    useTestLanguage(false);
  }
}
const asker = (locale: string, options: { count?: number | null } = {}) => Object.assign(interaction(options), { locale, guildId: G });
const hasHangul = (payload: Payload) => /[가-힣]/.test(text(payload));

test("/setplaylistlimit, 테스트 언어: 공개 결과는 서버 언어(테스트 언어), 본인 답은 앱 언어(한국어)", () =>
  withTestLanguage(async () => {
    const saved = asker("ko", { count: 30 });
    await run(command, saved);
    assert.equal(hasHangul(saved.replies[0]), false, "공개 결과");
    const now = asker("ko");
    await run(command, now);
    assert.equal(hasHangul(now.replies[0]), true, "본인 답");
  }));

test("/setplaylistlimit, 테스트 언어: 앱 언어를 지원하지 않으면 본인 답도 서버 언어", () =>
  withTestLanguage(async () => {
    const now = asker("en-US");
    await run(command, now);
    assert.equal(hasHangul(now.replies[0]), false);
  }));
