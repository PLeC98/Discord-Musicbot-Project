// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// M3 Expressive 로딩 인디케이터의 모양 차례와 시간표, 읽는 중 표시를 띄우는 때. 화면의 LoadingIndicator와 앱 첫 화면(index.html에 빌드 때 넣는 SVG)이 같이 쓴다.
// 값은 Compose material3 LoadingIndicator: 650ms마다 다음 모양(스프링 0.6/200), 바꿀 때마다 90도, 그 위에 4666ms에 한 바퀴

import { mixRadii, pathOf, radiiOf, springAt } from "../../../src/rules/recap-shapes.ts";

const N = radiiOf("circle").length;
const TAU = Math.PI * 2;

// 반지름 함수를 리캡 모양과 같은 점 수, 같은 각도로 찍는다(각도 0은 위, 시계 방향. 화면 좌표: x 오른쪽, y 아래)
const sample = (f: (t: number) => number) => Array.from({ length: N }, (_, i) => f((i / N) * TAU));
// 모서리를 둥글게: 이웃한 점 k개씩의 반지름을 평균 낸다
const smooth = (r: number[], k: number) =>
  r.map((_, i) => {
    let s = 0;
    for (let j = -k; j <= k; j++) s += r[(i + j + N) % N] as number;
    return s / (2 * k + 1);
  });
const fit = (r: number[]) => {
  const m = Math.max(...r);
  return r.map((v) => v / m);
};
// 꼭짓점이 위에 오는 정다각형
const polygon = (n: number) => (t: number) => {
  const s = TAU / n;
  const x = (((t % s) + s) % s) - s / 2;
  return Math.cos(Math.PI / n) / Math.cos(x);
};
// 가운데에서 각도 t로 뻗은 선이 볼록한 모양의 테두리와 만나는 거리
const ray = (inside: (x: number, y: number) => boolean) => (t: number) => {
  let lo = 0;
  let hi = 2;
  for (let k = 0; k < 30; k++) {
    const mid = (lo + hi) / 2;
    if (inside(Math.sin(t) * mid, -Math.cos(t) * mid)) lo = mid;
    else hi = mid;
  }
  return lo;
};
// 대각선으로 누운 알약(반지름 0.42, 몸통 반 길이 0.42)
const pill = ray((x, y) => {
  const p = Math.max(-0.42, Math.min(0.42, (x - y) * Math.SQRT1_2));
  return Math.hypot(x - p * Math.SQRT1_2, y + p * Math.SQRT1_2) <= 0.42;
});
// 대각선으로 누운 타원(긴 반지름 1, 짧은 반지름 0.62)
const oval = ray((x, y) => {
  const u = (x - y) * Math.SQRT1_2;
  const v = (x + y) * Math.SQRT1_2;
  return u ** 2 + (v / 0.62) ** 2 <= 1;
});
const peak = (t: number, n: number, p: number) => ((1 + Math.cos(n * t)) / 2) ** p;

/** 모양 일곱의 반지름(가장 바깥이 1). SoftBurst, Cookie9, Sunny는 리캡 모양 그대로, Pentagon, Pill, Cookie4, Oval은 M3 모양을 본떴다 */
export const LOADING_SHAPES: number[][] = [
  radiiOf("softBurst"),
  radiiOf("cookie9"),
  fit(smooth(sample(polygon(5)), 7)),
  fit(smooth(sample(pill), 2)),
  radiiOf("sunny"),
  fit(
    smooth(
      sample((t) => 0.8 + 0.2 * peak(t + Math.PI / 4, 4, 0.9)),
      2,
    ),
  ),
  fit(smooth(sample(oval), 2)),
];

/** 다음 모양으로 넘어가는 간격(ms) */
export const MORPH_MS = 650;
/** 모양 바꾸기와 따로 도는 한 바퀴(ms) */
export const TURN_MS = 4666;
/** 모양 바꾸기 스프링(감쇠비, 강성) */
export const MORPH_SPRING = [0.6, 200] as const;
/** 기다린 지 이만큼 지나야 읽는 중 표시를 띄운다(ms). 이보다 빨리 끝나는 기다림에는 아무것도 띄우지 않는다(M3) */
export const SHOW_AFTER_MS = 200;
/** 띄운 표시를 적어도 이만큼 둔다(ms). 늦춤 언저리에 끝나 잠깐 번쩍이지 않게 */
export const SHOW_AT_LEAST_MS = 400;
/** 바깥 상자에 대한 모양 크기(Compose 48dp 상자의 38dp) */
export const ACTIVE_RATIO = 38 / 48;

/** 시작한 지 ms 지난 모양의 경로(100×100 상자). 모양은 1에서 멈추고 돌기만 스프링이 지나쳤다 돌아온다 */
export function loadingPathAt(ms: number): string {
  const k = Math.floor(ms / MORPH_MS);
  const p = springAt(ms - k * MORPH_MS, ...MORPH_SPRING);
  const from = LOADING_SHAPES[k % LOADING_SHAPES.length] as number[];
  const to = LOADING_SHAPES[(k + 1) % LOADING_SHAPES.length] as number[];
  return pathOf(mixRadii(from, to, Math.min(1, p)), 100, ((ms / TURN_MS) * 360 + (k + p) * 90) % 360);
}

/** 움직이지 않는 모양(움직임 줄이기) */
export const STILL_PATH = pathOf(LOADING_SHAPES[0] as number[], 100, 0);
