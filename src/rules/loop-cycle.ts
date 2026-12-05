// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 반복 모드와 반복 버튼의 순환. 디스코드 반복 버튼, 값 없는 /loop, 대시보드 반복 버튼이 같이 쓴다

/** 반복 모드. 대시보드 요청, 저장된 세션도 이 값을 그대로 쓴다 */
const LOOPS = ["off", "track", "queue"] as const;
type Loop = (typeof LOOPS)[number];

const isLoop = (value: unknown): value is Loop => (LOOPS as readonly unknown[]).includes(value);

/** 반복 버튼의 다음 모드: 끔 → 한곡 → 대기열 → 끔 */
function nextLoopMode(current: Loop): Loop {
  if (current === "off") return "track";
  return current === "track" ? "queue" : "off";
}

export { LOOPS, isLoop, nextLoopMode };
export type { Loop };
