// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 처리가 예외를 던졌을 때 안내를 어디에 표시할지. 로그와 안내는 상호작용 진입점이 맡는다.
// 플레이스홀더("검색 중", "처리 중")를 표시한 핸들러는 그 플레이스홀더를 안내로 바꾸는 법을 선언한다. 선언이 없으면 진입점의 기본대로 보인다

import type { Notice } from "./text/notice.ts";

type Show = (notice: Notice) => Promise<unknown>;

const shows = new WeakMap<object, Show>();

/** 이 상호작용이 예외를 던지면 안내를 show로 표시한다 */
function showFailureWith(interaction: object, show: Show) {
  shows.set(interaction, show);
}

/** 선언된 안내 방법. 없으면 null */
function failureShow(interaction: object): Show | null {
  return shows.get(interaction) ?? null;
}

export { showFailureWith, failureShow };
