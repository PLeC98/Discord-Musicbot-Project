// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 봇을 켤 때 DB를 열기 전에 하는 일: 비밀 키를 준비하고, 저장된 토큰을 확인하고, 없거나 거절된 값이 있으면 첫 설정을 연다.
// 첫 설정이 끝나면 다시 시작하지 않고 이어서 켜진다

import config from "../../config/index.ts";
import { useAppId } from "../../infra/app-id.ts";
import type { AppFlags } from "../../infra/gateway-intents.ts";
import logger from "../../infra/log/logger.ts";
import { L } from "../../infra/log/text.ts";
import { messageOf } from "../../rules/error-kind.ts";
import { loadApp, readApp } from "../app-info.ts";
import { isTerminal } from "../terminal.ts";
import type { Settled } from "./draft.ts";
import { judge } from "./judge.ts";
import { SILENT, type SetupReport } from "./report.ts";
import { runSetup } from "./run.ts";
import { lockedLeft, makeKey, saveChoices, saveConnection } from "./save.ts";

const log = logger.child({ category: "config" });

/** app: 토큰의 앱 설정(디스코드의 응답), settled: 첫 설정에서 정한 값(하지 않았으면 null), report: 켜지는 과정을 알릴 곳 */
type Connected = { app: AppFlags; settled: Settled | null; report: SetupReport };

/** 비밀 키가 없으면 만든다. 그 키로 암호화한 것이 남아 있으면 만들지 않고 false */
function settleKey(): boolean {
  if (config.secrets.key) return true;
  const left = lockedLeft();
  if (left.length) {
    log.error(L.config.secretKeyMissing({ names: left.join(", ") }));
    return false;
  }
  makeKey();
  log.info(L.config.secretKeyMade());
  return true;
}

/**
 * 디스코드에 접속할 값을 확인하거나 물어서 정한다. interrupt: 첫 설정을 취소했다, stop: 사람이 고쳐야 한다(까닭은 로그에 남겼다).
 * 디스코드가 답하지 않으면 예외를 던진다. screen: 첫 설정 화면을 준비하고 있으면 true
 */
async function connect(screen: () => Promise<boolean>): Promise<Connected | "interrupt" | "stop"> {
  if (!settleKey()) return "stop";
  const judged = await judge((token) => loadApp(() => readApp(token)));
  if (judged.kind === "ready") return { app: judged.app, settled: null, report: SILENT };
  if (judged.kind === "stop") {
    log.error(judged.line);
    return "stop";
  }
  if (!isTerminal(process)) {
    log.error(L.config.setupNeedsTerminal({ why: judged.why }));
    return "stop";
  }
  const done = await runSetup({ why: judged.why, known: judged.known, starts: true, screen, save: saveConnection });
  if (!done) return "interrupt";
  const { settled, report } = done;
  useAppId(settled.found.app.id);
  log.info(L.config.setupSaved({ app: settled.found.app.id, address: config.dashboard.url }));
  return { app: settled.found.raw, settled, report };
}

/** 첫 설정에서 고른 기본 설정을 저장한다(DB를 연 뒤). 못 해도 봇은 기본값으로 켜진다 */
function applyChoices(settled: Settled): void {
  try {
    saveChoices(settled);
  } catch (error) {
    log.warn(L.config.setupChoicesFailed({ error: messageOf(error) }));
  }
}

export { connect, applyChoices };
export type { Connected };
