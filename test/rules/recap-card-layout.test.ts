// src/rules/recap-card-layout.ts: 리캡 카드의 배치는 어떤 내용이든 모든 칸이 카드 안에 들어가고, 위에서부터 머리 띠, 기간, 1위 그림, 1위 곡 이름, 목록 블록, 숫자 차례로 겹치지 않으며, 짧은 내용에서도 아래가 비지 않는다

import { test } from "node:test";
import assert from "node:assert/strict";
import { BURST_INNER, CAP, CARD, DESCENT, cardLayout, type Box, type CardLayoutInput, type CardLine, type CardTape } from "../../src/rules/recap-card-layout.ts";

const inside = (b: Box, what: string) => assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= CARD.width && b.y + b.h <= CARD.height, `${what} ${JSON.stringify(b)}`);
// 글자 한 줄의 위 끝(기준선에서 글자 크기만큼)과 아래 끝(기준선 아래로 글자 크기의 1/4)
const topOf = (l: CardLine) => l.y - l.size;
const bottomOf = (l: CardLine) => l.y + l.size * 0.25;
// 구역 사이에 남겨 둘 최소 간격(px)
const CLEAR = 30;
const lineBox = (l: CardLine): Box => ({ x: l.center ? l.x - l.w / 2 : l.end ? l.x - l.w : l.x, y: topOf(l), w: l.w, h: l.size * 1.25 });
const tapeBox = (t: CardTape): Box => ({ x: t.right ? t.x - t.maxW : t.center ? t.x - t.maxW / 2 : t.x, y: t.y, w: t.maxW, h: t.h });

const inputs: CardLayoutInput[] = [];
for (const songs of [0, 1, 2, 5]) for (const artists of [0, 2, 5]) for (const stats of [1, 2, 3]) for (const hero of [true, false]) for (const brand of [true, false]) inputs.push({ songs, artists, hero, orbit: hero ? 2 : 0, stats, badge: hero, brand });

test("어떤 내용이든 모든 칸과 글자가 카드 안에 들어간다", () => {
  for (const input of inputs) {
    const l = cardLayout(input);
    const name = JSON.stringify(input);
    for (const t of [l.title, ...(l.brand ? [l.brand] : []), ...(l.caption ? [l.caption.pill] : [])]) inside(tapeBox(t), `띠 ${name}`);
    for (const line of [...(l.caption ? [l.caption.name, l.caption.sub] : []), ...l.lists.flatMap((c) => [c.label, ...c.rows.flatMap((r) => [r.rank, r.name])]), ...l.stats.flatMap((s) => [s.label, s.value])]) inside(lineBox(line), `글자 ${name}`);
    if (l.hero) {
      inside(l.hero.box, `1위 그림 ${name}`);
      inside(l.hero.plate.box, `받침판 ${name}`);
    }
    for (const one of l.orbit) inside(one.box, `주변 그림 ${name}`);
    if (l.panel) inside(l.panel.box, `블록 ${name}`);
    for (const s of l.stats) inside(s.box, `숫자 ${name}`);
    for (const c of l.lists) for (const r of c.rows) inside(r.art, `줄 그림 ${name}`);
  }
});

test("위에서부터 차례로 놓이고 구역 사이와 아래 끝에 간격이 남는다", () => {
  for (const input of inputs) {
    const l = cardLayout(input);
    const name = JSON.stringify(input);
    const periodTop = l.period.y - l.period.size * CAP;
    assert.ok(periodTop > l.title.y + l.title.h, `기간이 머리 띠 아래 ${name}`);
    let floor = l.period.y;
    if (l.hero && l.caption) {
      assert.ok(l.hero.plate.box.y >= l.period.y + CLEAR, `받침판이 기간 글자에서 띄워져 있다 ${name}`);
      assert.ok(l.caption.pill.y >= l.hero.plate.box.y + l.hero.plate.box.h, `이름이 받침판 아래 ${name}`);
      for (const one of l.orbit) assert.ok(one.box.y + one.box.h <= l.caption.pill.y, `주변 그림가 이름 위 ${name}`);
      floor = bottomOf(l.caption.sub);
    }
    if (l.panel) {
      assert.ok(l.panel.box.y >= floor + CLEAR, `블록이 위 구역에서 띄워져 있다 ${name}`);
      for (const c of l.lists) for (const r of c.rows) assert.ok(r.art.y + r.art.h <= l.panel.box.y + l.panel.box.h, `줄이 블록 안 ${name}`);
      floor = l.panel.box.y + l.panel.box.h;
    }
    for (const s of l.stats) assert.ok(s.box.y >= floor + CLEAR, `숫자가 블록에서 띄워져 있다 ${name}`);
    for (const s of l.stats) assert.ok(s.box.y + s.box.h <= CARD.height - CLEAR, `숫자가 카드 아래 끝에서 띄워져 있다 ${name}`);
  }
});

test("목록은 다섯 줄까지, 두 열이면 나란히, 숫자는 첫 번째가 해 모양", () => {
  const l = cardLayout({ songs: 9, artists: 9, hero: true, orbit: 2, stats: 3, badge: true, brand: true });
  assert.deepEqual(
    l.lists.map((c) => c.rows.length),
    [5, 5],
  );
  assert.equal(l.lists[0]?.label.y, l.lists[1]?.label.y);
  assert.ok((l.lists[0]?.label.x ?? 0) < (l.lists[1]?.label.x ?? 0));
  assert.deepEqual(
    l.stats.map((s) => s.burst),
    [true, false, false],
  );
  const apart = (a: Box, b: Box) => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
  for (let i = 0; i < l.stats.length; i++) for (let j = i + 1; j < l.stats.length; j++) assert.ok(apart(l.stats[i]!.box, l.stats[j]!.box), "숫자 칸이 겹치지 않는다");
  // 해 모양 옆 칸은 넓어 긴 장르 이름(일렉트로니카, R&B/Soul)이 크게 들어간다
  for (const s of l.stats.slice(1)) assert.ok(s.value.w >= 380, `값 폭 ${s.value.w}`);
});

test("목록이 짧거나 없으면 1위 그림이 커지고, 아래에 큰 빈 곳이 남지 않는다", () => {
  const full = cardLayout({ songs: 5, artists: 5, hero: true, orbit: 2, stats: 3, badge: true, brand: true });
  const few = cardLayout({ songs: 2, artists: 2, hero: true, orbit: 1, stats: 3, badge: false, brand: true });
  const none = cardLayout({ songs: 0, artists: 0, hero: true, orbit: 0, stats: 3, badge: true, brand: true });
  assert.ok((few.hero?.box.w ?? 0) > (full.hero?.box.w ?? 0), "짧은 목록");
  assert.ok((none.hero?.box.w ?? 0) >= (few.hero?.box.w ?? 0), "목록 없음");
  for (const l of [full, few, none]) {
    const last = Math.max(...l.stats.map((s) => s.box.y + s.box.h));
    assert.ok(CARD.height - last < 360, `숫자에서 아래 끝까지 ${CARD.height - last}`);
  }
});

test("1위 그림이 없으면 주변 그림, 성향 배지, 이름 칸도 없고, 서명이 없으면 머리 띠가 넓다", () => {
  const l = cardLayout({ songs: 0, artists: 3, hero: false, orbit: 2, stats: 2, badge: true, brand: false });
  assert.equal(l.hero, null);
  assert.deepEqual(l.orbit, []);
  assert.equal(l.badge, null);
  assert.equal(l.caption, null);
  assert.equal(l.brand, null);
  assert.ok(l.title.maxW > cardLayout({ songs: 0, artists: 3, hero: false, orbit: 0, stats: 2, badge: false, brand: true }).title.maxW);
});

test("해 모양 안의 세 줄은 줄마다 네 모서리가 안쪽 원 안에 든다(둥근 모양의 위아래 좁은 곳에 걸치지 않는다)", () => {
  for (const input of inputs.filter((one) => one.stats > 0)) {
    const burst = cardLayout(input).stats.find((s) => s.burst)!;
    const cx = burst.box.x + burst.box.w / 2;
    const cy = burst.box.y + burst.box.h / 2;
    const r = (burst.box.w / 2) * BURST_INNER;
    for (const l of [burst.label, burst.value, burst.unit]) {
      for (const [x, y] of [
        [l.x - l.w / 2, l.y - l.size * CAP],
        [l.x + l.w / 2, l.y - l.size * CAP],
        [l.x - l.w / 2, l.y + l.size * DESCENT],
        [l.x + l.w / 2, l.y + l.size * DESCENT],
      ] as const)
        assert.ok(Math.hypot(x - cx, y - cy) <= r, `${JSON.stringify(l)}`);
    }
    // 줄 폭에 들어갈 글: 라벨 들은 시간(한글 넉 자와 띄어쓰기), 값 세 자리 숫자, 단위 시간(두 자)
    assert.ok(burst.label.w >= burst.label.size * 4.3, `라벨 폭 ${burst.label.w}`);
    assert.ok(burst.value.w >= burst.value.size * 1.8, `값 폭 ${burst.value.w}`);
    assert.ok(burst.unit.w >= burst.unit.size * 2, `단위 폭 ${burst.unit.w}`);
  }
});
