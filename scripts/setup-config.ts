// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * 설정 준비. .env가 없으면 .env.example을 복사하고 무작위로 만든 비밀 키(SECRETS_KEY)를 채운다(config/env-file).
 * 이미 있으면 손대지 않는다. 기동도 같은 것을 호출한다(pnpm은 의존성이 그대로면 이 단계를 건너뛴다).
 *
 * 장르, 상태 문구, AI 설정은 파일이 아니라 settings.db의 문서다. 처음에는 기본값(src/config/defaults)으로 돌고 대시보드에서 고친다.
 */
import "../src/infra/log/choose-at-start.ts"; // 다른 import보다 먼저 로그 언어를 고른다
import { messageOf } from "../src/rules/error-kind.ts";
import { setupEnv, madeLine } from "../src/config/env-file.ts";
import { stopOnOldLayout } from "../src/infra/old-layout.ts";
import { scriptLine } from "../src/infra/script-line.ts";
import { L } from "../src/infra/log/text.ts";

const say = scriptLine("config");

function setup() {
  if (setupEnv()) say("info", madeLine());
}

if (import.meta.main) {
  stopOnOldLayout("config", 1);
  try {
    setup();
  } catch (error) {
    // 설치 전체를 깨지 않는다. 기동이 다시 만들어 본다
    say("warn", L.config.envSetupFailed({ error: messageOf(error) }));
  }
}

export { setup };
