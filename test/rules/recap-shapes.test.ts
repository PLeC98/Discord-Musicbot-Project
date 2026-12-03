// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/rules/recap-shapes.ts: 모양의 반지름, 모양 사이 보간, 경로, M3 Expressive 스프링의 넘침과 멎는 시간

import { test } from "node:test";
import assert from "node:assert/strict";
import { mixRadii, pathOf, radiiOf, springAt, springSettleMs, type ShapeName } from "../../src/rules/recap-shapes.ts";

const SHAPES: ShapeName[] = ["circle", "square", "cookie9", "cookie12", "clover4", "flower", "softBurst", "sunny", "puffy"];

test("모든 모양은 같은 점 수이고 반지름은 0 보다 크고 1 이하다(서로 바꿀 수 있고 틀 밖으로 나가지 않는다)", () => {
  const counts = new Set(SHAPES.map((s) => radiiOf(s).length));
  assert.equal(counts.size, 1);
  for (const s of SHAPES) {
    const r = radiiOf(s);
    assert.ok(Math.min(...r) > 0.5, `${s}가 너무 오목하다`);
    assert.ok(Math.max(...r) <= 1 + 1e-9, `${s}가 틀을 넘는다`);
  }
});

test("보간은 0 이면 처음 모양, 1 이면 끝 모양, 그 사이는 반지름 사이", () => {
  const a = radiiOf("circle");
  const b = radiiOf("clover4");
  assert.deepEqual(mixRadii(a, b, 0), a);
  assert.deepEqual(mixRadii(a, b, 1), b);
  const half = mixRadii(a, b, 0.5);
  half.forEach((r, i) => assert.ok(Math.abs(r - ((a[i] as number) + (b[i] as number)) / 2) < 1e-9));
});

test("경로는 닫힌 곡선이고 크기 안에 든다", () => {
  const d = pathOf(radiiOf("flower"), 200);
  assert.match(d, /^M[\d.]+,[\d.]+C/);
  assert.ok(d.endsWith("Z"));
  const nums = d.match(/-?[\d.]+/g)?.map(Number) ?? [];
  assert.ok(
    nums.every((v) => v >= -1 && v <= 201),
    "경로 점이 틀 밖으로 크게 나간다",
  );
});

test("스프링: Expressive 공간 기본(0.8, 380)은 2% 안쪽으로 넘치고, 빠름(0.6, 800)은 약 9% 넘치고, 효과(감쇠비 1)는 넘치지 않는다", () => {
  const peakOf = (ratio: number, k: number) => Math.max(...Array.from({ length: 300 }, (_, i) => springAt(i * 5, ratio, k)));
  assert.ok(peakOf(0.8, 380) > 1.005 && peakOf(0.8, 380) < 1.02);
  assert.ok(peakOf(0.6, 800) > 1.08 && peakOf(0.6, 800) < 1.11);
  assert.ok(peakOf(1, 1600) <= 1);
  assert.equal(springAt(0, 0.8, 380), 0);
  assert.ok(springSettleMs(0.8, 380) < 600, "공간 기본이 0.6초 안에 멎는다");
});
