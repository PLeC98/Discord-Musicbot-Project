// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 복원만 하는 명령(scripts/restore-db, pnpm run restore-db)의 구현. 봇은 켜지 않는다. 검사, 후보 고르기, 교체는 기동 때와 같다(app/db-recovery).
// 대화형 터미널이면 묻고, 아니면(도커, pm2, systemd) yes가 있어야 교체한다. 봇이 돌고 있으면(실행 잠금) 복원하지 않는다

import logger from "../infra/log/logger.ts";
import { acquireInstanceLock, holderText } from "../infra/instance-lock.ts";
import * as stores from "../store/stores.ts";
import { recoverDatabases, type RecoveryIo } from "./db-recovery.ts";
import { EXIT } from "./exit-codes.ts";
import { L } from "../infra/log/text.ts";

const log = logger.child({ category: "core" });

/** 셸에서 관례로 쓰는 Ctrl+C 종료 코드: 128 + SIGINT(2) */
const INTERRUPTED = 130;

/**
 * dir: DB 폴더. 종료 코드를 반환한다. 0: 깨진 DB 없음, 복원함.
 * 78: 봇 실행 중, 후보 없음, 복원 거절, 물을 수 없음, 복원 뒤에도 깨짐, 검사하지 못한 DB 있음. 130: 묻는 동안 Ctrl+C
 */
async function restoreDb(dir: string, io: RecoveryIo): Promise<number> {
  const held = await acquireInstanceLock(dir, "scripts/restore-db.ts");
  if (!held.ok) {
    log.error(L.core.alreadyRunning({ holder: holderText(held) }));
    return EXIT.badSetup;
  }
  try {
    const broken = stores.inspect(dir).some((one) => one.health.state !== "ok");
    const result = await recoverDatabases(dir, { ...io, question: L.core.dbRestoreOnlyQuestion() });
    if (result === "interrupt") return INTERRUPTED;
    if (result === "stop") return EXIT.badSetup;
    // 봇을 켤 때는 읽지 못한 DB를 그대로 열어 보지만, 이 명령은 모두 확인하지 못했으면 성공으로 끝내지 않는다
    if (stores.inspect(dir).some((one) => one.health.state !== "ok")) {
      log.error(L.core.dbUnchecked());
      return EXIT.badSetup;
    }
    if (!broken) log.info(L.core.dbNothingBroken());
    return EXIT.stopped;
  } finally {
    await held.release();
  }
}

export { restoreDb, INTERRUPTED };
