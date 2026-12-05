// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 터미널 로그 한 줄 앞의 시각. 며칠씩 도는 봇이라 날짜까지 넣는다. 봇의 터미널 렌더(sink)와 터미널 스크립트(script-line)가 함께 쓴다.
// 로컬 시간대 기준으로 초 단위까지 표시한다. 전체 시각은 파일과 대시보드에 있다. script-line이 node_modules 없이 쓰므로 아무것도 import하지 않는다

const pad = (n: number) => String(n).padStart(2, "0");

/** ms: 시각(밀리초). "2026-12-03 04:29:01" 형식 */
function lineTime(ms: number): string {
  const at = new Date(ms);
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())}`;
}

/** 줄 앞에 붙은 lineTime과 뒤의 공백 하나 */
const LINE_TIME = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} /;

export { lineTime, LINE_TIME };
