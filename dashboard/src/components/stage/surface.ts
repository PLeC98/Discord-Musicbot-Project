// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 리캡 이야기: 화면 테두리 면과 그 면에서 자라 나온 판을 한 경로로 그린다(Caelestia의 테두리와 서랍처럼 이음매가 오목하게 이어진다).
// 경로는 바깥 네모 + 안쪽 구멍이고 evenodd로 칠한다. 판은 구멍의 변에서 안으로 들어온 혹이다

export type Edge = "top" | "right" | "bottom" | "left";
/** 판 하나. from, to: 변을 따라 잰 자리(0 ~ 1, 변의 둥근 모서리를 뺀 길이에서), depth: 변에서 안으로 들어온 깊이(px) */
export type Bump = { edge: Edge; from: number; to: number; depth: number };
/** 테두리 두께(px, 변마다), 구멍 모서리, 판 모서리, 이음매 필렛 */
export type Frame = { w: number; h: number; band: Record<Edge, number>; radius: number; panelRadius: number; fillet: number };

const ORDER: Edge[] = ["top", "right", "bottom", "left"];
const f2 = (v: number) => v.toFixed(2);

/** 테두리와 판들을 칠할 경로(fill-rule evenodd) */
export function surfacePath(frame: Frame, bumps: Bump[]): string {
  const { w, h, band, radius: R } = frame;
  const x0 = band.left;
  const y0 = band.top;
  const x1 = w - band.right;
  const y1 = h - band.bottom;
  // 변마다 시작점, 진행 방향, 길이(모서리 원호를 뺀). 시계 방향으로 돈다
  const edges: Record<Edge, { start: [number, number]; u: [number, number]; len: number }> = {
    top: { start: [x0 + R, y0], u: [1, 0], len: x1 - x0 - 2 * R },
    right: { start: [x1, y0 + R], u: [0, 1], len: y1 - y0 - 2 * R },
    bottom: { start: [x1 - R, y1], u: [-1, 0], len: x1 - x0 - 2 * R },
    left: { start: [x0, y1 - R], u: [0, -1], len: y1 - y0 - 2 * R },
  };
  let d = `M0,0H${f2(w)}V${f2(h)}H0Z`;
  d += `M${f2(x0 + R)},${f2(y0)}`;
  for (const name of ORDER) {
    const e = edges[name];
    const [ux, uy] = e.u;
    // 구멍 안쪽을 향하는 법선
    const nx = -uy;
    const ny = ux;
    const at = (s: number, k = 0): string => `${f2(e.start[0] + ux * s + nx * k)},${f2(e.start[1] + uy * s + ny * k)}`;
    const mine = bumps.filter((b) => b.edge === name && b.depth > 0.5).sort((a, b) => a.from - b.from);
    for (const b of mine) {
      const { fillet, pr, s0, s1 } = spanOf(frame, b, e.len);
      const dep = b.depth;
      d += `L${at(s0 - fillet)}`;
      d += `A${f2(fillet)},${f2(fillet)} 0 0 1 ${at(s0, fillet)}`;
      d += `L${at(s0, dep - pr)}`;
      d += `A${f2(pr)},${f2(pr)} 0 0 0 ${at(s0 + pr, dep)}`;
      d += `L${at(s1 - pr, dep)}`;
      d += `A${f2(pr)},${f2(pr)} 0 0 0 ${at(s1, dep - pr)}`;
      d += `L${at(s1, fillet)}`;
      d += `A${f2(fillet)},${f2(fillet)} 0 0 1 ${at(s1 + fillet)}`;
    }
    d += `L${at(e.len)}`;
    // 다음 변으로 도는 구멍 모서리
    const next = edges[ORDER[(ORDER.indexOf(name) + 1) % 4] as Edge];
    d += `A${f2(R)},${f2(R)} 0 0 1 ${f2(next.start[0])},${f2(next.start[1])}`;
  }
  return d + "Z";
}

// 판이 변 위에 실제로 차지하는 구간(px). 판 양 끝의 필렛이 변 끝(구멍 모서리)을 넘지 않게 자르고, 판 모서리는 자른 폭의 반을 넘지 않는다.
// 그리는 경로와 글 상자가 같은 값을 써야 글이 판 가운데에 선다
function spanOf(frame: Frame, b: Bump, len: number): { fillet: number; pr: number; s0: number; s1: number } {
  const fillet = Math.min(frame.fillet, b.depth / 2);
  const s0 = Math.max(fillet, b.from * len);
  const s1 = Math.max(s0, Math.min(len - fillet, b.to * len));
  const pr = Math.min(frame.panelRadius, b.depth / 2, (s1 - s0) / 2);
  return { fillet, pr, s0, s1 };
}

/**
 * 변에서 자라 나온 판 하나를 따로 닫은 경로(fill-rule nonzero). 테두리 경로에 넣지 않고 같은 색으로 위에 겹쳐 그린다.
 * 판끼리 옆으로 자리를 바꾸며 지나가도 겹친 곳이 합쳐질 뿐 구멍이 나지 않는다(한 경로 evenodd로 그리면 겹친 곳이 빈다)
 */
export function loosePath(frame: Frame, b: Bump): string {
  const { w, h, band, radius: R } = frame;
  const x0 = band.left;
  const y0 = band.top;
  const x1 = w - band.right;
  const y1 = h - band.bottom;
  const starts: Record<Edge, { start: [number, number]; u: [number, number]; len: number }> = {
    top: { start: [x0 + R, y0], u: [1, 0], len: x1 - x0 - 2 * R },
    right: { start: [x1, y0 + R], u: [0, 1], len: y1 - y0 - 2 * R },
    bottom: { start: [x1 - R, y1], u: [-1, 0], len: x1 - x0 - 2 * R },
    left: { start: [x0, y1 - R], u: [0, -1], len: y1 - y0 - 2 * R },
  };
  const e = starts[b.edge];
  const [ux, uy] = e.u;
  const nx = -uy;
  const ny = ux;
  const at = (s: number, k = 0): string => `${f2(e.start[0] + ux * s + nx * k)},${f2(e.start[1] + uy * s + ny * k)}`;
  if (b.depth <= 0.5) return "";
  const { fillet, pr, s0, s1 } = spanOf(frame, b, e.len);
  const dep = b.depth;
  // 테두리와의 이음매에 실선이 비치지 않게 변 밖으로 1px 묻는다
  return `M${at(s0 - fillet, -1)}L${at(s0 - fillet)}A${f2(fillet)},${f2(fillet)} 0 0 1 ${at(s0, fillet)}L${at(s0, dep - pr)}A${f2(pr)},${f2(pr)} 0 0 0 ${at(s0 + pr, dep)}` + `L${at(s1 - pr, dep)}A${f2(pr)},${f2(pr)} 0 0 0 ${at(s1, dep - pr)}L${at(s1, fillet)}A${f2(fillet)},${f2(fillet)} 0 0 1 ${at(s1 + fillet)}L${at(s1 + fillet, -1)}Z`;
}

/** 판의 안쪽 상자(글을 놓을 자리). 필렛을 뺀 판의 몸통(그리는 경로와 같은 구간) */
export function bumpBox(frame: Frame, b: Bump): { x: number; y: number; w: number; h: number } {
  const { w, h, band, radius: R } = frame;
  const x0 = band.left;
  const y0 = band.top;
  const x1 = w - band.right;
  const y1 = h - band.bottom;
  const lenH = x1 - x0 - 2 * R;
  const lenV = y1 - y0 - 2 * R;
  const len = b.edge === "top" || b.edge === "bottom" ? lenH : lenV;
  const { s0, s1 } = spanOf(frame, b, len);
  switch (b.edge) {
    case "top":
      return { x: x0 + R + s0, y: y0, w: s1 - s0, h: b.depth };
    case "bottom":
      return { x: x1 - R - s1, y: y1 - b.depth, w: s1 - s0, h: b.depth };
    case "left":
      return { x: x0, y: y1 - R - s1, w: b.depth, h: s1 - s0 };
    case "right":
      return { x: x1 - b.depth, y: y0 + R + s0, w: b.depth, h: s1 - s0 };
  }
}

/** 변의 길이(구멍 모서리를 뺀 px). 판 자리(from, to)를 px로 짤 때 쓴다 */
export function edgeLength(frame: Frame, edge: Edge): number {
  const { w, h, band, radius: R } = frame;
  return edge === "top" || edge === "bottom" ? w - band.left - band.right - 2 * R : h - band.top - band.bottom - 2 * R;
}

/** 구멍(색 바탕이 보이는 창)의 상자 */
export function holeBox(frame: Frame): { x: number; y: number; w: number; h: number } {
  return { x: frame.band.left, y: frame.band.top, w: frame.w - frame.band.left - frame.band.right, h: frame.h - frame.band.top - frame.band.bottom };
}

/**
 * 감쇠 스프링 한 칸(반암시 오일러). 값, 속도를 dt 초만큼 목표로 옮긴다.
 * spring의 ratio: 감쇠비(1이면 넘치지 않음), stiffness: 강성(질량 1)
 */
export function springStep(x: number, v: number, target: number, dt: number, { ratio, stiffness }: { ratio: number; stiffness: number }): [number, number] {
  const c = 2 * ratio * Math.sqrt(stiffness);
  const a = -stiffness * (x - target) - c * v;
  const nv = v + a * dt;
  return [x + nv * dt, nv];
}
