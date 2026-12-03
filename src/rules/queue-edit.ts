// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// /queue 편집 화면의 곡 옮기기 판정. Node를 import하지 않는다.
// 화면을 그린 뒤 대기열이 바뀌었을 수 있어 번호가 아니라 대기열 ID로 찾는다

/** 편집 화면의 버튼. next는 대기열 맨 앞으로 옮긴다 */
const EDIT_ACTIONS = ["play", "next", "up", "down", "remove"] as const;
type EditAction = (typeof EDIT_ACTIONS)[number];
type MoveAction = Extract<EditAction, "next" | "up" | "down">;

const isEditAction = (value: string): value is EditAction => (EDIT_ACTIONS as readonly string[]).includes(value);

/** 옮길 곳: before 앞에(null이면 맨 끝), 이미 그 자리면 stay, 대기열에 없으면 gone */
type MovePlan = { before: number | null } | "stay" | "gone";

function movePlan(entries: readonly number[], entry: number, action: MoveAction): MovePlan {
  const index = entries.indexOf(entry);
  if (index < 0) return "gone";
  const last = entries.length - 1;
  if (action === "down") return index === last ? "stay" : { before: index + 2 <= last ? entries[index + 2] : null };
  if (index === 0) return "stay";
  return { before: action === "next" ? entries[0] : entries[index - 1] };
}

/** 대기열의 이 자리에서 할 수 없어 끄는 버튼 */
function blockedAt(index: number, size: number): Set<EditAction> {
  const blocked = new Set<EditAction>();
  if (index === 0) blocked.add("next").add("up");
  if (index === size - 1) blocked.add("down");
  return blocked;
}

export { EDIT_ACTIONS, isEditAction, movePlan, blockedAt };
export type { EditAction, MoveAction, MovePlan };
