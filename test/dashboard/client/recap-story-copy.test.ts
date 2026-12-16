// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// locales/ko/screen/recap-story.ts: 첫 곡 장면이 늦게 시작한 날을 기간 첫날부터 센다(분기, 연 리캡은 그달의 날짜가 아니라 몇 월 며칠)

import { test } from "node:test";
import assert from "node:assert/strict";
import { text } from "../../../dashboard/src/text/index.ts";
import type { CopyContext, StoryScene } from "../../../dashboard/src/utils/story-plan.ts";
import type { RecapEntry } from "../../../src/rules/listening-recap.ts";
import type { RecapPeriod } from "../../../src/rules/local-clock.ts";

const entry = { key: "k", title: "곡", artists: ["가수"], uploader: null, thumbnail: null, plays: 3, heardMs: 1, keys: [], move: null } as unknown as RecapEntry;
// 서울 현지 시각(UTC+9) 기준 시점
const seoul = (y: number, m: number, d: number, hour = 0) => Date.UTC(y, m - 1, d, hour - 9);

function jokeOf(period: RecapPeriod, start: number, at: number, guild = false) {
  const scene = { kind: "first", entry, at, late: false, steps: 2 } as unknown as StoryScene;
  const ctx = { period, name: "기간", guild, index: 0, ongoing: false, start, byTime: [], fresh: new Set<string>(), genre: (key: string) => key } satisfies CopyContext;
  return text.recapStory.copyOf(scene, 1, ctx, "Asia/Seoul").joke ?? "";
}

test("첫 곡: 연, 분기 리캡은 늦게 시작한 날을 몇 월 며칠로, 월 리캡은 며칠로 말한다", () => {
  assert.match(jokeOf({ kind: "year", y: 2026 }, seoul(2026, 1, 1), seoul(2026, 11, 30, 12)), /11월 30일에야/);
  assert.match(jokeOf({ kind: "year", y: 2026 }, seoul(2026, 1, 1), seoul(2026, 11, 30, 12), true), /^11월 30일에야/);
  assert.match(jokeOf({ kind: "quarter", y: 2026, q: 4 }, seoul(2026, 10, 1), seoul(2026, 11, 2, 12)), /11월 2일에야/);
  assert.match(jokeOf({ kind: "month", y: 2026, m: 11 }, seoul(2026, 11, 1), seoul(2026, 11, 30, 12)), /은 30일에야/);
});

test("첫 곡: 이튿날은 기간 첫날부터 센다(분기의 둘째 달 2일은 이튿날이 아니다)", () => {
  assert.match(jokeOf({ kind: "quarter", y: 2026, q: 4 }, seoul(2026, 10, 1), seoul(2026, 10, 2, 12)), /이튿날/);
  assert.doesNotMatch(jokeOf({ kind: "quarter", y: 2026, q: 4 }, seoul(2026, 10, 1), seoul(2026, 11, 2, 12)), /이튿날/);
});
