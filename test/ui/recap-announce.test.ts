// src/ui/recap-announce.ts: 재생 중 패널 맨 아래의 새 리캡 줄. 새로 열린 분기, 연간 리캡만 줄이 되고(월은 대시보드 점만), 알릴 것이 없으면 줄이 없다

import { test } from "node:test";
import assert from "node:assert/strict";
import { announceLine, guildAnnounceOf, setGuildAnnounce } from "../../src/ui/recap-announce.ts";
import { textFor } from "../../src/ui/text/index.ts";

const T = textFor("ko");

test("새로 열린 분기, 연간 리캡은 기간과 /recap 을 적은 작은 줄", () => {
  setGuildAnnounce("g1", { panel: { kind: "quarter", y: 2026, q: 3 }, month: null });
  const line = announceLine(T, "g1");
  assert.ok(line?.startsWith("-# "), "작은 글씨");
  assert.match(line ?? "", /2026년 3분기/);
  assert.match(line ?? "", /\/recap/);
  setGuildAnnounce("g1", { panel: { kind: "year", y: 2026 }, month: null });
  assert.match(announceLine(T, "g1") ?? "", /2026년 리캡이 준비됐어요/);
});

test("월만 있으면 줄이 없고, 알릴 것이 없으면 지운다", () => {
  setGuildAnnounce("g2", { panel: null, month: { kind: "month", y: 2026, m: 10 } });
  assert.equal(announceLine(T, "g2"), null);
  assert.deepEqual(guildAnnounceOf("g2").month, { kind: "month", y: 2026, m: 10 });
  setGuildAnnounce("g2", { panel: null, month: null });
  assert.deepEqual(guildAnnounceOf("g2"), { panel: null, month: null });
  assert.equal(announceLine(T, "nobody"), null);
});
