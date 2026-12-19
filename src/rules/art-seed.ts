// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 이미지의 대표색(화면 색 체계의 바탕색을 만드는 기준 색상) 선택. 화면과 봇이 같은 계산을 쓴다. Node에 기대는 것이 없다.
// 가운데를 잘라 줄인 픽셀을 Material 색 유틸리티로 양자화(Celebi 64색)해 점수가 가장 높은 색을 선택하고, 쓸 만한 색이 없으면 COLORLESS(회색 테마)다

import { QuantizerCelebi, Score } from "@material/material-color-utilities";

/** 색을 추출할 때 읽는 크기(40×40). 대표색 하나를 선택하는 데는 이 정도면 충분하고, 더 크면 양자화가 프레임을 넘긴다 */
const SEED_SIDE = 40;
/** 쓸 만한 색이 없다(라이브러리는 이때 구글 파랑을 준다) */
const COLORLESS = 0;

/** RGBA 픽셀(0 ~ 255, 4개씩)의 대표색(ARGB). 반투명한 픽셀은 뺀다 */
function seedOfPixels(rgba: ArrayLike<number>): number {
  const pixels: number[] = [];
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    if (rgba[i + 3] < 255) continue;
    pixels.push(((255 << 24) | (rgba[i] << 16) | (rgba[i + 1] << 8) | rgba[i + 2]) >>> 0);
  }
  const [best] = Score.score(
    seeded(() => QuantizerCelebi.quantize(pixels, 64)),
    { desired: 1, filter: true, fallbackColorARGB: COLORLESS },
  );
  return best ?? COLORLESS;
}

/** 양자화의 난수 시드. 라이브러리의 Java 원본(QuantizerWsmeans)이 쓰는 값이다 */
const RANDOM_SEED = 0x42688;

// 라이브러리의 TS 버전 WSMeans는 초기 배정을 Math.random으로 해서 같은 이미지도 대표색이 실행마다 달라진다(화면과 봇 카드의 색이 어긋난다).
// 동기 호출 동안만 고정 시드 난수(mulberry32)로 바꾸고 바로 되돌린다
function seeded<T>(run: () => T): T {
  const random = Math.random;
  let state = RANDOM_SEED;
  Math.random = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  try {
    return run();
  } finally {
    Math.random = random;
  }
}

/** ARGB → #RRGGBB(COLORLESS는 null) */
const hexOfSeed = (seed: number) => (seed === COLORLESS ? null : `#${(seed & 0xffffff).toString(16).padStart(6, "0")}`);

export { SEED_SIDE, COLORLESS, seedOfPixels, hexOfSeed };
