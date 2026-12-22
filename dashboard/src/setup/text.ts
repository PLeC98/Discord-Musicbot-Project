// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 첫 설정을 진행하는 언어. 봇 기본 언어, 로그 언어와 따로다(로그는 영어로 보면서 설치는 자기 언어로 할 수 있다)

import { text, textLanguage as setupLanguage, useTextLanguage } from "../text/index.ts";
import { infoOf, type Language } from "../../../src/rules/languages.ts";

const T = text.setup;

/** 첫 설정의 글, 탭 제목, <html lang>을 그 언어로 바꾼다 */
async function useSetupLanguage(language: Language) {
  await useTextLanguage(language);
  document.documentElement.lang = infoOf(setupLanguage.value).htmlLang;
  document.title = T.title;
}

export { T, setupLanguage, useSetupLanguage };
