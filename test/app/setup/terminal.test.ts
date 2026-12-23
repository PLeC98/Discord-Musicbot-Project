// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/app/setup/terminal.ts, terminal-ui.ts: 터미널에서 묻는 첫 설정. 정해진 값은 묻지 않고, 토큰과 시크릿을 찍지 않고, Ctrl+C면 멈춘다

import { test } from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { stripVTControlCharacters } from "node:util";
import { createDraft, type Checks, type Known } from "../../../src/app/setup/draft.ts";
import { askInTerminal, askLanguage, askWhere, defaultBasics, type Languages } from "../../../src/app/setup/terminal.ts";
import { Cancelled, terminalUi } from "../../../src/app/setup/terminal-ui.ts";
import { textFor } from "../../../src/ui/text/index.ts";
import { NONE, checksOf, foundOf } from "../../helpers/setup.ts";

const T = textFor("ko").setup;
const KOREAN = { tag: "ko" as const, name: "한국어", hello: "안녕하세요" };
const PSEUDO = { tag: "qps-ploc" as const, name: "Pseudo", hello: "Hello" };
const ONE: Languages = { choices: [KOREAN], logChoices: [KOREAN], logSettled: false, now: "ko" };

/** 묻는 줄이 나올 때마다 다음 답을 넣는 가짜 터미널. keys는 Enter까지 적은 그대로 넣는다 */
function terminal(keys: string[], columns = 80) {
  let raw = false;
  // Node처럼 pause 다음 틱에야 읽기가 멈춘다
  let reading = false;
  const freed: boolean[] = [];
  const setRawMode = (on: boolean) => {
    if (raw && !on) freed.push(reading);
    raw = on;
    return stdin;
  };
  const stdin = Object.assign(new PassThrough(), { isTTY: true, setRawMode });
  stdin.on("resume", () => (reading = true));
  stdin.on("pause", () => process.nextTick(() => (reading = !stdin.isPaused())));
  const stdout = Object.assign(new PassThrough(), { isTTY: true, columns });
  let printed = "";
  stdout.on("data", (chunk: Buffer) => {
    const text = chunk.toString();
    printed += text;
    if (/: $/.test(stripVTControlCharacters(text)) && keys.length) setImmediate(() => stdin.write(keys.shift()!));
  });
  const ui = terminalUi({ stdin, stdout } as unknown as Parameters<typeof terminalUi>[0], () => T);
  return { ui, stdin, left: keys, raw: () => raw, freed, printed: () => stripVTControlCharacters(printed) };
}

const draftOf = (known: Partial<Known> = {}, checks: Partial<Checks> = {}) => createDraft({ known: { ...NONE, ...known }, checks: { ...checksOf(), ...checks }, defaults: defaultBasics(ONE) });
const ENTER = "\r";

test("모두 물으면 단계를 세며 묻고, 토큰과 시크릿은 점으로만 찍는다", async () => {
  // 토큰, 이 봇으로, 인텐트 켜기, 이 기기에서만, 시크릿, SponsorBlock, /invite 끄기
  const { ui, printed, left, raw } = terminal(["a.token\r", ENTER, ENTER, ENTER, "a-secret\r", ENTER, "n\r"]);
  const draft = draftOf();
  await askInTerminal(ui, T, draft, ONE, 33333);
  assert.deepEqual(left, []);
  await ui.close();
  assert.equal(raw(), false);
  assert.match(printed(), /1\/5 {2}봇 토큰/);
  assert.match(printed(), /5\/5 {2}기본 설정/);
  assert.match(printed(), /http:\/\/localhost:33333\/auth\/callback/);
  assert.match(printed(), /applications\/a\/oauth2/);
  assert.ok(!printed().includes("a.token") && !printed().includes("a-secret"));
  assert.equal(await draft.start(null), null);
  const settled = await draft.finished;
  assert.deepEqual(settled.basics, { bot: "ko", log: "ko", sponsorblock: true, invite: false });
  assert.deepEqual([draft.view().intents?.guildMembers, draft.view().userInstall], [true, false]);
});

test("틀린 값은 까닭을 보이고 다시 묻는다", async () => {
  const { ui, printed, left } = terminal([ENTER, "bad\r", "a.token\r", "n\r", "b.token\r", ENTER, "n\r", "2\r", ENTER, "https://b.example\r", "b-secret\r", "n\r", ENTER, ENTER]);
  const draft = draftOf();
  await askInTerminal(ui, T, draft, ONE, 33333);
  assert.deepEqual(left, []);
  assert.match(printed(), new RegExp(T.problems.empty));
  assert.match(printed().replace(/\n. {2}/g, " "), /디스코드가 토큰을 거절했습니다/);
  assert.match(printed().replace(/\n. {2}/g, " "), /리디렉션에 이 주소가 없습니다/);
  assert.equal(draft.view().app?.id, "b");
  assert.equal(draft.view().redirect, "missing");
});

test("권장 설정을 적용하지 않으면 앱 설정을 바꾸지 않고, 이미 권장대로면 묻지 않는다", async () => {
  const known: Partial<Known> = { secret: { value: "a-secret", fixed: false }, address: { url: "http://localhost:33333", port: 33333, kind: "local" }, basics: true };
  const declined = terminal(["a.token\r", ENTER, "n\r"]);
  const draft = draftOf(known);
  await askInTerminal(declined.ui, T, draft, ONE, 33333);
  assert.deepEqual([draft.view().intents?.messageContent, draft.view().userInstall], [false, true]);

  const checks = checksOf();
  await checks.permissions("a.token", { messageContent: true, guildMembers: true, userInstall: false });
  const settled = terminal(["a.token\r", ENTER]);
  await askInTerminal(settled.ui, T, draftOf(known, checks), ONE, 33333);
  assert.deepEqual(settled.left, []);
  assert.ok(!settled.printed().includes(T.intents.confirm));
});

test("기본 포트를 쓸 수 없을 때만 포트를 묻는다", async () => {
  const address: Checks["address"] = async (raw, port) => (port === 33333 ? { reason: "port-used" } : checksOf().address(raw, port));
  const { ui, left } = terminal(["a.token\r", ENTER, ENTER, ENTER, "40000\r", "a-secret\r", "n\r", ENTER, ENTER]);
  const draft = draftOf({}, { address });
  await askInTerminal(ui, T, draft, ONE, 33333);
  assert.deepEqual(left, []);
  assert.equal(draft.view().address?.port, 40000);
});

test("정해진 값의 단계는 건너뛴다", async () => {
  const known: Partial<Known> = { appId: "a", secret: { value: "a-secret", fixed: false }, address: { url: "http://localhost:33333", port: 33333, kind: "local" }, basics: true };
  const repair = terminal(["a.new\r", ENTER, ENTER]);
  const draft = draftOf(known);
  await askInTerminal(repair.ui, T, draft, ONE, 33333);
  assert.deepEqual(repair.left, []);
  assert.ok(!repair.printed().includes(T.steps.login) && !repair.printed().includes("1/"));
  assert.equal(await draft.start(null), null);

  const onlySecret = terminal(["a-secret\r"]);
  const next = draftOf({ ...known, token: { value: "a.token", found: foundOf("a") }, secret: null });
  await askInTerminal(onlySecret.ui, T, next, ONE, 33333);
  assert.deepEqual(onlySecret.left, []);
  assert.ok(!onlySecret.printed().includes(T.steps.token));
});

test("저장해 둔 시크릿이 새 토큰의 앱과 맞지 않으면 시크릿도 묻는다", async () => {
  const { ui, left } = terminal(["a.new\r", ENTER, ENTER, "a-secret\r"]);
  const draft = draftOf({ secret: { value: "old-secret", fixed: false }, address: { url: "http://localhost:33333", port: 33333, kind: "local" }, basics: true });
  await askInTerminal(ui, T, draft, ONE, 33333);
  assert.deepEqual(left, []);
  assert.equal(await draft.start(null), null);
});

test("언어가 하나면 묻지 않고, 둘이면 고른 언어를 반환한다. 로그 언어를 정해 두었으면 그 물음은 없다", async () => {
  assert.equal(await askLanguage(terminal([]).ui, [KOREAN], "ko"), null);
  assert.equal(await askLanguage(terminal(["2\r"]).ui, [KOREAN, PSEUDO], "ko"), "qps-ploc");
  const { ui, printed, left } = terminal(["a.token\r", ENTER, ENTER, ENTER, "a-secret\r", ENTER, ENTER, ENTER]);
  const draft = draftOf();
  await askInTerminal(ui, T, draft, { choices: [KOREAN, PSEUDO], logChoices: [KOREAN, PSEUDO], logSettled: true, now: "qps-ploc" }, 33333);
  assert.deepEqual(left, []);
  assert.ok(!printed().includes(T.language.log.label));
  assert.equal(draft.view().basics?.bot, "qps-ploc");
});

test("어디에서 설정할지: SSH면 터미널, 화면이 없으면 다른 기기, 터널을 쓸 수 없으면 보이지 않는다", async () => {
  const where = (key: string, env: Parameters<typeof askWhere>[2]) => askWhere(terminal([key]).ui, T, env);
  assert.equal(await where(ENTER, { ssh: false, display: true, away: true }), "here");
  assert.equal(await where(ENTER, { ssh: true, display: false, away: true }), "terminal");
  assert.equal(await where(ENTER, { ssh: false, display: false, away: true }), "away");
  assert.equal(await where(ENTER, { ssh: false, display: false, away: false }), "terminal");
  assert.equal(await where("2\r", { ssh: false, display: true, away: false }), "terminal");
});

test("묻는 동안이나 기다리는 동안 Ctrl+C를 누르거나 터미널이 닫히면 멈추고 키 입력을 돌려놓는다", async () => {
  const asking = terminal(["abc\u0003"]);
  await assert.rejects(asking.ui.read("물음"), Cancelled);
  await asking.ui.close();
  assert.equal(asking.raw(), false);
  const waiting = terminal([]);
  setImmediate(() => waiting.stdin.write("\u0003"));
  await assert.rejects(waiting.ui.during("기다림", new Promise(() => {})), Cancelled);
  await waiting.ui.close();
  assert.equal(waiting.raw(), false);
  const closed = terminal([]);
  setImmediate(() => closed.stdin.end());
  await assert.rejects(closed.ui.read("물음"), Cancelled);
});

test("raw는 다 묻고 읽기가 멈춘 뒤에만 푼다(읽는 중에 풀면 Windows에서 다음 입력이 Enter를 누를 때까지 들어오지 않는다)", async () => {
  const { ui, raw, freed } = terminal(["1\r", "2\r"]);
  await ui.read("물음");
  await ui.during("기다림", Promise.resolve());
  await ui.read("물음");
  assert.deepEqual([raw(), freed], [true, []]);
  await ui.close();
  assert.deepEqual([raw(), freed], [false, [false]]);
});

test("붙여넣기의 제어열과 앞의 빈 줄을 빼고, 백스페이스는 사람이 보는 한 글자를 지운다", async () => {
  assert.equal(await terminal(["\u001b[200~\n  a.token \u001b[201~\r"]).ui.read("물음", { hidden: true }), "a.token");
  assert.equal(await terminal(["가👨‍👩‍👧\u007f나\r"]).ui.read("물음"), "가나");
});

test("QR 코드는 빈 줄 없이 같은 폭으로 그리고, 줄이 넘어갈 만큼 좁은 창에서는 그리지 않는다", () => {
  const url = `https://one-two-three-four.trycloudflare.com/#${"a".repeat(43)}`;
  const drawn = (columns: number) => {
    const { ui, printed } = terminal([], columns);
    ui.qr(url);
    return printed()
      .split("\n")
      .filter((row) => /[▀▄█]/.test(row));
  };
  const rows = drawn(80);
  const [wide] = rows.map((row) => row.length);
  assert.ok(rows.every((row) => row.length === wide));
  assert.equal(rows.length, Math.ceil((wide - 3) / 2), "점은 정사각형이라 줄 수는 폭의 절반이다");
  assert.equal(drawn(wide + 1).length, rows.length);
  assert.deepEqual(drawn(wide), []);
});
