// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/usecases/recap-notice.ts, src/store/recap-notices.ts: 리캡 공지는 한 서버에 한 기간 한 번. 기록을 먼저 적고 적은 기간만 보내며,
// 보내지 못하면 기록을 풀어 다음에 다시 보낸다. 서버의 공지 주기에 알릴 때만, 함께 끝난 기간은 주기와 상관없이 모두 한 메시지에. 채널이 없거나 주기가 꺼져 있으면 보내지 않는다

import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { Guild, GuildTextBasedChannel } from "discord.js";
import { openTempStore } from "../helpers/temp-store.ts";
import { fake } from "../helpers/fake.ts";

const store = openTempStore("recap-notice-");
after(() => store.close());
const { sendRecapNotice } = await import("../../src/usecases/recap-notice.ts");
const { claimRecapNotices } = await import("../../src/store/recap-notices.ts");
const guildSettings = await import("../../src/store/guild-settings.ts");
const { stateDb } = await import("../../src/store/state-db.ts");

const YEAR = [{ kind: "year", y: 2026 }] as const;
const JANUARY = [
  { kind: "year", y: 2026 },
  { kind: "quarter", y: 2026, q: 4 },
  { kind: "month", y: 2026, m: 12 },
] as const;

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

beforeEach(() => stateDb.get().exec("DELETE FROM recap_notice_periods"));

test("한 기간 한 번: 보낸 뒤에는 다시 불러도(같은 DB) 보내지 않는다. 다음 기간은 따로", async () => {
  const { channel, sent } = channelOf();
  await sendRecapNotice(guildOf("g1"), YEAR, async () => channel);
  await sendRecapNotice(guildOf("g1"), YEAR, async () => channel);
  assert.equal(sent.length, 1);
  const first = JSON.stringify(sent[0]);
  assert.match(first, /2026년 리캡이 준비됐어요/, "제목은 재생 패널 줄과 같은 이름");
  assert.match(first, /음악과 함께한 한 해를 돌아보세요/, "가장 긴 기간이 해면 한 해의 글");
  assert.match(first, /recap:open:me:year:2026/, "누른 사람에게 그 해의 내 리캡을 여는 버튼");
  assert.match(first, /recap:open:guild:year:2026/, "누른 사람에게 그 해의 서버 리캡을 여는 버튼");
  assert.match(first, /2026년 리캡/);
  assert.match(first, /공지 전송 주기를 바꾸거나 끌 수 있어요/);
  assert.equal(first.match(/"accessory"/g)?.length, 2, "버튼이 하나면 개인, 서버 리캡 모두 이름 옆에 붙인다");
  await sendRecapNotice(guildOf("g1"), [{ kind: "month", y: 2027, m: 1 }], async () => channel);
  assert.equal(sent.length, 2);
});

test("함께 끝난 기간은 한 메시지에 기간마다 버튼 하나, 이미 보낸 기간은 다시 넣지 않는다", async () => {
  const { channel, sent } = channelOf();
  await sendRecapNotice(guildOf("g7"), [{ kind: "year", y: 2026 }], async () => channel);
  await sendRecapNotice(guildOf("g7"), JANUARY, async () => channel);
  assert.equal(sent.length, 2);
  const second = JSON.stringify(sent[1]);
  assert.match(second, /지난 분기, 지난달 리캡이 준비됐어요/);
  assert.match(second, /지난 분기, 어떤 곡들과 함께했는지 돌아보세요/, "남은 것 중 가장 긴 기간이 분기");
  assert.doesNotMatch(second, /:year:2026/, "이미 보낸 연간 리캡은 빠진다");
  for (const scope of ["me", "guild"]) {
    assert.match(second, new RegExp(`recap:open:${scope}:quarter:2026-4`));
    assert.match(second, new RegExp(`recap:open:${scope}:month:2026-12`));
  }
  assert.match(second, /4분기 리캡/);
  assert.doesNotMatch(second, /"accessory"/, "버튼이 여럿이면 이름 아래 버튼 줄");
  assert.match(second, /12월 리캡/);
});

test("보내지 못하면 기록을 풀어 다음 계산 때 다시 보낸다", async () => {
  await sendRecapNotice(guildOf("g2"), YEAR, async () => channelOf({ fails: true }).channel);
  const { channel, sent } = channelOf();
  await sendRecapNotice(guildOf("g2"), YEAR, async () => channel);
  assert.equal(sent.length, 1);
});

test("보낼 채널이 없으면 맡지 않는다(채널이 생기면 보낸다)", async () => {
  await sendRecapNotice(guildOf("g3"), YEAR, async () => null);
  assert.deepEqual(claimRecapNotices("g3", ["year:2026"]), ["year:2026"], "기록이 남지 않았다");
});

test("기록을 쓰지 못하면 보내지 않는다(보낸 뒤 못 적으면 매시간 다시 올라간다)", async () => {
  const { channel, sent } = channelOf();
  const db = stateDb.get();
  db.exec("ALTER TABLE recap_notice_periods RENAME TO recap_notice_periods_off");
  try {
    await sendRecapNotice(guildOf("g4"), YEAR, async () => channel);
  } finally {
    db.exec("ALTER TABLE recap_notice_periods_off RENAME TO recap_notice_periods");
  }
  assert.equal(sent.length, 0);
});

test("서버의 공지 주기를 따른다: 매년이면 분기의 첫날에는 보내지 않고, 끄면 아무것도 보내지 않는다", async () => {
  const { channel, sent } = channelOf();
  await guildSettings.setRecapAnnounce("g5", "year");
  await sendRecapNotice(
    guildOf("g5"),
    [
      { kind: "quarter", y: 2026, q: 3 },
      { kind: "month", y: 2026, m: 9 },
    ],
    async () => channel,
  );
  assert.equal(sent.length, 0);
  await guildSettings.setRecapAnnounce("g5", "off");
  await sendRecapNotice(guildOf("g5"), YEAR, async () => channel);
  assert.equal(sent.length, 0);
  await guildSettings.setRecapAnnounce("g5", "quarter");
  await sendRecapNotice(guildOf("g5"), JANUARY, async () => channel);
  assert.equal(sent.length, 1, "분기마다여도 새해에는 보낸다");
  assert.match(JSON.stringify(sent[0]), /recap:open:guild:month:2026-12/, "주기와 상관없이 함께 끝난 기간은 모두 버튼으로");
});
