// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/rules/recap-wide-layout.ts: 디스코드 /recap의 가로 리캡 이미지 배치. 위는 2:1, 아래는 3:1이고 모든 칸이 이미지 안에 들며 겹치지 않는다.
// 숫자 칸은 아래 이미지의 목록 옆에 두고, 목록이 짧아 아래 이미지가 없으면 위 이미지에 둔다

import { test } from "node:test";
import assert from "node:assert/strict";
import { STRIP, WIDE, wideLayout, type Box } from "../../src/rules/recap-wide-layout.ts";

const full = { songs: 5, artists: 5, hero: true, orbit: 2, stats: 2, badge: true, brand: true };
const inside = (b: Box, w: number, h: number) => b.x >= 0 && b.y >= 0 && b.x + b.w <= w && b.y + b.h <= h;
const apart = (a: Box, b: Box) => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;

test("위는 2:1, 아래는 3:1(디스코드 갤러리의 높이 상한 안에서 폭을 채운다)", () => {
  assert.equal(WIDE.width / WIDE.height, 2);
  assert.ok(Math.abs(STRIP.width / STRIP.height - 3) < 0.01);
});

test("목록이 있으면 숫자 칸 둘은 아래 이미지의 목록 옆에 세로로 쌓이고, 모든 칸이 이미지 안에 들며 겹치지 않는다", () => {
  const { top, strip } = wideLayout(full);
  const hero = top.hero?.plate.box as Box;
  assert.ok(inside(hero, WIDE.width, WIDE.height), "받침판");
  assert.equal(top.stats.length, 0, "위 이미지에는 숫자 칸이 없다");
  assert.ok(top.footer && inside(top.footer.art, WIDE.width, WIDE.height) && apart(top.footer.art, hero), "서명");
  assert.ok(top.caption && top.caption.sub.y < WIDE.height - 64, "1위 곡 이름이 아래 여백 위");
  assert.equal(strip?.lists.length, 2);
  assert.equal(strip?.stats.length, 2);
  const boxes = [...(strip?.lists ?? []).map((l) => l.box), ...(strip?.stats ?? []).map((s) => s.box)];
  for (const b of boxes) assert.ok(inside(b, STRIP.width, STRIP.height), "아래 이미지 안");
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) assert.ok(apart(boxes[i] as Box, boxes[j] as Box), `칸 ${i}, ${j} 겹침`);
  for (const list of strip?.lists ?? []) {
    const last = list.rows.at(-1);
    assert.ok(last && last.art.y + last.art.h <= list.box.y + list.box.h, "마지막 줄이 패널 안");
  }
});

test("아래 이미지가 없으면 숫자 칸은 위 이미지의 오른쪽 아래, 1위 곡 이름 아래에 둔다", () => {
  const { top, strip } = wideLayout({ ...full, songs: 2, artists: 1 });
  assert.equal(strip, null);
  assert.equal(top.stats.length, 2);
  const hero = top.hero?.plate.box as Box;
  for (const s of top.stats) assert.ok(inside(s.box, WIDE.width, WIDE.height) && apart(s.box, hero));
  assert.ok(top.caption && top.caption.sub.y < (top.stats[0]?.box.y ?? 0));
});

test("목록이 하나면 숫자 칸 열을 뺀 나머지 폭을 다 쓴다", () => {
  const one = wideLayout({ ...full, songs: 4, artists: 0 }).strip;
  assert.equal(one?.lists.length, 1);
  assert.ok((one?.lists[0]?.box.w ?? 0) > STRIP.width / 2);
});
