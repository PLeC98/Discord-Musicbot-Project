// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/rules/recap-announce.ts: 새 리캡을 알리는 때와 주기. 달과 분기는 첫 7일, 해는 첫 14일, 함께 끝나면 한꺼번에(해, 분기, 달 차례). 날짜는 시간대로 센다

import { test } from "node:test";
import assert from "node:assert/strict";
import { announcePeriods, isRecapCadence, ofCadence } from "../../src/rules/recap-announce.ts";

// 서울 시각의 그날 정오(ms)
const seoul = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d, 3);

test("달은 새 달의 첫 7일, 분기는 새 분기의 첫 7일, 해는 새해의 첫 14일 동안 지난 기간을 알린다", () => {
  assert.deepEqual(announcePeriods("Asia/Seoul", seoul(2026, 11, 2)), [{ kind: "month", y: 2026, m: 10 }]);
  assert.deepEqual(announcePeriods("Asia/Seoul", seoul(2026, 11, 8)), []);
  assert.deepEqual(announcePeriods("Asia/Seoul", seoul(2026, 10, 7)), [
    { kind: "quarter", y: 2026, q: 3 },
    { kind: "month", y: 2026, m: 9 },
  ]);
  assert.deepEqual(announcePeriods("Asia/Seoul", seoul(2027, 1, 3)), [
    { kind: "year", y: 2026 },
    { kind: "quarter", y: 2026, q: 4 },
    { kind: "month", y: 2026, m: 12 },
  ]);
  assert.deepEqual(announcePeriods("Asia/Seoul", seoul(2027, 1, 14)), [{ kind: "year", y: 2026 }], "1월 8일부터는 해만");
  assert.deepEqual(announcePeriods("Asia/Seoul", seoul(2027, 1, 15)), []);
  assert.deepEqual(announcePeriods("Asia/Seoul", seoul(2026, 12, 20)), [], "12월에는 연간 리캡을 미리 알리지 않는다");
});

test("날짜는 그 시간대로 센다(UTC 로는 아직 9월 30일)", () => {
  const at = Date.UTC(2026, 8, 30, 20); // 서울은 10월 1일 오전 5시
  assert.equal(announcePeriods("Asia/Seoul", at).length, 2);
  assert.deepEqual(announcePeriods("UTC", at), []);
});

test("주기는 알릴지만 가른다: 알리면 함께 끝난 기간 모두, 주기에 드는 종류가 없으면 알리지 않는다", () => {
  const kinds = (at: number, cadence: Parameters<typeof ofCadence>[1]) => ofCadence(announcePeriods("Asia/Seoul", at), cadence).map((p) => p.kind);
  const january = seoul(2027, 1, 3);
  const october = seoul(2026, 10, 3);
  const november = seoul(2026, 11, 3);
  for (const cadence of ["month", "quarter", "year"] as const) assert.deepEqual(kinds(january, cadence), ["year", "quarter", "month"], cadence);
  assert.deepEqual(kinds(october, "quarter"), ["quarter", "month"], "분기마다도 그 분기의 마지막 달을 함께");
  assert.deepEqual(kinds(october, "year"), []);
  assert.deepEqual(kinds(november, "month"), ["month"]);
  assert.deepEqual(kinds(november, "quarter"), []);
  assert.deepEqual(kinds(january, "off"), []);
  assert.equal(isRecapCadence("quarter"), true);
  assert.equal(isRecapCadence("weekly"), false);
  assert.equal(isRecapCadence(true), false);
});
