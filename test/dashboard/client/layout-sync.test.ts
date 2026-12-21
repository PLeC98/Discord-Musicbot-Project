// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// dashboard/src/utils/layout-sync.ts: 서버 배치의 저장 줄. 저장은 하나씩, 저장되면 남은 조작을 새 확정 위에 다시 적용하고(정리된 서버를 되살리지 않는다),
// 409 와 실패는 조작을 버리며, 늦게 온 앞 응답과 저장 중 받은 배치는 쓰지 않고 줄이 빈 뒤 다시 읽는다

import { test } from "node:test";
import assert from "node:assert/strict";
import { asking, conflicted, createSync, enqueue, failed, nextSave, received, saved, takeRefresh, viewOf } from "../../../dashboard/src/utils/layout-sync.ts";
import { moveTo, settle, type LayoutItem } from "../../../src/rules/guild-layout.ts";

const g = (n: number) => `1000000000000000${String(n).padStart(3, "0")}`;
// 보이는 서버 rows 를 들인 뒤 key 를 맨 앞으로(화면의 조작과 같은 모양)
const toTop = (key: string, rows: string[]) => (items: LayoutItem[]) => {
  const all = settle(items, rows);
  return moveTo(all, key, all[0] as string, "before");
};

test("정한 적 없으면 보일 배치가 없고, 조작을 줄에 세우면 바로 보인다", () => {
  const sync = createSync();
  assert.equal(viewOf(sync), null);
  enqueue(sync, toTop(g(3), [g(1), g(2), g(3)]));
  assert.deepEqual(viewOf(sync), [g(3), g(1), g(2)]);
});

test("저장은 하나씩. 보내는 동안의 조작은 다음 저장으로, 저장되면 새 확정 위에 다시 적용한다", () => {
  const sync = createSync();
  const rows = [g(1), g(2), g(3)];
  enqueue(sync, toTop(g(3), rows));
  const first = nextSave(sync);
  assert.deepEqual(first, { rev: 0, items: [g(3), g(1), g(2)] });
  enqueue(sync, toTop(g(2), rows));
  assert.equal(nextSave(sync), null, "보내는 중");
  assert.deepEqual(viewOf(sync), [g(2), g(3), g(1)]);
  // 남은 조작은 서버가 준 배치 위에서 다시 돈다. 조작이 들이는 것은 조작을 만들 때 보이던 서버(rows)뿐이다
  saved(sync, { rev: 1, items: [g(3), g(2)] });
  const second = nextSave(sync);
  assert.deepEqual(second, { rev: 1, items: [g(2), g(1), g(3)] });
  saved(sync, { rev: 2, items: second!.items });
  assert.equal(nextSave(sync), null);
});

test("저장한 것과 서버가 정리한 것이 다르면 남은 조작은 정리된 배치 위에서", () => {
  const sync = createSync();
  enqueue(sync, (items) => [...items, g(9)]);
  nextSave(sync);
  enqueue(sync, (items) => items.filter((id) => id !== g(5)));
  saved(sync, { rev: 1, items: [g(9)] });
  assert.deepEqual(viewOf(sync), [g(9)]);
});

test("409 면 서버 배치를 받고 줄 선 조작을 모두 버린다", () => {
  const sync = createSync();
  sync.confirmed = { rev: 3, items: [g(1), g(2)] };
  enqueue(sync, (items) => [...items].reverse());
  nextSave(sync);
  enqueue(sync, (items) => items.slice(1));
  conflicted(sync, { rev: 5, items: [g(2)] });
  assert.deepEqual(viewOf(sync), [g(2)]);
  assert.equal(nextSave(sync), null);
});

test("실패하면 확정으로 되돌리고, 줄이 비면 한 번 다시 읽는다. 응답을 잃은 저장 뒤의 저장은 409 로 맞춰진다", () => {
  const sync = createSync();
  sync.confirmed = { rev: 1, items: [g(1), g(2)] };
  enqueue(sync, (items) => [...items].reverse());
  nextSave(sync);
  // 서버에는 rev 2 로 저장됐지만 응답이 끊겼다
  failed(sync);
  assert.deepEqual(viewOf(sync), [g(1), g(2)]);
  assert.equal(takeRefresh(sync), true);
  assert.equal(takeRefresh(sync), false, "한 번만");
  // 다시 읽기 전에 또 옮기면 낡은 rev 1 로 보낸다. 서버가 409 와 rev 2 를 주면 맞춰진다
  enqueue(sync, (items) => items.slice(1));
  assert.equal(nextSave(sync)?.rev, 1);
  conflicted(sync, { rev: 2, items: [g(2), g(1)] });
  assert.deepEqual(viewOf(sync), [g(2), g(1)]);
});

test("늦게 온 앞 읽기는 목록까지 버리고, 저장 중 받은 배치는 쓰지 않고 줄이 빈 뒤 다시 읽는다", () => {
  const sync = createSync();
  const a = asking(sync);
  const b = asking(sync);
  assert.equal(received(sync, b, { rev: 2, items: [g(2)] }), true);
  assert.equal(received(sync, a, { rev: 1, items: [g(1)] }), false, "뒤집혀 온 앞 응답");
  assert.deepEqual(viewOf(sync), [g(2)]);
  enqueue(sync, (items) => [...items, g(3)]);
  nextSave(sync);
  assert.equal(received(sync, asking(sync), { rev: 7, items: [g(7)] }), true, "목록은 받는다");
  assert.deepEqual(viewOf(sync), [g(2), g(3)], "배치는 저장이 끝날 때까지 미룬다");
  assert.equal(takeRefresh(sync), false, "아직 보내는 중");
  saved(sync, { rev: 3, items: [g(2), g(3)] });
  assert.equal(takeRefresh(sync), true);
});

test("사용자 데이터 초기화로 rev 가 낮아지거나 배치가 없어져도 받는다", () => {
  const sync = createSync();
  received(sync, asking(sync), { rev: 9, items: [g(1)] });
  received(sync, asking(sync), null);
  assert.equal(viewOf(sync), null);
  received(sync, asking(sync), { rev: 1, items: [g(2)] });
  assert.deepEqual(sync.confirmed, { rev: 1, items: [g(2)] });
  enqueue(sync, (items) => items);
  assert.equal(nextSave(sync)?.rev, 1);
});

test("끄는 동안 받은 배치는 미루고, 놓은 뒤 다시 읽는다", () => {
  const sync = createSync();
  received(sync, asking(sync), { rev: 1, items: [g(1)] });
  sync.held = true;
  received(sync, asking(sync), { rev: 2, items: [g(2)] });
  assert.deepEqual(viewOf(sync), [g(1)]);
  assert.equal(takeRefresh(sync), false);
  sync.held = false;
  assert.equal(takeRefresh(sync), true);
});
