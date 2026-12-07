// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 규칙 문제(rules/rule-problem)를 문장으로 변환하는 진입점. 언어 폴더(locales/<언어>/rules/)를 밖에서 직접 import하지 않는다.
// 여기서는 로그 언어로만 변환한다. 화면은 이 진입점을 import하지 않는다

import * as ko from "../../../locales/ko/rules/index.ts";
import { BASE_LANGUAGE, TEST_LANGUAGE, logLanguage, type TextLanguage } from "../languages.ts";
import { bundles } from "../../infra/text-bundle.ts";
import { ruleLine, type RuleProblem } from "../rule-problem.ts";
import { isLogText, logText, type LogText } from "../../infra/log/log-text.ts";
import { errorProblem } from "../error-kind.ts";
import type { RuleSource } from "./shape.ts";

const SOURCES: Readonly<Record<TextLanguage, RuleSource>> = { ko };

const { textFor: ruleTextFor, missingText: missingRuleText } = bundles(SOURCES, (text: RuleSource) => text, { base: BASE_LANGUAGE, test: TEST_LANGUAGE });

/** 문제 하나를 로그 언어의 문장으로 변환한다 */
const logRuleLine = (problem: RuleProblem) => ruleLine(ruleTextFor(logLanguage()).problems, problem);

/** 문제 하나를 로그 문구 디스크립터로 만든다. 감싼 이유는 값 안의 디스크립터(cause)로 넣는다 */
function ruleLogText(problem: RuleProblem): LogText {
  return logText(`rule.${problem.code}`, { ...problem.params, ...(problem.cause ? { cause: ruleLogText(problem.cause) } : {}) }, () => logRuleLine(problem));
}

/** 화면까지 가는 예외. problem은 화면이 변환하고 메시지는 로그 언어의 문장이다. code: 종류 판정(rules/error-kind)이 보는 이름 */
function ruleError(problem: RuleProblem, { code, cause }: { code?: string; cause?: unknown } = {}): Error {
  return Object.assign(new Error(logRuleLine(problem), cause === undefined ? undefined : { cause }), { problem, logText: ruleLogText(problem) }, code === undefined ? {} : { code });
}

/** 오류를 로그 문구의 값으로 바꾼다. 디스크립터로 남겨 두어 바깥 줄에서도 예외 원인을 문구 코드로 찾을 수 있다 */
function errorText(error: unknown): string | LogText {
  const attached: unknown = error && typeof error === "object" && "logText" in error ? error.logText : null;
  if (isLogText(attached)) return attached;
  const problem = errorProblem(error);
  return problem.code === "plain" ? String(problem.params?.text ?? "") : ruleLogText(problem);
}

/** 소스 종류의 이름(로그 언어). 모르는 종류면 type을 돌려준다 */
const logSourceLabel = (type: string) => ruleTextFor(logLanguage()).sources[type]?.label ?? type;

export { ruleTextFor, missingRuleText, logRuleLine, ruleLogText, ruleError, errorText, logSourceLabel };
export type { RuleSource };
