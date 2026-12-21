// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// dashboard/src/utils/guild-drop.ts: 서버 배치를 끌 때 놓을 자리. 앞, 뒤 4분의 1과 가운데 겹치기, 폴더는 겹치지 못함, 연 폴더 머리와 안의 규칙, 격자의 가로 축, 자기 자신 위

import { test } from "node:test";
import assert from "node:assert/strict";
import { dropHit, type DropBox } from "../../../dashboard/src/utils/guild-drop.ts";

// 세로 줄: 칸 높이 44, 틈 8
const row = (key: string, n: number, more: Partial<DropBox> = {}): DropBox => ({ key, kind: "guild", parent: null, open: false, axis: "y", left: 0, top: n * 52, width: 60, height: 44, ...more });
// A, 닫힌 폴더 F, B, 연 폴더 G(안에 C, D), E
const rail: DropBox[] = [row("A", 0), row("F", 1, { kind: "folder" }), row("B", 2), row("G", 3, { kind: "folder", open: true }), row("C", 4, { parent: "G" }), row("D", 5, { parent: "G" }), row("E", 6)];
const guild = (key: string) => ({ key, kind: "guild" as const });
const folder = (key: string) => ({ key, kind: "folder" as const });
const at = (n: number, rel: number) => n * 52 + 44 * rel;
const intentOf = (hit: ReturnType<typeof dropHit>) => (hit && hit !== "self" ? hit.intent : hit);

test("서버를 서버에: 앞, 뒤 4분의 1은 끼워 넣기, 가운데는 새 폴더", () => {
  assert.deepEqual(intentOf(dropHit(rail, guild("E"), 30, at(2, 0.1))), { insert: { key: "B", side: "before", into: null } });
  assert.deepEqual(intentOf(dropHit(rail, guild("E"), 30, at(2, 0.5))), { combine: "B" });
  assert.deepEqual(intentOf(dropHit(rail, guild("E"), 30, at(2, 0.9))), { insert: { key: "B", side: "after", into: null } });
});

test("닫힌 폴더의 가운데는 넣기, 틈은 가장 가까운 칸으로", () => {
  assert.deepEqual(intentOf(dropHit(rail, guild("A"), 30, at(1, 0.5))), { combine: "F" });
  // A 와 F 사이 틈의 아래쪽(F 에 더 가깝다)
  assert.deepEqual(intentOf(dropHit(rail, guild("E"), 30, 51)), { insert: { key: "F", side: "before", into: null } });
  // 칸 밖 오른쪽도 높이로 고른다
  assert.deepEqual(intentOf(dropHit(rail, guild("E"), 300, at(2, 0.5))), { combine: "B" });
});

test("연 폴더 머리: 위 4분의 1은 폴더 앞, 나머지는 폴더 안 맨 앞. 안의 서버에는 겹치지 않고 반씩", () => {
  assert.deepEqual(intentOf(dropHit(rail, guild("A"), 30, at(3, 0.1))), { insert: { key: "G", side: "before", into: null } });
  assert.deepEqual(intentOf(dropHit(rail, guild("A"), 30, at(3, 0.5))), { insert: { key: "C", side: "before", into: "G" } });
  assert.deepEqual(intentOf(dropHit(rail, guild("A"), 30, at(4, 0.45))), { insert: { key: "C", side: "before", into: "G" } });
  assert.deepEqual(intentOf(dropHit(rail, guild("A"), 30, at(5, 0.6))), { insert: { key: "D", side: "after", into: "G" } });
  // 안의 첫 서버를 끌면 다음 서버 앞이 맨 앞이다
  assert.deepEqual(intentOf(dropHit(rail, guild("C"), 30, at(3, 0.6))), { insert: { key: "D", side: "before", into: "G" } });
});

test("폴더는 겹치지 못한다. 연 폴더 안에 놓으면 그 폴더 칸의 앞, 뒤", () => {
  assert.deepEqual(intentOf(dropHit(rail, folder("F"), 30, at(2, 0.5))), { insert: { key: "B", side: "after", into: null } });
  assert.deepEqual(intentOf(dropHit(rail, folder("F"), 30, at(4, 0.1))), { insert: { key: "G", side: "before", into: null } });
  const hit = dropHit(rail, folder("F"), 30, at(5, 0.5));
  assert.ok(hit && hit !== "self");
  assert.deepEqual(hit.intent, { insert: { key: "G", side: "after", into: null } });
  // 표시선은 연 폴더 전체의 아래
  assert.equal(hit.box.top + hit.box.height, at(5, 1));
  // 연 폴더 머리의 아래 절반 뒤도 폴더 전체 뒤
  const below = dropHit(rail, folder("F"), 30, at(3, 0.8));
  assert.ok(below && below !== "self");
  assert.equal(below.box.top + below.box.height, at(5, 1));
});

test("자기 자신과 그 안의 서버 위는 self, 칸이 없으면 null", () => {
  assert.equal(dropHit(rail, guild("B"), 30, at(2, 0.5)), "self");
  assert.equal(dropHit(rail, folder("G"), 30, at(4, 0.5)), "self");
  assert.equal(dropHit([], guild("B"), 0, 0), null);
});

test("격자의 카드는 가로로 잰다", () => {
  const card = (key: string, col: number, line: number, more: Partial<DropBox> = {}): DropBox => ({ key, kind: "guild", parent: null, open: false, axis: "x", left: col * 210, top: line * 90, width: 200, height: 80, ...more });
  const grid = [card("A", 0, 0), card("B", 1, 0), card("C", 2, 0), card("D", 0, 1)];
  assert.deepEqual(intentOf(dropHit(grid, guild("D"), 210 + 20, 40)), { insert: { key: "B", side: "before", into: null } });
  assert.deepEqual(intentOf(dropHit(grid, guild("D"), 210 + 100, 40)), { combine: "B" });
  assert.deepEqual(intentOf(dropHit(grid, guild("D"), 210 + 190, 40)), { insert: { key: "B", side: "after", into: null } });
  // 카드 사이 틈(B 와 C 사이)은 가까운 쪽
  assert.deepEqual(intentOf(dropHit(grid, guild("D"), 418, 40)), { insert: { key: "C", side: "before", into: null } });
});
