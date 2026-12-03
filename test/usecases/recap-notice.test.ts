// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/usecases/recap-notice.ts, src/store/recap-notices.ts: 연간 리캡 공지는 한 서버에 한 해 한 번. 기록을 먼저 적고 적었을 때만 보내며,
// 보내지 못하면 기록을 풀어 다음에 다시 보낸다. 채널이 없거나 설정이 꺼져 있거나 분기 리캡이면 보내지 않는다

import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { Guild, GuildTextBasedChannel } from "discord.js";
import { openTempStore } from "../helpers/temp-store.ts";
import { fake } from "../helpers/fake.ts";

const store = openTempStore("recap-notice-");
after(() => store.close());
const { sendRecapNotice } = await import("../../src/usecases/recap-notice.ts");
const { claimRecapNotice } = await import("../../src/store/recap-notices.ts");
const guildSettings = await import("../../src/store/guild-settings.ts");
const { stateDb } = await import("../../src/store/state-db.ts");

const YEAR = { kind: "year", y: 2026 } as const;

// 보낸 것을 적는 가짜 채널. fails 면 보내기가 실패한다
function channelOf({ fails = false } = {}) {
  const sent: unknown[] = [];
  const channel = fake<GuildTextBasedChannel>({
    id: "c1",
    send: async (payload: unknown) => {
      if (fails) throw new Error("Missing Access");
      sent.push(payload);
      return {};
    },
  });
  return { channel, sent };
}
const guildOf = (id: string) => fake<Guild>({ id, name: `서버 ${id}` });

beforeEach(() => stateDb.get().exec("DELETE FROM recap_notices"));

test("한 해 한 번: 보낸 뒤에는 다시 부르거나 다시 켜도(같은 DB) 보내지 않는다. 다음 해는 따로", async () => {
  const { channel, sent } = channelOf();
  await sendRecapNotice(guildOf("g1"), YEAR, async () => channel);
  await sendRecapNotice(guildOf("g1"), YEAR, async () => channel);
  assert.equal(sent.length, 1);
  assert.match(JSON.stringify(sent[0]), /2026년 리캡이 준비됐어요/);
  assert.match(JSON.stringify(sent[0]), /recap:open:guild:year:2026/, "누른 사람에게 그 해의 서버 리캡을 여는 버튼");
  await sendRecapNotice(guildOf("g1"), { kind: "year", y: 2027 }, async () => channel);
  assert.equal(sent.length, 2);
});

test("보내지 못하면 기록을 풀어 다음 계산 때 다시 보낸다", async () => {
  await sendRecapNotice(guildOf("g2"), YEAR, async () => channelOf({ fails: true }).channel);
  const { channel, sent } = channelOf();
  await sendRecapNotice(guildOf("g2"), YEAR, async () => channel);
  assert.equal(sent.length, 1);
});

test("보낼 채널이 없으면 맡지 않는다(채널이 생기면 보낸다)", async () => {
  await sendRecapNotice(guildOf("g3"), YEAR, async () => null);
  assert.equal(claimRecapNotice("g3", 2026), true, "기록이 남지 않았다");
});

test("기록을 쓰지 못하면 보내지 않는다(보낸 뒤 못 적으면 매시간 다시 올라간다)", async () => {
  const { channel, sent } = channelOf();
  const db = stateDb.get();
  db.exec("ALTER TABLE recap_notices RENAME TO recap_notices_off");
  try {
    await sendRecapNotice(guildOf("g4"), YEAR, async () => channel);
  } finally {
    db.exec("ALTER TABLE recap_notices_off RENAME TO recap_notices");
  }
  assert.equal(sent.length, 0);
});

test("서버 설정을 껐거나 분기 리캡이면 보내지 않는다", async () => {
  const { channel, sent } = channelOf();
  await guildSettings.setRecapNotice("g5", false);
  await sendRecapNotice(guildOf("g5"), YEAR, async () => channel);
  await sendRecapNotice(guildOf("g6"), { kind: "quarter", y: 2026, q: 4 }, async () => channel);
  assert.equal(sent.length, 0);
  await guildSettings.setRecapNotice("g5", true);
  await sendRecapNotice(guildOf("g5"), YEAR, async () => channel);
  assert.equal(sent.length, 1, "다시 켜면 보낸다");
});
