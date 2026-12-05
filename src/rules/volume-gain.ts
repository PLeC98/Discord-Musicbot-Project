// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 볼륨(0 ~ VOLUME_MAX 정수)을 PCM에 곱할 볼륨 게인으로 바꾸는 곳은 여기 하나다.
// 귀는 볼륨을 로그로 느끼므로 dB로 고르게 나눈다: 볼륨 1마다 0.4 dB, 1이 -39.6 dB, VOLUME_BASE(100)가 0 dB, 그 위는 증폭이고 125가 +10 dB. 0은 음소거다.
// 세제곱 같은 거듭제곱 곡선은 낮은 쪽이 -70 dB 아래로 떨어져 1 ~ 5가 들리지 않는다.

import { VOLUME_BASE, VOLUME_MAX } from "./limits.ts";

const STEP_DB = 0.4;

function gainOf(level: number): number {
  const clamped = Math.max(0, Math.min(VOLUME_MAX, level));
  if (clamped === 0) return 0;
  return 10 ** ((STEP_DB * (clamped - VOLUME_BASE)) / 20);
}

export { gainOf };
