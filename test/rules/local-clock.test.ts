// src/rules/local-clock.ts: 통계의 현지 시각과 기간의 시작. 시간대는 인자로만 받는다(서머타임, 30분 차이 시간대)

import { test } from "node:test";
import assert from "node:assert/strict";
import { clockOf, periodStart } from "../../src/rules/local-clock.ts";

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
