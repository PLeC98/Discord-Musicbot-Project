// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 막대 진행 표시(LinearProgress)의 끝을 모르는 움직임: 끊긴 두 토막이 1800ms마다 지나간다(MDC Android의 M3 indeterminate 막대 값)

/** 3차 베지어 이징(CSS cubic-bezier와 같은 뜻). x로 t를 찾아 y를 돌려준다 */
export function bezier(x1: number, y1: number, x2: number, y2: number) {
  const at = (a: number, b: number, t: number) => 3 * a * t * (1 - t) ** 2 + 3 * b * t ** 2 * (1 - t) + t ** 3;
  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let lo = 0;
    let hi = 1;
    for (let k = 0; k < 24; k++) {
      const mid = (lo + hi) / 2;
      if (at(x1, x2, mid) < x) lo = mid;
      else hi = mid;
    }
    return at(y1, y2, (lo + hi) / 2);
  };
}

/** 한 주기(ms) */
export const BAR_CYCLE_MS = 1800;
// 첫 토막의 머리, 꼬리, 둘째 토막의 머리, 꼬리 차례
const EASE = [bezier(0.2, 0, 0.8, 1), bezier(0.4, 0, 1, 1), bezier(0, 0, 0.65, 1), bezier(0.1, 0, 0.45, 1)];
const DURATION = [533, 567, 850, 750];
const DELAY = [1267, 1000, 333, 0];
const frac = (play: number, start: number, dur: number) => Math.min(1, Math.max(0, (play - start) / dur));

/** 시작한 지 ms 지난 두 토막의 시작과 끝(막대 길이에 대한 0 ~ 1) */
export function barsAt(ms: number): Array<{ start: number; end: number }> {
  const play = ms % BAR_CYCLE_MS;
  return [0, 2].map((a) => ({
    start: (EASE[a] as (x: number) => number)(frac(play, DELAY[a] as number, DURATION[a] as number)),
    end: (EASE[a + 1] as (x: number) => number)(frac(play, DELAY[a + 1] as number, DURATION[a + 1] as number)),
  }));
}

/** 막대 위의 한 칸(px) */
export type Segment = { x: number; w: number };

/** 0 ~ 1 구간들(표시)을 폭 width의 px 칸으로, 나머지를 표시와 gap(px)씩 띄운 트랙 칸으로 나눈다 */
export function layBar(parts: Array<{ start: number; end: number }>, width: number, gap: number): { actives: Segment[]; tracks: Segment[] } {
  const actives = parts.filter((p) => p.end - p.start > 0.001).map((p) => ({ x: p.start * width, w: (p.end - p.start) * width }));
  const tracks: Segment[] = [];
  let from = 0;
  for (const a of [...actives].sort((x, y) => x.x - y.x)) {
    if (a.x - gap - from > 1) tracks.push({ x: from, w: a.x - gap - from });
    from = Math.max(from, a.x + a.w + gap);
  }
  if (width - from > 1) tracks.push({ x: from, w: width - from });
  return { actives, tracks };
}
