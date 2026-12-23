// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 봇을 켜지 않고 설정하는 명령(scripts/setup-bot, pnpm run setup:bot). 설정한 적이 없으면 첫 설정과 같은 것을 묻고, 있으면 바꿀 것을 고르게 한다.
// 비밀 키나 연결 파일을 잃었을 때 다시 시작하는 길도 여기뿐이다. 다른 봇의 토큰은 여기서만 받는다

import fs from "node:fs";
import path from "node:path";
import config from "../../config/index.ts";
import { connectionProblem, isPreset, savedConnection } from "../../config/connection.ts";
import type { FoundApp } from "../../dashboard/connection-checks.ts";
import { acquireInstanceLock, holderText } from "../../infra/instance-lock.ts";
import logger from "../../infra/log/logger.ts";
import { L } from "../../infra/log/text.ts";
import { PROJECT } from "../../infra/project-paths.ts";
import type { AppFlags } from "../../infra/gateway-intents.ts";
import { messageOf } from "../../rules/error-kind.ts";
import * as stores from "../../store/stores.ts";
import * as tunables from "../../store/tunables.ts";
import { loadApp, readApp } from "../app-info.ts";
import { EXIT } from "../exit-codes.ts";
import { INTERRUPTED } from "../restore-db.ts";
import { buildDashboardIfStale } from "../startup-prepare.ts";
import { isTerminal } from "../terminal.ts";
import type { Known, Settled } from "./draft.ts";
import { foundOf, judge, knownBesidesToken, usedBefore } from "./judge.ts";
import { SILENT } from "./report.ts";
import { atTerminal, draftOf, finish, keepToServers, REAL, runSetup, settleHere, type Scene, type SetupIo } from "./run.ts";
import { lockedLeft, makeKey, saveChoices, saveConnection } from "./save.ts";

const log = logger.child({ category: "config" });

/** 명령의 바깥 경계. read: 토큰의 앱 설정을 디스코드에서 읽는다, screen: 화면 파일을 준비하고 있으면 true */
type CommandIo = SetupIo & { files: Pick<typeof PROJECT, "secretKey" | "connection" | "database">; read(token: string): Promise<AppFlags>; screen(): Promise<boolean> };
const REAL_COMMAND: CommandIo = { ...REAL, files: PROJECT, read: readApp, screen: () => buildDashboardIfStale().then(() => fs.existsSync(path.join(REAL.dist, "setup.html"))) };

/** 버리고 다시 만들 것. key: 비밀 키, connection: 연결 파일 */
type Lost = { key: boolean; connection: boolean };

/** 되살릴 수 없는 것. 비밀 키를 잃었으면 연결 파일도 풀지 못한다 */
function lost(files: CommandIo["files"]): Lost {
  const key = !config.secrets.key && lockedLeft(files).length > 0;
  return { key, connection: connectionProblem() !== null && fs.existsSync(files.connection) };
}

const oldName = (file: string) => `${file}.old`;

/** 버릴 파일을 지우지 않고 이름을 바꾼다(쓰던 키를 나중에 찾을 수 있다). 앞서 남겨 둔 것이 있으면 번호를 붙인다 */
function putAside(file: string): void {
  if (!fs.existsSync(file)) return;
  let to = oldName(file);
  for (let n = 2; fs.existsSync(to); n++) to = `${oldName(file)}${n}`;
  fs.renameSync(file, to);
}

/** 정한 값을 저장한다. connection: 읽을 수 없는 연결 파일을 치운다. 고른 기본 설정은 DB에 있어 잠깐 연다 */
function save(settled: Settled, files: CommandIo["files"], connection: boolean): void {
  if (connection) putAside(files.connection);
  if (!config.secrets.key) {
    putAside(files.secretKey);
    makeKey(files);
  }
  saveConnection(settled, files);
  if (!settled.basics && !settled.language) return;
  try {
    stores.open(files.database);
    tunables.load();
    saveChoices(settled);
  } catch (error) {
    // 연결 값은 저장했다. 봇은 기본값으로 켜진다
    log.warn(L.config.setupChoicesFailed({ error: messageOf(error) }));
  } finally {
    stores.close();
  }
}

/** 잃은 것과 그 결과를 알리고 계속할지 묻는다 */
const agreeToLose = (left: Lost, io: CommandIo) =>
  atTerminal(io, async ({ ui, T }) => {
    ui.section(T.command.title);
    for (const [is, body, file] of [
      [left.key, T.command.keyLost, io.files.secretKey],
      [left.connection, T.command.connectionLost, io.files.connection],
    ] as const) {
      if (!is) continue;
      ui.note(body);
      if (fs.existsSync(file)) ui.text(T.command.renamed(path.basename(oldName(file))));
    }
    const go = await ui.agree(T.command.confirm, false);
    ui.end(go ? "" : T.command.keep);
    return go;
  });

type Item = "token" | "secret" | "address" | "bot";

/** 환경 변수로 정하지 않아 바꿀 수 있는 것 */
function changeable(): Item[] {
  const [token, secret, address] = [!isPreset("DISCORD_TOKEN"), !isPreset("CLIENT_SECRET"), !isPreset("DASHBOARD_URL")];
  return [...(token ? ["token" as const] : []), ...(secret ? ["secret" as const] : []), ...(address ? ["address" as const] : []), ...(token && secret ? ["bot" as const] : [])];
}

/** 고른 것만 비워 다시 묻게 한다. found: 저장된 토큰의 앱(디스코드가 거절했으면 null) */
function knownFor(item: Item, found: FoundApp | null): Known {
  const base: Known = { ...knownBesidesToken(true), token: found && { value: config.discord.token, found }, appId: savedConnection()?.appId ?? null };
  if (item === "token") return { ...base, token: null, appId: base.appId ?? found?.app.id ?? null };
  if (item === "secret") return { ...base, secret: null };
  if (item === "address") return { ...base, address: null, port: isPreset("DASHBOARD_PORT") ? config.dashboard.port : null };
  return { ...base, token: null, appId: null, secret: null };
}

/** 지금 설정을 보여 주고 바꿀 것을 물어 저장한다. 바꾸지 않았으면 false */
async function change(scene: Scene, found: FoundApp | null, io: CommandIo): Promise<boolean> {
  const { ui, T } = scene;
  const words = T.command;
  ui.section(words.title);
  if (found) ui.text(words.now.bot(found.app.name));
  else ui.bad(words.now.rejected);
  ui.text(words.now.address(config.dashboard.url));
  const presets = (["DISCORD_TOKEN", "CLIENT_SECRET", "DASHBOARD_URL", "DASHBOARD_PORT"] as const).filter((name) => isPreset(name));
  if (presets.length) ui.note(words.preset(presets.join(", ")));
  ui.gap();
  const items = changeable();
  if (items.length) ui.title(words.pick);
  ui.gap();
  const item = items.length ? items[(await ui.pick([...items.map((one) => words.items[one]), words.items.none], items.length + 1)) - 1] : undefined;
  if (item === "bot") ui.note(words.otherBot);
  if (!item || (item === "bot" && !(await ui.agree(words.confirm, false)))) {
    ui.end(words.keep);
    return false;
  }
  const draft = draftOf(scene, knownFor(item, found), io);
  let settled: Settled | null = null;
  while (!settled) settled = await settleHere(scene, draft, config.dashboard.port);
  await finish(scene, { settled, report: SILENT }, { starts: false, save: (value) => save(value, io.files, false) });
  if (item === "bot") await keepToServers(settled, io);
  return true;
}

/** 명령 전체. 실행 잠금을 쥔 채 호출한다 */
async function configure(io: CommandIo): Promise<number> {
  const left = lost(io.files);
  if (left.key || left.connection) {
    const go = await agreeToLose(left, io);
    if (go !== true) return go === null ? INTERRUPTED : EXIT.stopped;
  }
  const judged = await judge((token) => loadApp(() => io.read(token)), usedBefore(io.files.database));
  if (judged.kind === "stop") {
    log.error(judged.line);
    return EXIT.badSetup;
  }
  if (judged.kind === "ready" || judged.why === "rejected") {
    const found = judged.kind === "ready" ? foundOf(judged.app) : null;
    return (await atTerminal(io, (scene) => change(scene, found, io))) === null ? INTERRUPTED : EXIT.stopped;
  }
  // 연결 파일을 잃었으면 쓰던 주소를 모른다. 기본 주소로 넘겨짚지 않고 묻는다
  const known = left.connection && !isPreset("DASHBOARD_URL") ? { ...judged.known, address: null } : judged.known;
  const done = await runSetup({ why: judged.why, known, starts: false, screen: io.screen, save: (settled) => save(settled, io.files, left.connection) }, io);
  if (!done) return INTERRUPTED;
  // 화면이 저장이 끝난 상태를 받아 갈 때까지 기다린다
  await done.report.done();
  return EXIT.stopped;
}

/** 종료 코드를 반환한다. 0: 저장했거나 바꾸지 않았다, 75: 디스코드가 답하지 않는다, 78: 봇이 실행 중이거나 터미널이 아니다, 130: Ctrl+C */
async function setupCommand(io: CommandIo = REAL_COMMAND): Promise<number> {
  if (!isTerminal(io.proc)) {
    log.error(L.config.setupCommandNoTerminal());
    return EXIT.badSetup;
  }
  const held = await acquireInstanceLock(io.files.database, "scripts/setup-bot.ts");
  if (!held.ok) {
    log.error(L.core.alreadyRunning({ holder: holderText(held) }));
    return EXIT.badSetup;
  }
  try {
    return await configure(io);
  } catch (error) {
    log.error(L.config.setupFailed({ error: messageOf(error) }));
    return EXIT.transient;
  } finally {
    await held.release();
  }
}

export { setupCommand };
export type { CommandIo };
