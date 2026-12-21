// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/rules/guild-layout.ts: 서버 배치의 모양 검사, 고르기, 펼치기, 들이기, ID 로 가리키는 조작. 조작을 아무렇게나 되풀이해도 서버는 한 번씩, 빈 폴더와 폴더 안 폴더가 없다

import { test } from "node:test";
import assert from "node:assert/strict";
import { applyDrop, arrange, checkLayout, cleanName, combine, dissolve, editFolder, isFolder, LAYOUT_LIMITS, moveTo, newFolderId, normalize, settle, step, stepsOf, takeOut, wrap, addToFolder, type LayoutItem } from "../../src/rules/guild-layout.ts";

// 스노우플레이크 모양의 서버 ID(뒤 숫자가 클수록 ID 가 크다)
const g = (n: number) => `1000000000000000${String(n).padStart(3, "0")}`;
const F = (id: string, guilds: string[], name = "") => ({ folder: id.padEnd(12, "x"), name, color: null, guilds });
const fid = (id: string) => id.padEnd(12, "x");

test("모양 검사: 맞는 배치는 모르는 칸을 버린 새 값, 틀린 칸이 하나라도 있으면 null", () => {
  const ok = checkLayout({ rev: 3, items: [g(1), { ...F("a", [g(2)]), extra: 1 }], junk: true });
  assert.deepEqual(ok, { rev: 3, items: [g(1), F("a", [g(2)])] });
  for (const bad of [
    null,
    { rev: -1, items: [] },
    { rev: 1.5, items: [] },
    { rev: Number.MAX_SAFE_INTEGER + 1, items: [] },
    { rev: 0, items: "x" },
    { rev: 0, items: ["123"] },
    { rev: 0, items: [{ folder: "short", name: "", color: null, guilds: [] }] },
    { rev: 0, items: [F("a", []), F("a", [])] },
    { rev: 0, items: [{ ...F("a", []), color: "magenta" }] },
    { rev: 0, items: [{ ...F("a", []), name: "가".repeat(LAYOUT_LIMITS.name + 1) }] },
    { rev: 0, items: [{ ...F("a", []), guilds: [g(1), 5] }] },
    { rev: 0, items: [[g(1)]] },
  ])
    assert.equal(checkLayout(bad), null, JSON.stringify(bad));
  // 코드 포인트로 센다(이모지 하나는 한 글자)
  assert.ok(checkLayout({ rev: 0, items: [{ ...F("a", []), name: "😀".repeat(LAYOUT_LIMITS.name) }] }));
});

test("모양 검사의 상한은 고르기 전에 폴더 안팎을 합쳐 센다", () => {
  const many = Array.from({ length: LAYOUT_LIMITS.guilds + 1 }, () => g(1));
  assert.equal(checkLayout({ rev: 0, items: many }), null);
  assert.equal(checkLayout({ rev: 0, items: [F("a", many)] }), null);
  assert.equal(checkLayout({ rev: 0, items: [...many.slice(0, 200), F("a", many.slice(0, 101))] }), null);
  assert.ok(checkLayout({ rev: 0, items: many.slice(1) }));
  const folders = Array.from({ length: LAYOUT_LIMITS.folders + 1 }, (_, i) => ({ folder: `f${String(i).padStart(11, "0")}`, name: "", color: null, guilds: [g(i)] }));
  assert.equal(checkLayout({ rev: 0, items: folders }), null);
  assert.ok(checkLayout({ rev: 0, items: folders.slice(1) }));
});

test("고르기: 같은 서버는 처음 것만, 빈 폴더는 지우고, 하나짜리 폴더와 이름은 남긴다", () => {
  assert.deepEqual(normalize([g(1), F("a", [g(1), g(2)], " 이름 "), F("b", [g(2)]), g(2), F("c", [g(3)])]), [g(1), F("a", [g(2)], "이름"), F("c", [g(3)])]);
});

test("폴더 이름은 제어 문자와 양방향 제어 문자를 빼고 상한까지", () => {
  assert.equal(cleanName("  a\u0000b\u202ec\u2066d\n  "), "abcd");
  assert.equal(cleanName("가".repeat(40)), "가".repeat(LAYOUT_LIMITS.name));
});

test("펼치기: 배치에 없는 서버는 맨 위에 ID 순, 목록에 없는 ID 와 빈 폴더는 건너뛴다", () => {
  const rows = [g(5), g(3), g(1), g(9)].map((id) => ({ id }));
  const got = arrange(rows, [g(1), F("a", [g(7), g(3)]), g(8), F("b", [g(6)])]).map((one) => (one.kind === "guild" ? one.row.id : `${one.folder.folder}:${one.rows.map((r) => r.id)}`));
  assert.deepEqual(got, [g(5), g(9), g(1), `${fid("a")}:${g(3)}`]);
  // 배치가 없으면 ID 순
  assert.deepEqual(
    arrange(rows, null).map((one) => (one.kind === "guild" ? one.row.id : "")),
    [g(1), g(3), g(5), g(9)],
  );
});

test("들이기: 보이는 서버만 위에 넣고 건너뛴 ID 는 제자리. 펼친 차례와 같다", () => {
  const items = [g(1), F("a", [g(7)]), g(8)];
  assert.deepEqual(settle(items, [g(4), g(1), g(2)]), [g(2), g(4), g(1), F("a", [g(7)]), g(8)]);
});

test("옮기기는 ID 로 가리키고, 건너뛴 ID 는 자리를 지킨다", () => {
  const items = [g(1), g(2), g(3), g(4)];
  // g(2) 가 화면에 없어도(봇이 나감) g(4) 를 g(1) 뒤로 옮기면 g(2) 는 그대로 g(1) 과 g(3) 사이 쪽에 남는다
  assert.deepEqual(moveTo(items, g(4), g(1), "after"), [g(1), g(4), g(2), g(3)]);
  assert.deepEqual(moveTo(items, g(1), g(4), "after"), [g(2), g(3), g(4), g(1)]);
  assert.equal(moveTo(items, g(1), g(9), "after"), items, "대상이 없으면 그대로");
  assert.equal(moveTo(items, g(9), g(1), "after"), items, "옮길 것이 없으면 그대로");
});

test("폴더 안 끼워 넣기, 폴더는 폴더에 들어가지 않는다", () => {
  const items = [g(1), F("a", [g(2), g(3)]), F("b", [g(4)])];
  assert.deepEqual(moveTo(items, g(1), g(3), "before", fid("a")), [F("a", [g(2), g(1), g(3)]), F("b", [g(4)])]);
  assert.deepEqual(moveTo(items, g(1), "nope", "after", fid("a")), [F("a", [g(2), g(3), g(1)]), F("b", [g(4)])], "대상이 폴더에 없으면 끝");
  assert.equal(moveTo(items, fid("b"), g(2), "before", fid("a")), items);
  // 폴더의 마지막 서버를 빼면 폴더가 사라진다
  assert.deepEqual(moveTo(items, g(4), g(1), "before"), [g(4), g(1), F("a", [g(2), g(3)])]);
});

test("겹치기: 서버끼리는 대상 자리에 새 폴더, 폴더면 끝에 넣기, 폴더 안 서버나 폴더 상한이면 그대로", () => {
  const items = [g(1), g(2), F("a", [g(3)])];
  assert.deepEqual(applyDrop(items, g(1), { combine: g(2) }, fid("n")), [F("n", [g(2), g(1)]), F("a", [g(3)])]);
  assert.deepEqual(applyDrop(items, g(1), { combine: fid("a") }, fid("n")), [g(2), F("a", [g(3), g(1)])]);
  assert.equal(combine(items, g(1), g(3), fid("n")), items);
  assert.equal(combine(items, fid("a"), g(1), fid("n")), items);
  const full = Array.from({ length: LAYOUT_LIMITS.folders }, (_, i) => ({ folder: `f${String(i).padStart(11, "0")}`, name: "", color: null, guilds: [g(i + 100)] }));
  assert.equal(combine([g(1), g(2), ...full], g(1), g(2), fid("n")).length, LAYOUT_LIMITS.folders + 2);
  assert.equal(wrap([g(1), ...full], g(1), fid("n"))[0], g(1));
});

test("메뉴 조작: 한 칸, 끝까지(폴더 안은 그 안에서), 감싸기, 넣기, 빼기, 풀기, 이름과 색", () => {
  const items = [g(1), F("a", [g(2), g(3)]), g(4)];
  assert.deepEqual(step(items, g(4), "top"), [g(4), g(1), F("a", [g(2), g(3)])]);
  assert.deepEqual(step(items, fid("a"), "up"), [F("a", [g(2), g(3)]), g(1), g(4)]);
  assert.deepEqual(step(items, g(2), "down"), [g(1), F("a", [g(3), g(2)]), g(4)]);
  assert.deepEqual(stepsOf(items, g(2)), { up: false, down: true });
  assert.deepEqual(stepsOf(items, g(4)), { up: true, down: false });
  assert.deepEqual(wrap(items, g(4), fid("n")), [g(1), F("a", [g(2), g(3)]), F("n", [g(4)])]);
  assert.deepEqual(addToFolder(items, g(4), fid("a")), [g(1), F("a", [g(2), g(3), g(4)])]);
  assert.deepEqual(takeOut(items, g(2)), [g(1), F("a", [g(3)]), g(2), g(4)]);
  assert.deepEqual(dissolve(items, fid("a")), [g(1), g(2), g(3), g(4)]);
  assert.deepEqual(editFolder(items, fid("a"), { name: " 친구\u202e ", color: "blue" })[1], { folder: fid("a"), name: "친구", color: "blue", guilds: [g(2), g(3)] });
});

test("새 폴더 ID 는 영숫자 12자이고 받은 무작위 바이트로 만든다", () => {
  assert.match(newFolderId(), /^[A-Za-z0-9]{12}$/);
  // 248 이상은 버린다
  let calls = 0;
  const id = newFolderId((n) => new Uint8Array(n).fill(calls++ === 0 ? 250 : 0));
  assert.equal(id, "AAAAAAAAAAAA");
});

test("조작을 아무렇게나 수천 번 되풀이해도 서버는 한 번씩, 빈 폴더와 폴더 안 폴더가 없고, 사라지는 서버가 없다", () => {
  let seed = 7;
  const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed % n);
  const all = Array.from({ length: 30 }, (_, i) => g(i));
  let items: LayoutItem[] = [];
  let made = 0;
  for (let i = 0; i < 5000; i++) {
    items = settle(items, all);
    const keys = items.flatMap((one) => (isFolder(one) ? [one.folder, ...one.guilds] : [one]));
    const key = keys[rnd(keys.length)]!;
    const target = keys[rnd(keys.length)]!;
    const folders = items.filter(isFolder).map((one) => one.folder);
    const id = `n${String(made++).padStart(11, "0")}`;
    const pick = rnd(9);
    if (pick === 0) items = moveTo(items, key, target, rnd(2) ? "before" : "after", folders.length && rnd(2) ? folders[rnd(folders.length)]! : null);
    else if (pick === 1) items = applyDrop(items, key, { combine: target }, id);
    else if (pick === 2) items = step(items, key, (["top", "up", "down", "bottom"] as const)[rnd(4)]!);
    else if (pick === 3) items = wrap(items, key, id);
    else if (pick === 4 && folders.length) items = addToFolder(items, key, folders[rnd(folders.length)]!);
    else if (pick === 5) items = takeOut(items, key);
    else if (pick === 6 && folders.length) items = dissolve(items, folders[rnd(folders.length)]!);
    else if (pick === 7) items = applyDrop(items, key, { insert: { key: target, side: "after", into: null } }, id);
    const ids = items.flatMap((one) => (isFolder(one) ? one.guilds : [one]));
    assert.equal(ids.length, new Set(ids).size, "서버는 한 번씩");
    assert.deepEqual([...ids].sort(), [...all].sort(), "사라지거나 생긴 서버 없음");
    for (const one of items) if (isFolder(one)) assert.ok(one.guilds.length > 0 && one.guilds.every((id) => typeof id === "string"), "빈 폴더, 폴더 안 폴더 없음");
    assert.ok(checkLayout({ rev: 0, items }), "늘 저장할 수 있는 모양");
  }
});
