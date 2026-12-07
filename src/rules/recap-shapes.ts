// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 리캡에서 앨범 아트를 오리는 모양(M3 Expressive 모양 묶음을 본뜬 것)과 모양 사이 바꾸기. 대시보드 이야기 모드와 봇이 그리는 리캡 카드가 같이 쓴다.
// 모양은 가운데에서 잰 반지름 함수 r(θ)로 정의해 같은 각도에서 점을 찍는다. 점 수가 같아 두 모양 사이를 반지름만 보간하면 바뀐다

/** 모양 이름. 앨범 아트, 아바타를 오리는 데 쓴다 */
export type ShapeName = "circle" | "square" | "cookie9" | "cookie12" | "clover4" | "flower" | "softBurst" | "sunny" | "puffy";

/** 한 바퀴에 찍는 점 수. 400px까지 키워도 모서리가 보이지 않는 수 */
const POINTS = 144;

// 0 ~ 1 사이 물결을 끝이 둥근 봉우리로(p가 클수록 봉우리가 좁다)
const peak = (theta: number, n: number, p: number) => ((1 + Math.cos(n * theta)) / 2) ** p;

/** 모양마다 반지름(가장 바깥이 1) */
const SHAPES: Record<ShapeName, (theta: number) => number> = {
  circle: () => 1,
  // 둥근 네모(초타원, 지수 4). 모서리가 1에 닿게 줄여 변은 안쪽(0.84)에 있다
  square: (t) => (Math.abs(Math.cos(t)) ** 4 + Math.abs(Math.sin(t)) ** 4) ** -0.25 / 2 ** 0.25,
  cookie9: (t) => 0.92 + 0.08 * peak(t, 9, 1),
  cookie12: (t) => 0.94 + 0.06 * peak(t, 12, 1),
  clover4: (t) => 0.62 + 0.38 * peak(t, 4, 0.55),
  flower: (t) => 0.8 + 0.2 * peak(t, 8, 0.8),
  softBurst: (t) => 0.84 + 0.16 * peak(t, 10, 1.6),
  sunny: (t) => 0.86 + 0.14 * peak(t, 8, 1.6),
  puffy: (t) => 0.86 + 0.14 * peak(t, 6, 0.6),
};

/** 모양의 반지름 목록(POINTS 개, 각도는 위에서 시계 방향) */
export function radiiOf(shape: ShapeName): number[] {
  const f = SHAPES[shape];
  return Array.from({ length: POINTS }, (_, i) => f((i / POINTS) * Math.PI * 2));
}

/** 두 반지름 목록 사이. t는 0 ~ 1을 넘을 수 있다(스프링이 지나쳤다 돌아오는 동안) */
export function mixRadii(from: number[], to: number[], t: number): number[] {
  return from.map((r, i) => r + ((to[i] ?? r) - r) * t);
}

/**
 * 반지름 목록을 SVG 경로로. size 크기의 정사각형 가운데에 놓고 rotate(도)만큼 돌린다.
 * 점 사이는 Catmull-Rom을 3차 베지어로 바꿔 부드럽게 잇는다
 */
export function pathOf(radii: number[], size = 100, rotate = 0): string {
  const c = size / 2;
  const turn = (rotate * Math.PI) / 180;
  const pts = radii.map((r, i) => {
    const a = (i / radii.length) * Math.PI * 2 + turn - Math.PI / 2;
    return [c + Math.cos(a) * r * c, c + Math.sin(a) * r * c] as const;
  });
  const n = pts.length;
  const at = (i: number) => pts[((i % n) + n) % n] as readonly [number, number];
  const f = (v: number) => v.toFixed(2);
  let d = `M${f(at(0)[0])},${f(at(0)[1])}`;
  for (let i = 0; i < n; i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${f(c1[0] as number)},${f(c1[1] as number)} ${f(c2[0] as number)},${f(c2[1] as number)} ${f(p2[0])},${f(p2[1])}`;
  }
  return `${d}Z`;
}

/**
 * 감쇠 스프링의 0 → 1 진행(질량 1). ratio: 감쇠비, stiffness: 강성, ms: 지난 시간.
 * M3 Expressive 공간 기본은 0.8, 380(약 1.5% 넘친다), 빠름은 0.6, 800(약 9.5%)
 */
export function springAt(ms: number, ratio: number, stiffness: number): number {
  const t = ms / 1000;
  const w = Math.sqrt(stiffness);
  if (ratio >= 1) return 1 - (1 + w * t) * Math.exp(-w * t);
  const wd = w * Math.sqrt(1 - ratio * ratio);
  return 1 - Math.exp(-ratio * w * t) * (Math.cos(wd * t) + ((ratio * w) / wd) * Math.sin(wd * t));
}

/** 스프링이 1에서 0.2% 안으로 멎는 시간(ms). 모양 바꾸기를 끝낼 때를 정한다 */
export function springSettleMs(ratio: number, stiffness: number): number {
  for (let ms = 0; ms < 3000; ms += 10) {
    let settled = true;
    for (let k = ms; k < ms + 200; k += 10) if (Math.abs(springAt(k, ratio, stiffness) - 1) > 0.002) settled = false;
    if (settled) return ms;
  }
  return 3000;
}
