// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/rules/recap-card-layout.ts: 리캡 카드의 배치는 어떤 내용이든 모든 칸이 카드 안에 들어가고, 위에서부터 머리 띠, 기간, 1위 이미지, 1위 곡 이름, 목록 패널, 숫자 칸, 서명 순서로 겹치지 않고 떨어져 있으며, 짧은 내용에서도 아래가 비지 않는다

import { test } from "node:test";
import assert from "node:assert/strict";
import { CARD, cardLayout, type Box, type CardLayoutInput, type CardLine, type CardTape } from "../../src/rules/recap-card-layout.ts";

const inside = (b: Box, what: string) => assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= CARD.width && b.y + b.h <= CARD.height, `${what} ${JSON.stringify(b)}`);
// 글자 한 줄의 위 끝(기준선에서 글자 크기만큼)과 아래 끝(기준선 아래로 글자 크기의 1/4)
const topOf = (l: CardLine) => l.y - l.size;
const bottomOf = (l: CardLine) => l.y + l.size * 0.25;
// 구역 사이에 남겨 둘 최소 간격(px)
const CLEAR = 30;
const lineBox = (l: CardLine): Box => ({ x: l.center ? l.x - l.w / 2 : l.end ? l.x - l.w : l.x, y: topOf(l), w: l.w, h: l.size * 1.25 });
const tapeBox = (t: CardTape): Box => ({ x: t.center ? t.x - t.maxW / 2 : t.x, y: t.y, w: t.maxW, h: t.h });
const apart = (a: Box, b: Box) => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;

const inputs: CardLayoutInput[] = [];
for (const songs of [0, 1, 2, 5]) for (const artists of [0, 2, 5]) for (const stats of [1, 2]) for (const hero of [true, false]) for (const brand of [true, false]) inputs.push({ songs, artists, hero, orbit: hero ? 2 : 0, stats, badge: hero, brand });

test("어떤 내용이든 모든 칸과 글자가 카드 안에 들어간다", () => {
  for (const input of inputs) {
    const l = cardLayout(input);
    const name = JSON.stringify(input);
    inside(tapeBox(l.title), `머리 띠 ${name}`);
    if (l.caption) inside(tapeBox(l.caption.pill), `라벨 띠 ${name}`);
    for (const line of [l.period, ...(l.caption ? [l.caption.name, l.caption.sub] : []), ...l.lists.flatMap((c) => [c.label, ...c.rows.flatMap((r) => [r.rank, r.name])]), ...l.stats.flatMap((s) => [s.label, s.value, s.sub]), ...(l.footer ? [l.footer.text] : [])]) inside(lineBox(line), `글자 ${name}`);
    if (l.hero) {
      inside(l.hero.box, `1위 이미지 ${name}`);
      inside(l.hero.plate.box, `받침판 ${name}`);
    }
    for (const one of l.orbit) inside(one.box, `주변 이미지 ${name}`);
    for (const c of l.lists) {
      inside(c.box, `목록 패널 ${name}`);
      for (const r of c.rows) assert.ok(r.art.y + r.art.h <= c.box.y + c.box.h && r.name.x + r.name.w <= c.box.x + c.box.w, `줄이 패널 안 ${name}`);
    }
    for (const s of l.stats) inside(s.box, `숫자 칸 ${name}`);
    if (l.footer) inside(l.footer.art, `서명 아바타 ${name}`);
  }
});

test("위에서부터 차례로 놓이고 구역 사이와 아래 끝에 간격이 남는다", () => {
  for (const input of inputs) {
    const l = cardLayout(input);
    const name = JSON.stringify(input);
    assert.ok(topOf(l.period) >= l.title.y + l.title.h, `기간이 머리 띠 아래 ${name}`);
    let floor = bottomOf(l.period);
    if (l.hero && l.caption) {
      assert.ok(l.hero.plate.box.y >= floor + 20, `받침판이 기간에서 띄워져 있다 ${name}`);
      assert.ok(l.caption.pill.y >= l.hero.plate.box.y + l.hero.plate.box.h, `이름이 받침판 아래 ${name}`);
      for (const one of l.orbit) assert.ok(one.box.y + one.box.h <= l.caption.pill.y, `주변 이미지가 이름 위 ${name}`);
      floor = bottomOf(l.caption.sub);
    }
    for (const c of l.lists) assert.ok(c.box.y >= floor + CLEAR, `목록이 위 구역에서 띄워져 있다 ${name}`);
    if (l.lists.length) floor = Math.max(...l.lists.map((c) => c.box.y + c.box.h));
    for (const s of l.stats) assert.ok(s.box.y >= floor + CLEAR, `숫자 칸이 목록에서 띄워져 있다 ${name}`);
    if (l.stats.length) floor = Math.max(...l.stats.map((s) => s.box.y + s.box.h));
    if (l.footer) assert.ok(l.footer.art.y >= floor + CLEAR, `서명이 숫자 칸에서 띄워져 있다 ${name}`);
    const last = l.footer ? l.footer.art.y + l.footer.art.h : floor;
    assert.ok(last <= CARD.height - CLEAR, `아래 끝에서 띄워져 있다 ${name}`);
  }
});

test("곡과 가수 목록은 나란한 패널 둘(다섯 줄까지), 숫자 칸도 나란한 둘이고 값 자리가 넓다", () => {
  const l = cardLayout({ songs: 9, artists: 9, hero: true, orbit: 2, stats: 2, badge: true, brand: true });
  assert.deepEqual(
    l.lists.map((c) => c.rows.length),
    [5, 5],
  );
  const [songs, artists] = l.lists;
  assert.equal(songs?.box.y, artists?.box.y);
  assert.ok(apart(songs!.box, artists!.box), "목록 패널이 겹치지 않는다");
  const [heard, genre] = l.stats;
  assert.equal(heard?.box.y, genre?.box.y);
  assert.ok(apart(heard!.box, genre!.box), "숫자 칸이 겹치지 않는다");
  // 값 자리에 긴 장르 이름(일렉트로니카, R&B/Soul)과 여섯 자리 숫자(분)가 크게 들어간다
  for (const s of l.stats) assert.ok(s.value.w >= 400, `값 폭 ${s.value.w}`);
  const one = cardLayout({ songs: 5, artists: 0, hero: true, orbit: 2, stats: 1, badge: false, brand: true });
  assert.ok((one.lists[0]?.box.w ?? 0) > (songs?.box.w ?? 0) && (one.stats[0]?.box.w ?? 0) > (heard?.box.w ?? 0), "하나면 넓게");
});

test("목록이 짧거나 없으면 1위 이미지가 커지고, 아래에 큰 빈 곳이 남지 않는다", () => {
  const full = cardLayout({ songs: 5, artists: 5, hero: true, orbit: 2, stats: 2, badge: true, brand: true });
  const few = cardLayout({ songs: 2, artists: 2, hero: true, orbit: 1, stats: 2, badge: false, brand: true });
  const none = cardLayout({ songs: 0, artists: 0, hero: true, orbit: 0, stats: 2, badge: true, brand: true });
  assert.ok((few.hero?.box.w ?? 0) > (full.hero?.box.w ?? 0), "짧은 목록");
  assert.ok((none.hero?.box.w ?? 0) >= (few.hero?.box.w ?? 0), "목록 없음");
  for (const l of [full, few, none]) {
    const last = l.footer!.art.y + l.footer!.art.h;
    assert.ok(CARD.height - last < 200, `서명에서 아래 끝까지 ${CARD.height - last}`);
  }
});

test("1위 이미지가 없으면 주변 이미지, 성향 배지, 이름 칸도 없고, 서명이 없으면 서명 자리도 없다", () => {
  const l = cardLayout({ songs: 0, artists: 3, hero: false, orbit: 2, stats: 2, badge: true, brand: false });
  assert.equal(l.hero, null);
  assert.deepEqual(l.orbit, []);
  assert.equal(l.badge, null);
  assert.equal(l.caption, null);
  assert.equal(l.footer, null);
});
