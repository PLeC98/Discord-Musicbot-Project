// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 설정 문서 검사(장르, 활동 문구, AI, 프롬프트, 줄 형식)의 문장. 운영자가 고칠 것까지 적는다.
// 위치 값: 장르는 id(장르 식별자)와 source(몇 번째 출처), 활동 문구는 name(일정 이름. 없으면 기본 문구), AI는 model, 프롬프트는 section(몇 번째 섹션), 줄 형식은 at(몇 번째 글자)

import type { RuleParams, RuleSentences } from "../../../src/rules/rule-problem.ts";
import { sources } from "./sources.ts";

const sourceAt = (p: RuleParams) => `${p.id}의 ${p.source}번째 출처`;
// 출처 종류와 입력란의 화면 이름(sources). 표에 없으면 받은 값을 그대로 쓴다
const sourceTexts = sources as Record<string, { label: string; fields: Record<string, { label: string } | undefined> } | undefined>;
const typeName = (type: unknown) => sourceTexts[String(type)]?.label ?? String(type);
const fieldName = (type: unknown, key: unknown) => sourceTexts[String(type)]?.fields[String(key)]?.label ?? String(key);
// 이 가운데 하나는 채워야 하는 입력란. 하나뿐이면 그 입력란이 비었다고 알린다
function needOf(p: RuleParams) {
  const names = String(p.fields)
    .split(",")
    .map((key) => fieldName(p.type, key));
  return names.length === 1 ? `${names[0]} 입력란이 비어 있어요` : `${names.map((name) => `"${name}"`).join(", ")} 중 하나는 입력해야 해요`;
}
const statusAt = (p: RuleParams) => (p.name === undefined ? "기본 문구" : String(p.name));
// 화면의 조건 입력란 이름
const conditionName = (kind: unknown) => (({ date: "양력", lunar: "음력", time: "시간대" }) as Record<string, string | undefined>)[String(kind)] ?? String(kind);

const genres = {
  "genre-source-weight": (p) => `${sourceAt(p)}: 가중치는 1 이상이어야 해요`,
  "genre-source-min-score": (p) => `${sourceAt(p)}: 최소 평가 점수는 0 이상이어야 해요`,
  "genre-source-need": (p) => `${sourceAt(p)}(${typeName(p.type)}): ${needOf(p)}`,
  "genre-source-enum": (p) => `${sourceAt(p)}(${typeName(p.type)}): ${fieldName(p.type, p.key)}에 "${p.value}" 값은 쓸 수 없어요. 쓸 수 있는 것: ${p.allowed}`,
  "genre-source-years": (p) => `${sourceAt(p)}: 시작 연도가 끝 연도보다 늦어요`,
  "genre-source-lengths": (p) => `${sourceAt(p)}: 최소 길이가 최대 길이보다 길어요`,
  "genre-source-missing": (p) => `${sourceAt(p)}: 종류와 값을 입력해야 해요`,
  "genre-source-type": (p) => `${sourceAt(p)}: 알 수 없는 종류(${p.type})예요. 쓸 수 있는 것: ${String(p.types).split(", ").map(typeName).join(", ")}`,
  "genre-label": (p) => `${p.id}: 표시 이름은 1자 이상 100자 이하여야 해요`,
  "genre-emoji": (p) => `${p.id}: 장르 이모지는 이모지 한 글자나 봇의 앱 이모지(<:이름:id>) 하나여야 해요`,
  "genre-old-keywords": (p) => `${p.id}: 맨 위 keywords:는 더 이상 쓰지 않아요. sources:로 옮겨 주세요. sources: [{ type: keyword, keywords: [...] }]`,
  "genre-no-sources": (p) => `${p.id}: 출처가 하나는 있어야 해요`,
  "genre-min-duration": (p) => `${p.id}: 최소 길이는 0초 이상이어야 해요`,
  "genre-max-duration": (p) => `${p.id}: 최대 길이는 비워 두거나 0초보다 길게 입력해야 해요`,
  "genre-prefetch": (p) => `${p.id}: 대기열에 미리 넣을 곡 수는 전역 설정에서만 정할 수 있어요`,
  "genre-durations": (p) => `${p.id}: 이 장르의 최소 길이(${p.min}초)가 최대 길이(${p.max}초)보다 길어요`,
  "genres-enabled": () => "자동재생 켜기: true 또는 false여야 해요",
  "genres-too-many": (p) => `장르가 ${p.count}개예요. 디스코드 선택 메뉴는 ${p.max}개까지만 보여 줘요`,
  "genre-id-empty": () => "장르 식별자가 비어 있어요",
  "genre-id-numeric": (p) => `"${p.id}": 숫자만으로 된 식별자는 순서가 어긋나요. "${p.id}s"처럼 글자를 붙여 주세요`,
  "genre-id-reserved": (p) => `"${p.id}": 자동재생을 끈 상태를 나타내는 값이라 장르 식별자로 쓸 수 없어요. 다른 이름을 붙여 주세요`,
  "genre-id-long": (p) => `"${p.head}…": 식별자는 100자까지 쓸 수 있어요`,
  "defaults-prefetch": () => "대기열에 미리 넣을 곡 수는 1 이상이어야 해요",
  "defaults-min-duration": () => "최소 길이는 0초 이상이어야 해요",
  "defaults-max-duration": () => "최대 길이는 비워 두거나 0초보다 길게 입력해야 해요",
  "defaults-blocked": () => "제외 키워드는 목록으로 적어야 해요",
  "defaults-max-below-default": (p) => `최대 길이(${p.max}초)가 최소 길이의 기본값(${p.min}초)보다 짧아요`,
  "defaults-durations": () => "최소 길이가 최대 길이보다 길어요",
} satisfies Partial<RuleSentences>;

const status = {
  "status-range": (p, cause) => `${p.name}의 ${conditionName(p.kind)}: ${cause}`,
  "range-not-text": () => "글자로 적어야 해요",
  "range-split": (p) => `"${p.example}"처럼 ~로 나눠 적어야 해요`,
  "range-part": (p) => `"${p.part}"는 ${p.shape} 두 자리로 적어야 해요`,
  "status-empty-text": (p) => `${statusAt(p)}: 빈 문구가 있어요`,
  "status-long-text": (p) => `${statusAt(p)}: 문구가 ${p.max}자를 넘어요("${p.head}…")`,
  "status-type": (p) => `${statusAt(p)}: ${p.type}은 쓸 수 없는 활동 종류예요(${p.types})`,
  "status-message-shape": (p) => `${statusAt(p)}: 문구는 글자로 적거나 text/type으로 나눠 적어야 해요`,
  "status-no-messages": (p) => `${statusAt(p)}: 문구가 하나는 있어야 해요`,
  "status-entry-empty": (p) => `${p.name}: 내용이 비어 있어요`,
  "status-entry-no-when": (p) => `${p.name}: 양력, 음력, 시간대 중 하나는 설정해야 해요`,
  "status-special-shape": () => "special은 이름을 붙인 목록이어야 해요",
  "status-name-empty": () => "일정 이름이 비어 있어요",
  "status-name-numeric": (p) => `"${p.name}": 숫자만으로 된 이름은 순서가 어긋나요. "${p.name}년"처럼 글자를 붙여 주세요`,
  "status-enabled": () => "상태 문구 켜기: true 또는 false여야 해요",
  "status-interval": (p) => `문구 변경 주기는 ${p.min}초 이상 ${p.max}초 이하여야 해요`,
} satisfies Partial<RuleSentences>;

// 범위를 보는 AI 설정의 화면 이름. 끝이 Ms인 것은 화면에서 초로 입력한다
const aiNames: Record<string, string> = { timeoutMs: "타임아웃(초)", batchSize: "요청 하나에 보낼 곡 수", retries: "실패 시 재요청 횟수", retryDelayMs: "재시도 대기 시간(초)", retryDelayMaxMs: "최대 대기 시간(초)" };
const aiAmount = (key: unknown, value: unknown) => (String(key).endsWith("Ms") ? Number(value) / 1000 : Number(value));

const ai = {
  "ai-secret-header": () => "추가 파라미터에 비밀 헤더(Authorization, x-api-key, Cookie 등)는 적을 수 없어요. 키는 API 키 입력란에 입력해 주세요(암호화해 저장해요)",
  "ai-between": (p) => `${aiNames[String(p.key)] ?? p.key}: ${aiAmount(p.key, p.min)}~${aiAmount(p.key, p.max)} 사이여야 해요`,
  "ai-line-format-text": () => "줄 형식은 글자로 적어야 해요",
  "ai-line-format": (p, cause) => `줄 형식 ${p.at}번째 글자: ${cause}`,
  "ai-list-shape": () => "후보 목록 설정은 이름:값 형식이어야 해요",
  "ai-provider": (p) => `프로바이더는 ${p.providers} 중 하나여야 해요`,
  "ai-enabled": () => "AI 보조 켜기: true 또는 false여야 해요",
  "ai-temperature": () => "temperature는 params 아래에 모델별로 적어요",
  "ai-skip-confident": () => "일치하는 곡은 검증 건너뛰기: true 또는 false여야 해요",
  "ai-total-timeout": () => "판정 전체 상한(초): 0(제한 없음) 또는 1~3600 사이여야 해요",
  "ai-retry-timeouts": () => "타임아웃 시 재요청: true 또는 false여야 해요",
  "ai-retry-status": () => "재요청할 응답 코드는 400~599 사이여야 해요(예: 429, 503)",
  "ai-extra-text": () => "추가 파라미터는 한 줄에 하나씩 적어야 해요",
  "ai-extra-no-name": (p) => `추가 파라미터 ${p.line}번째 줄: 이름=값 형식이 아니라서 요청에서 제외돼요`,
  "ai-extra-no-value": (p) => `추가 파라미터 ${p.line}번째 줄: 값이 비어 있어서 요청에서 제외돼요`,
  "ai-extra-bad-name": (p) => `추가 파라미터 ${p.line}번째 줄: 사용할 수 없는 이름(${p.name})이라서 요청에서 제외돼요`,
  "ai-extra-bad-json": (p) => `추가 파라미터 ${p.line}번째 줄: json:: 뒤가 올바른 JSON 형식이 아니라서 요청에서 제외돼요`,
  "ai-prompt-field": () => "프롬프트는 AI 보조 탭의 프롬프트 입력란에 적어요. AI 설정의 prompt 필드는 쓰이지 않아요",
  "ai-project": () => "프로젝트 ID는 글자로 적어야 해요",
  "ai-location-text": () => "리전은 글자로 적어야 해요",
  "ai-location": () => "리전은 Vertex AI 리전 이름이어야 해요(영문 소문자, 숫자, 하이픈. 예: us-central1, global)",
  "ai-params-model": (p) => `파라미터 설정(${p.model}): 파라미터 이름과 값을 짝지어 적어야 해요`,
  "ai-params-shape": () => "파라미터 설정은 모델별로 파라미터 이름과 값을 짝지어 적어야 해요",
  "ai-hide-models": () => '목록에서 모델 숨기기: 글자 목록이어야 해요(예: ["*sora*", "gpt-3.5*"])',
  "ai-prompt-names": () => "섹션 이름은 글자 목록이어야 해요",
  "ai-needs-provider": () => "AI 보조를 켜려면 프로바이더를 선택해야 해요",
  "ai-needs-base-url": () => "커스텀 프로바이더는 엔드포인트 주소를 입력해야 해요",
  "ai-base-url": () => "엔드포인트 주소는 http:// 또는 https://로 시작해야 해요",
  "ai-needs-model": () => "모델을 선택하거나 입력해야 해요",
  "format-needs-title": () => "{{title}}이 있어야 해요. 판정할 대상이 제목이에요",
} satisfies Partial<RuleSentences>;

const prompt = {
  "prompt-shape": () => "프롬프트는 섹션 목록이어야 해요(역할과 내용이 있는 항목)",
  "prompt-section-shape": (p) => `${p.section}번째 섹션: 역할과 내용을 적어야 해요`,
  "prompt-role": (p) => `${p.section}번째 섹션: 역할은 ${p.roles} 중 하나여야 해요`,
  "prompt-text": (p) => `${p.section}번째 섹션: 내용은 글자로 적어야 해요`,
  "prompt-format": (p, cause) => `${p.section}번째 섹션 ${p.at}번째 글자: ${cause}`,
  "prompt-chatml": (p) => `${p.section}번째 섹션: 내용에 <|im_start|>, <|im_end|>를 적을 수 없어요`,
  "prompt-needs-list": (p) => `어딘가에 ${p.mark}가 있어야 해요. 그 위치에 판정할 후보가 들어가요`,
} satisfies Partial<RuleSentences>;

const format = {
  "format-unclosed": () => "{{를 닫는 }}가 없어요",
  "format-block-unclosed": (p) => `${p.exist} 블록을 닫는 {{/}}가 없어요`,
  "format-stray-close": () => "닫을 블록이 없는데 {{/}}가 있어요",
  "format-unknown-block": (p) => `모르는 블록이에요(${p.raw}). 블록은 {{${p.exist} 값}} … {{:else}} … {{/}} 하나뿐이에요`,
  "format-block-test": (p) => `${p.exist} 뒤에 확인할 값을 입력해야 해요. 예: {{${p.exist} {{duration}}}}`,
  "format-stray-else": (p) => `{{:else}}는 ${p.exist} 블록 안에만 쓸 수 있어요`,
  "format-double-else": () => "{{:else}}가 한 블록에 두 개 있어요",
  "format-renamed": (p) => `이름이 바뀌었어요: {{${p.name}}} → ${p.now}`,
  "format-unknown-name": (p) => `모르는 이름이에요(${p.raw}). 쓸 수 있는 것: ${p.known}`,
  "format-no-arg": (p) => `{{${p.name}}}에는 :: 뒤의 값을 붙일 수 없어요`,
} satisfies Partial<RuleSentences>;

export { genres, status, ai, prompt, format };
