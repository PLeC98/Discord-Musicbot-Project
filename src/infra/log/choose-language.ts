// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 로그 언어 고르기: LOG_LANGUAGE(.env, 셸 환경) → OS 언어 → 기준 언어. 진입 파일이 첫 줄에서 호출한다(.env를 읽는 진입은 app/env-bootstrap이 읽은 바로 뒤, 나머지는 choose-at-start).
// 설정, 로거보다 먼저 돌아 language와 태그 맞추기(infra/language-tag) 말고는 아무 모듈도 import하지 않는다. 전역 process.env와 Intl만 읽는다.
// OS 언어는 Node에 내장된 ICU의 기본 로케일이다. Windows는 표시 언어가 아니라 지역 형식, Linux, macOS는 LC_ALL, LC_MESSAGES, LANG 차례(C는 en-US)

import { LOG_LANGUAGES, setLogLanguage, type LogLanguage } from "./language.ts";
import { matchTag } from "../language-tag.ts";

/** 적은 LOG_LANGUAGE를 쓸 수 없는 사유. malformed: 언어 태그 형식이 아님, unavailable: 그 언어의 로그 문구가 없음 */
type LogLanguageNotice = { kind: "malformed" | "unavailable"; value: string };

// 언어 태그의 형식(언어 2 ~ 3자, 그 뒤 하이픈으로 이은 1 ~ 8자 조각)
const TAG = /^[a-z]{2,3}(?:-[a-z0-9]{1,8})*$/i;

/** 유닉스 로케일 형식(ko_KR.UTF-8, ko_KR@euro)을 태그 형식(ko-KR)으로 바꾼다. 인코딩과 modifier는 뗀다 */
const asTag = (value: string) => value.replace(/[.@].*$/, "").replaceAll("_", "-");

/** 태그와 정확히 같은 것, 그다음 문자 체계가 같은 가장 가까운 것(en-US-u-va-posix는 en, infra/language-tag). 없으면 null */
const logLanguageOf = (tag: string): LogLanguage | null => matchTag([tag], LOG_LANGUAGES) as LogLanguage | null;

/** 적은 값(빈 값은 없는 것으로)과 OS 로케일로 고른 언어. 적은 값을 쓸 수 없으면 알림과 함께 OS 언어, 기준 언어 차례로 고른다 */
function pickLogLanguage(setting: string | undefined, osLocale: string | undefined): { language: LogLanguage; notice: LogLanguageNotice | null } {
  const value = setting?.trim() ?? "";
  let notice: LogLanguageNotice | null = null;
  if (value && !TAG.test(asTag(value))) notice = { kind: "malformed", value };
  else if (value) {
    const found = logLanguageOf(asTag(value));
    if (found) return { language: found, notice: null };
    notice = { kind: "unavailable", value };
  }
  const os = osLocale ? logLanguageOf(asTag(osLocale)) : null;
  return { language: os ?? LOG_LANGUAGES[0], notice };
}

/** OS 로케일(ICU 기본 로케일). 못 읽으면 undefined */
function osLocale(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale;
  } catch {
    return undefined;
  }
}

// 로거가 생기기 전에 고르므로 알림은 들고 있다가 설정 검사(app/config-check)가 꺼내 찍는다
let pending: LogLanguageNotice | null = null;

/** 로그 언어를 고르고 정한다. 진입 파일의 첫 줄만 호출한다 */
function chooseLogLanguage(env: Record<string, string | undefined> = process.env): void {
  const { language, notice } = pickLogLanguage(env.LOG_LANGUAGE, osLocale());
  setLogLanguage(language);
  pending = notice;
}

/** 고를 때 생긴 알림을 한 번 꺼낸다 */
function takeLogLanguageNotice(): LogLanguageNotice | null {
  const notice = pending;
  pending = null;
  return notice;
}

export { chooseLogLanguage, pickLogLanguage, takeLogLanguageNotice };
export type { LogLanguageNotice };
