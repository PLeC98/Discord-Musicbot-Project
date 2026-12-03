// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/rules/local-clock.ts: 통계의 현지 시각과 기간의 시작, 리캡 기간. 시간대는 인자로만 받는다(서머타임, 30분 차이 시간대)

import { test } from "node:test";
import assert from "node:assert/strict";
import { clockOf, historyStart, periodStart, recapRange, recapAt, recapBefore, recapKey, parseRecap, recapKeysOfMonths, recapDefault } from "../../src/rules/local-clock.ts";

const at = (iso: string) => Date.parse(iso);

test("현지 날짜, 시, 요일(월요일이 0)", () => {
  const seoul = clockOf("Asia/Seoul");
  assert.deepEqual(seoul.local(at("2026-11-25T15:30:00Z")), { y: 2026, m: 11, d: 26, hour: 0, weekday: 3, day: Math.floor(at("2026-11-26T00:00:00Z") / 86_400_000) });
  const utc = clockOf("UTC");
  assert.equal(utc.local(at("2026-11-29T23:59:00Z")).weekday, 6, "일요일");
});

test("30분 차이 시간대와 서머타임이 바뀌는 날", () => {
  const kolkata = clockOf("Asia/Kolkata");
  assert.deepEqual([kolkata.local(at("2026-03-01T18:29:00Z")).d, kolkata.local(at("2026-03-01T18:30:00Z")).d], [1, 2], "+5:30의 자정");
  const ny = clockOf("America/New_York");
  const before = ny.local(at("2026-03-08T06:59:00Z"));
  const after = ny.local(at("2026-03-08T07:00:00Z"));
  assert.deepEqual([before.hour, after.hour], [1, 3], "2시가 없는 날");
  assert.equal(ny.startOf(2026, 3, 8), at("2026-03-08T05:00:00Z"));
  assert.equal(ny.startOf(2026, 11, 1), at("2026-11-01T04:00:00Z"), "되돌아가는 날의 자정은 서머타임 쪽");
  assert.equal(kolkata.startOf(2026, 3, 2), at("2026-03-01T18:30:00Z"));
});

test("기간의 시작: 이번 주는 월요일 자정, 이번 달과 올해는 1일 자정, 4주는 최근 28일, 전체는 없음", () => {
  const seoul = clockOf("Asia/Seoul");
  const now = at("2026-11-26T03:00:00Z"); // 서울 목요일 낮 12시
  assert.equal(periodStart("week", now, seoul), at("2026-11-22T15:00:00Z"));
  assert.equal(periodStart("month", now, seoul), at("2026-10-31T15:00:00Z"));
  assert.equal(periodStart("year", now, seoul), at("2025-12-31T15:00:00Z"));
  assert.equal(periodStart("weeks4", now, seoul), now - 28 * 86_400_000);
  assert.equal(periodStart("all", now, seoul), null);
  const monday = at("2026-11-22T15:00:00Z");
  assert.equal(periodStart("week", monday, seoul), monday, "월요일 자정이면 그때부터");
});

test("리캡 기간: 월, 분기(네 분기가 한 해), 연의 [시작, 끝)을 그 시간대의 자정으로", () => {
  const seoul = clockOf("Asia/Seoul");
  const at = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d) - 9 * 3_600_000;
  assert.deepEqual(recapRange({ kind: "month", y: 2026, m: 12 }, seoul), [at(2026, 12, 1), at(2027, 1, 1)]);
  assert.deepEqual(recapRange({ kind: "quarter", y: 2026, q: 4 }, seoul), [at(2026, 10, 1), at(2027, 1, 1)]);
  assert.deepEqual(recapRange({ kind: "quarter", y: 2026, q: 1 }, seoul), [at(2026, 1, 1), at(2026, 4, 1)]);
  assert.deepEqual(recapRange({ kind: "year", y: 2026 }, seoul), [at(2026, 1, 1), at(2027, 1, 1)]);
});

test("리캡 기간: 그 순간이 든 기간, 바로 앞 기간(1분기 앞은 앞 해 4분기), 주소의 글과 서로 바꾸기", () => {
  const utc = clockOf("UTC");
  assert.deepEqual(recapAt("quarter", Date.UTC(2027, 1, 10), utc), { kind: "quarter", y: 2027, q: 1 });
  assert.deepEqual(recapAt("quarter", Date.UTC(2026, 8, 30), utc), { kind: "quarter", y: 2026, q: 3 });
  assert.deepEqual(recapAt("quarter", Date.UTC(2026, 9, 1), utc), { kind: "quarter", y: 2026, q: 4 });
  assert.deepEqual(recapAt("month", Date.UTC(2026, 10, 28), utc), { kind: "month", y: 2026, m: 11 });
  assert.deepEqual(recapBefore({ kind: "month", y: 2026, m: 1 }), { kind: "month", y: 2025, m: 12 });
  assert.deepEqual(recapBefore({ kind: "quarter", y: 2026, q: 1 }), { kind: "quarter", y: 2025, q: 4 });
  for (const p of [
    { kind: "month", y: 2026, m: 3 },
    { kind: "quarter", y: 2026, q: 4 },
    { kind: "year", y: 2026 },
  ] as const)
    assert.deepEqual(parseRecap(recapKey(p)), p);
  assert.equal(recapKey({ kind: "month", y: 2026, m: 3 }), "month:2026-03");
  for (const bad of ["month:2026-13", "quarter:2026-0", "quarter:2026-5", "season:2026-1", "year:2026-1", "week:2026", "month:26-1"]) assert.equal(parseRecap(bad), null, bad);
});

test("기록이 있는 달로 그 분기와 해도 기록이 있는 기간이 된다", () => {
  assert.deepEqual(
    [
      ...recapKeysOfMonths([
        { kind: "month", y: 2026, m: 3 },
        { kind: "month", y: 2026, m: 11 },
      ]),
    ].sort(),
    ["month:2026-03", "month:2026-11", "quarter:2026-1", "quarter:2026-4", "year:2026"],
  );
});

test("처음 열 기간: 가장 최근에 끝난 기간에 기록이 있으면 그것, 없으면 진행 중인 기간, 그것도 없으면 기록이 있는 가장 최근 기간, 기록이 없으면 끝난 기간", () => {
  const clock = clockOf("UTC");
  const now = Date.UTC(2026, 11, 3);
  const open = (kind: "month" | "quarter" | "year", keys: string[]) => recapKey(recapDefault(kind, new Set(keys), now, clock));
  assert.equal(open("month", ["month:2026-11", "month:2026-12"]), "month:2026-11");
  assert.equal(open("month", ["month:2026-12"]), "month:2026-12", "이번 달부터 듣기 시작했다");
  assert.equal(open("month", ["month:2026-08", "month:2026-05"]), "month:2026-08");
  assert.equal(open("month", []), "month:2026-11");
  assert.equal(open("year", ["year:2026"]), "year:2026", "작년 기록이 없으면 올해");
  assert.equal(open("quarter", ["quarter:2026-3", "quarter:2026-4"]), "quarter:2026-3");
});

test("청취 기록 찾기의 기간: 지난 1시간, 7일, 30일은 지금에서 거슬러, 오늘은 그 시간대의 0시부터", () => {
  const now = Date.UTC(2026, 11, 2, 3, 30);
  const seoul = clockOf("Asia/Seoul");
  assert.equal(historyStart("hour", now, seoul), now - 3_600_000);
  assert.equal(historyStart("week", now, seoul), now - 7 * 86_400_000);
  assert.equal(historyStart("month", now, seoul), now - 30 * 86_400_000);
  assert.equal(historyStart("today", now, seoul), Date.UTC(2026, 11, 1, 15), "서울 12월 2일 0시");
  assert.equal(historyStart("today", now, clockOf("UTC")), Date.UTC(2026, 11, 2));
});
