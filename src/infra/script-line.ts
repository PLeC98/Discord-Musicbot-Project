// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 터미널 스크립트(install:*, pnpm commands, pnpm install의 단계)가 찍는 한 줄. 봇 로그와 같은 모양(시각 INFO  [분류] 내용, 명사형 끝)이고 이모지는 Windows 콘솔(cmd)에서 깨지기 쉬워 쓰지 않는다.
// 로거를 불러올 수 없는 스크립트가 쓴다(로거는 console을 가로채고, pnpm install의 첫 단계에는 node_modules가 없다). 로그 문구 디스크립터(infra/log/log-text)와 줄 시각(infra/log/line-time)만 import한다(둘 다 아무것도 import하지 않는다)

import { renderLogText, type LogText } from "./log/log-text.ts";
import { lineTime, LINE_TIME } from "./log/line-time.ts";

type ScriptLevel = "info" | "warn" | "error";

/** category 분류로 찍는 함수. info는 표준 출력, warn과 error는 표준 오류. line: 로그 문구 디스크립터(로그 언어로 변환한다), now: 시계(테스트가 넘긴다) */
function scriptLine(category: string, now: () => number = Date.now): (level: ScriptLevel, line: LogText) => void {
  return (level, line) => {
    const text = `${lineTime(now())} ${level.toUpperCase().padEnd(5)} [${category}] ${renderLogText(line)}`;
    if (level === "info") console.log(text);
    else console.error(text);
  };
}

/** 이 모양의 줄에서 앞의 레벨과 분류를 뗀다(봇이 스크립트 출력을 자기 로그에 옮겨 적을 때) */
const stripScriptPrefix = (line: string) => line.replace(LINE_TIME, "").replace(/^(INFO|WARN|ERROR)\s+\[[^\]]+\]\s*/, "");

export { scriptLine, stripScriptPrefix };
export type { ScriptLevel };
