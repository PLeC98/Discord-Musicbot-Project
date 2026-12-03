// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 대기열의 시간: 곡마다 시작까지의 초, 아는 길이의 합, 대기열이 끝나는 시각. Node를 import하지 않는다.
// 지금 곡의 남은 시간을 모르거나(곡이 없음, 라이브, 길이 모름) 멈춰 있거나 한 곡 반복이면 모두 모르고, 길이를 모르는 곡(라이브, 길이 0) 뒤로도 모른다.

import type { Loop } from "./loop-cycle.ts";

/** 길이를 보는 곡. duration은 초, 0이면 모름 */
type Timed = { duration: number; isLive?: boolean };
/** 지금 재생 상태 */
type Now = { track: Timed | null; positionSec: number; paused: boolean; loop: Loop; autoplay?: boolean };
type QueueTiming = {
  /** 곡마다 시작까지의 초(대기열 순서). 모르면 null */
  startsIn: Array<number | null>;
  /** 길이를 아는 곡들의 길이 합(초). 지금 곡은 넣지 않는다 */
  totalSec: number;
  /** 마지막 곡이 끝나는 시각(밀리초, nowMs 기준). 모르거나 대기열 반복, 자동재생이면 null */
  endsAtMs: number | null;
};

const lengthOf = (track: Timed) => (!track.isLive && Number.isFinite(track.duration) && track.duration > 0 ? track.duration : null);

function queueTiming(now: Now, queue: readonly Timed[], nowMs: number): QueueTiming {
  const totalSec = queue.reduce((sum, track) => sum + (lengthOf(track) ?? 0), 0);
  const currentLength = now.track ? lengthOf(now.track) : null;
  const known = currentLength !== null && !now.paused && now.loop !== "track";
  let at: number | null = known ? Math.max(0, currentLength - now.positionSec) : null;
  const startsIn = queue.map((track) => {
    const start = at;
    const length = lengthOf(track);
    at = at === null || length === null ? null : at + length;
    return start;
  });
  const endsAtMs = at !== null && now.loop !== "queue" && !now.autoplay ? nowMs + at * 1000 : null;
  return { startsIn, totalSec, endsAtMs };
}

export { queueTiming };
export type { QueueTiming, Timed };
