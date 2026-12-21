// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/store/listening-query.ts: 조회 제한 시간은 워커가 그 조회를 시작한 뒤부터 잰다(앞 조회를 기다린 시간은 넣지 않는다)

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { openTempStore } from "../helpers/temp-store.ts";

const store = openTempStore("listening-query-timeout-");
const { closeStatsWorker, queryStats, MAX_WAITING } = await import("../../src/store/listening-query.ts");
after(async () => {
  await closeStatsWorker();
  store.close();
});
const listening = await import("../../src/store/listening.ts");
import type { PlayRecord } from "../../src/store/listening.ts";
import type { StatsQuery } from "../../src/store/listening-query.ts";

const HOUR = 3_600_000;
const START = Date.UTC(2026, 0, 1);
const PLAYS = 20_000;

const playOf = (n: number): PlayRecord => {
  const at = START + n * 200_000;
  return {
    id: `p${n}`,
    guildId: "g1",
    itemKey: `yt:item${n % 500}`,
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
  };
};

const query: StatsQuery = { kind: "guild", guildId: "g1", deletedAt: null, visibleChannels: ["vc"], existingChannels: ["vc"], from: null, timeZone: "UTC" };

test("조회가 몰려도 하나하나가 제한 시간 안이면 기다린 조회까지 모두 응답한다", async () => {
  const plays = Array.from({ length: PLAYS }, (_, n) => playOf(n));
  const hours = plays.map((p) => ({ playId: p.id, hour: Math.floor(p.startedAt / HOUR) * HOUR, channelId: "vc", guildId: "g1", channelPublic: true, playedMs: 200_000, heardMs: 200_000, listenerMs: 200_000, togetherMs: 0 }));
  const items = Array.from({ length: 500 }, (_, n) => ({ key: `yt:item${n}`, platform: "youtube", title: `곡 ${n}`, uploader: "채널", uploaderId: "UC1", thumbnail: null, lengthMs: 200_000, kind: "track" as const, seenAt: 0 }));
  listening.write({ items, plays, hours });
  await queryStats(query);
  const started = performance.now();
  await queryStats(query);
  const one = performance.now() - started;
  // 한 조회의 6배를 제한 시간으로 두고 기다리는 조회의 상한(MAX_WAITING)만큼 몰아 보낸다. 기다린 시간까지 재면 뒤의 조회가 제한 시간에 걸려 모두 실패한다
  const timeoutMs = Math.max(6 * one, 50);
  const replies = await Promise.all(Array.from({ length: MAX_WAITING }, () => queryStats(query, { timeoutMs })));
  assert.equal(replies.length, MAX_WAITING);
  for (const r of replies) assert.equal(r.stats.summary.plays, PLAYS);
});
