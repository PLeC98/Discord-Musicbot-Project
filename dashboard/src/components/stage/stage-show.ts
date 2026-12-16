// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 리캡 이야기: 막대를 한꺼번에 보여 주지 않고 차례로 세우는 순서. 막대들은 같은 높이로 함께 오르다 작은 것부터 고른 박자로 멈추고,
// 마지막 둘은 2위 높이에서 나란히 멈칫한 뒤 1위가 치고 나간다. 그 뒤 순서에 뜻이 없는 막대는 큰 차례로 자리를 바꾼다.
// 1위 곡 경쟁은 1, 2위 차이가 작으면 멈칫하는 동안 눈금을 당겨(아래를 잘라) 차이가 보이게 한다

import { easeInOut, easeOut, span } from "./stage-time.ts";

/** 박자(ms): 첫 멈춤까지, 다음 멈춤마다, 둘이 나란히 멈칫, 1위가 치고 나감, 자리 바꾸기 전 쉼과 자리 바꾸기 */
export const SHOW_FIRST = 640;
export const SHOW_STEP = 320;
export const SHOW_HOLD = 520;
export const SHOW_BREAK = 460;
export const SHOW_REST = 260;
export const SHOW_SORT = 760;
/** 경쟁의 박자(ms): 첫 멈춤까지, 멈칫(눈금을 당기는 동안), 치고 나감 */
const RACE_FIRST = 760;
const RACE_STEP = 560;
const RACE_HOLD = 760;
const RACE_BREAK = 560;
/** 1, 2위 차이가 1위의 이만큼보다 작으면 눈금을 당긴다 */
const ZOOM_GAP = 0.18;

export type Show = {
  /** 막대마다 지금 높이(px, 눈금을 당긴 뒤의 높이) */
  depth: number[];
  /** 막대마다 다 자란 높이에 견준 지금 높이(0 ~ 1, 눈금과 상관없다. 머리의 값이 이만큼 카운트업된다) */
  rise: number[];
  /** 눈금을 당긴 정도(0 ~ 1) */
  zoom: number;
  /** 막대마다 멈췄는가 */
  stopped: boolean[];
  /** 1위가 치고 나갔는가 */
  broken: boolean;
  /** 마지막 자리로 옮겼는가 */
  sorted: boolean;
  /** 마지막 자리로 옮겨 간 정도(0 ~ 1). 막대가 이만큼 미끄러진다 */
  sort: number;
};

/** end: 자리 바꾸기까지 끝나는 때, doneAt: 1위가 다 오른 때(ms) */
export type ShowPlan = { at: (t: number) => Show; end: number; doneAt: number };

// 오르기의 박자(ms). 막대가 하나면 멈칫할 상대가 없어 바로 끝까지 오른다
function beatsOf(n: number, race: boolean) {
  const first = race ? RACE_FIRST : SHOW_FIRST;
  if (n < 2) return { first, step: race ? RACE_STEP : SHOW_STEP, hold: 0, brk: first };
  return race ? { first, step: RACE_STEP, hold: RACE_HOLD, brk: RACE_BREAK } : { first, step: SHOW_STEP, hold: SHOW_HOLD, brk: SHOW_BREAK };
}

// 경쟁의 눈금 당기기: 2위 높이 아래를 잘라 1, 2위 차이를 키운다(잘라 낼 높이, 0은 당기지 않음). 바닥보다 낮아지는 막대는 바닥에 선다.
// 둘이 같으면 당길 차이가 없다(당기면 둘 다 바닥으로 내려앉는다)
function zoomOf(most: number, second: number): number {
  const gap = most > 0 ? (most - second) / most : 1;
  return most > second && gap < ZOOM_GAP ? Math.max(0, second - 3 * (most - second)) : 0;
}

/**
 * full: 막대마다 다 자란 높이(px, 순위 차례가 아니어도 된다), start: 오르기 시작하는 때(ms),
 * race: 1위 곡 경쟁의 박자와 눈금 당기기, sort: 다 선 뒤 자리를 바꾸는가
 */
export function planShow(full: number[], start: number, opts: { race?: boolean; sort?: boolean; floor?: number } = {}): ShowPlan {
  const n = full.length;
  const asc = full.map((d, i) => [d, i] as const).sort((a, b) => a[0] - b[0]);
  const top = asc[n - 1]?.[1] ?? 0;
  const second = n >= 2 ? (asc[n - 2]?.[0] ?? 0) : 0;
  const most = full[top] ?? 0;
  const { first, step, hold, brk } = beatsOf(n, Boolean(opts.race));
  // 멈춤 시각: 1위를 뺀 막대가 작은 것부터 멈춘다. 마지막 멈춤이 2위, 그때 1위도 같은 높이에 선다
  const levels = asc.slice(0, n - 1).map(([d]) => d);
  const stops = levels.map((_, k) => start + first + k * step);
  const tieAt = stops[stops.length - 1] ?? start;
  const breakAt = tieAt + hold;
  const brokenAt = breakAt + brk;
  const sortAt = brokenAt + SHOW_REST;
  const end = opts.sort ? sortAt + SHOW_SORT : brokenAt + SHOW_REST;
  const zoomTo = opts.race && n >= 2 ? zoomOf(most, second) : 0;
  const floor = opts.floor ?? 0;
  const zoomed = (d: number, k: number) => {
    if (!zoomTo || k <= 0) return d;
    const far = floor + ((d - zoomTo) / Math.max(1, most - zoomTo)) * (most - floor);
    return d + (Math.max(floor * 0.7, far) - d) * k;
  };

  // 함께 오르는 높이: 멈춤마다 감속해 닿는다(박자마다 한 번씩 숨을 고른다)
  const level = (t: number): number => {
    let from = 0;
    let at = start;
    for (let k = 0; k < levels.length; k++) {
      const to = levels[k] ?? 0;
      const stopAt = stops[k] ?? at;
      if (t < stopAt) return from + (to - from) * easeOut(span(t, at, stopAt - at));
      from = to;
      at = stopAt;
    }
    return from;
  };

  return {
    end,
    doneAt: brokenAt,
    at: (t) => {
      const lv = level(t);
      const k = zoomTo ? easeOut(span(t, tieAt, hold * 0.7)) : 0;
      const own = full.map((d, i) => (i === top ? (t < breakAt ? Math.min(second, lv) : second + (d - second) * easeOut(span(t, breakAt, brk))) : Math.min(d, lv)));
      const stopped = full.map((d, i) => (i === top ? t >= brokenAt : t >= (stops[levels.indexOf(d)] ?? 0)));
      return {
        depth: own.map((d) => zoomed(d, k)),
        rise: own.map((d, i) => d / Math.max(1, full[i] ?? 1)),
        zoom: k,
        stopped,
        broken: t >= brokenAt,
        sorted: Boolean(opts.sort) && t >= sortAt,
        sort: opts.sort ? easeInOut(span(t, sortAt, SHOW_SORT)) : 0,
      };
    },
  };
}
