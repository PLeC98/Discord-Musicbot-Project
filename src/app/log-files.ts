// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 로그 파일과 운영자 감사 기록을 운영 설정값(LOG_FILE_*, AUDIT_LOG_DAYS)에 맞춘다. 바뀌면 재시작 없이 적용한다.

import path from "node:path";
import config from "../config/index.ts";
import logger from "../infra/log/logger.ts";
import logSink from "../infra/log/sink.ts";
import { createFileDestination, startFileCleanup } from "../infra/log/file.ts";
import { startAudit } from "../infra/log/audit.ts";
import { L } from "../infra/log/text.ts";
const log = logger.child({ category: "core" });

type LogFiles = {
  /** 지금 설정으로 맞춘다. 로그 파일 설정이 그대로면 파일을 다시 열지 않는다 */
  apply(): void;
  close(): void;
};

/**
 * 로그 파일을 열고 앞서 모인 줄부터 쓴다. 설정 DB를 열지 못하고 멈춘 기동도 파일에 남도록 DB보다 먼저 호출한다.
 * 저장된 설정을 아직 모르므로 apply 전에는 저장을 끄지도, 파일을 지우지도 않는다(기본값으로 정리하면 더 길게 보관하려던 파일이 사라진다)
 */
function openLogFiles(): LogFiles {
  const { file } = config.logging;
  let writer: ReturnType<typeof createFileDestination> | null = createFileDestination({ file, maxBytes: 0, maxAgeDays: 0, totalBytes: 0 });
  let cleanup: ReturnType<typeof startFileCleanup> | null = null;
  let applied = "";
  let auditDays = 0;
  // 한 번만 등록하고 writer를 바꿔 끼운다. 받는 곳이 없으면 싱크가 줄을 모아 두었다가, 저장을 다시 켤 때 꺼 둔 동안의 줄까지 파일에 쓴다
  logSink.addDestination((record) => writer?.write(record));
  log.info({ tags: ["startup"] }, L.core.logFilePath({ file }));

  function applyFile() {
    const { fileEnabled, maxBytes, maxAgeDays, totalBytes } = config.logging;
    const next = JSON.stringify([fileEnabled, maxBytes, maxAgeDays, totalBytes]);
    if (next === applied) return;
    applied = next;
    const wasWriting = writer !== null;
    if (wasWriting && !fileEnabled) log.info(L.core.logFileOff());
    writer?.close();
    cleanup?.close();
    writer = fileEnabled ? createFileDestination({ file, maxBytes, maxAgeDays, totalBytes }) : null;
    cleanup = fileEnabled ? null : startFileCleanup({ file, maxAgeDays, totalBytes });
    if (!wasWriting && fileEnabled) log.info(L.core.logFilePath({ file }));
  }

  // 감사 기록은 로그 파일 저장을 꺼도 남긴다
  function applyAudit() {
    if (config.logging.auditDays === auditDays) return;
    auditDays = config.logging.auditDays;
    startAudit({ dir: path.join(path.dirname(file), "audit"), days: auditDays });
  }

  return {
    apply() {
      applyFile();
      applyAudit();
    },
    close() {
      writer?.close();
      cleanup?.close();
    },
  };
}

export { openLogFiles };
export type { LogFiles };
