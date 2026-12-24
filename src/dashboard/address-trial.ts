// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 새 대시보드 주소의 시험. 새 주소, 포트로 봇을 켜고, 바꾼 운영자가 제한 시간 안에 새 주소로 로그인하면 확정한다. 아니면 원래 주소로 다시 켠다.
// 로그인이 끝났다는 것은 포트, 프록시, 디스코드에 등록한 돌아올 주소가 모두 맞다는 뜻이다. 틀린 주소를 저장해 대시보드에 들어가지 못하게 되는 일을 막는다.
// 시험은 한 번의 실행 동안만 유지된다. 시험 중에 봇이 어떻게 끝나든 다음 기동은 원래 주소로 켠다(infra/connection-file의 begun).
// 시험하는 동안 config.dashboard에는 원래 주소가 남는다(디스코드 메시지의 링크). 대시보드를 여는 쪽만 openBundle을 쓴다

import config from "../config/index.ts";
import { addressValues, updateConnection, withValues } from "../config/connection-save.ts";
import { connectionProblem, isPreset, savedConnection } from "../config/connection.ts";
import type { AddressBundle, AddressTrial } from "../infra/connection-file.ts";
import logger from "../infra/log/logger.ts";
import { L } from "../infra/log/text.ts";
import { asText, type LogText } from "../infra/log/log-text.ts";
import { messageOf } from "../rules/error-kind.ts";
import { isBotOwner } from "../usecases/permissions.ts";
import type { TrialView } from "./contract/connection.ts";

const log = logger.child({ category: "dashboard" });

/** 새 주소로 로그인하기를 기다리는 시간(ms). 대시보드를 연 뒤부터 잰다 */
const TRIAL_MS = 10 * 60_000;

type Restart = Express.Locals["restart"];
/** over: 되돌리기로 했다. 다시 시작하기 전까지는 새 주소로 열려 있다 */
type Running = { trial: AddressTrial; until: number | null; timer: NodeJS.Timeout | null; over: boolean; restart: Restart };
let running: Running | null = null;

const BUNDLE_NAMES = ["DASHBOARD_URL", "DASHBOARD_PORT", "DASHBOARD_HOST", "DASHBOARD_TRUST_PROXY"] as const;
/** 묶음 중 하나라도 환경 변수로 정했는가. 함께 바꿔야 하는 값이라 묶음 전체를 읽기 전용으로 둔다 */
const bundlePreset = () => BUNDLE_NAMES.some((name) => isPreset(name));

/** 확정된 묶음(저장된 값) */
const settledBundle = (): AddressBundle => {
  const { url, port, host, trustProxy } = config.dashboard;
  return { url, port, host: host ?? "", trustProxy: trustProxy ?? "" };
};
/** 이번 실행이 대시보드를 여는 묶음. 시험 중이면 새 묶음 */
const openBundle = (): AddressBundle => running?.trial.bundle ?? settledBundle();
/** 이번 실행의 대시보드가 받는 공개 주소. 시험 중이면 원래 주소와 새 주소(맨 앞이 원래 주소) */
const openUrls = (): readonly string[] => [...new Set([config.dashboard.url, openBundle().url])];
/** 시험 중인 새 주소. 시험 중이 아니면 null */
const trialUrl = () => (running ? running.trial.bundle.url : null);

/** 읽지 못하게 된 연결 파일에는 쓰지 않는다. 빈 내용에서 시작해 토큰까지 지우게 된다 */
function change(next: Parameters<typeof updateConnection>[0]) {
  const locked = connectionProblem();
  if (locked) throw new Error(asText(locked));
  updateConnection(next);
}
const dropTrial = () => change(({ trial: _, ...rest }) => rest);

/** 대시보드를 만들기 전에 호출한다. 저장해 둔 새 주소가 있으면 시험을 시작하고, 지난 실행이 시험하다 끝났으면 버린다 */
function beginTrial(restart: Restart): void {
  const trial = savedConnection()?.trial;
  if (!trial) return;
  try {
    if (trial.begun || bundlePreset()) {
      dropTrial();
      log.warn(L.dashboard.addressTrialDropped({ url: trial.bundle.url, preset: !trial.begun }));
      return;
    }
    // 새 주소로 켜기 전에 적는다. 적지 못하면 새 주소가 봇을 죽일 때마다 다시 시험하게 되므로 시험하지 않는다
    change((saved) => ({ ...saved, trial: { ...trial, begun: true } }));
  } catch (error) {
    log.error(L.dashboard.addressTrialSaveFailed({ error: messageOf(error) }));
    return;
  }
  running = { trial, until: null, timer: null, over: false, restart };
}

/** 대시보드를 열었는지(opened) 알린다. 열지 못했으면 바로 되돌린다 */
function trialOpened(opened: boolean): void {
  // 여는 도중에 온 요청이 이미 되돌렸을 수 있다
  if (!running || running.over) return;
  if (!opened) return void revertTrial(L.dashboard.addressTrialNotOpened());
  running.until = Date.now() + TRIAL_MS;
  running.timer = setTimeout(() => revertTrial(L.dashboard.addressTrialTimedOut({ minutes: TRIAL_MS / 60_000 })), TRIAL_MS).unref();
  log.warn(L.dashboard.addressTrialStarted({ url: running.trial.bundle.url, minutes: TRIAL_MS / 60_000, by: running.trial.by }));
}

/**
 * 원래 주소로 되돌린다. 저장해 둔 새 주소를 버리고, 새 주소로 켜져 있으면 다시 시작한다(실행기가 없으면 사람이 다시 시작할 때까지 새 주소로 열려 있다).
 * after: 다시 시작을 미뤄 실행하는 곳(응답을 보낸 뒤). 생략하면 바로 한다. 저장해 둔 새 주소를 버리지 못해 다음 기동 때 시험하게 되면 false
 */
function revertTrial(why: LogText, after: (restart: () => void) => void = (restart) => restart()): boolean {
  if (running?.over) return true;
  try {
    dropTrial();
  } catch (error) {
    log.error(L.dashboard.addressTrialSaveFailed({ error: messageOf(error) }));
    // 시험 중이면 begun이 적혀 있어 다음 기동 때 버린다
    if (!running) return false;
  }
  log.warn(L.dashboard.addressTrialReverted({ why, url: config.dashboard.url, restarting: Boolean(running?.restart) }));
  if (!running) return true;
  if (running.timer) clearTimeout(running.timer);
  Object.assign(running, { over: true, until: null });
  const { restart } = running;
  if (restart) after(() => restart(why, { announce: true }));
  return true;
}

/** 로그인을 마쳤다. home: 그 로그인이 시작되고 돌아온 공개 주소. 바꾼 운영자가 새 주소로 로그인했으면 새 주소를 확정한다 */
function settleTrial(userId: string, home: string): void {
  if (!running || running.over) return;
  const { bundle, by } = running.trial;
  if (home !== bundle.url || userId !== by || !isBotOwner(userId)) return;
  try {
    change(({ trial: _, values, ...rest }) => ({ ...rest, values: withValues(values, { ...addressValues(bundle), DASHBOARD_HOST: bundle.host, DASHBOARD_TRUST_PROXY: bundle.trustProxy }) }));
  } catch (error) {
    log.error(L.dashboard.addressTrialSaveFailed({ error: messageOf(error) }));
    return;
  }
  if (running.timer) clearTimeout(running.timer);
  running = null;
  log.warn(L.dashboard.addressTrialSettled({ url: bundle.url, by }));
}

/** 시험의 상태. waiting: 저장했고 다시 시작하면 시험한다, over: 되돌리기로 했고 다시 시작하면 원래 주소로 켜진다. 시험이 없으면 null */
function trialState(): TrialView | null {
  if (running) return { state: running.over ? "over" : "running", bundle: running.trial.bundle, leftMs: running.until && Math.max(0, running.until - Date.now()) };
  const trial = savedConnection()?.trial;
  return trial ? { state: "waiting", bundle: trial.bundle, leftMs: null } : null;
}

/** 테스트: 진행 중인 시험을 없앤다 */
function _resetTrial() {
  if (running?.timer) clearTimeout(running.timer);
  running = null;
}

export { beginTrial, trialOpened, revertTrial, settleTrial, trialState, trialUrl, openBundle, openUrls, bundlePreset, TRIAL_MS, _resetTrial };
