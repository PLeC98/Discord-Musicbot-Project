// src/rules/recap-card-layout.ts: 리캡 카드의 배치는 어떤 내용이든 모든 칸이 카드 안에 들고, 위에서부터 머리, 1위 그림, 1위 곡 이름, 목록 패널, 숫자 칸, 서명 차례로 겹치지 않으며, 짧은 내용에서도 아래가 비지 않는다

import { test } from "node:test";
import assert from "node:assert/strict";
import { CARD, cardLayout, type Box, type CardLayoutInput, type CardLine } from "../../src/rules/recap-card-layout.ts";

const inside = (b: Box, what: string) => assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= CARD.width && b.y + b.h <= CARD.height, `${what} ${JSON.stringify(b)}`);
// 글자 한 줄의 위 끝(기준선에서 글자 크기만큼)과 아래 끝(기준선 아래로 글자 크기의 1/4)
const topOf = (l: CardLine) => l.y - l.size;
const bottomOf = (l: CardLine) => l.y + l.size * 0.25;

const inputs: CardLayoutInput[] = [];
for (const songs of [0, 1, 2, 5]) for (const artists of [0, 2, 5]) for (const stats of [1, 3]) for (const hero of [true, false]) inputs.push({ songs, artists, hero, orbit: hero ? 3 : 0, stats, badge: hero, brand: true });

test("어떤 내용이든 모든 칸과 글자가 카드 안에 있다(주변 그림은 좌우 여백 안)", () => {
  for (const input of inputs) {
    const l = cardLayout(input);
    const name = JSON.stringify(input);
    for (const line of [l.title, l.period, ...(l.caption ? [l.caption.label, l.caption.name, l.caption.sub] : []), ...l.lists.flatMap((c) => [c.label, ...c.rows.flatMap((r) => [r.rank, r.name])]), ...l.stats.flatMap((s) => [s.label, s.value])]) inside({ x: line.x, y: topOf(line), w: line.w, h: line.size * 1.25 }, `글자 ${name}`);
    if (l.hero) inside(l.hero.box, `1위 그림 ${name}`);
    for (const one of l.orbit) inside(one.box, `주변 그림 ${name}`);
    if (l.panel) inside(l.panel.box, `패널 ${name}`);
    for (const s of l.stats) inside(s.box, `숫자 칸 ${name}`);
    for (const c of l.lists) for (const r of c.rows) inside(r.art, `줄 그림 ${name}`);
  }
});

test("위에서부터 차례로 놓이고 겹치지 않는다", () => {
  for (const input of inputs) {
    const l = cardLayout(input);
    const name = JSON.stringify(input);
    let floor = bottomOf(l.period);
    if (l.hero && l.caption) {
      assert.ok(l.hero.box.y >= floor, `1위 그림이 기간 아래 ${name}`);
      assert.ok(topOf(l.caption.label) >= l.hero.box.y + l.hero.box.h, `이름이 그림 아래 ${name}`);
      floor = bottomOf(l.caption.sub);
    }
    if (l.panel) {
      assert.ok(l.panel.box.y >= floor, `패널이 위 구역 아래 ${name}`);
      for (const c of l.lists) for (const r of c.rows) assert.ok(r.art.y + r.art.h <= l.panel.box.y + l.panel.box.h, `줄이 패널 안 ${name}`);
      floor = l.panel.box.y + l.panel.box.h;
    }
    for (const s of l.stats) assert.ok(s.box.y >= floor, `숫자 칸이 패널 아래 ${name}`);
    const statsBottom = Math.max(floor, ...l.stats.map((s) => s.box.y + s.box.h));
    if (l.footer) assert.ok(topOf(l.footer.text) > statsBottom, `서명이 맨 아래 ${name}`);
  }
});

test("목록은 다섯 줄까지, 두 열이면 나란히, 숫자 칸은 첫 칸이 가장 넓다", () => {
  const l = cardLayout({ songs: 9, artists: 9, hero: true, orbit: 3, stats: 3, badge: true, brand: true });
  assert.deepEqual(
    l.lists.map((c) => c.rows.length),
    [5, 5],
  );
  assert.equal(l.lists[0]?.label.y, l.lists[1]?.label.y);
  assert.ok((l.lists[0]?.label.x ?? 0) < (l.lists[1]?.label.x ?? 0));
  const widths = l.stats.map((s) => s.box.w);
  assert.equal(Math.max(...widths), widths[0]);
});

test("목록이 짧거나 없으면 1위 그림이 커지고, 아래에 큰 빈 곳이 남지 않는다", () => {
  const full = cardLayout({ songs: 5, artists: 5, hero: true, orbit: 3, stats: 3, badge: true, brand: true });
  const few = cardLayout({ songs: 2, artists: 2, hero: true, orbit: 1, stats: 3, badge: false, brand: true });
  const none = cardLayout({ songs: 0, artists: 0, hero: true, orbit: 0, stats: 3, badge: true, brand: true });
  assert.ok((few.hero?.box.w ?? 0) > (full.hero?.box.w ?? 0), "짧은 목록");
  assert.ok((none.hero?.box.w ?? 0) >= (few.hero?.box.w ?? 0), "목록 없음");
  for (const l of [full, few, none]) {
    const last = Math.max(...l.stats.map((s) => s.box.y + s.box.h));
    assert.ok(topOf(l.footer!.text) - last < 360, `숫자 칸에서 서명까지 ${topOf(l.footer!.text) - last}`);
  }
});

test("1위 그림이 없으면 주변 그림, 성향 배지, 이름 칸도 없다", () => {
  const l = cardLayout({ songs: 0, artists: 3, hero: false, orbit: 3, stats: 2, badge: true, brand: false });
  assert.equal(l.hero, null);
  assert.deepEqual(l.orbit, []);
  assert.equal(l.badge, null);
  assert.equal(l.caption, null);
  assert.equal(l.footer, null);
});
