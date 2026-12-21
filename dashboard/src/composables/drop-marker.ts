// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 카드 격자에서 끄는 동안의 표시: 끼워 넣을 틈의 선과 겹칠 카드. 서버 목록과 폴더 팝업이 같이 쓴다

import { computed, type Ref } from "vue";
import type { DropHit } from "../utils/guild-drop.ts";

/**
 * grid: 카드를 담은 격자(position: relative), hit: 지금 판정.
 * marker: 선의 자리(격자 기준 style, 없으면 null). 가로로 놓인 카드는 앞이나 뒤 틈 가운데의 세로선, 세로로 놓인 칸은 가로선.
 * combining(key): 그 카드에 겹치려 하는지
 */
export function useDropMarker(grid: Ref<HTMLElement | null>, hit: () => DropHit | null) {
  const marker = computed(() => {
    const now = hit();
    const el = grid.value;
    if (!now?.side || !el) return null;
    const base = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    const half = (now.box.axis === "x" ? parseFloat(style.columnGap) : parseFloat(style.rowGap)) / 2 || 6;
    const { left, top, width, height } = now.box;
    if (now.box.axis === "x") return { left: `${(now.side === "before" ? left - half : left + width + half) - base.left - 2}px`, top: `${top - base.top}px`, width: "4px", height: `${height}px` };
    return { left: `${left - base.left}px`, top: `${(now.side === "before" ? top - half : top + height + half) - base.top - 2}px`, width: `${width}px`, height: "4px" };
  });
  const combining = (key: string) => {
    const intent = hit()?.intent;
    return Boolean(intent && "combine" in intent && intent.combine === key);
  };
  return { marker, combining };
}
