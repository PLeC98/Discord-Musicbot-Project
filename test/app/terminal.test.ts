// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/app/terminal.ts: [y/N] 묻기(빈 입력은 아니요, 엉뚱한 입력은 다시 묻고, 입력이 닫히면 아니요, Ctrl+C면 interrupt), 터미널 판정, 가린 입력을 받는 동안 비켜 주기

import { test } from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { askYesNo, borrowTerminal, isTerminal, onTerminalInterrupt } from "../../src/app/terminal.ts";

// 가짜 터미널. typed: 물을 때마다 차례로 넣을 줄(다 쓰면 넣지 않는다)
function terminalWith(typed: string[]) {
  const stdin = Object.assign(new PassThrough(), { isTTY: false });
  const stdout = Object.assign(new PassThrough(), { isTTY: false });
  let asked = 0;
  stdout.on("data", (chunk: Buffer) => {
    if (!chunk.toString().includes("[y/N]")) return;
    asked++;
    const next = typed.shift();
    if (next !== undefined) setImmediate(() => stdin.write(`${next}\n`));
  });
  return { proc: { stdin, stdout }, stdin, asked: () => asked };
}

test("y, yes는 예, 빈 입력과 n은 아니오(대소문자 가리지 않음)", async () => {
  for (const [typed, want] of [
    ["y", "yes"],
    ["YES", "yes"],
    ["", "no"],
    ["N", "no"],
  ] as const) {
    const t = terminalWith([typed]);
    assert.equal(await askYesNo(t.proc, "복원? [y/N] "), want, typed);
  }
});

test("엉뚱한 입력은 다시 묻는다", async () => {
  const t = terminalWith(["어쩌면", "y"]);
  assert.equal(await askYesNo(t.proc, "복원? [y/N] "), "yes");
  assert.equal(t.asked(), 2);
});

test("입력이 닫히면(EOF) 아니오", async () => {
  const t = terminalWith([]);
  const answer = askYesNo(t.proc, "복원? [y/N] ");
  setImmediate(() => t.stdin.end());
  assert.equal(await answer, "no");
});

test("묻는 동안 Ctrl+C를 누르면 interrupt", async () => {
  // 터미널이면 readline이 키 입력을 읽어 Ctrl+C를 SIGINT로 알린다
  const stdin = Object.assign(new PassThrough(), { isTTY: true, setRawMode: () => stdin });
  const stdout = Object.assign(new PassThrough(), { isTTY: true, columns: 80 });
  const answer = askYesNo({ stdin, stdout }, "복원? [y/N] ");
  setImmediate(() => stdin.write("\u0003"));
  assert.equal(await answer, "interrupt");
});

test("터미널은 입력과 출력이 둘 다 터미널일 때만", () => {
  assert.equal(isTerminal({ stdin: Object.assign(new PassThrough(), { isTTY: true }), stdout: Object.assign(new PassThrough(), { isTTY: true }) }), true);
  assert.equal(isTerminal({ stdin: Object.assign(new PassThrough(), { isTTY: true }), stdout: new PassThrough() }), false);
});

test("키를 직접 받는 동안 넣은 글자를 찍지 않고, 돌려준 뒤에는 Ctrl+C를 다시 받는다", async () => {
  const stdin = Object.assign(new PassThrough(), { isTTY: true, setRawMode: () => stdin });
  const stdout = Object.assign(new PassThrough(), { isTTY: true, columns: 80 });
  let printed = "";
  stdout.on("data", (chunk: Buffer) => (printed += chunk.toString()));
  let interrupts = 0;
  const settle = () => new Promise((done) => setTimeout(done, 20));
  onTerminalInterrupt({ stdin, stdout }, () => interrupts++);
  const giveBack = await borrowTerminal({ stdin, stdout });
  stdin.on("data", () => undefined).resume();
  printed = "";
  stdin.write("secret\u0003");
  await settle();
  assert.deepEqual([printed, interrupts], ["", 0]);
  giveBack();
  stdin.write("\u0003");
  await settle();
  assert.equal(interrupts, 1);
});
