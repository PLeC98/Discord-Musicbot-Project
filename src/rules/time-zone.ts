// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 판정: 통계의 시간대. 호스트의 시간대는 읽지 않는다(봇이 도는 PC와 테스트를 돌리는 CI의 시간대가 다르다)

/** 런타임이 쓰는 표기의 IANA 시간대 이름(asia/seoul은 Asia/Seoul). 모르는 이름이면 null */
function timeZoneOf(value: unknown): string | null {
  if (typeof value !== "string" || !value || value.length > 64) return null;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: value }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

export { timeZoneOf };
