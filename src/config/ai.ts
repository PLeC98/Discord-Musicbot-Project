// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// AI 보조 설정과 프롬프트(settings.db의 "ai", "ai-prompt" 문서, config/documents). 키는 비밀 표에 있다(store/ai-keys).

import { logRuleLine } from "../rules/text/index.ts";
import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "config" });
import * as documents from "./documents.ts";
import { aiProblems, aiSwitchedOff, aiWarnings } from "./schema/ai.ts";
import { promptProblems, type PromptSection } from "./schema/ai-prompt.ts";
import { L } from "../infra/log/text.ts";

const validateAi = aiProblems;

/** AI 설정 문서. 맨 위는 늘 표다 */
type ConfigData = Record<string, unknown>;

/** 지금 프롬프트. 비면 빈 목록(호출부가 기본 구성을 쓴다). 모양이 틀린 문서도 빈 목록이다 */
function aiPrompt(): PromptSection[] {
  const data = documents.get("ai-prompt");
  return Array.isArray(data) && !promptProblems(data, false).length ? (data as PromptSection[]) : [];
}

// ── AI 설정 ─────────────────────────────────────────────────────────────

// 곡을 선택할 때마다 읽히므로 틀려도 예외를 던지지 않는다(던지면 자동재생이 통째로 멈춘다). 같은 문제는 한 번만 알린다
let aiWarned = "";

/** 읽은 그대로의 AI 설정. 문제가 있으면 enabled: false를 얹는다 */
function ai(): ConfigData {
  const raw = documents.get("ai");
  const data = (raw && typeof raw === "object" ? raw : {}) as ConfigData;

  const problems = validateAi(data).map(logRuleLine);
  // 막지 않는 경고(파싱에 실패한 추가 파라미터 줄)도 같은 줄에 알린다. 꺼 두었으면 요청이 없어 알리지 않는다
  const lines = [...problems, ...(aiSwitchedOff(data) ? [] : aiWarnings(data).map(logRuleLine))];
  const key = lines.join("|");
  if (lines.length && key !== aiWarned) log.warn(L.config.aiAssistSettings({ lines: lines.join(" / ") }));
  aiWarned = key;

  // 하나라도 어긋나면 켜지 않는다. 반만 맞는 설정으로 호출하면 매번 실패하고 로그만 쌓인다
  return problems.length ? { ...data, enabled: false } : data;
}

export { ai, aiPrompt, validateAi };
export type { ConfigData };
