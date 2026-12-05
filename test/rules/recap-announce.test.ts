// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/rules/recap-announce.ts: 새 리캡을 알리는 때. 분기는 첫 7일, 연은 첫 14일(1월은 연이 분기를 대신), 월간과 12월 예고는 없다. 날짜는 시간대로 센다

import { test } from "node:test";
import assert from "node:assert/strict";
import { announcePeriod } from "../../src/rules/recap-announce.ts";

// 서울 시각의 그날 정오(ms)
const seoul = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d, 3);

test("분기는 새 분기의 첫 7일, 연은 새해의 첫 14일 동안 지난 기간을 알린다", () => {
  assert.deepEqual(announcePeriod("Asia/Seoul", seoul(2026, 10, 1)), { kind: "quarter", y: 2026, q: 3 });
  assert.deepEqual(announcePeriod("Asia/Seoul", seoul(2026, 10, 7)), { kind: "quarter", y: 2026, q: 3 });
  assert.equal(announcePeriod("Asia/Seoul", seoul(2026, 10, 8)), null);
  assert.deepEqual(announcePeriod("Asia/Seoul", seoul(2027, 1, 3)), { kind: "year", y: 2026 }, "1월에는 연이 4분기를 대신한다");
  assert.deepEqual(announcePeriod("Asia/Seoul", seoul(2027, 1, 14)), { kind: "year", y: 2026 });
  assert.equal(announcePeriod("Asia/Seoul", seoul(2027, 1, 15)), null);
  assert.equal(announcePeriod("Asia/Seoul", seoul(2026, 11, 2)), null, "분기 중간의 달(월간 리캡은 알리지 않는다)");
});

test("12월에는 연간 리캡을 미리 알리지 않는다", () => {
  assert.equal(announcePeriod("Asia/Seoul", seoul(2026, 12, 20)), null);
  assert.equal(announcePeriod("Asia/Seoul", seoul(2026, 12, 31)), null);
});

test("날짜는 그 시간대로 센다(UTC 로는 아직 9월 30일)", () => {
  const at = Date.UTC(2026, 8, 30, 20); // 서울은 10월 1일 오전 5시
  assert.deepEqual(announcePeriod("Asia/Seoul", at), { kind: "quarter", y: 2026, q: 3 });
  assert.equal(announcePeriod("UTC", at), null);
});
