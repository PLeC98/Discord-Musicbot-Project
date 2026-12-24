// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 끊긴 라이브가 다시 열리지 않을 때 언제 또 열어 보고 언제 그만두나.
// 라디오는 잠깐 끊긴 것과 방송이 끝난 것을 응답으로 구분할 수 없다(송출만 끊겨도 404를 주는 서버가 있다). 기다려 보는 것이 유일한 확인이라,
// 기다리는 동안 잃는 것으로 한도를 정한다: 다음 곡이 있으면 짧게, 없으면 어차피 조용하므로 길게.

const SECOND = 1000;
const MINUTE = 60 * SECOND;

/** 다음 곡이 있을 때 소리 없이 기다리는 한도 */
const WITH_NEXT_MS = 15 * SECOND;
/** 다음 곡이 없을 때의 한도 */
const NO_NEXT_MS = 10 * MINUTE;
/** 다음 곡이 없는 24/7 자리의 한도. 밤사이 끊긴 방송을 다시 틀어 줄 사람이 없다 */
const SEATED_MS = 6 * 60 * MINUTE;

/** tries번째(1부터) 시도 전에 쉬는 시간. 1초씩 늘리다 다섯 번 뒤로는 두 배씩 1분까지, NO_NEXT_MS가 지나면 5분마다 */
function reopenDelayMs(tries: number, silentMs: number): number {
  if (silentMs >= NO_NEXT_MS) return 5 * MINUTE;
  return tries <= 5 ? tries * SECOND : Math.min(MINUTE, 5 * SECOND * 2 ** (tries - 5));
}

/** 소리가 끊긴 뒤 이만큼 지나면 그만둔다 */
const reopenLimitMs = ({ hasNext, seated }: { hasNext: boolean; seated: boolean }): number => (hasNext ? WITH_NEXT_MS : seated ? SEATED_MS : NO_NEXT_MS);

export { reopenDelayMs, reopenLimitMs };
