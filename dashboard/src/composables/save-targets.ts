// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 운영자 패널의 저장 바 하나가 저장하거나 되돌리는 편집기들. 편집기가 자기를 올려 두면(사라지면 내린다)
// 운영자 패널이 저장 바 하나로 고친 편집기를 모두 저장하거나 되돌린다.

import { shallowReactive, onUnmounted, type Ref, type ComputedRef } from "vue";

type Flag = Readonly<Ref<boolean>> | ComputedRef<boolean>;

export type SaveTarget = {
  /** 편집기가 있는 운영자 패널 탭(주소 ?tab=). 저장 순서, 고칠 것이 남은 탭 알림, 저장에 실패하면 이동할 탭 */
  tab: string;
  /** 여러 탭에 걸친 편집기: 마지막 저장 실패에서 문제가 있는 탭들(tab 대신 이동할 곳). 빈 목록이면 옮기지 않는다 */
  failedTabs?: () => readonly string[];
  dirty: Flag;
  saving: Flag;
  /** 검사에 걸린 값이 있다(저장을 막는다) */
  blocked?: Flag;
  /** 다시 시작해야 적용되는 값을 고쳤다("저장 후 다시 시작"을 더 둔다) */
  restart?: Flag;
  /** 저장. 됐으면 true. restarting이면 곧 다시 시작한다(다시 시작해야 적용된다는 안내는 뺀다) */
  save: (restarting: boolean) => Promise<boolean>;
  revert: () => void;
};

// 얕게 지켜본다(안의 ref를 풀지 않는다. 편집기마다 제 ref를 그대로 읽는다)
export const saveTargets = shallowReactive(new Set<SaveTarget>());

/** 올려 둔다. 돌려준 것을 호출하면 내린다 */
export function addSaveTarget(target: SaveTarget): () => void {
  saveTargets.add(target);
  return () => saveTargets.delete(target);
}

/** 편집기의 setup에서 호출한다. 편집기가 사라지면 내린다 */
export function useSaveTarget(target: SaveTarget): void {
  onUnmounted(addSaveTarget(target));
}

/**
 * 고친 편집기를 order(탭 순서)대로 하나씩 저장한다. 하나가 실패하면 거기서 멈추고 그 편집기를 돌려준다(그 탭에 문제가 그려진다).
 * 다 됐으면 null
 */
export async function saveAll(order: readonly string[], restarting = false): Promise<SaveTarget | null> {
  const rank = (one: SaveTarget) => (order.includes(one.tab) ? order.indexOf(one.tab) : order.length);
  const dirty = [...saveTargets].filter((one) => one.dirty.value).sort((a, b) => rank(a) - rank(b));
  for (const one of dirty) if (!(await one.save(restarting))) return one;
  return null;
}

/** 저장에 실패한 편집기 failed를 보러 이동할 탭. 지금 탭(current)에 문제가 있거나 옮길 곳이 없으면 null */
export function tabAfterFailure(failed: SaveTarget, current: string | null): string | null {
  const tabs = failed.failedTabs?.() ?? [failed.tab];
  return tabs.length && !tabs.includes(current ?? "") ? tabs[0]! : null;
}

export function revertAll(): void {
  for (const one of saveTargets) if (one.dirty.value) one.revert();
}
