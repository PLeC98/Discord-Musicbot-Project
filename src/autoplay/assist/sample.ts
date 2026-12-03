// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 판정 테스트, 미리보기의 보기 곡. 판정이 달라지는 세 가지를 일부러 선택했다(멀쩡한 곡, 믹스, 길이 모름).
// 대시보드도 같은 것을 표시한다(공유 타입 contract/admin의 AI_SAMPLE_CANDIDATES). 그래서 Node를 import하지 않는다

import type { TestCandidate } from "./types.ts";

const SAMPLE_CANDIDATES: TestCandidate[] = [{ title: "System Of A Down - Toxicity (Official HD Video)", durationSec: 210 }, { title: "Rock Mix 2024 · 1 Hour Best Rock Songs", durationSec: 3600 }, { title: "이름만 아는 곡 (길이를 모르는 후보)" }];

export { SAMPLE_CANDIDATES };
