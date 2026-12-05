// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 청취 통계의 숫자 표기: 청취 시간, 큰 숫자 카드의 값과 단위, 비율

import { formatNumber } from "./locale.ts";
import { text } from "../text/index.ts";
const T = text.listeningStats;

const MINUTE = 60_000;
const HOUR = 3_600_000;

/** 청취 시간 표기("3시간 12분", "45분"). 0이면 "0분", 1분보다 짧으면 "1분 미만". 100시간 이상이면 분은 뺀다 */
export function heardText(ms: number): string {
  if (ms <= 0) return T.duration.m(0);
  if (ms < MINUTE) return T.duration.underMinute;
  const minutes = Math.round(ms / MINUTE);
  // 100시간부터는 분을 표시하지 않으므로 시간을 반올림한다(큰 숫자 카드의 heardParts와 같은 수)
  if (minutes >= 100 * 60) return T.duration.hm(formatNumber(Math.round(minutes / 60)), 0);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? T.duration.hm(formatNumber(h), m) : T.duration.m(m);
}

/** 큰 숫자 카드의 청취 시간: 한 시간 이상이면 시간(10시간 미만은 소수 한 자리), 아니면 분 */
export function heardParts(ms: number): { value: string; unit: string } {
  if (ms >= HOUR) {
    const h = ms / HOUR;
    return { value: formatNumber(h < 10 ? Math.round(h * 10) / 10 : Math.round(h)), unit: T.units.hours };
  }
  return { value: formatNumber(Math.round(ms / MINUTE)), unit: T.units.minutes };
}

/** 0 ~ 1의 비율을 반올림한 퍼센트 글로 바꾼다 */
export const percentText = (ratio: number) => `${formatNumber(Math.round(ratio * 100))}%`;
