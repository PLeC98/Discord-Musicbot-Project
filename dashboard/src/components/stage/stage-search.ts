// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 리캡 이야기의 찾기: 시상대 곡(3위, 2위, 1위)을 다른 곡 그림들 사이에서 찾아내며 판으로 꺼낸다.
// grid: 모자이크 위를 불이 건너뛰다 한 칸에 멈추고 그 칸으로 다가간다. reel: 슬롯처럼 흐르던 띠가 느려지다 한 칸에 선다.
// gather: 흩어진 그림이 하나씩 가운데로 모여 쌓이고 마지막에 놓인 그림이 판으로 커진다

/** arts: 미끼 그림(시상대 곡과 1위의 그림은 넣지 않는다), seed: 기간마다 바뀌는 배치의 씨앗 */
export type Search = { arts: string[]; mode: SearchMode; seed: number };
export type SearchMode = "grid" | "reel" | "gather";

/** 시상대 판의 찾기가 시작하는 때(ms, 박자 시작부터). 장이 넘어오는 동안 칸이 깔린다 */
export const SEARCH_AT = 200;
/** 1위 공개의 찾기가 시작하는 때(ms). 1위의 색이 번진 화면이 걷히는 동안 칸이 깔린다 */
export const HERO_SEARCH_AT = 420;
/** 칸이 깔리는 시간(ms). 멈춘 칸이 보이지 않게 움직임은 깔리는 동안 바로 시작한다 */
export const LAY_MS = 380;
/** grid: 불이 머무는 시간(ms, 차례로). 갈수록 느려져 멈추는 느낌을 낸다 */
export const HOPS = [110, 120, 135, 155, 180, 215];
/** 멈춘 뒤 다가가기 전에 머무는 시간(ms) */
export const HOLD_MS = 220;
/** 찾은 칸이 판 크기로 다가가거나 커지는 시간(ms) */
export const GROW_MS = 620;
/** reel: 띠가 흐르다 서기까지(ms) */
export const SPIN_MS = 1350;
/** gather: 그림이 모두 가운데로 모이기까지(ms), 한 장이 날아가는 시간(ms) */
export const GATHER_MS = 900;
export const FLY_MS = 380;
/** 모드마다 필요한 미끼 수. 모자라면 찾기 없이 판만 들어온다 */
export const MIN_ARTS: Record<SearchMode, number> = { grid: 6, reel: 4, gather: 6 };

const HOPS_MS = HOPS.reduce((a, b) => a + b, 0);
/** 찾은 칸에 머무는 때(ms, 찾기 시작부터). 이때 판이 정해진다 */
export function foundAt(mode: SearchMode): number {
  if (mode === "grid") return HOPS_MS;
  if (mode === "reel") return SPIN_MS;
  return GATHER_MS + FLY_MS;
}
/** 찾기가 끝나 판만 남는 때(ms, 찾기 시작부터) */
export const searchEnd = (mode: SearchMode) => foundAt(mode) + HOLD_MS + GROW_MS;

/** 순위마다의 찾기 방식. 기간마다 돌려 3위, 2위, 1위가 서로 다르고 지난 기간과도 다르다 */
export function searchModeOf(place: 1 | 2 | 3, index: number): SearchMode {
  const modes: SearchMode[] = ["grid", "reel", "gather"];
  return modes[(index + 3 - place) % 3]!;
}

/** 0~1의 씨앗 수열(같은 씨앗이면 같은 배치) */
export function seeded(seed: number): () => number {
  let s = (seed * 2654435761) >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 10_000) / 10_000;
  };
}
