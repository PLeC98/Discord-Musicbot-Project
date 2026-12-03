// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 로그 수준(운영 설정값 LOG_LEVEL, LOG_CONSOLE_LEVEL)을 다시 시작 없이 로거와 터미널에 적용한다.

import config from "../config/index.ts";
import logger from "../infra/log/logger.ts";
import logSink from "../infra/log/sink.ts";

/** 지금 설정의 로그 수준을 적용한다. 터미널 수준이 빈 값이면 기록 수준과 같게 한다 */
function applyLogLevels() {
  logger.level = config.logging.level;
  logSink.setConsoleLevel(config.logging.consoleLevel);
}

export { applyLogLevels };
