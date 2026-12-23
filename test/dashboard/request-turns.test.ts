// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/dashboard/request-turns.ts: 한꺼번에 온 요청을 온 순서대로, 이벤트 루프의 여러 차례에 나눠 넘긴다(그 사이에 타이머가 돈다)

import { test } from "node:test";
import assert from "node:assert/strict";
import type { Request, Response } from "express";
import { fake } from "../helpers/fake.ts";
import { requestTurns } from "../../src/dashboard/request-turns.ts";

/** 요청 count개를 한꺼번에 넣고, 요청마다 처리를 시작한 차례를 반환한다. busyMs: 요청 하나를 처리하는 시간 */
async function turnsOf(turnMs: number, count: number, busyMs = 0) {
  const gate = requestTurns(turnMs);
  const started: Array<{ index: number; turn: number }> = [];
  let turn = 0;
  let watching = true;
  const watch = () => {
    turn++;
    if (watching) setImmediate(watch);
  };
  setImmediate(watch);
  await new Promise<void>((resolve) => {
    for (let index = 0; index < count; index++) {
      gate(fake<Request>({}), fake<Response>({}), () => {
        started.push({ index, turn });
        const until = performance.now() + busyMs;
        while (performance.now() < until);
        if (started.length === count) resolve();
      });
    }
  });
  watching = false;
  assert.deepEqual(
    started.map((one) => one.index),
    Array.from({ length: count }, (_, i) => i),
    "온 순서대로",
  );
  return new Set(started.map((one) => one.turn)).size;
}

test("한 차례의 시간이 지나면 나머지 요청은 다음 차례로 미룬다", async () => {
  assert.equal(await turnsOf(0, 5), 5, "시간이 없어도 한 차례에 하나는 처리한다");
  assert.ok((await turnsOf(5, 20, 2)) >= 6, "2ms짜리 20개를 5ms씩 나눈다");
});

test("시간 안에 끝나는 요청은 한 차례에 모두 처리한다", async () => {
  assert.equal(await turnsOf(Infinity, 50), 1);
});

test("처리하는 동안 온 요청도 빠뜨리지 않는다", async () => {
  const gate = requestTurns(0);
  const order: string[] = [];
  const send = (name: string, then = () => {}) => gate(fake<Request>({}), fake<Response>({}), () => (order.push(name), then()));
  await new Promise<void>((resolve) => {
    send("a", () => send("c", () => send("d", resolve)));
    send("b");
  });
  assert.deepEqual(order, ["a", "b", "c", "d"]);
});
