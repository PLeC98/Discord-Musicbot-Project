// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 진입 파일의 첫 줄. 설정을 읽기 전에 .env를 process.env에 올리고, 연결 파일을 읽은 뒤 로그 언어를 고른다(LOG_LANGUAGE가 둘 중 하나에 있다).
// 설정에 닿는 진입 파일(기동, scripts)이 다른 무엇보다 먼저 불러온다(test/architecture가 지킨다).
// 사용자 데이터가 예전 위치에 남아 있으면 userdata/에 아무것도 쓰기 전에 멈춘다(infra/old-layout)

import { loadEnv } from "../config/env-file.ts";
import { configSource, loadConnection } from "../config/connection.ts";
import { chooseLogLanguage } from "../infra/log/choose-language.ts";
import { leftBehind, stopOnOldLayout } from "../infra/old-layout.ts";
import { EXIT } from "./exit-codes.ts";

if (leftBehind().length) {
  chooseLogLanguage();
  stopOnOldLayout("core", EXIT.badSetup);
}
loadEnv();
loadConnection();
chooseLogLanguage(configSource());
