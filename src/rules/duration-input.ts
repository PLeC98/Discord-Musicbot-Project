// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 판정: 사람이 적은 길이를 분으로 읽는다(비공개 세션의 직접 입력). 디스코드 명령과 대시보드가 같이 쓴다

// 단위와 그 분 수. 한국어와 영어 표기
const UNITS: Record<string, number> = { 시간: 60, h: 60, hr: 60, hrs: 60, hour: 60, hours: 60, 분: 1, m: 1, min: 1, mins: 1, minute: 1, minutes: 1 };

/**
 * 길이(분, 반올림). 숫자만이면 분, "1:30"은 시:분, 그 밖에는 수와 단위를 이어 쓴 것("90분", "1시간 30분", "1.5시간", "2h", "1h30m").
 * 읽지 못하면 null. 범위는 보지 않는다
 */
function minutesOf(text: string): number | null {
  const t = text.trim().toLowerCase().replace(/\s+/g, "");
  if (!t) return null;
  if (/^\d+$/.test(t)) return Number(t);
  const clock = /^(\d+):(\d{2})$/.exec(t);
  if (clock) return Number(clock[2]) < 60 ? Number(clock[1]) * 60 + Number(clock[2]) : null;
  let total = 0;
  let read = 0;
  for (const m of t.matchAll(/(\d+(?:\.\d+)?)([a-z가-힣]+)/g)) {
    const unit = UNITS[m[2] ?? ""];
    if (unit === undefined) return null;
    total += Number(m[1]) * unit;
    read += m[0].length;
  }
  return read > 0 && read === t.length ? Math.round(total) : null;
}

export { minutesOf };
