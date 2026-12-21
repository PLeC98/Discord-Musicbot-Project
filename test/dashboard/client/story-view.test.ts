// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// dashboard/src/utils/story-view.ts: 사라진 영상의 그림(shows가 false)은 되감기, 찾기의 미끼와 그림 벽에 넣지 않고, 하한은 걸러 낸 뒤 남은 미끼 수로 따진다. 상위 곡 순위표는 줄마다 순위표 표기를 붙인다

import { test } from "node:test";
import assert from "node:assert/strict";
import { viewOf, type ViewEnv } from "../../../dashboard/src/utils/story-view.ts";
import type { CopyContext, StoryScene } from "../../../dashboard/src/utils/story-plan.ts";
import type { RecapEntry } from "../../../src/rules/listening-recap.ts";

const art = (key: string) => `https://i.ytimg.com/vi/${key}/mqdefault.jpg`;
const entry = (key: string) => ({ key, title: key, artists: ["가수"], uploader: null, thumbnail: art(key), plays: 3, heardMs: 1, keys: [key], move: null }) as unknown as RecapEntry;
const ctx = { period: { kind: "month", y: 2026, m: 11 }, name: "11월", guild: false, index: 0, ongoing: false, start: Date.UTC(2026, 10, 1), recordedBefore: true, byTime: [], fresh: new Set<string>(), genre: (key: string) => key } satisfies CopyContext;
const envOf = (gone: string[]): ViewEnv => ({ ctx, timeZone: "Asia/Seoul", weeksOf: () => null, shows: (url) => !gone.some((key) => url === art(key)) });
const DECOYS = ["d1", "d2", "d3", "d4", "d5", "d6", "d7"];

const first = { kind: "first", at: Date.UTC(2026, 10, 1, 3), entry: entry("f"), late: false, decoys: DECOYS.map(art), art: art("f"), tintKey: "f", clip: null, steps: 2, tease: true, flow: true } as unknown as StoryScene;

test("되감기: 사라진 영상은 미끼에서 빼고, 남은 미끼가 하한(6장)보다 적거나 첫 곡이 사라진 영상이면 되감지 않는다", () => {
  assert.deepEqual(viewOf(first, 0, 0, envOf([])).rewind?.arts, DECOYS.map(art));
  assert.deepEqual(viewOf(first, 0, 0, envOf(["d3"])).rewind?.arts, DECOYS.filter((k) => k !== "d3").map(art));
  assert.equal(viewOf(first, 0, 0, envOf(["d3", "d5"])).rewind, undefined, "남은 미끼 5장(하한 미만)");
  assert.equal(viewOf(first, 0, 0, envOf(["f"])).rewind, undefined, "첫 곡이 사라진 영상");
});

test("찾기(3위): 사라진 영상은 미끼에서 빼고, 남은 미끼가 하한보다 적으면 찾지 않는다", () => {
  const rank = { kind: "rank", places: [3], entries: [entry("r")], above: null, decoys: DECOYS.map(art), art: art("r"), tintKey: "r", clip: null, steps: 1 } as unknown as StoryScene;
  const searchOf = (gone: string[]) => {
    const focal = viewOf(rank, 0, 0, envOf(gone)).focal;
    return focal.kind === "plate" ? focal.search : undefined;
  };
  assert.deepEqual(searchOf(["d1"])?.arts, DECOYS.slice(1).map(art));
  assert.equal(searchOf(DECOYS), undefined);
});

test("그림 벽: 사라진 영상의 그림은 벽에 넣지 않는다", () => {
  const lineup = { kind: "lineup", count: 9, share: null, arts: ["a1", "a2", "a3"].map(art), art: null, tintKey: "lineup", clip: undefined, steps: 1 } as unknown as StoryScene;
  const focal = viewOf(lineup, 0, 0, envOf(["a2"])).focal;
  assert.deepEqual(focal.kind === "wall" ? focal.arts : null, [art("a1"), art("a3")]);
});

test("상위 곡 순위표: 각 줄의 move를 오르내림 화살표, 그대로(가로 막대), RE, NEW로 표기하고 모르면 표기하지 않는다", () => {
  const moves = [-1, "new", "re", 0, null];
  const mixtape = { kind: "mixtape", entries: moves.map((move, i) => ({ ...entry(`m${i}`), move })), art: null, tintKey: "m", clip: null, steps: 1 } as unknown as StoryScene;
  const focal = viewOf(mixtape, 0, 0, envOf([])).focal;
  assert.deepEqual(focal.kind === "list" ? focal.rows.map((r) => r.badge) : null, ["▼1", "NEW", "RE", "same", undefined]);
});
