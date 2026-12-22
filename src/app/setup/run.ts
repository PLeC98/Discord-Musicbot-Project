// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 첫 설정의 진행: 진행 언어, 어디에서 설정할지, 화면이나 터미널에서 값 정하기, 저장.
// 묻는 동안 로그 줄은 모아 두었다가 끝난 뒤에 찍고, 일회용 코드가 든 주소는 로그를 거치지 않고 터미널에만 찍는다

import config from "../../config/index.ts";
import { DEFAULT_DASHBOARD_PORT, isPreset } from "../../config/connection.ts";
import { inContainer } from "../../dashboard/bind-plan.ts";
import { checkAddress, checkSecret, checkToken, enableIntents } from "../../dashboard/connection-checks.ts";
import type { LanguageChoice } from "../../dashboard/contract/setup.ts";
import { findTlsFiles } from "../../dashboard/tls-files.ts";
import { LOG_LANGUAGES } from "../../infra/log/language.ts";
import logSink from "../../infra/log/sink.ts";
import { PROJECT } from "../../infra/project-paths.ts";
import { availableLanguages, infoOf, isAvailable, logLanguage, type Language } from "../../rules/languages.ts";
import { textFor } from "../../ui/text/index.ts";
import { borrowTerminal } from "../terminal.ts";
import { createDraft, type Checks, type Draft, type Known, type Settled } from "./draft.ts";
import type { Why } from "./judge.ts";
import { hasDisplay, openBrowser } from "./open-browser.ts";
import { reportTo, SILENT, type SetupReport } from "./report.ts";
import { openSetupServer } from "./server.ts";
import { askInTerminal, askLanguage, askWhere, defaultBasics, type Languages } from "./terminal.ts";
import type { SetupText } from "./terminal-draw.ts";
import { Cancelled, terminalUi, type Ui } from "./terminal-ui.ts";

/** 바깥 경계. 테스트는 가짜를 넘긴다 */
type SetupIo = { proc: Parameters<typeof terminalUi>[0]; env: NodeJS.ProcessEnv; openBrowser(url: string): void; checks: Checks; dist: string };
const REAL: SetupIo = { proc: process, env: process.env, openBrowser, checks: discordChecks(), dist: PROJECT.dashboardDist };

/**
 * why: 시작하는 까닭, known: 이미 정해져 묻지 않는 값, starts: 저장한 뒤 봇이 이어서 켜진다,
 * screen: 화면 파일을 준비하고 있으면 true, save: 정한 값을 저장한다
 */
type SetupJob = { why: Why; known: Known; starts: boolean; screen(): Promise<boolean>; save(settled: Settled): void };
type SetupDone = { settled: Settled; report: SetupReport };

function discordChecks(): Checks {
  const place = () => ({ envHost: config.dashboard.host, container: inContainer(), certs: findTlsFiles({ envCert: config.dashboard.tlsCert, envKey: config.dashboard.tlsKey, root: PROJECT.userData, certsDir: PROJECT.certs }).files !== null });
  return {
    token: (value, appId) => checkToken(value, { appId, ownerId: config.dashboard.ownerId }),
    intents: (token) => enableIntents(token, { ownerId: config.dashboard.ownerId }),
    address: (raw, port) => checkAddress(raw, port, place()),
    secret: (value, appId) => checkSecret(value, appId),
  };
}

const choiceOf = (tag: string): LanguageChoice => {
  const { name, hello } = infoOf(tag as Language);
  return { tag: tag as Language, name, hello };
};

/** 터미널에 묻는 자리. asked: 직접 고른 진행 언어(고르지 않았으면 null) */
type Scene = { ui: Ui; T: SetupText; asked: Language | null; languages: Languages };

/** 터미널에서 값을 묻고 넘긴다. 정하지 못한 것이 있으면 까닭을 찍고 null */
async function settleHere({ ui, T, asked, languages }: Scene, draft: Draft): Promise<Settled | null> {
  await askInTerminal(ui, T, draft, languages, DEFAULT_DASHBOARD_PORT);
  const refusal = await draft.start(asked);
  if (!refusal) return draft.finished;
  ui.refused(refusal);
  return null;
}

/** 값을 다 정할 때까지 어디에서 설정할지 묻고 거기서 진행한다 */
async function settle(scene: Scene, { draft, screen, starts, io }: { draft: Draft; screen: boolean; starts: boolean; io: SetupIo }): Promise<SetupDone> {
  const { ui, T, asked, languages } = scene;
  const { choices, logChoices, logSettled, now } = languages;
  for (;;) {
    const way = screen ? await askWhere(ui, T, { ssh: Boolean(io.env.SSH_CONNECTION || io.env.SSH_TTY), display: hasDisplay(io.env), away: false }) : "terminal";
    if (way === "terminal") {
      const settled = await settleHere(scene, draft);
      if (settled) return { settled, report: SILENT };
      continue;
    }
    const server = await openSetupServer({ draft, dist: io.dist, asked, fallback: now, languages: choices, logLanguages: logChoices, logSettled, defaultPort: DEFAULT_DASHBOARD_PORT, starts });
    try {
      ui.gap();
      ui.text(T.screen.open);
      ui.link(server.url);
      io.openBrowser(server.url);
      const settled = await ui.during(T.screen.waiting, draft.finished);
      return { settled, report: reportTo(draft, server.close) };
    } catch (error) {
      await server.close();
      throw error;
    }
  }
}

/**
 * 터미널에 묻는 자리를 연다. 진행 언어(언어가 둘 이상일 때)를 물은 뒤 run을 실행하고, 끝나면 터미널을 되돌린다.
 * 취소했으면(Ctrl+C) null. 터미널이 있을 때만 호출한다
 */
async function atTerminal<Out>(io: Pick<SetupIo, "proc">, run: (scene: Scene) => Promise<Out>): Promise<Out | null> {
  const giveBack = borrowTerminal(io.proc);
  const release = logSink.holdTerminal();
  const choices = availableLanguages().map((one) => choiceOf(one.tag));
  const logChoices = LOG_LANGUAGES.map(choiceOf);
  const log = logLanguage();
  let now: Language = isAvailable(log, availableLanguages()) ? log : choices[0].tag;
  const ui = terminalUi(io.proc, () => textFor(now).setup);
  try {
    const asked = await askLanguage(ui, choices, now);
    now = asked ?? now;
    return await run({ ui, T: textFor(now).setup, asked, languages: { choices, logChoices, logSettled: isPreset("LOG_LANGUAGE"), now } });
  } catch (error) {
    if (!(error instanceof Cancelled)) throw error;
    ui.end(textFor(now).setup.cancelled, "yellow");
    return null;
  } finally {
    giveBack();
    release();
  }
}

const draftOf = ({ languages }: Scene, known: Known, io: SetupIo) => createDraft({ known, checks: io.checks, defaults: defaultBasics(languages) });

/** 정한 값을 저장하고 끝 줄을 찍는다. 저장하지 못하면 화면에도 알린 뒤 예외를 던진다 */
async function finish({ ui, T }: Scene, { settled, report }: SetupDone, { starts, save }: Pick<SetupJob, "starts" | "save">): Promise<void> {
  try {
    save(settled);
  } catch (error) {
    ui.end(T.saveFailed, "red");
    await report.failed("");
    throw error;
  }
  ui.end(starts ? T.saved.starts : T.saved.only, ["green", "bold"]);
}

/** 물어서 정하고 저장한다. 취소했으면 저장하지 않고 null */
const runSetup = ({ why, known, starts, screen, save }: SetupJob, io: SetupIo = REAL): Promise<SetupDone | null> =>
  atTerminal(io, async (scene) => {
    const { ui, T } = scene;
    ui.section(T.title);
    ui.text(T.why[why]);
    ui.gap();
    const ready = await ui.during(T.screen.building, screen());
    if (!ready) ui.note(T.screen.notBuilt);
    const done = await settle(scene, { draft: draftOf(scene, known, io), screen: ready, starts, io });
    await finish(scene, done, { starts, save });
    return done;
  });

export { runSetup, atTerminal, draftOf, settleHere, finish, REAL };
export type { Scene, SetupIo, SetupDone };
