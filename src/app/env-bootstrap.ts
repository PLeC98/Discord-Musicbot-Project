// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 진입 파일의 첫 줄. 설정을 읽기 전에 .env가 없으면 만들고, process.env에 올리고, 연결 파일을 읽은 뒤 로그 언어를 고른다(LOG_LANGUAGE가 둘 중 하나에 있다).
// 설정에 닿는 진입 파일(기동, scripts)이 다른 무엇보다 먼저 불러온다(test/architecture가 지킨다).
// 사용자 데이터가 예전 위치에 남아 있으면 .env를 만들기 전에 멈춘다(infra/old-layout).
// 만든 .env는 필수 값이 비어 있어 바로 뒤의 설정 검사가 무엇을 채울지 알리며 멈춘다

import { setupEnv, loadEnv, madeLine } from "../config/env-file.ts";
import { configSource, loadConnection } from "../config/connection.ts";
import { chooseLogLanguage } from "../infra/log/choose-language.ts";
import { leftBehind, stopOnOldLayout } from "../infra/old-layout.ts";
import { EXIT } from "./exit-codes.ts";

if (leftBehind().length) {
  chooseLogLanguage();
  stopOnOldLayout("core", EXIT.badSetup);
}
const made = setupEnv();
loadEnv();
loadConnection();
chooseLogLanguage(configSource());
// 로거는 설정을 읽어야 만들어지므로 아직 없다. 고른 언어로 찍도록 고른 뒤에 콘솔로 알린다
if (made) console.warn(madeLine());
