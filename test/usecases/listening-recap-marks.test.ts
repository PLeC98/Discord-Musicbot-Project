// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/store/listening-query-worker.ts: 리캡 순위표 표기가 보는 사람의 채널 조건, 마지막 삭제, 보관 기간 경계에 맞춰 지난 같은 단위 기간들의 순위표를 구한다(서버와 개인 리캡)

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { openTempStore } from "../helpers/temp-store.ts";

const store = openTempStore("listening-recap-marks-");
const { closeStatsWorker } = await import("../../src/store/listening-query.ts");
after(async () => {
  await closeStatsWorker();
  store.close();
});
const listening = await import("../../src/store/listening.ts");
const guilds = await import("../../src/store/listening-guilds.ts");
const userSettings = await import("../../src/store/user-settings.ts");
const { listeningDb } = await import("../../src/store/listening-db.ts");
const { guildRecap, userRecap } = await import("../../src/usecases/listening-recap.ts");
import type { PlayRecord } from "../../src/store/listening.ts";
import { cardOf } from "../../src/rules/listening-recap.ts";
import type { RecapPeriod } from "../../src/rules/local-clock.ts";

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 11, 3);
const NOV = { kind: "month", y: 2026, m: 11 } as const;

const playOf = (guildId: string, id: string, itemKey: string, at: number): PlayRecord => ({
  id,
  guildId,
  itemKey,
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

const itemOf = (song: string, at: number) => ({ key: `yt:${song}`, platform: "youtube", title: song, uploader: "채널", uploaderId: "UC1", thumbnail: null, lengthMs: 200_000, kind: "track" as const, seenAt: at });

// 시작 시각 at인 200초 재생의 시간 행들(시간 경계를 넘으면 두 줄)
function hoursOf(at: number): Array<{ hour: number; ms: number }> {
  const end = at + 200_000;
  const split = Math.floor(end / HOUR) * HOUR;
  return split > at
    ? [
        { hour: split - HOUR, ms: split - at },
        { hour: split, ms: end - split },
      ].filter((h) => h.ms > 0)
    : [{ hour: split, ms: 200_000 }];
}

// 곡 song을 count번, at부터 gap 간격으로(기본 5분)
function put(guildId: string, song: string, at: number, count: number, channel: "vc-pub" | "vc-secret" = "vc-pub", gap = 5 * 60_000) {
  const plays = Array.from({ length: count }, (_, n) => playOf(guildId, `${guildId}-${song}-${at}-${n}`, `yt:${song}`, at + n * gap));
  const hours = plays.flatMap((p) => hoursOf(p.startedAt).map(({ hour, ms }) => ({ playId: p.id, hour, channelId: channel, guildId, channelPublic: channel === "vc-pub", playedMs: ms, heardMs: ms, listenerMs: ms, togetherMs: 0 })));
  listening.write({ items: [itemOf(song, at)], plays, hours });
}

// 사용자 userId의 개인 기록으로 곡 song을 count번, at부터 5분 간격으로
function putMine(userId: string, song: string, at: number, count: number) {
  const starts = Array.from({ length: count }, (_, n) => at + n * 5 * 60_000);
  const id = (start: number) => `${userId}-${song}-${start}`;
  const personal = starts.map((start) => ({ userId, playId: id(start), guildId: "gx", itemKey: `yt:${song}`, requestKey: null, kind: "track" as const, startedAt: start, endedAt: start + 200_000, recordedFrom: start, playedMs: 200_000, heardMs: 200_000, togetherMs: 0, audioLengthMs: 200_000, displayLengthMs: null, endPositionMs: 200_000, endReason: "finished" as const, addedVia: null, mine: false, extra: {} }));
  const personalHours = starts.flatMap((start) => hoursOf(start).map(({ hour, ms }) => ({ userId, playId: id(start), hour, guildId: "gx", heardMs: ms, togetherMs: 0 })));
  listening.write({ items: [itemOf(song, at)], personal, personalHours });
}
const day = (m: number, d: number) => Date.UTC(2026, m - 1, d, 9);

// 6월: s5가 든 순위표. 8월: s6만 조금(리캡이 열리지 않아 순위표가 없다). 9월: 비공개 채널에서만 s8이 든 순위표.
// 10월(지난달): s2, s1, s3, s4. 11월: s1, s2, s5, s6, s8
const HISTORY: Array<[song: string, month: number, date: number, count: number, secret?: boolean]> = [
  ["s5", 6, 2, 20],
  ["s9", 6, 3, 20],
  ["s10", 6, 4, 20],
  ["s6", 8, 2, 5],
  ["s8", 9, 2, 30, true],
  ["s11", 9, 3, 30, true],
  ["s12", 9, 4, 30, true],
  ["s2", 10, 2, 40],
  ["s1", 10, 3, 30],
  ["s3", 10, 4, 20],
  ["s4", 10, 5, 10],
  ["s1", 11, 10, 40],
  ["s2", 11, 11, 30],
  ["s5", 11, 12, 20],
  ["s6", 11, 13, 15],
  ["s8", 11, 14, 10],
];
function history(guildId: string) {
  guilds.setTimeZone(guildId, "UTC");
  for (const [song, m, d, count, secret] of HISTORY) put(guildId, song, day(m, d), count, secret ? "vc-secret" : "vc-pub");
}

const voice = (id: string) => ({ id, isVoiceBased: () => true });
const guildOf = (id: string) => ({
  id,
  channels: {
    cache: new Map<string, object>([
      ["vc-pub", voice("vc-pub")],
      ["vc-secret", voice("vc-secret")],
    ]),
  },
});
const everyone = { permissionsIn: () => ({ has: () => true }) };
const outsider = { permissionsIn: (channel: { id: string }) => ({ has: () => channel.id !== "vc-secret" }) };

const movesOf = (r: Awaited<ReturnType<typeof guildRecap>>) => {
  assert.ok(r.ok);
  return Object.fromEntries(cardOf(r.recap, "songs")?.entries.map((e) => [e.title, e.move]) ?? []);
};
// 바로 앞 기간의 순위표가 나왔는지(모르면 null)
const chartedOf = async (guildId: string, period: RecapPeriod = NOV) => {
  const r = await guildRecap(guildOf(guildId) as never, everyone as never, period, { now: NOW });
  assert.ok(r.ok);
  return cardOf(r.recap, "songs")?.charted;
};
const marks = async (guildId: string, viewer: object, period: RecapPeriod = NOV) => movesOf(await guildRecap(guildOf(guildId) as never, viewer as never, period, { now: NOW }));

test("지난달 순위표에 있으면 오른 순위, 그 앞 순위표에 든 적이 있으면 RE, 처음이면 NEW. 열리지 않은 달과 볼 수 없는 채널의 순위표는 넣지 않는다", async () => {
  history("g1");
  assert.deepEqual(await marks("g1", everyone), { s1: 1, s2: -1, s5: "re", s6: "new", s8: "re" });
  assert.deepEqual(await marks("g1", outsider), { s1: 1, s2: -1, s5: "re", s6: "new", s8: "new" }, "9월 순위표는 비공개 채널에서만 나왔다");
  assert.equal(await chartedOf("g1"), true);
});

test("진행 중인 기간도 다 끝난 지난 기간 전체의 순위표와 견준다(지난달을 같은 날짜까지 잘라 견주지 않는다)", async () => {
  history("g2");
  for (const [song, count] of [
    ["s6", 25],
    ["s1", 20],
    ["s2", 15],
  ] as const)
    put("g2", song, Date.UTC(2026, 11, 1, 1 + count / 5), count);
  assert.deepEqual(await marks("g2", everyone, { kind: "month", y: 2026, m: 12 }), { s6: 3, s1: -1, s2: -1 });
});

// 보관 기간 정리처럼 cut 앞의 기록을 지우고 보관 경계를 옮긴다
function expire(guildId: string, cut: number) {
  listeningDb.get().prepare("DELETE FROM plays WHERE guild_id = ? AND started_at < ?").run(guildId, cut);
  guilds.raiseKeptSince(guildId, cut);
}

test("보관 기간 정리가 지운 기간의 순위표는 모르니 RE도 NEW도 붙이지 않는다. 지난달을 지웠으면 표기하지 않는다", async () => {
  history("g3");
  expire("g3", Date.UTC(2026, 8, 1));
  assert.deepEqual(await marks("g3", everyone), { s1: 1, s2: -1, s5: null, s6: null, s8: "re" });
  assert.equal(await chartedOf("g3"), true);
  expire("g3", Date.UTC(2026, 10, 1));
  assert.deepEqual(await marks("g3", everyone), { s1: null, s2: null, s5: null, s6: null, s8: null });
  assert.equal(await chartedOf("g3"), null, "지난달 기록이 지워져 순위표가 있었는지 모른다");
});

test("정리 경계가 지난 기간 중간에 걸치면 남은 일부로 순위표를 만들지 않는다(분기 리캡)", async () => {
  guilds.setTimeZone("g6", "UTC");
  // 3분기: 7월은 정리로 지워지고 8, 9월만 남아도 리캡이 열릴 만큼 들었다. 4분기(진행 중): q1, q2, q4
  for (const [song, count, m, d] of [
    ["q9", 50, 7, 2],
    ["q1", 40, 8, 2],
    ["q2", 30, 8, 3],
    ["q3", 30, 9, 2],
    ["q1", 40, 10, 2],
    ["q2", 30, 10, 3],
    ["q4", 25, 10, 4],
  ] as const)
    put("g6", song, day(m, d), count);
  expire("g6", Date.UTC(2026, 7, 1));
  const r = await guildRecap(guildOf("g6") as never, everyone as never, { kind: "quarter", y: 2026, q: 4 }, { now: NOW });
  assert.deepEqual(movesOf(r), { q1: null, q2: null, q4: null });
  assert.equal(r.ok && cardOf(r.recap, "songs")?.charted, null);
});

test("정리 경계가 오래전이고 그 뒤 기록이 이번 기간에야 처음 쌓였으면 모두 NEW다(새로 들은 곡 카드와 같은 판정)", async () => {
  guilds.setTimeZone("g7", "UTC");
  put("g7", "s9", Date.UTC(2025, 11, 2, 9), 20);
  expire("g7", Date.UTC(2026, 0, 1));
  for (const [song, count, d] of [
    ["s1", 40, 10],
    ["s2", 30, 11],
    ["s3", 20, 12],
  ] as const)
    put("g7", song, day(11, d), count);
  const r = await guildRecap(guildOf("g7") as never, everyone as never, NOV, { now: NOW });
  assert.deepEqual(movesOf(r), { s1: "new", s2: "new", s3: "new" });
  assert.deepEqual(r.ok && cardOf(r.recap, "newSongs")?.entries.map((e) => e.title), ["s1", "s2", "s3"]);
  assert.equal(r.ok && cardOf(r.recap, "songs")?.charted, false, "정리 뒤 지난달에는 기록이 없어 순위표가 없었다");
});

test("마지막 삭제 앞의 순위표는 넣지 않고, 삭제 뒤 기록이 새로 들은 곡을 판정할 만큼 오래되지 않았으면 NEW를 붙이지 않는다", async () => {
  history("g4");
  guilds.markDeleted("g4", Date.UTC(2026, 6, 1));
  assert.deepEqual(await marks("g4", everyone), { s1: 1, s2: -1, s5: null, s6: null, s8: "re" });
});

test("개인 리캡도 지난 같은 기간들의 내 순위표와 견준다", async () => {
  userSettings.setListening("u1", { on: true, deletedAt: null });
  userSettings.setTimeZone("u1", "UTC");
  for (const [song, m, d, count] of HISTORY) putMine("u1", song, day(m, d), count);
  assert.deepEqual(movesOf(await userRecap("u1", NOV, NOW)), { s1: 1, s2: -1, s5: "re", s6: "new", s8: "re" });
});

test("달 경계를 넘는 재생도 지난달 리캡이 보여 준 순위 그대로 반영한다", async () => {
  guilds.setTimeZone("g5", "UTC");
  for (const [song, count, d] of [
    ["s2", 40, 2],
    ["s1", 30, 3],
    ["s3", 24, 4],
    ["s4", 10, 5],
  ] as const)
    put("g5", song, day(10, d), count);
  // 10월 31일 22:45부터 200초마다 25번: 23번은 10월에 시작하고(마지막은 자정을 넘어 끝난다), 2번은 11월에 시작한다
  put("g5", "sx", Date.UTC(2026, 9, 31, 22, 45), 25, "vc-pub", 200_000);
  for (const [song, count, d] of [
    ["s1", 40, 10],
    ["s2", 30, 11],
    ["sx", 15, 12],
    ["s5", 12, 13],
  ] as const)
    put("g5", song, day(11, d), count);
  const october = await guildRecap(guildOf("g5") as never, everyone as never, { kind: "month", y: 2026, m: 10 }, { now: NOW });
  assert.ok(october.ok);
  const shown = cardOf(october.recap, "songs")?.entries.map((e) => [e.title, e.plays]);
  assert.deepEqual(shown, [
    ["s2", 40],
    ["s1", 30],
    ["s3", 24],
    ["sx", 23],
    ["s4", 10],
  ]);
  assert.deepEqual(await marks("g5", everyone), { s1: 1, s2: -1, sx: 1, s5: null });
});

test("진행 중인 기간의 지난달도 달 경계를 넘는 재생을 지난달 리캡의 순위 그대로 반영한다(지난달을 따로 읽는 경우)", async () => {
  guilds.setTimeZone("g8", "UTC");
  for (const [song, count, d] of [
    ["s1", 40, 2],
    ["s2", 30, 3],
    ["s3", 24, 4],
    ["s4", 10, 5],
  ] as const)
    put("g8", song, day(11, d), count);
  // 11월 30일 22:45부터 200초마다 25번: 23번은 11월, 2번은 12월에 시작한다
  put("g8", "sy", Date.UTC(2026, 10, 30, 22, 45), 25, "vc-pub", 200_000);
  for (const [song, count] of [
    ["sy", 20],
    ["s1", 10],
    ["s2", 5],
    ["s4", 4],
  ] as const)
    put("g8", song, Date.UTC(2026, 11, 2, 1 + count / 5), count);
  const november = await guildRecap(guildOf("g8") as never, everyone as never, NOV, { now: NOW });
  assert.ok(november.ok);
  assert.deepEqual(
    cardOf(november.recap, "songs")?.entries.map((e) => [e.title, e.plays]),
    [
      ["s1", 40],
      ["s2", 30],
      ["s3", 24],
      ["sy", 23],
      ["s4", 10],
    ],
  );
  assert.deepEqual(await marks("g8", everyone, { kind: "month", y: 2026, m: 12 }), { sy: 3, s1: -1, s2: -1, s4: 1 });
});

test("1년보다 앞선 순위표에 든 곡도 RE다", async () => {
  guilds.setTimeZone("g9", "UTC");
  for (const [song, count, d] of [
    ["s5", 20, 2],
    ["s9", 20, 3],
    ["s10", 20, 4],
  ] as const)
    put("g9", song, Date.UTC(2025, 8, d, 9), count);
  for (const [song, count, d] of [
    ["s2", 40, 2],
    ["s1", 30, 3],
    ["s3", 20, 4],
  ] as const)
    put("g9", song, day(10, d), count);
  for (const [song, count, d] of [
    ["s1", 40, 10],
    ["s2", 30, 11],
    ["s5", 20, 12],
  ] as const)
    put("g9", song, day(11, d), count);
  assert.deepEqual(await marks("g9", everyone), { s1: 1, s2: -1, s5: "re" });
});

test("달 끝이 정시가 아닌 시간대에서 다음 달 첫 시간에 시작한 재생은 지난달 순위표에 넣지 않는다", async () => {
  guilds.setTimeZone("g10", "Asia/Kolkata");
  for (const [song, count, d] of [
    ["s6", 40, 2],
    ["s7", 30, 3],
    ["s8", 20, 4],
  ] as const)
    put("g10", song, day(10, d), count);
  // 인도 시각 11월 1일 0시 10분(UTC 10월 31일 18:40)부터 두 번: 시간 행은 10월 끝(UTC 18:30)보다 앞선 18시다. 11월 순위표에는 들어가지 않는다
  put("g10", "sz", Date.UTC(2026, 9, 31, 18, 40), 2, "vc-pub", 200_000);
  for (const [song, count, d] of [
    ["s1", 40, 2],
    ["s2", 30, 3],
    ["s3", 20, 4],
    ["s4", 15, 5],
    ["s5", 10, 6],
  ] as const)
    put("g10", song, day(11, d), count);
  for (const [song, count] of [
    ["sz", 25],
    ["s1", 12],
    ["s2", 6],
  ] as const)
    put("g10", song, Date.UTC(2026, 11, 2, 1 + count / 5), count);
  assert.deepEqual(await marks("g10", everyone, { kind: "month", y: 2026, m: 12 }), { sz: null, s1: -1, s2: -1 });
});
