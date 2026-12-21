// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/usecases/listening-retention.ts, src/store/listening-query-worker.ts: 보관 기간을 정해도 작년 원본이 온전하면 작년 비교 합계는 무기한으로 둔 것과 같고(정리 경계와 비교 시작이 모두 2월),
// 작년 원본이 지워지기 시작했으면 비교하지 않는다

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { openTempStore } from "../helpers/temp-store.ts";

const store = openTempStore("retention-compare-");
const { closeStatsWorker } = await import("../../src/store/listening-query.ts");
after(async () => {
  await closeStatsWorker();
  store.close();
});
const { setGuildRetention, setMyRetention, expireOld } = await import("../../src/usecases/listening-retention.ts");
const userSettings = await import("../../src/store/user-settings.ts");
const listening = await import("../../src/store/listening.ts");
const guilds = await import("../../src/store/listening-guilds.ts");
const { guildRecap, userRecap } = await import("../../src/usecases/listening-recap.ts");
const { cardOf } = await import("../../src/rules/listening-recap.ts");
import type { PlayRecord } from "../../src/store/listening.ts";
import type { RecapPeriod } from "../../src/rules/local-clock.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const LENGTH = 2_000_000;
// 서버, 사람, 보관 기간(개월, 무기한은 null). 같은 기록을 세 짝에 똑같이 쌓는다
const OWNERS = [
  ["g13", "u13", 13],
  ["g25", "u25", 25],
  ["gall", "uall", null],
] as const;
const ITEMS = 6;
const START = Date.UTC(2023, 11, 1);

const playOf = (id: string, guildId: string, at: number, item: number): PlayRecord => ({
  id,
  guildId,
  itemKey: `yt:item${item}`,
  requestKey: null,
  kind: "track",
  startedAt: at,
  endedAt: at + LENGTH,
  recordedFrom: at,
  playedMs: LENGTH,
  heardMs: LENGTH,
  audioLengthMs: LENGTH,
  displayLengthMs: null,
  displayLengthSource: null,
  endPositionMs: LENGTH,
  endReason: "finished",
  addedVia: "link",
  autoplayGenre: null,
  autoplaySource: null,
  loopMode: null,
  replayed: false,
  listeners: { start: 1, end: 1, over30s: 1, max: 1, joins: 0, leaves: 0, undetermined: 0 },
  extra: { heard: [[0, LENGTH]] },
});

let filled = START;
// filled부터 upTo 앞까지 날마다 세 번 듣는다(서버와 개인 같이). 매달 말일의 마지막 재생은 다음 날로 넘어간다
function fillTo(upTo: number) {
  const plays: PlayRecord[] = [];
  const hours = [];
  const personal = [];
  const personalHours = [];
  for (let d = filled; d + DAY <= upTo; d += DAY) {
    const day = Math.round((d - START) / DAY);
    const monthEnd = new Date(d + DAY).getUTCDate() === 1;
    for (let n = 0; n < 3; n++) {
      const start = monthEnd && n === 2 ? d + 23 * HOUR + 50 * 60_000 : d + 8 * HOUR + n * 40 * 60_000;
      const item = (day + n) % ITEMS;
      for (const [g, u] of OWNERS) {
        const id = `${g}-${day}-${n}`;
        plays.push(playOf(id, g, start, item));
        hours.push({ playId: id, hour: Math.floor(start / HOUR) * HOUR, channelId: "vc", guildId: g, channelPublic: true, playedMs: LENGTH, heardMs: LENGTH, listenerMs: LENGTH, togetherMs: 0 });
        personal.push({ userId: u, playId: id, guildId: g, itemKey: `yt:item${item}`, requestKey: null, kind: "track" as const, startedAt: start, endedAt: start + LENGTH, recordedFrom: start, playedMs: LENGTH, heardMs: LENGTH, togetherMs: 0, audioLengthMs: LENGTH, displayLengthMs: null, endPositionMs: LENGTH, endReason: "finished" as const, addedVia: null, mine: false, extra: {} });
        personalHours.push({ userId: u, playId: id, hour: Math.floor(start / HOUR) * HOUR, guildId: g, heardMs: LENGTH, togetherMs: 0 });
      }
    }
    filled = d + DAY;
  }
  listening.write({ items: Array.from({ length: ITEMS }, (_, n) => ({ key: `yt:item${n}`, platform: "youtube", title: `곡 ${n}`, uploader: "채널", uploaderId: "UC1", thumbnail: null, lengthMs: LENGTH, kind: "track" as const, seenAt: 0 })), plays, hours, personal, personalHours });
}

const viewer = { permissionsIn: () => ({ has: () => true }) } as never;
const beforeOf = (recap: Parameters<typeof cardOf>[0]) => {
  const total = cardOf(recap, "total");
  return total?.before ? { plays: total.before.plays, heardMs: total.before.heardMs, days: total.before.days } : null;
};

async function comparisons(guildId: string, userId: string, period: RecapPeriod, now: number) {
  const g = await guildRecap({ id: guildId, channels: { cache: new Map() } } as never, viewer, period, { now });
  const u = await userRecap(userId, period, now);
  assert.ok(g.ok && u.ok);
  return { guild: beforeOf(g.recap), user: beforeOf(u.recap) };
}

test("작년 원본이 온전하면(정리 경계 = 작년 기간 시작인 2월) 작년 비교 합계가 무기한으로 둔 것과 같고, 지워지기 시작했으면 비교하지 않는다", async () => {
  for (const [g, u, months] of OWNERS) {
    guilds.setTimeZone(g, "UTC");
    userSettings.setListening(u, { on: true, deletedAt: null });
    userSettings.setTimeZone(u, "UTC");
    setGuildRetention({ guild: { id: g, name: "서버" }, member: { permissions: { has: () => true }, user: { tag: "t" } } as never }, months);
    setMyRetention(u, months);
  }
  const seen = { same: 0, none: 0 };
  const steps = [Date.UTC(2026, 11, 15, 12), Date.UTC(2027, 0, 31, 12), Date.UTC(2027, 1, 1, 0, 30), Date.UTC(2027, 1, 15, 12), Date.UTC(2027, 1, 28, 12), Date.UTC(2027, 2, 1, 12), Date.UTC(2027, 6, 15, 12), Date.UTC(2028, 1, 15, 12), Date.UTC(2028, 2, 15, 12)];
  for (const now of steps) {
    fillTo(now);
    await expireOld(now);
    const y = new Date(now).getUTCFullYear();
    for (const period of [{ kind: "year", y } as const, { kind: "year", y: y - 1 } as const]) {
      const want = await comparisons("gall", "uall", period, now);
      assert.ok(want.guild && want.user, `무기한은 비교가 있다 ${new Date(now).toISOString()} ${period.y}`);
      for (const [g, u, months] of OWNERS.slice(0, 2)) {
        const got = await comparisons(g, u, period, now);
        const kept = guilds.keptSince(g);
        assert.equal(userSettings.keptSinceOf(u), kept, "서버와 사람의 정리 경계가 같다");
        const whole = kept === null || kept <= Date.UTC(period.y - 1, 0, 1);
        seen[whole ? "same" : "none"]++;
        assert.deepEqual(got, whole ? want : { guild: null, user: null }, `${months}개월 ${new Date(now).toISOString()} ${period.y}년`);
      }
    }
  }
  assert.ok(seen.same > 0 && seen.none > 0, "비교가 있을 때와 없을 때를 모두 확인한다");
});

// 해당 사용자에게만 [from, to) 동안 날마다 한 번 듣는 개인 기록
function personalDays(userId: string, from: number, to: number) {
  const personal = [];
  const personalHours = [];
  for (let d = from; d < to; d += DAY) {
    const start = d + 9 * HOUR;
    const id = `${userId}-${d}`;
    personal.push({ userId, playId: id, guildId: "gx", itemKey: "yt:item0", requestKey: null, kind: "track" as const, startedAt: start, endedAt: start + LENGTH, recordedFrom: start, playedMs: LENGTH, heardMs: LENGTH, togetherMs: 0, audioLengthMs: LENGTH, displayLengthMs: null, endPositionMs: LENGTH, endReason: "finished" as const, addedVia: null, mine: false, extra: {} });
    personalHours.push({ userId, playId: id, hour: Math.floor(start / HOUR) * HOUR, guildId: "gx", heardMs: LENGTH, togetherMs: 0 });
  }
  listening.write({ personal, personalHours });
}

test("남은 기록으로 온전한지 알 수 없으면 비교를 숨긴다: 기록을 도중에 시작함, 정리 뒤에 기록을 지움, 정리 뒤에 시간대를 바꿈", async () => {
  const now = Date.UTC(2027, 1, 15, 12);
  for (const userId of ["umid", "uwipe", "utz"]) {
    userSettings.setListening(userId, { on: true, deletedAt: null });
    userSettings.setTimeZone(userId, "UTC");
    setMyRetention(userId, 13);
  }
  personalDays("umid", Date.UTC(2026, 2, 15), now);
  personalDays("uwipe", Date.UTC(2025, 0, 1), now);
  personalDays("utz", Date.UTC(2025, 0, 1), now);
  await expireOld(now);
  assert.equal(userSettings.keptSinceOf("umid"), null, "지울 것이 없었으면 경계도 없다");
  assert.equal(userSettings.keptSinceOf("uwipe"), Date.UTC(2026, 0, 1));
  userSettings.setListening("uwipe", { on: true, deletedAt: Date.UTC(2027, 0, 10) });
  userSettings.setTimeZone("utz", "Asia/Seoul");
  for (const userId of ["umid", "uwipe", "utz"]) {
    const r = await userRecap(userId, { kind: "year", y: 2027 }, now);
    assert.ok(r.ok && r.recap.opened, `${userId} 리캡이 열린다`);
    assert.equal(cardOf(r.recap, "total")?.before, null, userId);
  }
});
