// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 터미널에서 묻는 첫 설정: 진행 언어(언어가 둘 이상일 때), 어디에서 설정할지, 터미널을 고르면 화면과 같은 단계.
// 그리기와 입력은 terminal-ui, 값의 확인은 draft가 맡는다. 이미 정해진 값의 단계는 건너뛴다

import { RECOMMENDED, type AddressView, type Basics, type IntentsView, type LanguageChoice, type Refusal } from "../../dashboard/contract/setup.ts";
import { callbackOf } from "../../rules/login-callback.ts";
import type { Language } from "../../rules/languages.ts";
import type { SetupText } from "./terminal-draw.ts";
import type { Draft } from "./draft.ts";
import type { Ui } from "./terminal-ui.ts";

/** choices, logChoices: 봇 기본 언어와 로그 언어로 고를 언어, now: 진행 언어 */
type Languages = { choices: readonly LanguageChoice[]; logChoices: readonly LanguageChoice[]; logSettled: boolean; now: Language };

const PORTAL = "https://discord.com/developers/applications";

// 진행 언어를 고르기 전의 물음
const BILINGUAL = { title: "언어 / Language", number: "번호 / Number" };

/** 그 언어가 선택지에 없으면 첫 선택지 */
const amongst = (choices: readonly LanguageChoice[], now: Language): Language => (choices.find((one) => one.tag === now) ?? choices[0]).tag;

/** 고르지 않았을 때의 기본 설정. 두 언어는 진행 언어를 따라간다 */
const defaultBasics = ({ choices, logChoices, now }: Languages): Basics => ({ bot: amongst(choices, now), log: amongst(logChoices, now), sponsorblock: true, invite: true });

/** 묻고 확인하기를 됐을 때까지 되풀이한다 */
async function until(ui: Ui, ask: () => Promise<string>, check: (value: string) => Promise<Refusal | null>, note: string): Promise<void> {
  for (;;) {
    const value = await ask();
    const refusal: Refusal | null = value ? await ui.during(note, check(value)) : { reason: "empty" };
    if (!refusal) return;
    ui.refused(refusal);
  }
}

async function pickLanguage(ui: Ui, choices: readonly LanguageChoice[], now: Language, label?: string): Promise<Language> {
  const names = choices.map((one) => one.name);
  const at = Math.max(
    choices.findIndex((one) => one.tag === now),
    0,
  );
  return choices[(await ui.pick(names, at + 1, label)) - 1].tag;
}

/**
 * 첫 설정을 진행할 언어. 맨 처음에 묻는다. 언어가 하나면 묻지 않고 null. now: OS 언어.
 * 지금 언어를 읽지 못하는 사람이 고르는 자리라 물음은 늘 한국어와 영어로 함께 적고, 언어 이름은 그 언어로 쓴 이름이다
 */
async function askLanguage(ui: Ui, choices: readonly LanguageChoice[], now: Language): Promise<Language | null> {
  if (choices.length <= 1) return null;
  ui.section(BILINGUAL.title);
  return pickLanguage(ui, choices, now, BILINGUAL.number);
}

type Way = "here" | "away" | "terminal";
const WAYS: readonly Way[] = ["here", "away", "terminal"];

/** 어디에서 설정할지. SSH면 붙여 넣을 수 있는 터미널, 화면이 없으면 다른 기기를 권한다. away: 다른 기기에서 여는 것을 쓸 수 있는 환경인가 */
async function askWhere(ui: Ui, T: SetupText, { ssh, display, away }: { ssh: boolean; display: boolean; away: boolean }): Promise<Way> {
  const ways = WAYS.filter((one) => away || one !== "away");
  const best: Way = ssh ? "terminal" : display ? "here" : away ? "away" : "terminal";
  ui.title(T.where);
  ui.gap();
  const names = ways.map((one) => T.ways[one]);
  return ways[(await ui.pick(names, ways.indexOf(best) + 1)) - 1];
}

/** 화면과 같은 단계를 글로 묻는다. 끝나면 draft에 모두 정해져 있다. 시작은 호출하는 쪽이 한다 */
async function askInTerminal(ui: Ui, T: SetupText, draft: Draft, languages: Languages, defaultPort: number): Promise<void> {
  const { settled } = draft.view();
  // 몇 번째 단계인지는 모두 물을 때만 보인다. 정해진 값이 있으면 물을 단계의 수가 토큰을 확인한 뒤에야 정해진다
  const all = !settled.token && !settled.address && !settled.secret && !settled.basics;
  let at = 0;
  const heading = (title: string) => ui.section(title, all ? `${++at}/${Object.keys(T.steps).length}` : "");

  if (!settled.token) {
    heading(T.steps.token);
    await askToken(ui, T, draft);
    heading(T.steps.intents);
    await askPermissions(ui, T, draft);
  }
  if (!settled.address) {
    heading(T.steps.address);
    const address = await askAddress(ui, T, draft, defaultPort);
    if (address.kind === "https") ui.note(T.address.https(address.port));
    if (address.kind === "lan") ui.note(T.address.lanOnly);
  }
  // 토큰을 확인하면서 저장해 둔 시크릿이 버려졌을 수 있어 다시 읽는다
  const now = draft.view();
  if (!now.settled.secret || now.redirect !== "ok") {
    heading(T.steps.login);
    await askLogin(ui, T, draft);
  }
  if (!settled.basics) {
    heading(T.steps.basics);
    await askBasics(ui, T, draft, languages);
  }
}

async function askToken(ui: Ui, T: SetupText, draft: Draft) {
  T.token.how.forEach((line, i) => ui.item(i + 1, line, i === 0 ? PORTAL : undefined));
  ui.gap();
  do {
    await until(ui, () => ui.read(T.token.ask, { hidden: true }), draft.token, T.checking);
    const app = draft.view().app;
    ui.ok(app ? T.token.found(app.name, app.operator, app.team) : "");
  } while (!(await ui.agree(T.token.confirm)));
}

/** 특권 인텐트의 상태를 찍는다. 여기서 켤 것이 있으면 true */
function showIntents(ui: Ui, T: SetupText, intents: IntentsView | null): boolean {
  if (!intents) {
    ui.note(T.intents.unknown);
    return false;
  }
  ui.text(T.intents.lead);
  for (const name of ["messageContent", "guildMembers"] as const) ui.state(intents[name], intents[name] ? T.intents.on : T.intents.off, `${T.intents.does[name]} (${T.intents.names[name]})`);
  if (intents.messageContent && intents.guildMembers) return false;
  if (intents.approval) ui.note(T.intents.approval);
  return !intents.approval;
}

/** 사용자 설치의 상태를 찍는다. 끌 것이 있으면 true */
function showUserInstall(ui: Ui, T: SetupText, on: boolean | null): boolean {
  if (on === null) return false;
  ui.gap();
  ui.text(T.intents.userInstall);
  ui.state(!on, on ? T.intents.on : T.intents.off, `${T.intents.does.userInstall} (${T.intents.names.userInstall})`);
  return on;
}

async function askPermissions(ui: Ui, T: SetupText, draft: Draft) {
  const { intents, userInstall } = draft.view();
  const left = [showIntents(ui, T, intents), showUserInstall(ui, T, userInstall)];
  if (!left.some(Boolean)) return;
  ui.gap();
  while (await ui.agree(T.intents.confirm)) {
    const refusal = await ui.during(T.checking, draft.permissions(RECOMMENDED));
    if (!refusal) return ui.ok(T.intents.applied);
    ui.refused(refusal);
  }
  ui.note(T.intents.skipped);
}

/** 포트는 기본 포트를 쓸 수 없을 때만 묻는다 */
async function askAddress(ui: Ui, T: SetupText, draft: Draft, defaultPort: number): Promise<AddressView> {
  ui.title(T.address.where);
  ui.gap();
  let other = (await ui.pick([T.address.local(`http://localhost:${defaultPort}`), T.address.other], 1)) === 2;
  let port = defaultPort;
  let url = other ? await ui.read(T.address.ask) : "";
  for (;;) {
    const refusal: Refusal | null = other && !url ? { reason: "empty" } : await ui.during(T.address.checking, draft.address(url, port));
    const { address } = draft.view();
    if (!refusal && address) return address;
    if (refusal) ui.refused(refusal);
    if (refusal?.reason === "port-used" || refusal?.reason === "port-bad" || refusal?.reason === "port-denied") port = Number(await ui.read(T.address.port));
    else {
      other = true;
      url = await ui.read(T.address.ask);
    }
  }
}

async function askLogin(ui: Ui, T: SetupText, draft: Draft) {
  const { app, address, settled } = draft.view();
  ui.item(1, T.login.redirect, callbackOf(address?.url ?? ""));
  if (!settled.secret) {
    ui.item(2, T.login.secret, `${PORTAL}/${app?.id ?? ""}/oauth2`);
    ui.gap();
    await until(ui, () => ui.read(T.login.ask, { hidden: true }), draft.secret, T.checking);
    ui.ok(T.login.ok);
  } else ui.gap();
  while (draft.view().redirect === "missing") {
    ui.bad(T.login.redirectMissing);
    if (!(await ui.agree(T.login.recheck))) return;
    const refusal = await ui.during(T.checking, draft.secret(null));
    if (refusal) ui.refused(refusal);
  }
  if (draft.view().redirect === "ok") ui.ok(T.login.redirectOk);
  else ui.note(T.login.redirectUnknown);
}

async function askBasics(ui: Ui, T: SetupText, draft: Draft, languages: Languages) {
  ui.text(T.basics.lead);
  const basics = defaultBasics(languages);
  const about = ({ title, body }: { title: string; body: string }) => {
    ui.gap();
    ui.title(title);
    ui.text(body);
    ui.gap();
  };
  for (const [id, choices] of [
    ["bot", languages.choices],
    ["log", languages.logSettled ? [] : languages.logChoices],
  ] as const) {
    if (choices.length <= 1) continue;
    about({ title: T.language[id].label, body: T.language[id].help });
    basics[id] = await pickLanguage(ui, choices, languages.now);
  }
  for (const id of ["sponsorblock", "invite"] as const) {
    about(T.basics[id]);
    basics[id] = await ui.agree(T.basics[id].ask);
  }
  await draft.basics(basics);
}

export { askLanguage, askWhere, askInTerminal, defaultBasics };
export type { Languages, Way };
