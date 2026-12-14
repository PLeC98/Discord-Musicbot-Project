// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/ui/recap-announce.ts: 재생 중 패널 맨 아래의 새 리캡 줄. 서버의 공지 주기에 드는 열린 리캡만 줄이 되고(함께 끝난 기간은 한 줄에), 알릴 것이 없으면 줄이 없다

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { openTempStore } from "../helpers/temp-store.ts";

const store = openTempStore("recap-announce-line-");
after(() => store.close());
const { announceLine, guildAnnounceOf, setGuildAnnounce } = await import("../../src/ui/recap-announce.ts");
const guildSettings = await import("../../src/store/guild-settings.ts");
const { textFor } = await import("../../src/ui/text/index.ts");

const T = textFor("ko");
const JANUARY = [
  { kind: "year", y: 2026 },
  { kind: "quarter", y: 2026, q: 4 },
  { kind: "month", y: 2026, m: 12 },
] as const;

test("열린 리캡은 기간과 /recap을 적은 작은 줄, 함께 끝난 기간은 한 줄에", () => {
  setGuildAnnounce("g1", [{ kind: "month", y: 2026, m: 10 }]);
  const line = announceLine(T, "g1");
  assert.ok(line?.startsWith("-# "), "작은 글씨");
  assert.match(line ?? "", /2026년 10월 리캡이 준비됐어요/);
  assert.match(line ?? "", /\/recap/);
  setGuildAnnounce("g1", JANUARY);
  assert.match(announceLine(T, "g1") ?? "", /2026년 연간, 4분기, 12월 리캡이 준비됐어요/);
});

test("서버의 공지 주기를 따른다: 분기마다면 달은 빠지고, 끄면 줄이 없다", async () => {
  setGuildAnnounce("g3", JANUARY);
  await guildSettings.setRecapAnnounce("g3", "quarter");
  assert.match(announceLine(T, "g3") ?? "", /2026년 연간, 4분기 리캡이 준비됐어요/);
  await guildSettings.setRecapAnnounce("g3", "year");
  assert.match(announceLine(T, "g3") ?? "", /2026년 리캡이 준비됐어요/);
  setGuildAnnounce("g3", [{ kind: "month", y: 2026, m: 10 }]);
  assert.equal(announceLine(T, "g3"), null, "매년이면 월간 리캡은 알리지 않는다");
  setGuildAnnounce("g3", JANUARY);
  await guildSettings.setRecapAnnounce("g3", "off");
  assert.equal(announceLine(T, "g3"), null);
});

test("알릴 것이 없으면 지우고 줄도 없다", () => {
  setGuildAnnounce("g2", [{ kind: "quarter", y: 2026, q: 3 }]);
  setGuildAnnounce("g2", []);
  assert.deepEqual(guildAnnounceOf("g2"), []);
  assert.equal(announceLine(T, "g2"), null);
  assert.equal(announceLine(T, "nobody"), null);
});
