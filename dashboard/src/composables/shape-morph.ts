// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 모양 전환: 모양이 바뀌면 M3 Expressive 공간 기본 스프링(감쇠비 0.8, 강성 380)으로 반지름을 옮겨 SVG 경로를 다시 그린다(rules/recap-shapes).
// 움직임 줄이기 설정이면 바로 바뀐다. ShapedArt(이미지를 오리는 모양)와 리캡 이야기의 배경 모양이 쓴다

import { onBeforeUnmount, ref, watch, type Ref } from "vue";
import { mixRadii, pathOf, radiiOf, springAt, springSettleMs, type ShapeName } from "../../../src/rules/recap-shapes.ts";

const RATIO = 0.8;
const STIFFNESS = 380;
const SETTLE_MS = springSettleMs(RATIO, STIFFNESS);

/** shape, rotate(도)가 바뀌면 path(100×100 상자의 SVG 경로)가 따라 바뀐다 */
export function useShapeMorph(shape: Ref<ShapeName>, rotate: Ref<number>) {
  let radii = radiiOf(shape.value);
  const path = ref(pathOf(radii, 100, rotate.value));
  let frame = 0;

  function morphTo(next: ShapeName) {
    cancelAnimationFrame(frame);
    const from = radii;
    const to = radiiOf(next);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      radii = to;
      path.value = pathOf(radii, 100, rotate.value);
      return;
    }
    const start = performance.now();
    const step = (now: number) => {
      const ms = now - start;
      radii = mixRadii(from, to, ms >= SETTLE_MS ? 1 : springAt(ms, RATIO, STIFFNESS));
      path.value = pathOf(radii, 100, rotate.value);
      if (ms < SETTLE_MS) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  }

  watch(shape, morphTo);
  watch(rotate, () => (path.value = pathOf(radii, 100, rotate.value)));
  onBeforeUnmount(() => cancelAnimationFrame(frame));
  return path;
}
