// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 서버 배치를 끌 때 놓을 자리 판정(DOM 없이). 사이드바와 서버 목록이 같이 쓰고, 그리기(비키기, 표시선)는 화면마다 다르다.
// 손가락(포인터)에 가장 가까운 칸을 고르고 그 칸의 축으로 위치를 잰다. 앞, 뒤 4분의 1은 끼워 넣기, 가운데 절반은 겹치기(서버를 서버에 겹치면 새 폴더, 폴더에 겹치면 넣기).
// 폴더는 겹치지 못한다. 열린 폴더 안의 서버에는 겹치지 않고 반씩 그 폴더 안 앞, 뒤(폴더 안 폴더는 없다).
// 열린 폴더의 머리는 앞 4분의 1이 폴더 앞, 나머지가 폴더 안 맨 앞이다(머리 가운데에 겹치려 해도 끝이 아니라 맨 앞에 든다)

import type { DropIntent } from "../../../src/rules/guild-layout.ts";

type DropKind = "guild" | "folder";
type Side = "before" | "after";

/**
 * 화면의 칸 하나. key: 서버 ID 또는 폴더 ID, parent: 열린 폴더 안이면 그 폴더 ID, open: 열린 폴더의 머리,
 * axis: 앞, 뒤를 재는 방향(세로 줄은 y, 격자의 카드는 x). 좌표는 화면 좌표(px)
 */
type DropBox = { key: string; kind: DropKind; parent: string | null; open: boolean; axis: "x" | "y"; left: number; top: number; width: number; height: number };

/** 판정 결과. box: 표시선을 그릴 칸(열린 폴더 전체의 앞, 뒤면 그 폴더 칸을 합친 상자), side: 그 칸의 앞, 뒤(겹치기면 null) */
type DropHit = { intent: DropIntent; box: DropBox; side: Side | null };

const gapTo = (box: DropBox, x: number, y: number) => Math.hypot(Math.max(box.left - x, 0, x - box.left - box.width), Math.max(box.top - y, 0, y - box.top - box.height));

// 칸 안에서의 위치(0 ~ 1, 축 방향)
const relOf = (box: DropBox, x: number, y: number) => Math.min(1, Math.max(0, box.axis === "y" ? (y - box.top) / box.height : (x - box.left) / box.width));

// 열린 폴더의 머리와 안의 서버를 합친 상자
function regionOf(boxes: DropBox[], folder: string): DropBox | null {
  const inside = boxes.filter((one) => one.key === folder || one.parent === folder);
  if (!inside.length) return null;
  const left = Math.min(...inside.map((one) => one.left));
  const top = Math.min(...inside.map((one) => one.top));
  const right = Math.max(...inside.map((one) => one.left + one.width));
  const bottom = Math.max(...inside.map((one) => one.top + one.height));
  return { key: folder, kind: "folder", parent: null, open: true, axis: "y", left, top, width: right - left, height: bottom - top };
}

const insert = (box: DropBox, key: string, side: Side, into: string | null): DropHit => ({ intent: { insert: { key, side, into } }, box, side });

// 폴더를 끈다(폴더는 폴더에 넣지 않는다). 열린 폴더 안에 놓으면 그 폴더 칸의 위, 아래 절반에 따라 폴더 앞, 뒤에 둔다
function folderHit(boxes: DropBox[], target: DropBox, y: number, rel: number): DropHit {
  if (target.parent) {
    const region = regionOf(boxes, target.parent) ?? target;
    const side = y < region.top + region.height / 2 ? "before" : "after";
    return insert(region, target.parent, side, null);
  }
  const side = rel < 0.5 ? "before" : "after";
  const region = target.open && side === "after" ? regionOf(boxes, target.key) : null;
  return insert(region ?? target, target.key, side, null);
}

// 서버를 끈다. 끝 4분의 1은 끼워 넣기, 가운데는 겹치기(닫힌 폴더면 그 안으로)
function guildHit(boxes: DropBox[], dragged: string, target: DropBox, rel: number): DropHit {
  const combine: DropHit = { intent: { combine: target.key }, box: target, side: null };
  const edge: Side | null = rel < 0.25 ? "before" : rel > 0.75 ? "after" : null;
  if (target.kind === "folder") {
    if (!target.open) return edge ? insert(target, target.key, edge, null) : combine;
    if (edge === "before") return insert(target, target.key, "before", null);
    const first = boxes.find((one) => one.parent === target.key && one.key !== dragged);
    return first ? insert(first, first.key, "before", target.key) : combine;
  }
  if (target.parent) return insert(target, target.key, rel < 0.5 ? "before" : "after", target.parent);
  return edge ? insert(target, target.key, edge, null) : combine;
}

/**
 * 놓을 자리. 끄는 항목 자신(과 그 안의 서버) 위면 "self"(사이드바는 앞 판정을 그대로 두고, 격자는 제자리), 칸이 없으면 null.
 * boxes 는 화면 차례대로(열린 폴더 안의 첫 서버를 찾는 데 쓴다)
 */
function dropHit(boxes: DropBox[], dragged: { key: string; kind: DropKind }, x: number, y: number): DropHit | "self" | null {
  let best: DropBox | null = null;
  let bestGap = Infinity;
  for (const one of boxes) {
    const gap = gapTo(one, x, y);
    if (gap < bestGap) [best, bestGap] = [one, gap];
  }
  if (!best) return null;
  if (best.key === dragged.key || best.parent === dragged.key) return "self";
  const rel = relOf(best, x, y);
  return dragged.kind === "folder" ? folderHit(boxes, best, y, rel) : guildHit(boxes, dragged.key, best, rel);
}

export { dropHit };
export type { DropBox, DropHit, DropKind };
