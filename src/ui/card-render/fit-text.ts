// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 칸 폭에 맞춰 글 뒤를 잘라 말줄임표를 붙인다(봇이 그리는 이미지들이 같이 쓴다). 그리기와 글꼴은 모르고 폭을 재는 함수만 받는다

/**
 * fits(n)가 참인 가장 큰 n(1 ~ count), 없으면 0. 반씩 줄여 찾는다(글자를 하나씩 빼며 재면 긴 CJK 이름 한 칸에 수백 번 잰다).
 * 글자 수가 늘면 폭도 는다고 보고, 찾은 뒤 한 글자 더 넣은 길이를 다시 재 커닝 같은 작은 어긋남을 메운다
 */
function longestFitting(count: number, fits: (n: number) => boolean): number {
  let lo = 0;
  let hi = count;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (fits(mid)) lo = mid;
    else hi = mid - 1;
  }
  while (lo < count && fits(lo + 1)) lo++;
  return lo;
}

/** s가 maxWidth를 넘으면 글자(코드 포인트) 단위로 뒤를 잘라 끝 공백을 떼고 "…"를 붙인다. 한 글자도 들어가지 않으면 빈 문자열 */
function ellipsized(s: string, maxWidth: number, widthOf: (text: string) => number): string {
  if (widthOf(s) <= maxWidth) return s;
  const chars = [...s];
  const cut = (n: number) => `${chars.slice(0, n).join("").trimEnd()}…`;
  const n = longestFitting(chars.length, (k) => widthOf(cut(k)) <= maxWidth);
  return n ? cut(n) : "";
}

export { ellipsized, longestFitting };
