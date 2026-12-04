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
const recaps = await import("../../src/store/listening-recaps.ts");
const { guildRecap, userRecap } = await import("../../src/usecases/listening-recap.ts");
const { purge } = await import("../../src/usecases/listening-settings.ts");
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
const playOf = (id: string, at: number): PlayRecord => ({
  id,
  guildId: "g2",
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
function put(prefix: string, at: number, days: number, count: number) {
  const plays: PlayRecord[] = [];
  const hours = [];
  for (let d = 0; d < days; d++)
    for (let n = 0; n < count; n++) {
      const start = at + d * DAY + 18 * HOUR + n * 5 * 60_000;
      const id = `${prefix}-${d}-${n}`;
      plays.push(playOf(id, start));
      hours.push({ playId: id, hour: Math.floor(start / HOUR) * HOUR, channelId: "vc", guildId: "g2", channelPublic: true, playedMs: 200_000, heardMs: 200_000, listenerMs: 200_000, togetherMs: 0 });
    }
  listening.write({ items: [0, 1, 2, 3].map((n) => ({ key: `yt:${prefix.slice(0, 3)}${n}`, platform: "youtube", title: `곡 ${prefix}${n}`, uploader: "채널", uploaderId: "UC1", thumbnail: null, lengthMs: 200_000, kind: "track" as const, seenAt: at })), plays, hours });
}
const count = () => (listening as unknown as { recent: (g: string, o: { limit: number }) => unknown[] }).recent("g2", { limit: 10_000 }).length;

test("보관 기간이 지난 원본은 지우기 전에 그 해의 연간 리캡을 저장하고, 원본이 지워진 해는 저장본을 읽고, 다음 해가 끝나면 작년 비교도 저장본의 합계를 쓴다", async () => {
  guilds.setTimeZone("g2", "UTC");
  put("y24", Date.UTC(2024, 5, 1), 30, 8);
  put("y25", Date.UTC(2025, 2, 1), 30, 8);
  put("y26", Date.UTC(2026, 5, 1), 30, 8);
  assert.ok(setGuildRetention({ guild: { id: "g2", name: "서버" }, member: member(true) as never }, 13).ok);
  const now = Date.UTC(2026, 10, 28);
  const removed = await expireOld(now);
  assert.equal(removed, 480, "2025년 10월 1일 앞의 재생(2024년, 2025년 3월)을 지운다");
  assert.equal(count(), 240);
  assert.deepEqual(recaps.savedYears("guild", "g2"), [2024, 2025]);

  const saved = await guildRecap({ id: "g2", channels: { cache: new Map() } } as never, { permissionsIn: () => ({ has: () => true }) } as never, { kind: "year", y: 2025 }, { now });
  assert.ok(saved.ok);
  assert.equal(cardOf(saved.recap, "total")?.plays, 240, "지워진 해는 저장본");
  const thisYear = await guildRecap({ id: "g2", channels: { cache: new Map() } } as never, { permissionsIn: () => ({ has: () => true }) } as never, { kind: "year", y: 2026 }, { now });
  assert.ok(thisYear.ok);
  assert.equal(cardOf(thisYear.recap, "total")?.before?.plays, 240, "끝나지 않은 해는 원본이 지워진 달을 저장본의 달별 합계로 채워 작년 이맘때까지와 견준다(작년 한 해 전체가 아니다)");
  const ended = await guildRecap({ id: "g2", channels: { cache: new Map() } } as never, { permissionsIn: () => ({ has: () => true }) } as never, { kind: "year", y: 2026 }, { now: Date.UTC(2027, 0, 5) });
  assert.ok(ended.ok);
  assert.equal(cardOf(ended.recap, "total")?.before?.plays, 240, "작년 원본이 지워졌으면 끝난 해는 저장본의 합계로 비교한다");
  assert.equal(await expireOld(now), 0, "다시 돌려도 지울 것이 없다");

  guilds.setEnabled("g2", false);
  await purge();
  assert.deepEqual(recaps.savedYears("guild", "g2"), [], "서버 기록을 끄면 저장본도 지운다");
});

test("내 기록의 보관 기간이 지난 원본은 연간 리캡을 저장한 뒤 지우고, 지워진 해는 저장본을 읽는다", async () => {
  userSettings.setListening("u9", { on: true, deletedAt: null });
  userSettings.setTimeZone("u9", "UTC");
  const personalOf = (id: string, at: number) => ({ userId: "u9", playId: id, guildId: "g3", itemKey: "yt:mine", requestKey: null, kind: "track" as const, startedAt: at, endedAt: at + 200_000, recordedFrom: at, playedMs: 200_000, heardMs: 200_000, togetherMs: 0, audioLengthMs: 200_000, displayLengthMs: null, endPositionMs: 200_000, endReason: "finished" as const, addedVia: null, mine: false, extra: {} });
  const at = (y: number, n: number) => Date.UTC(y, 5, 1 + n, 18);
  listening.write({
    items: [{ key: "yt:mine", platform: "youtube", title: "내 곡", uploader: "채널", uploaderId: "UC9", thumbnail: null, lengthMs: 200_000, kind: "track", seenAt: 0 }],
    personal: [...Array.from({ length: 40 }, (_, n) => personalOf(`old-${n}`, at(2024, n % 28))), ...Array.from({ length: 10 }, (_, n) => personalOf(`new-${n}`, at(2026, n)))],
    personalHours: [...Array.from({ length: 40 }, (_, n) => at(2024, n % 28)), ...Array.from({ length: 10 }, (_, n) => at(2026, n))].map((hour, i) => ({ userId: "u9", playId: i < 40 ? `old-${i}` : `new-${i - 40}`, hour, guildId: "g3", heardMs: 200_000, togetherMs: 0 })),
  });
  assert.ok(setMyRetention("u9", 13).ok);
  const now = Date.UTC(2026, 10, 28);
  assert.equal(await expireOld(now), 40, "2025년 10월 1일 앞의 내 재생(2024년)을 지운다");
  assert.deepEqual(recaps.savedYears("user", "u9"), [2024, 2025], "기록이 없던 해도 지우는 범위 안이면 저장한다");

  const saved = await userRecap("u9", { kind: "year", y: 2024 }, now);
  assert.ok(saved.ok);
  assert.equal(saved.recap.heardMs, 40 * 200_000, "지워진 해는 저장본");
  assert.equal(await expireOld(now), 0, "다시 돌려도 지울 것이 없다");
});
