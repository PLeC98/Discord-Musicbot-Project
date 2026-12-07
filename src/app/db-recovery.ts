// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 기동 때 DB를 열기 전에 깨진 파일을 찾아 처리한다.
//   다시 만들 수 있는 DB(실행 상태, 캐시, AI 리퀘스트 로그, 로그인 세션): 묻지 않고 깨진 파일 사본 자리로 옮기고 새로 만든다
//   설정, 사용자 데이터, 청취 기록: 검사를 통과한 가장 새 스냅샷을 찾아 알리고, 터미널에서 복원할지 묻는다. 예면 교체하고 기동을 잇는다.
//   아니오, 후보 없음, 터미널이 아님(pm2, systemd, 도커, 서비스)이면 알리고 기동을 멈춘다(설정 오류 코드라 실행기와 바깥 감시가 다시 띄우지 않는다)
// 깨졌다고 단정할 수 없는 실패(I/O, 잠김)는 여기서 건드리지 않는다. DB를 열 때 지금처럼 알리고 멈춘다

import path from "path";
import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "core" });
import * as stores from "../store/stores.ts";
import * as snapshots from "../store/snapshots.ts";
import { applyStagedUsers } from "../store/users-db.ts";
import { applyStagedListening } from "../store/listening-restore.ts";
import { moveBroken } from "../store/snapshot-files.ts";
import { SNAPSHOT_DBS, type SnapshotDb } from "../rules/snapshots.ts";
import { askYesNo, isTerminal, type TerminalProc } from "./terminal.ts";
import { asText, type LogText } from "../infra/log/log-text.ts";
import { L } from "../infra/log/text.ts";

/** 바깥 경계. 테스트는 가짜 터미널과 시계를 넘긴다. yes: 묻지 않고 복원한다(복원만 하는 명령의 --yes), question: 터미널에 묻는 줄(없으면 기동의 질문) */
type RecoveryIo = { terminal: TerminalProc; now: () => number; yes?: boolean; question?: LogText };
const REAL: RecoveryIo = { terminal: process, now: Date.now };

/** ok: 기동을 잇는다, stop: 기동을 멈춘다(설정 오류), interrupt: 묻는 동안 Ctrl+C를 눌렀다(끄기) */
type Recovery = "ok" | "stop" | "interrupt";

const HOUR_MS = 60 * 60_000;
const snapshotDbOf = (fileName: string) => SNAPSHOT_DBS.find((db) => `${db}.db` === fileName) ?? null;

// 스냅샷으로 교체한다. 교체 길은 대시보드에서 예약한 복원과 같다(현재 파일의 기록 설정을 옮기고, 현재 파일은 backups에 남긴다)
function applyRestore(dir: string, db: SnapshotDb) {
  if (db === "settings") snapshots.applyStaged(dir);
  else if (db === "users") {
    const users = applyStagedUsers(dir);
    if (users?.unreadable) log.warn(L.core.usersDbCurrentUnreadable());
    if (users?.paused) log.warn(L.core.usersDbPausedAbsent({ count: users.paused }));
    if (users?.erased) log.warn(L.core.restoreErasedDropped({ count: users.erased }));
  } else if (applyStagedListening(dir)?.unreadable) log.warn(L.core.listeningDbCurrentUnreadable());
}

type Inspected = ReturnType<typeof stores.inspect>[number];
type Plan = { one: Inspected; db: SnapshotDb; candidate: { name: string; at: number } | null };

// 다시 만들 수 있는 DB의 깨진 파일을 옮긴다(기동이 새로 만든다)
function recreate(dir: string, broken: Inspected[]) {
  for (const one of broken.filter((b) => b.lost)) {
    const kept = moveBroken(dir, path.join(dir, one.fileName));
    log.warn(L.core.dbRecreated({ db: one.label, kept, lost: one.lost! }));
  }
}

// 후보를 알린다. 모든 DB에 후보가 있으면 true
function announce(plans: Plan[], now: number): boolean {
  for (const { one, candidate } of plans) {
    if (candidate) log.warn(L.core.dbRestoreCandidate({ db: one.label, name: candidate.name, hours: Math.max(0, Math.round((now - candidate.at) / HOUR_MS)) }));
    else log.error(L.core.dbNoSnapshot({ db: one.label }));
  }
  return plans.every((p) => p.candidate);
}

// 고른 사본으로 교체하고 다시 검사한다. 모두 멀쩡하면 true
function restore(dir: string, plans: Plan[]): boolean {
  for (const { db, candidate } of plans) {
    snapshots.stageForStartup(dir, db, candidate!.name);
    applyRestore(dir, db);
  }
  const after = stores.inspect(dir);
  for (const { one, candidate } of plans) {
    const now = after.find((a) => a.fileName === one.fileName)!.health;
    if (now.state !== "ok") {
      log.error(L.core.dbStillBroken({ db: one.label, detail: now.detail }));
      return false;
    }
    log.warn(L.core.dbRestored({ db: one.label, name: candidate!.name }));
  }
  return true;
}

// 복원해도 되는지 정한다. yes면 묻지 않고, 대화형 터미널이 아니면 멈춘다
async function confirm(io: RecoveryIo): Promise<"yes" | "stop" | "interrupt"> {
  if (io.yes) {
    log.warn(L.core.dbRestoreByFlag());
    return "yes";
  }
  if (!isTerminal(io.terminal)) {
    log.error(L.core.dbRestoreNoTerminal());
    return "stop";
  }
  const answer = await askYesNo(io.terminal, asText(io.question ?? L.core.dbRestoreQuestion()));
  if (answer !== "no") return answer;
  log.error(L.core.dbRestoreDeclined());
  return "stop";
}

/** dir: DB 폴더. 깨진 파일이 없으면 남은 깨진 파일 사본만 알리고 ok */
async function recoverDatabases(dir: string, io: RecoveryIo = REAL): Promise<Recovery> {
  const checked = stores.inspect(dir);
  for (const one of checked) if (one.health.state === "unreadable") log.warn(L.core.dbHealthUnknown({ db: one.label, detail: one.health.detail }));
  const broken = checked.filter((one) => one.health.state === "corrupt");
  for (const one of broken) log.error(L.core.dbCorrupt({ db: one.label, detail: one.health.state === "corrupt" ? one.health.detail : "" }));
  recreate(dir, broken);

  const plans = broken.flatMap((one): Plan[] => {
    const db = snapshotDbOf(one.fileName);
    return db ? [{ one, db, candidate: snapshots.newestHealthy(dir, db) }] : [];
  });
  if (!plans.length) {
    const left = snapshots.brokenCopies(dir);
    if (left.length) log.warn(L.core.brokenCopiesLeft({ names: left.join(", ") }));
    return "ok";
  }
  if (!announce(plans, io.now())) {
    log.error(L.core.dbRestoreImpossible());
    return "stop";
  }
  const go = await confirm(io);
  if (go !== "yes") return go;
  return restore(dir, plans) ? "ok" : "stop";
}

export { recoverDatabases };
export type { Recovery, RecoveryIo };
