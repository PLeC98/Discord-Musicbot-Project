// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 첫 설정의 진행: 진행 언어, 어디에서 설정할지, 화면이나 터미널에서 값 정하기, 저장.
// 묻는 동안 로그 줄은 모아 두었다가 끝난 뒤에 찍고, 일회용 코드가 든 주소는 로그를 거치지 않고 터미널에만 찍는다

import fs from "node:fs/promises";
import config from "../../config/index.ts";
import { DEFAULT_DASHBOARD_PORT, isPreset } from "../../config/connection.ts";
import { inContainer } from "../../dashboard/bind-plan.ts";
import { checkAddress, checkSecret, checkToken, enableIntents, restOf } from "../../dashboard/connection-checks.ts";
import type { LanguageChoice } from "../../dashboard/contract/setup.ts";
import { findTlsFiles } from "../../dashboard/tls-files.ts";
import { disableUserInstall } from "../../dashboard/user-install.ts";
import { LOG_LANGUAGES } from "../../infra/log/language.ts";
import logger from "../../infra/log/logger.ts";
import logSink from "../../infra/log/sink.ts";
import { L } from "../../infra/log/text.ts";
import { PROJECT } from "../../infra/project-paths.ts";
import { messageOf } from "../../rules/error-kind.ts";
import { availableLanguages, infoOf, isAvailable, logLanguage, type Language } from "../../rules/languages.ts";
import { errorText } from "../../rules/text/index.ts";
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
import { openTunnel, REAL_TUNNEL, type OpenTunnel, type TunnelIo } from "./tunnel.ts";

const log = logger.child({ category: "config" });

/** 바깥 경계. 테스트는 가짜를 넘긴다 */
type SetupIo = { proc: Parameters<typeof terminalUi>[0]; env: NodeJS.ProcessEnv; openBrowser(url: string): void; checks: Checks; rest: typeof restOf; dist: string; tunnel: TunnelIo };
const REAL: SetupIo = { proc: process, env: process.env, openBrowser, checks: discordChecks(), rest: restOf, dist: PROJECT.dashboardDist, tunnel: REAL_TUNNEL };
/** 터널을 열어 두는 상한(ms) */
const TUNNEL_MS = 30 * 60_000;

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

/** 터미널에서 값을 묻고 넘긴다. 정하지 못한 것이 있으면 까닭을 찍고 null. port: 묻지 않고 쓸 대시보드 포트(쓸 수 없을 때만 묻는다) */
async function settleHere({ ui, T, asked, languages }: Scene, draft: Draft, port = DEFAULT_DASHBOARD_PORT): Promise<Settled | null> {
  await askInTerminal(ui, T, draft, languages, port);
  const refusal = await draft.start(asked);
  if (!refusal) return draft.finished;
  ui.refused(refusal);
  return null;
}

type Asking = { draft: Draft; starts: boolean; io: SetupIo };

const openServer = ({ asked, languages }: Scene, { draft, starts, io }: Asking) => {
  const { choices, logChoices, logSettled, now } = languages;
  return openSetupServer({ draft, dist: io.dist, asked, fallback: now, languages: choices, logLanguages: logChoices, logSettled, defaultPort: DEFAULT_DASHBOARD_PORT, starts });
};

/** 이 기기의 브라우저에서 정한다 */
async function settleHereOnScreen(scene: Scene, asking: Asking): Promise<SetupDone> {
  const { ui, T } = scene;
  const { draft, io } = asking;
  const server = await openServer(scene, asking);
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

/** 터널을 연다. 못 열었으면 까닭을 찍고, 기다리다 돌아가기를 골랐으면 그대로 null */
async function openAway({ ui, T }: Scene, port: number, io: SetupIo): Promise<OpenTunnel | null> {
  const stop = new AbortController();
  let note: string = T.tunnel.download;
  let signer = "";
  let back = false;
  const opening = openTunnel(
    port,
    {
      signal: stop.signal,
      onProgress: (ratio) => (note = `${T.tunnel.download} ${Math.floor(ratio * 100)}%`),
      onVerified: (name) => ((signer = name), (note = T.tunnel.opening)),
      onOpen: () => (note = T.tunnel.naming),
    },
    io.tunnel,
  );
  try {
    const tunnel = await ui.during(
      () => note,
      opening,
      () => {
        if (note !== T.tunnel.naming) return;
        back = true;
        stop.abort();
      },
    );
    ui.ok(T.tunnel.verified(signer));
    return tunnel;
  } catch (error) {
    stop.abort();
    // 받던 파일과 띄운 프로그램을 치울 때까지 기다린다. 취소하는 사이에 열렸으면 닫는다
    await opening.then(
      (tunnel) => tunnel.close(),
      () => undefined,
    );
    if (error instanceof Cancelled) throw error;
    if (!back) ui.bad(T.tunnel.failed(String(errorText(error))));
    return null;
  }
}

/** 다른 기기의 브라우저에서 정한다. 터널을 못 열었거나 정하기 전에 닫혔으면 까닭을 찍고 null */
async function settleAway(scene: Scene, asking: Asking): Promise<SetupDone | null> {
  const { ui, T } = scene;
  const { draft, io } = asking;
  const server = await openServer(scene, asking);
  let tunnel: OpenTunnel | null = null;
  const close = async () => {
    await tunnel?.close();
    await server.close();
  };
  try {
    tunnel = await openAway(scene, server.port, io);
    if (!tunnel) {
      await close();
      return null;
    }
    const ended = Promise.withResolvers<"expired" | "abused" | "lost">();
    server.useTunnel({ host: tunnel.host, onAbuse: () => ended.resolve("abused") });
    void tunnel.lost.then(() => ended.resolve("lost"));
    const limit = setTimeout(() => ended.resolve("expired"), TUNNEL_MS);
    ui.gap();
    ui.text(T.tunnel.open);
    const url = `https://${tunnel.host}/#${server.code}`;
    ui.link(url);
    ui.note(T.tunnel.warning);
    ui.text(T.tunnel.closes(TUNNEL_MS / 60_000));
    ui.qr(url);
    const out = await ui.during(T.screen.waiting, Promise.race([draft.finished, ended.promise])).finally(() => clearTimeout(limit));
    if (typeof out !== "string") return { settled: out, report: reportTo(draft, close) };
    await close();
    ui.bad(T.tunnel[out]);
    return null;
  } catch (error) {
    await close();
    throw error;
  }
}

/** 값을 다 정할 때까지 어디에서 설정할지 묻고 거기서 진행한다. 앞에서 확인한 값은 다른 곳을 골라도 남아 있다 */
async function settle(scene: Scene, { screen, ...asking }: Asking & { screen: boolean }): Promise<SetupDone> {
  const { ui, T } = scene;
  const { env, tunnel } = asking.io;
  for (;;) {
    const way = screen ? await askWhere(ui, T, { ssh: Boolean(env.SSH_CONNECTION || env.SSH_TTY), display: hasDisplay(env), away: tunnel.available() }) : "terminal";
    if (way === "here") return settleHereOnScreen(scene, asking);
    if (way === "away") {
      const done = await settleAway(scene, asking);
      if (done) return done;
      ui.gap();
      continue;
    }
    const settled = await settleHere(scene, asking.draft);
    if (settled) return { settled, report: SILENT };
  }
}

/**
 * 터미널에 묻는 자리를 연다. 진행 언어(언어가 둘 이상일 때)를 물은 뒤 run을 실행하고, 끝나면 터미널을 되돌린다.
 * 취소했으면(Ctrl+C) null. 터미널이 있을 때만 호출한다
 */
async function atTerminal<Out>(io: Pick<SetupIo, "proc">, run: (scene: Scene) => Promise<Out>): Promise<Out | null> {
  const giveBack = await borrowTerminal(io.proc);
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
    await ui.close();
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

/** 새로 설정한 앱의 사용자 설치를 끈다. 끄지 못해도 봇은 켜진다 */
async function keepToServers({ token, found }: Settled, io: Pick<SetupIo, "rest">): Promise<void> {
  try {
    const result = await disableUserInstall(io.rest(token), found.raw);
    if (result === "off") log.info(L.config.userInstallOff());
    else if (result === "kept") log.warn(L.config.userInstallKept({ error: null }));
  } catch (error) {
    log.warn(L.config.userInstallKept({ error: messageOf(error) }));
  }
}

/** 물어서 정하고 저장한다. 취소했으면 저장하지 않고 null */
const runSetup = ({ why, known, starts, screen, save }: SetupJob, io: SetupIo = REAL): Promise<SetupDone | null> =>
  atTerminal(io, async (scene) => {
    const { ui, T } = scene;
    // 터널을 열어 둔 채 봇이 강제로 꺼졌으면 프로그램이 남아 있다. 지우지 못해도 다음 터널을 열 때 다시 지운다
    await fs.rm(io.tunnel.dir, { recursive: true, force: true }).catch(() => undefined);
    ui.section(T.title);
    ui.text(T.why[why]);
    ui.gap();
    const ready = await ui.during(T.screen.building, screen());
    if (!ready) ui.note(T.screen.notBuilt);
    const done = await settle(scene, { draft: draftOf(scene, known, io), screen: ready, starts, io });
    await finish(scene, done, { starts, save });
    await keepToServers(done.settled, io);
    return done;
  });

export { runSetup, atTerminal, draftOf, settleHere, finish, keepToServers, REAL };
export type { Scene, SetupIo, SetupDone };
