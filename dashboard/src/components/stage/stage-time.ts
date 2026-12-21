// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 리캡 이야기 스테이지의 시계. 박자 안의 공개(카운트업되는 숫자, 솟는 막대, 판의 스프링)는 모두 이 시계를 읽는다.
// 개발 서버의 테스트 녹화는 window.__stageRate(1보다 작으면 느리게)와 CDP 애니메이션 재생 속도를 같이 낮춰 움직임을 끊어 찍는다(CDP 속도는 CSS, WAAPI 애니메이션에 적용되고 타이머에는 적용되지 않는다)

import { onBeforeUnmount, ref, watch, type Ref } from "vue";

/** 스테이지 시간(ms) */
export function stageNow(): number {
  const rate = import.meta.env.DEV ? ((window as unknown as { __stageRate?: number }).__stageRate ?? 1) : 1;
  return performance.now() * rate;
}

/** 스테이지 시간으로 ms 뒤에 f를 호출한다(테스트 녹화의 느린 재생에서도 움직임과 어긋나지 않게). 반환값은 clearTimeout으로 취소한다 */
export function stageAfter(ms: number, f: () => void): number {
  const rate = import.meta.env.DEV ? ((window as unknown as { __stageRate?: number }).__stageRate ?? 1) : 1;
  return window.setTimeout(f, ms / rate);
}

/** 박자 안의 공개가 모두 끝나는 넉넉한 길이(ms). until을 주지 않으면 이 뒤로 시계가 선다 */
const CLOCK_MS = 7000;

/** 전표가 뽑혀 나오는 시간(ms)과 줄마다 찍히는 간격(ms). 도장은 마지막 줄 뒤에 찍힌다 */
export const SLIP_PRINT_MS = 900;
export const SLIP_ROW_MS = 140;

/** 굴러가는 숫자(StageRoll): 숫자 칸 하나가 도는 시간(ms)과 다음 칸이 멈추기까지의 간격(ms) */
export const ROLL_MS = 1100;
export const ROLL_STAGGER = 90;
/** 굴러가는 숫자 줄이 at에 구르기 시작해 다 멈추는 때(ms) */
export const rollEnd = (text: string, at: number) => at + ROLL_MS + Math.max(0, (text.match(/\d/g)?.length ?? 1) - 1) * ROLL_STAGGER;

/** 되감기(StageRewind): 날짜가 멈춘 뒤 그림 줄이 느려져 첫 곡에 서기까지(ms) */
export const REWIND_STOP_MS = 1300;

/** 끝 모습(움직임 없이 바로 보일 때)의 시각 */
export const END = Number.POSITIVE_INFINITY;

/**
 * beat가 바뀔 때마다 0부터 다시 흐르는 시계(ms). instant면 바로 끝 모습(박자 도중에 켜져도), held면 0에 멈춘다.
 * until: 이 박자에서 시계를 읽는 공개가 다 끝나는 때(ms). 그 뒤로는 시계가 서고 끝 모습에 머문다(CLOCK_MS가 상한).
 * 시계가 도는 동안은 시계를 읽는 장 전체가 프레임마다 다시 그려져 무겁다
 */
export function useBeatClock(beat: () => string, instant: () => boolean, held: () => boolean = () => false, until: () => number = () => CLOCK_MS): Ref<number> {
  const t = ref(0);
  let raf = 0;
  let start = 0;
  const tick = () => {
    t.value = stageNow() - start;
    raf = t.value < Math.min(CLOCK_MS, until()) ? requestAnimationFrame(tick) : 0;
  };
  const restart = () => {
    cancelAnimationFrame(raf);
    if (instant()) {
      t.value = END;
      return;
    }
    start = stageNow();
    t.value = 0;
    if (!held()) raf = requestAnimationFrame(tick);
  };
  watch(beat, restart, { immediate: true });
  watch(instant, (on) => on && restart());
  onBeforeUnmount(() => cancelAnimationFrame(raf));
  return t;
}

/** at부터 dur 동안 0 → 1 */
export const span = (t: number, at: number, dur: number) => Math.max(0, Math.min(1, (t - at) / dur));
export const easeOut = (x: number) => 1 - (1 - x) ** 3;
export const easeOutExpo = (x: number) => (x >= 1 ? 1 : 1 - 2 ** (-10 * x));
export const easeInOut = (x: number) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);
