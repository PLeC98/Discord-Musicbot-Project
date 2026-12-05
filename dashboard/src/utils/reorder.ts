// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 드래그해서 놓은 위치로 순서를 바꾼다. 대기열, 설정 편집기의 카드가 같이 쓴다

/** from 번째를 insertAt 틈(0 ~ 길이)으로 옮긴 새 목록. 앞에서 빼면 뒤쪽 항목이 하나씩 당겨진다 */
export function reordered<T>(list: readonly T[], from: number, insertAt: number): T[] {
  const next = [...list];
  const [one] = next.splice(from, 1);
  next.splice(insertAt > from ? insertAt - 1 : insertAt, 0, one);
  return next;
}
