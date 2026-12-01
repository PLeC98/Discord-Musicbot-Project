// src/rules/recap-wide-layout.ts: 디스코드 /recap의 가로 리캡 이미지 배치. 위는 2:1, 아래는 3:1이고 모든 칸이 이미지 안에 들며 겹치지 않는다. 목록이 짧으면 아래 이미지는 없다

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

test("모든 칸이 이미지 안에 들고, 1위 이미지와 숫자 칸, 서명이 겹치지 않는다", () => {
  const { top, strip } = wideLayout(full);
  const hero = top.hero?.plate.box as Box;
  assert.ok(inside(hero, WIDE.width, WIDE.height), "받침판");
  for (const s of top.stats) {
    assert.ok(inside(s.box, WIDE.width, WIDE.height), "숫자 칸");
    assert.ok(apart(s.box, hero), "숫자 칸과 1위 이미지");
  }
  assert.ok(top.footer && inside(top.footer.art, WIDE.width, WIDE.height) && apart(top.footer.art, hero), "서명");
  assert.ok(top.caption && top.caption.sub.y < (top.stats[0]?.box.y ?? 0), "1위 곡 이름은 숫자 칸 위");
  assert.equal(strip?.lists.length, 2);
  for (const list of strip?.lists ?? []) {
    assert.ok(inside(list.box, STRIP.width, STRIP.height), "목록 패널");
    const last = list.rows.at(-1);
    assert.ok(last && last.art.y + last.art.h <= list.box.y + list.box.h, "마지막 줄이 패널 안");
  }
});

test("가장 긴 목록이 세 줄이 안 되면 아래 이미지는 없고, 목록 하나면 전체 폭", () => {
  assert.equal(wideLayout({ ...full, songs: 2, artists: 1 }).strip, null);
  const one = wideLayout({ ...full, songs: 4, artists: 0 }).strip;
  assert.equal(one?.lists.length, 1);
  assert.ok((one?.lists[0]?.box.w ?? 0) > STRIP.width / 2);
});
