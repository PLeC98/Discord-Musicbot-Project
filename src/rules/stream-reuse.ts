// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 캐시해 둔 유튜브 스트림 주소를 다시 쓸 수 있는지 판단한다. 만료 시각(expire=)까지 곡의 남은 분량을 다 받고도 여유가 있거나, 새로 받는 주소와 수명이 비슷할 때만 다시 쓴다.
// 같은 곡을 다시 열 때의 직전 주소(player/start-playback)와 캐시된 영상 정보(sources/youtube/recent-info)가 같이 쓴다

/** 남은 곡을 다 받고도 만료까지 이만큼은 남아야 한다 */
const REUSE_MARGIN_MS = 60_000;
/** 새 주소의 수명은 약 6시간이다. 이만큼 남았으면 곡이 더 길어도 다시 쓴다(새로 받아도 끝까지 받지 못한다) */
const NEARLY_FRESH_MS = 5 * 60 * 60_000;

/** 주소가 알려 준 만료 시각(ms). 없으면 null */
function expireOf(url: string): number | null {
  try {
    const sec = Number(new URL(url).searchParams.get("expire"));
    return sec > 0 ? sec * 1000 : null;
  } catch {
    return null;
  }
}

/** unknown: 만료 시각을 모른다, expiring: 남은 곡(remainingMs)을 다 받기 전에 만료가 가깝다, ok: 다시 써도 된다 */
function reuseState(url: string, remainingMs: number, now = Date.now()): "unknown" | "expiring" | "ok" {
  const expireMs = expireOf(url);
  if (!expireMs) return "unknown";
  return expireMs - now < Math.min(remainingMs, NEARLY_FRESH_MS) + REUSE_MARGIN_MS ? "expiring" : "ok";
}

export { REUSE_MARGIN_MS, expireOf, reuseState };
