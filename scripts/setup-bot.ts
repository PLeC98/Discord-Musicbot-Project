// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 봇을 끈 채 접속 정보를 설정하거나 바꾼다(app/setup/command). `pnpm run setup:bot`

import "../src/app/env-bootstrap.ts"; // 설정을 읽기 전에 .env와 연결 파일을 읽는다
import * as configCheck from "../src/app/config-check.ts";
import * as loadedConfig from "../src/config/index.ts"; // 설정 값과 함께 문제, 경고 목록

// 비밀 키 파일과 연결 파일의 문제는 이 명령이 고친다
configCheck.stopOnConfigProblems(loadedConfig, console);
const { setupCommand } = await import("../src/app/setup/command.ts");
process.exit(await setupCommand());
