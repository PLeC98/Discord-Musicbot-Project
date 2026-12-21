// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/usecases/listening-retention.ts: 기록 보관 기간은 고를 수 있는 값(13, 25개월, 무기한)만 저장하고, 서버 기록은 서버 관리자만 바꾼다

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { openTempStore } from "../helpers/temp-store.ts";

const store = openTempStore("listening-retention-");
const { closeStatsWorker } = await import("../../src/store/listening-query.ts");
after(async () => {
  await closeStatsWorker();
  store.close();
});
const { setGuildRetention, setMyRetention, guildRetention } = await import("../../src/usecases/listening-retention.ts");
const userSettings = await import("../../src/store/user-settings.ts");
const { expireOld } = await import("../../src/usecases/listening-retention.ts");
const listening = await import("../../src/store/listening.ts");
const guilds = await import("../../src/store/listening-guilds.ts");
const { guildRecap, userRecap, guildRecapOpened, userRecapOpened, availableOf } = await import("../../src/usecases/listening-recap.ts");
import type { PlayRecord } from "../../src/store/listening.ts";
import { cardOf } from "../../src/rules/listening-recap.ts";

const member = (manager: boolean) => ({ permissions: { has: () => manager }, user: { tag: "u" } });
const guild = { id: "g1", name: "서버" };

test("서버 기록의 보관 기간: 서버 관리자만, 고를 수 있는 값만. 다시 같은 값이면 already", () => {
  assert.deepEqual(setGuildRetention({ guild, member: member(false) as never }, 13), { ok: false, code: "must-server-manager" });
  assert.deepEqual(setGuildRetention({ guild, member: member(true) as never }, 12), { ok: false, code: "bad-request" });
  assert.deepEqual(setGuildRetention({ guild, member: member(true) as never }, 25), { ok: true, months: 25, already: false });
  assert.deepEqual(setGuildRetention({ guild, member: member(true) as never }, 25), { ok: true, months: 25, already: true });
  assert.equal(guildRetention("g1"), 25);
  assert.deepEqual(setGuildRetention({ guild, member: member(true) as never }, null), { ok: true, months: null, already: false });
  assert.equal(guildRetention("g1"), null);
});

test("내 기록의 보관 기간: 고를 수 있는 값만 저장하고 무기한이면 필드를 지운다", () => {
  assert.deepEqual(setMyRetention("u1", 7), { ok: false, code: "bad-request" });
  assert.deepEqual(setMyRetention("u1", 13), { ok: true, months: 13, already: false });
  assert.equal(userSettings.retentionOf("u1"), 13);
  assert.deepEqual(setMyRetention("u1", null), { ok: true, months: null, already: false });
  assert.equal(userSettings.retentionOf("u1"), null);
});

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const playOf = (id: string, at: number, guildId = "g2"): PlayRecord => ({
  id,
  guildId,
  itemKey: `yt:${id.slice(0, 3)}${Number(id.split("-")[2]) % 4}`,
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
// at부터 days일 동안 하루 count번(공개 채널)
function put(prefix: string, at: number, days: number, count: number, guildId = "g2") {
  const plays: PlayRecord[] = [];
  const hours = [];
  for (let d = 0; d < days; d++)
    for (let n = 0; n < count; n++) {
      const start = at + d * DAY + 18 * HOUR + n * 5 * 60_000;
      const id = `${prefix}-${d}-${n}`;
      plays.push(playOf(id, start, guildId));
      hours.push({ playId: id, hour: Math.floor(start / HOUR) * HOUR, channelId: "vc", guildId, channelPublic: true, playedMs: 200_000, heardMs: 200_000, listenerMs: 200_000, togetherMs: 0 });
    }
  listening.write({ items: [0, 1, 2, 3].map((n) => ({ key: `yt:${prefix.slice(0, 3)}${n}`, platform: "youtube", title: `곡 ${prefix}${n}`, uploader: "채널", uploaderId: "UC1", thumbnail: null, lengthMs: 200_000, kind: "track" as const, seenAt: at })), plays, hours });
}
const count = () => (listening as unknown as { recent: (g: string, o: { limit: number }) => unknown[] }).recent("g2", { limit: 10_000 }).length;

test("서버 기록의 보관 기간이 지난 원본은 리캡을 남기지 않고 지우고, 일부 달이 지워진 해는 리캡 메뉴에서 빼며, 작년 원본이 지워졌으면 작년과 비교하지 않는다", async () => {
  guilds.setTimeZone("g2", "UTC");
  put("y24", Date.UTC(2024, 5, 1), 30, 8);
  put("y25", Date.UTC(2025, 2, 1), 30, 8);
  put("y26", Date.UTC(2026, 5, 1), 30, 8);
  assert.ok(setGuildRetention({ guild: { id: "g2", name: "서버" }, member: member(true) as never }, 13).ok);
  const now = Date.UTC(2026, 10, 28);
  const removed = await expireOld(now);
  assert.equal(removed, 480, "2025년 10월 1일 이전의 재생(2024년, 2025년 3월)을 지운다");
  assert.equal(count(), 240);
  assert.equal(guilds.keptSince("g2"), Date.UTC(2025, 9, 1));
  const g2 = { id: "g2", channels: { cache: new Map() } } as never;
  const viewer = { permissionsIn: () => ({ has: () => true }) } as never;

  const gone = await guildRecap(g2, viewer, { kind: "year", y: 2025 }, { now });
  assert.ok(gone.ok);
  assert.ok(!gone.available.includes("year:2025") && !gone.available.includes("year:2024") && gone.available.includes("year:2026"), "일부 달이 지워진 해는 고를 수 없다");
  assert.equal(gone.recap.heardMs, 0, "지워진 해는 남은 것이 없다");
  const thisYear = await guildRecap(g2, viewer, { kind: "year", y: 2026 }, { now });
  assert.ok(thisYear.ok && cardOf(thisYear.recap, "total"));
  assert.equal(cardOf(thisYear.recap, "total")?.before, null, "작년 원본이 지워졌으면 진행 중인 해는 작년과 비교하지 않는다");
  const ended = await guildRecap(g2, viewer, { kind: "year", y: 2026 }, { now: Date.UTC(2027, 0, 5) });
  assert.ok(ended.ok && cardOf(ended.recap, "total"));
  assert.equal(cardOf(ended.recap, "total")?.before, null, "작년 원본이 지워졌으면 끝난 해도 작년과 비교하지 않는다");
  assert.equal(await expireOld(now), 0, "다시 돌려도 지울 것이 없다");
});

test("내 기록의 보관 기간이 지난 원본은 리캡을 남기지 않고 지우고, 일부 달이 지워진 해는 리캡 메뉴에서 빼며, 작년과 비교하지 않는다", async () => {
  userSettings.setListening("u9", { on: true, deletedAt: null });
  userSettings.setTimeZone("u9", "UTC");
  const personalOf = (id: string, at: number) => ({ userId: "u9", playId: id, guildId: "g3", itemKey: "yt:mine", requestKey: null, kind: "track" as const, startedAt: at, endedAt: at + 200_000, recordedFrom: at, playedMs: 200_000, heardMs: 200_000, togetherMs: 0, audioLengthMs: 200_000, displayLengthMs: null, endPositionMs: 200_000, endReason: "finished" as const, addedVia: null, mine: false, extra: {} });
  // 2024년 6월 40개, 2025년 9월 5개, 2025년 11월 200개, 2026년 6월 200개(200개면 연간 리캡이 열리는 10시간을 넘는다)
  const groups: Array<[string, number, number, number]> = [
    ["y24", 2024, 5, 40],
    ["sep25", 2025, 8, 5],
    ["nov25", 2025, 10, 200],
    ["y26", 2026, 5, 200],
  ];
  const plays = groups.flatMap(([name, y, m, n]) => Array.from({ length: n }, (_, i) => ({ id: `${name}-${i}`, at: Date.UTC(y, m, 1 + (i % 28), 18) })));
  listening.write({
    items: [{ key: "yt:mine", platform: "youtube", title: "내 곡", uploader: "채널", uploaderId: "UC9", thumbnail: null, lengthMs: 200_000, kind: "track", seenAt: 0 }],
    personal: plays.map((one) => personalOf(one.id, one.at)),
    personalHours: plays.map((one) => ({ userId: "u9", playId: one.id, hour: one.at, guildId: "g3", heardMs: 200_000, togetherMs: 0 })),
  });
  assert.ok(setMyRetention("u9", 13).ok);
  const now = Date.UTC(2026, 10, 28);
  assert.equal(await expireOld(now), 45, "2025년 10월 1일 이전의 내 재생(2024년, 2025년 9월)을 지운다");
  assert.equal(userSettings.keptSinceOf("u9"), Date.UTC(2025, 9, 1));

  const gone = await userRecap("u9", { kind: "year", y: 2025 }, now);
  assert.ok(gone.ok);
  assert.ok(!gone.available.includes("year:2025") && !gone.available.includes("year:2024"), "일부 달이 지워진 해는 고를 수 없다");
  assert.ok(gone.available.includes("quarter:2025-4") && gone.available.includes("month:2025-11") && gone.available.includes("year:2026"));
  assert.equal(gone.recap.heardMs, 0, "일부 달이 지워진 해를 직접 열어도 남은 달만으로 계산하지 않는다");
  assert.deepEqual(await userRecapOpened("u9", { kind: "year", y: 2025 }, now), { ok: true, recording: true, opened: false }, "남은 달만으로 열림 기준(10시간)을 넘어도 열린 리캡으로 보지 않는다");
  const thisYear = await userRecap("u9", { kind: "year", y: 2026 }, now);
  assert.ok(thisYear.ok);
  assert.equal(thisYear.recap.heardMs, 200 * 200_000);
  assert.ok(cardOf(thisYear.recap, "total"));
  assert.equal(cardOf(thisYear.recap, "total")?.before, null, "작년 원본이 지워졌으면 진행 중인 해는 작년과 비교하지 않는다");
  const ended = await userRecap("u9", { kind: "year", y: 2026 }, Date.UTC(2027, 0, 5));
  assert.ok(ended.ok && cardOf(ended.recap, "total"));
  assert.equal(cardOf(ended.recap, "total")?.before, null, "작년 원본이 지워졌으면 끝난 해도 작년과 비교하지 않는다");
  assert.equal(await expireOld(now), 0, "다시 돌려도 지울 것이 없다");
});

test("일부 달이 지워진 분기도 리캡 메뉴에서 빼고, 직접 열면 빈 리캡이 나오며, 통계의 기간 고르기에는 남는다", async () => {
  guilds.setTimeZone("g4", "UTC");
  put("q4oct", Date.UTC(2025, 9, 1), 31, 8, "g4");
  put("q4nov", Date.UTC(2025, 10, 1), 30, 8, "g4");
  put("z26", Date.UTC(2026, 5, 1), 30, 8, "g4");
  assert.ok(setGuildRetention({ guild: { id: "g4", name: "서버" }, member: member(true) as never }, 13).ok);
  const now = Date.UTC(2026, 11, 15);
  await expireOld(now);
  assert.equal(guilds.keptSince("g4"), Date.UTC(2025, 10, 1), "2025년 11월 1일 이전(10월)을 지웠다");
  const g4 = { id: "g4", channels: { cache: new Map() } } as never;
  const viewer = { permissionsIn: () => ({ has: () => true }) } as never;

  const quarter = await guildRecap(g4, viewer, { kind: "quarter", y: 2025, q: 4 }, { now });
  assert.ok(quarter.ok);
  assert.ok(!quarter.available.includes("quarter:2025-4") && !quarter.available.includes("year:2025") && quarter.available.includes("month:2025-11"), "일부 달이 지워진 분기와 해는 빼고 남은 달은 둔다");
  assert.equal(quarter.recap.heardMs, 0, "일부 달이 지워진 분기를 직접 열어도 남은 달만으로 계산하지 않는다");
  assert.deepEqual(await guildRecapOpened(g4, viewer, { kind: "quarter", y: 2025, q: 4 }, now), { ok: true, recording: true, opened: false });
  const stats = availableOf("guild", "g4", { timeZone: "UTC", now, since: null });
  assert.ok(stats.has("quarter:2025-4") && stats.has("year:2025"), "통계의 기간 고르기에는 일부 달이 지워진 분기와 해도 남는다");
});
