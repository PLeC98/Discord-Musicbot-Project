// src/rules/recap-announce.ts: 새 리캡을 알리는 때. 분기는 첫 7일, 연은 첫 14일(1월은 연이 분기를 대신), 12월 20일부터 연 예고, 월은 첫 7일(점만). 날짜는 시간대로 센다

import { test } from "node:test";
import assert from "node:assert/strict";
import { announceWindow } from "../../src/rules/recap-announce.ts";

// 서울 시각의 그날 정오(ms)
const seoul = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d, 3);

test("분기는 새 분기의 첫 7일, 연은 새해의 첫 14일 동안 지난 기간을 알린다", () => {
  assert.deepEqual(announceWindow("Asia/Seoul", seoul(2026, 10, 1)).panel, { kind: "ready", period: { kind: "quarter", y: 2026, q: 3 } });
  assert.deepEqual(announceWindow("Asia/Seoul", seoul(2026, 10, 7)).panel, { kind: "ready", period: { kind: "quarter", y: 2026, q: 3 } });
  assert.equal(announceWindow("Asia/Seoul", seoul(2026, 10, 8)).panel, null);
  assert.deepEqual(announceWindow("Asia/Seoul", seoul(2027, 1, 3)).panel, { kind: "ready", period: { kind: "year", y: 2026 } }, "1월에는 연이 4분기를 대신한다");
  assert.deepEqual(announceWindow("Asia/Seoul", seoul(2027, 1, 14)).panel, { kind: "ready", period: { kind: "year", y: 2026 } });
  assert.equal(announceWindow("Asia/Seoul", seoul(2027, 1, 15)).panel, null);
  assert.equal(announceWindow("Asia/Seoul", seoul(2026, 11, 2)).panel, null, "분기 중간의 달");
});

test("12월 20일부터 그해의 연간 리캡을 미리 알리고, 월은 첫 7일 동안 지난달", () => {
  assert.equal(announceWindow("Asia/Seoul", seoul(2026, 12, 19)).panel, null);
  assert.deepEqual(announceWindow("Asia/Seoul", seoul(2026, 12, 20)).panel, { kind: "teaser", year: 2026 });
  assert.deepEqual(announceWindow("Asia/Seoul", seoul(2026, 11, 7)).month, { kind: "month", y: 2026, m: 10 });
  assert.equal(announceWindow("Asia/Seoul", seoul(2026, 11, 8)).month, null);
  assert.deepEqual(announceWindow("Asia/Seoul", seoul(2027, 1, 2)).month, { kind: "month", y: 2026, m: 12 });
});

test("날짜는 그 시간대로 센다(UTC 로는 아직 9월 30일)", () => {
  const at = Date.UTC(2026, 8, 30, 20); // 서울은 10월 1일 오전 5시
  assert.deepEqual(announceWindow("Asia/Seoul", at).panel, { kind: "ready", period: { kind: "quarter", y: 2026, q: 3 } });
  assert.equal(announceWindow("UTC", at).panel, null);
});
