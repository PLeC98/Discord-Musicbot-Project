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

function jokeOf(period: RecapPeriod, start: number, at: number, guild = false, recordedBefore: boolean | null = true) {
  const scene = { kind: "first", entry, at, late: false, steps: 2 } as unknown as StoryScene;
  const ctx = { period, name: "기간", guild, index: 0, ongoing: false, start, recordedBefore, byTime: [], fresh: new Set<string>(), genre: (key: string) => key } satisfies CopyContext;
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

test("첫 곡: 기간 전 기록이 없으면 늦은 시작과 이튿날을 말하지 않고, 첫날이 아니면 첫날이라고도 하지 않는다", () => {
  const year = { kind: "year", y: 2026 } as const;
  assert.equal(jokeOf(year, seoul(2026, 1, 1), seoul(2026, 11, 30, 12), false, false), "");
  assert.equal(jokeOf(year, seoul(2026, 1, 1), seoul(2026, 11, 30, 12), true, false), "");
  assert.equal(jokeOf(year, seoul(2026, 1, 1), seoul(2026, 1, 2, 12), false, false), "");
  // 첫날의 재생은 기록 유무와 상관없이 그대로 말한다
  assert.match(jokeOf(year, seoul(2026, 1, 1), seoul(2026, 1, 1, 12), false, false), /첫날 12시/);
  // 더한 집계가 없어 모르면(저장된 연간 리캡) 늦은 시작을 그대로 말한다
  assert.match(jokeOf(year, seoul(2026, 1, 1), seoul(2026, 11, 30, 12), false, null), /11월 30일에야/);
});

test("상위 곡: 지난 순위표가 없었는지, 나왔는데 겹치는 곡이 없는지, 일부만 밖에서 올라왔는지 구분해 말하고, 모르면 말하지 않는다", () => {
  const month = { kind: "month", y: 2026, m: 11 } as const;
  const ctx = { period: month, name: "11월", guild: false, index: 0, ongoing: false, start: seoul(2026, 11, 1), recordedBefore: true, byTime: [], fresh: new Set<string>(), genre: (key: string) => key } satisfies CopyContext;
  const jokeFor = (moves: Array<number | "re" | "new" | null>, charted: boolean | null) => {
    const scene = { kind: "mixtape", entries: moves.map((move) => ({ ...entry, move })), charted, steps: 1 } as unknown as StoryScene;
    return text.recapStory.copyOf(scene, 1, ctx, "Asia/Seoul").joke ?? "";
  };
  assert.match(jokeFor(["re", "re", "new", null, null], false), /^지난달엔 순위표가 없었어요/, "앞 순위표에 든 곡(RE)이 있어도 지난달 순위표는 없었다");
  assert.match(jokeFor([null, null, null, null, null], true), /^5곡 모두 지난 순위표에 없던 곡이에요/, "처음인지 모르는 곡도 지난 순위표 밖이다");
  assert.match(jokeFor([1, "re", "new", 0, -2], true), /^다섯 곡 중 두 곡이 지난 순위표 밖에서 올라왔어요/);
  assert.match(jokeFor([1, -1, 0], true), /자리만 바꿔 앉았네요/);
  assert.equal(jokeFor([null, null, null], null), "", "보관 기간 정리로 지난 순위표를 모르면 말하지 않는다");
});
