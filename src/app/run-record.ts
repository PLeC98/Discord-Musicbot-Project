// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 실행 기록(database/run-state.json). 봇이 어떻게 끝났는지 다음 기동이 알게 한다.
//
// 기동이 begin()으로 {시작 시각}을 적고, 돌아 있는 동안 "마지막으로 살아 있던 시각"을 갱신한다. 끝낼 때 end()가 끝난 방식을 적는다.
// 끝난 방식이 없으면 기록 없이 끊긴 것이다(창 닫기, 강제 종료, 네이티브 충돌, 정전). 가동 시간은 마지막으로 살아 있던 시각까지로 본다.
// 짧게 끊긴 실행(기록 없이 끊김, 전역 폭주)이 연달아 두 번이면 이번 기동은 세션을 복원하지 않는다. 세션이 끊김의 원인이면 켤 때마다 다시 끊긴다.
// begin() 전에는 아무것도 쓰지 않는다(테스트, 스크립트가 실제 기록을 건드리지 않게).

import fs from "fs";
import path from "path";
import { PROJECT } from "../infra/project-paths.ts";
import logger from "../infra/log/logger.ts";
import { repeatingFailure } from "../infra/repeating-failure.ts";
import { codeOf, messageOf } from "../rules/error-kind.ts";
import { L } from "../infra/log/text.ts";
import type { LogText } from "../infra/log/log-text.ts";
const log = logger.child({ category: "core" });

type Ending = "shutdown" | "restart" | "startup-failed" | "global-flood";
type Run = { startedAt: number; aliveAt: number; ended: { how: Ending; at: number } | null; shortStreak: number };
/** 기동이 알게 되는 것 */
type Previous = { line: LogText; skipRestore: boolean; shortStreak: number };

const FILE = path.join(PROJECT.database, "run-state.json");
const ALIVE_MS = 30_000; // 살아 있던 시각을 갱신하는 간격(ms)
const SHORT_RUN_MS = 10 * 60_000; // 이보다 짧게 끊긴 실행을 센다(ms)
const SKIP_RESTORE_STREAK = 2;

const ENDINGS: Record<Ending, LogText> = { shutdown: L.core.runEndedShutdown(), restart: L.core.runEndedRestart(), "startup-failed": L.core.runEndedStartupFailed(), "global-flood": L.core.runEndedGlobalFlood() };

function span(ms: number) {
  const min = Math.floor(ms / 60_000);
  if (min < 1) return L.core.uptimeSeconds({ seconds: Math.max(0, Math.round(ms / 1000)) });
  if (min < 60) return L.core.uptimeMinutes({ minutes: min });
  return L.core.uptimeHoursMinutes({ hours: Math.floor(min / 60), minutes: min % 60 });
}

class RunRecord {
  file: string;
  now: () => number;
  run: Run | null = null;
  timer: NodeJS.Timeout | null = null;
  aliveFailure = repeatingFailure({ error: (line) => log.warn(line), info: (line) => log.info(line) }, L.core.runRecordUpdate());

  constructor(file = FILE, now = () => Date.now()) {
    this.file = file;
    this.now = now;
  }

  _read(): Run | null {
    try {
      const run = JSON.parse(fs.readFileSync(this.file, "utf8")) as Run;
      return typeof run.startedAt === "number" && typeof run.aliveAt === "number" ? run : null;
    } catch (error) {
      // 파일이 없는 것은 첫 기동이다
      if (codeOf(error) !== "ENOENT") log.warn(L.core.runRecordReadFailed({ error: messageOf(error) }));
      return null;
    }
  }

  // 쓰다 만 파일이 남지 않게 임시 파일에 쓰고 rename 한다
  _write() {
    if (!this.run) return;
    const temp = `${this.file}.${process.pid}.tmp`;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(temp, JSON.stringify(this.run));
    fs.renameSync(temp, this.file);
  }

  /** 기동. 이전 실행을 읽어 한 줄로 알려 주고 이번 실행을 적기 시작한다 */
  begin(): Previous {
    const previous = this._read();
    const at = this.now();
    let shortStreak = 0;
    let line = L.core.previousRunNone();
    if (previous) {
      const end = previous.ended?.at ?? previous.aliveAt;
      const uptime = end - previous.startedAt;
      const cut = !previous.ended || previous.ended.how === "global-flood";
      if (cut && uptime < SHORT_RUN_MS) shortStreak = previous.shortStreak + 1;
      const how = previous.ended ? ENDINGS[previous.ended.how] : L.core.runEndedUnrecorded();
      // 한 번은 앞 항목(끝난 방식, 가동)이 이미 말한다
      line = L.core.previousRun({ how, uptime: span(uptime), ended: Boolean(previous.ended), crashStreak: shortStreak >= 2 ? shortStreak : null });
    }
    this.run = { startedAt: at, aliveAt: at, ended: null, shortStreak };
    this._write();
    this.timer = setInterval(() => this._alive(), ALIVE_MS);
    this.timer.unref?.();
    return { line, shortStreak, skipRestore: shortStreak >= SKIP_RESTORE_STREAK };
  }

  _alive() {
    if (!this.run || this.run.ended) return;
    this.run.aliveAt = this.now();
    try {
      this._write();
      this.aliveFailure.ok();
    } catch (error) {
      // 다음 간격에 다시 적는다. 못 적어도 끝난 방식은 end()가 적는다
      this.aliveFailure.fail(`${this.file} (${String(codeOf(error) ?? messageOf(error))})`);
    }
  }

  /** 끝난 방식을 적는다. begin() 전이면 아무것도 안 한다 */
  end(how: Ending) {
    if (!this.run || this.run.ended) return;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    const at = this.now();
    this.run = { ...this.run, aliveAt: at, ended: { how, at } };
    try {
      this._write();
    } catch (error) {
      // 끝나는 중이다. 못 적으면 다음 기동이 "기록 없이 끊김"으로 본다
      log.warn(L.core.exitReasonWriteFailed({ error: messageOf(error) }));
    }
  }
}

/** 봇의 실행 기록 하나 */
const runRecord = new RunRecord();

export { runRecord, RunRecord, SHORT_RUN_MS, ALIVE_MS };
export type { Ending as RunEnding };
