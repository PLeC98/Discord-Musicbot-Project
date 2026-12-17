// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/usecases/recap-announce.ts: 알릴 때 그 기간의 서버 리캡이 열렸으면 알림을 표시하고(재생 중 패널의 한 줄, 채널 공지, 대시보드의 점), 알릴 때가 지나거나 열리지 않았거나 봇 멤버를 모르면 표시하지 않는다. 계산하지 못한 것은 기억하지 않는다.
// 서버 목록 배너는 그 기간들에 서버 리캡이 열렸고 내가 들었고 지금 멤버인 서버를 내가 들은 시간 순으로. 대시보드의 점과 배너는 보는 사람의 알림 주기를 따른다

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { openTempStore } from "../helpers/temp-store.ts";

const store = openTempStore("recap-announce-");
const { closeStatsWorker } = await import("../../src/store/listening-query.ts");
after(async () => {
  await closeStatsWorker();
  store.close();
});
const listening = await import("../../src/store/listening.ts");
const guilds = await import("../../src/store/listening-guilds.ts");
const { refreshAnnounces, myRecapBanner, guildAnnounceReply } = await import("../../src/usecases/recap-announce.ts");
const userSettings = await import("../../src/store/user-settings.ts");
const { guildAnnounceOf } = await import("../../src/ui/recap-announce.ts");
import type { PlayRecord } from "../../src/store/listening.ts";
import type { PersonalRecord } from "../../src/store/listening-personal.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const SEP = Date.UTC(2026, 8, 1);

const playOf = (guildId: string, id: string, at: number): PlayRecord => ({
  id,
  guildId,
  itemKey: `yt:${guildId}${id.length % 3}`,
  requestKey: null,
  kind: "track",
  startedAt: at,
  endedAt: at + 200_000,
  recordedFrom: at,
  playedMs: 200_000,
  heardMs: 200_000,
  audioLengthMs: 200_000,
  displayLengthMs: null,
  displayLengthSource: null,
  endPositionMs: 200_000,
  endReason: "finished",
  addedVia: "link",
  autoplayGenre: null,
  autoplaySource: null,
  loopMode: null,
  replayed: false,
  listeners: { start: 1, end: 1, over30s: 1, max: 1, joins: 0, leaves: 0, undetermined: 0 },
  extra: { heard: [[0, 200_000]] },
});

// 그 서버에 9월 한 달 동안 하루 count번씩 들은 기록
function put(guildId: string, count: number) {
  guilds.setTimeZone(guildId, "UTC");
  const plays: PlayRecord[] = [];
  const hours = [];
  for (let d = 0; d < 30; d++) {
    for (let n = 0; n < count; n++) {
      const start = SEP + d * DAY + 18 * HOUR + n * 5 * 60_000;
      const id = `${guildId}-${d}-${n}`;
      plays.push(playOf(guildId, id, start));
      hours.push({ playId: id, hour: Math.floor(start / HOUR) * HOUR, channelId: "vc", guildId, channelPublic: true, playedMs: 200_000, heardMs: 200_000, listenerMs: 200_000, togetherMs: 0 });
    }
  }
  listening.write({ items: [0, 1, 2].map((n) => ({ key: `yt:${guildId}${n}`, platform: "youtube", title: `곡 ${n}`, uploader: "채널", uploaderId: "UC1", thumbnail: null, lengthMs: 200_000, kind: "track" as const, seenAt: SEP })), plays, hours });
}

const guildOf = (id: string, botKnown = true) => ({ id, channels: { cache: new Map([["vc", { id: "vc", isVoiceBased: () => true }]]) }, members: { me: botKnown ? { permissionsIn: () => ({ has: () => true }) } : null } });

put("busy", 8);
put("quiet", 0);

const Q3_SEP = [
  { kind: "quarter", y: 2026, q: 3 },
  { kind: "month", y: 2026, m: 9 },
];

test("새 분기의 첫 주에 지난 분기와 지난달 리캡이 열렸으면 알리고, 그때가 지나면 지운다", async () => {
  await refreshAnnounces([guildOf("busy")] as never, Date.UTC(2026, 9, 3));
  assert.deepEqual(guildAnnounceOf("busy"), Q3_SEP);
  await refreshAnnounces([guildOf("busy")] as never, Date.UTC(2026, 9, 20));
  assert.deepEqual(guildAnnounceOf("busy"), []);
});

test("리캡이 열리지 않았거나 봇 멤버를 모르면 알리지 않는다", async () => {
  await refreshAnnounces([guildOf("quiet"), guildOf("busy", false)] as never, Date.UTC(2026, 9, 3) + DAY);
  assert.deepEqual(guildAnnounceOf("quiet"), []);
  assert.deepEqual(guildAnnounceOf("busy"), []);
});

test("계산하지 못한 것은 기억하지 않고 다음 차례에 다시 계산한다", async () => {
  put("retry", 8);
  const at = Date.UTC(2026, 9, 3);
  const broken = { ...guildOf("retry"), members: { me: { permissionsIn: () => ({ has: () => assert.fail("권한을 읽지 못한다") }) } } };
  await refreshAnnounces([broken] as never, at);
  assert.deepEqual(guildAnnounceOf("retry"), []);
  await refreshAnnounces([guildOf("retry")] as never, at + HOUR);
  assert.deepEqual(guildAnnounceOf("retry"), Q3_SEP);
});

// 해당 사용자가 그 서버에서 9월에 count번 들은 개인 기록(한 번에 200초)
function hear(userId: string, guildId: string, count: number) {
  userSettings.setListening(userId, { on: true, deletedAt: null });
  const personal: PersonalRecord[] = [];
  for (let n = 0; n < count; n++) {
    const at = SEP + n * DAY + 20 * HOUR;
    personal.push({ userId, playId: `${userId}-${guildId}-${n}`, guildId, itemKey: `yt:${guildId}0`, requestKey: null, kind: "track", startedAt: at, endedAt: at + 200_000, recordedFrom: at, playedMs: 200_000, heardMs: 200_000, togetherMs: 0, audioLengthMs: 200_000, displayLengthMs: null, endPositionMs: 200_000, endReason: "finished", addedVia: null, mine: false, extra: {} });
  }
  listening.write({ items: [], personal, personalHours: personal.map((p) => ({ userId, playId: p.playId, hour: Math.floor(p.startedAt / HOUR) * HOUR, guildId, heardMs: p.heardMs, togetherMs: 0 })) });
}

test("배너: 그 기간의 서버 리캡이 열렸고 내가 들었고 지금 멤버인 서버만, 들은 시간이 많은 차례로 싣고, 버튼은 내 주기에 해당하는 가장 짧은 기간을 연다", async () => {
  put("loud", 8);
  put("left", 8);
  const at = Date.UTC(2026, 9, 3);
  await refreshAnnounces(["busy", "loud", "left", "quiet"].map((id) => guildOf(id)) as never, at);
  userSettings.setTimeZone("u1", "UTC");
  hear("u1", "busy", 2);
  hear("u1", "loud", 5);
  hear("u1", "left", 9);
  hear("u1", "quiet", 9);
  const banner = await myRecapBanner("u1", async (guildId) => guildId !== "left", at);
  assert.deepEqual(banner.periods, ["quarter:2026-3", "month:2026-09"], "내 리캡은 열리지 않았고 제목에는 서버 리캡이 열린 기간을 모두 쓴다");
  assert.equal(banner.me, null);
  assert.deepEqual(
    banner.guilds,
    [
      { id: "loud", period: "month:2026-09" },
      { id: "busy", period: "month:2026-09" },
    ],
    "나간 서버(left), 리캡이 열리지 않은 서버(quiet)는 빠진다",
  );
  assert.deepEqual(await myRecapBanner("u1", async () => true, Date.UTC(2026, 9, 20)), { periods: [], me: null, guilds: [] }, "알릴 때가 지났다");
  userSettings.setRecapAnnounce("u1", "year");
  assert.deepEqual(await myRecapBanner("u1", async () => true, at), { periods: [], me: null, guilds: [] }, "매년이면 분기의 첫날에는 알리지 않는다");
  assert.deepEqual(guildAnnounceReply("busy", "u1"), { ready: [] });
  userSettings.setRecapAnnounce("u1", "quarter");
  assert.deepEqual(
    (await myRecapBanner("u1", async (guildId) => guildId !== "left", at)).guilds,
    [
      { id: "loud", period: "quarter:2026-3" },
      { id: "busy", period: "quarter:2026-3" },
    ],
    "분기마다면 주기에 해당하지 않는 지난달 리캡은 먼저 열지 않는다",
  );
  assert.deepEqual(guildAnnounceReply("busy", "u1"), { ready: ["quarter:2026-3", "month:2026-09"] }, "서버 화면의 점도 내 주기로 가르고, 알리면 함께 끝난 기간 모두");
  userSettings.setRecapAnnounce("u1", "month");
  assert.deepEqual(guildAnnounceReply("busy", "u1"), { ready: ["quarter:2026-3", "month:2026-09"] });
  userSettings.setListening("u1", { on: true, deletedAt: SEP + 3 * DAY });
  assert.deepEqual(
    (await myRecapBanner("u1", async (guildId) => guildId !== "left", at)).guilds.map((g) => g.id),
    ["loud"],
    "지운 뒤의 기록만 센다(busy는 9월 1, 2일에만 들었다)",
  );
});

test("알림 계산이 리캡 공지를 부른다: 열린 리캡은 두 번 계산해도 한 번, 열리지 않은 서버는 보내지 않는다", async () => {
  const sent: string[] = [];
  const channelOf = async (guild: { id: string }) => ({ id: "c1", send: async () => void sent.push(guild.id) }) as never;
  const january = Date.UTC(2027, 0, 2);
  await refreshAnnounces([guildOf("busy"), guildOf("quiet")] as never, january, channelOf);
  await refreshAnnounces([guildOf("busy"), guildOf("quiet")] as never, january + HOUR, channelOf);
  assert.deepEqual(sent, ["busy"]);
  await refreshAnnounces([guildOf("loud")] as never, Date.UTC(2026, 9, 3), channelOf);
  assert.deepEqual(sent, ["busy", "loud"], "분기와 지난달 리캡도 기본 주기(매달)로 공지한다");
});
