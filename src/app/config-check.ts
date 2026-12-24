// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 설정 문제를 찍고, 있으면 멈춘다. config는 불러와도 멈추지 않고 목록만 내므로 진입 파일이 첫 줄에서 호출한다.
// out: warn, error를 가진 것(로거나 console). exit: 멈추는 법(테스트가 넘긴다)
// 로그 언어를 고르며 남긴 알림도 여기서 찍는다. 설정 문제로 멈추기 전이라 .env를 고친 직후에도 보인다
import { EXIT } from "./exit-codes.ts";
import { takeLogLanguageNotice } from "../infra/log/choose-language.ts";
import { connectionProblem } from "../config/connection.ts";
import { L } from "../infra/log/text.ts";
import { logLanguage } from "../rules/languages.ts";
import type { LogText } from "../infra/log/log-text.ts";

type Checked = { warnings: LogText[]; problems: LogText[] };
type Out = { warn(line: LogText): unknown; error(line: LogText): unknown };

/** 설정의 문제에 연결 파일과 키 파일의 문제를 더한 것. 두 파일을 고치는 명령(pnpm run setup:bot)은 더하지 않고 검사한다 */
function withConnection({ warnings, problems }: Checked): Checked {
  const trouble = connectionProblem();
  return { warnings, problems: trouble ? [...problems, trouble] : problems };
}

function stopOnConfigProblems(config: Checked, out: Out, exit: (code: number) => void = (code) => process.exit(code)) {
  const notice = takeLogLanguageNotice();
  if (notice) out.warn(L.config.logLanguageIgnored({ value: notice.value, malformed: notice.kind === "malformed", language: logLanguage() }));
  config.warnings.forEach((line) => out.warn(line));
  if (config.problems.length === 0) return;
  config.problems.forEach((line) => out.error(line));
  exit(EXIT.badSetup);
}

export { stopOnConfigProblems, withConnection };
