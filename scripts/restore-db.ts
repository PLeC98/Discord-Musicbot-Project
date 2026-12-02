/**
 * 깨진 DB를 스냅샷으로 복원만 하고 끝난다(봇은 켜지 않는다). 검사, 후보, 교체는 기동 때와 같다(app/db-recovery).
 * 대화형 터미널이면 묻고, 아니면(도커, pm2, systemd) --yes가 있어야 교체한다. 봇이 돌고 있으면(실행 잠금) 복원하지 않는다.
 * 종료 코드: 0 깨진 DB 없음, 복원함. 78 봇 실행 중, 후보 없음, 복원 거절, 물을 수 없음, 복원 뒤에도 깨짐, 검사하지 못한 DB 있음. 130 묻는 동안 Ctrl+C
 * 봇 모듈을 import하면 로거가 콘솔을 가로채므로 콘솔이 아니라 로거로 남긴다(봇과 같은 모양).
 */
import "../src/app/env-bootstrap.ts"; // 설정을 읽기 전에 .env를 읽는다(없으면 만든다)
import logger from "../src/infra/log/logger.ts";
import { PROJECT } from "../src/infra/project-paths.ts";
import { acquireInstanceLock } from "../src/infra/instance-lock.ts";
import * as stores from "../src/store/stores.ts";
import { recoverDatabases } from "../src/app/db-recovery.ts";
import { EXIT } from "../src/app/exit-codes.ts";
import { L } from "../src/infra/log/text.ts";

// 셸 관례: 128 + SIGINT(2)
const INTERRUPTED = 130;

const log = logger.child({ category: "core" });
const yes = process.argv.slice(2).includes("--yes");

const held = await acquireInstanceLock(PROJECT.database);
if (!held.ok) {
  log.error(L.core.alreadyRunning({ pid: held.holder, host: held.elsewhere }));
  process.exit(EXIT.badSetup);
}

const broken = stores.inspect(PROJECT.database).some((one) => one.health.state !== "ok");
const result = await recoverDatabases(PROJECT.database, { terminal: process, now: Date.now, yes });
if (result === "interrupt") process.exit(INTERRUPTED);
if (result === "stop") process.exit(EXIT.badSetup);
// 봇을 켤 때는 읽지 못한 DB를 그대로 열어 보지만, 이 명령은 모두 확인하지 못했으면 성공으로 끝내지 않는다
if (stores.inspect(PROJECT.database).some((one) => one.health.state !== "ok")) {
  log.error(L.core.dbUnchecked());
  process.exit(EXIT.badSetup);
}
if (!broken) log.info(L.core.dbNothingBroken());
await held.release();
process.exit(EXIT.stopped);
