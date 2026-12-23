// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 터미널에 묻기. 입력은 한 글자씩 직접 받아(raw) 가린 입력도 붙여넣기도 같은 길로 간다. 그리기는 terminal-draw가 맡는다.
// 같은 표준 입력에 readline이 열려 있으면 가린 글자가 그대로 찍힌다. 호출하는 쪽이 먼저 닫는다(app/terminal의 borrowTerminal)

import { readingStopped } from "../terminal.ts";
import { LETTERS } from "./terminal-cells.ts";
import { terminalDrawing, type SetupText } from "./terminal-draw.ts";

type Io = { stdin: NodeJS.ReadStream; stdout: NodeJS.WriteStream };
/** 묻거나 기다리는 동안 Ctrl+C를 눌렀거나 터미널이 닫혔다 */
class Cancelled extends Error {}

const KEY = { enter: "\r", newline: "\n", interrupt: "\u0003", eof: "\u0004", backspace: "\u007f", erase: "\b" };
// 붙여넣기를 감싸는 제어열(bracketed paste)과 방향키 따위
const CONTROL = /\u001b(?:\[[0-9;?]*[ -/]*[@-~]|O[ -~])/g;
// 예, 아니요로 받는 입력. ㅛ, ㅜ: 한글 입력 상태에서 누른 y, n
const YES = ["y", "yes", "ㅛ"];
const NO = ["n", "no", "ㅜ"];
/** 기다리는 줄을 다시 그리는 간격(ms) */
const REDRAW_MS = 100;

const withoutLast = (typed: string) =>
  [...LETTERS.segment(typed)]
    .slice(0, -1)
    .map((one) => one.segment)
    .join("");

/** T: 지금 진행 언어의 문구. 다 묻고 나면 close로 터미널 설정을 되돌린다 */
function terminalUi({ stdin, stdout }: Io, T: () => SetupText) {
  const draw = terminalDrawing(stdout, T);

  /** 키를 받는다. 반환하는 함수를 호출하면 그만 받는다(raw는 close까지 그대로 둔다). 터미널이 닫혀도(EOF) 취소로 본다 */
  function listen(onKeys: (chunk: string) => void, onClose: () => void): () => void {
    stdin.setRawMode(true);
    stdin.setEncoding("utf8");
    stdin.on("data", onKeys);
    stdin.once("end", onClose);
    stdin.resume();
    return () => {
      stdin.off("data", onKeys);
      stdin.off("end", onClose);
      stdin.pause();
    };
  }

  async function close(): Promise<void> {
    await readingStopped();
    stdin.setRawMode(false);
  }

  function read(prompt: string, { hidden = false } = {}): Promise<string> {
    const line = draw.question(prompt, hidden);
    return new Promise((resolve, reject) => {
      let typed = "";
      const done = () => {
        stop();
        line.answered(typed);
      };
      const cancel = () => {
        done();
        reject(new Cancelled());
      };
      const stop = listen((chunk) => {
        // 붙여 넣은 글 앞의 빈 줄은 Enter가 아니다
        for (const char of chunk.replace(CONTROL, "").replace(/^\s+(?=\S)/, "")) {
          if (char === KEY.interrupt || char === KEY.eof) return cancel();
          if (char === KEY.enter || char === KEY.newline) {
            done();
            return resolve(typed.trim());
          }
          if (char === KEY.backspace || char === KEY.erase) typed = withoutLast(typed);
          else if (!/\p{Cc}/u.test(char)) typed += char;
        }
        line.asking(typed);
      }, cancel);
      line.asking(typed);
    });
  }

  async function pick(options: readonly string[], fallback: number, label = T().number): Promise<number> {
    draw.list(options, fallback);
    draw.gap();
    for (;;) {
      const typed = await read(`${label} [${fallback}]`);
      const chosen = typed ? Number(typed) : fallback;
      if (Number.isInteger(chosen) && chosen >= 1 && chosen <= options.length) return chosen;
      draw.bad(T().numberBad(options.length));
    }
  }

  /** 빈 입력은 fallback */
  async function agree(question: string, fallback = true): Promise<boolean> {
    for (;;) {
      const typed = (await read(`${question} ${fallback ? T().yes : T().no}`)).toLowerCase();
      if (!typed) return fallback;
      if (YES.includes(typed)) return true;
      if (NO.includes(typed)) return false;
      draw.bad(T().yesBad);
    }
  }

  /**
   * 기다리는 동안 한 줄을 표시하고, 끝나면 지운다. note: 기다리는 동안 바뀔 수 있다. onEnter: Enter를 눌렀을 때.
   * 그 밖의 키는 버린다(다음 물음의 답으로 들어가지 않게)
   */
  async function during<Out>(note: string | (() => string), work: Promise<Out>, onEnter?: () => void): Promise<Out> {
    let turn = 0;
    const again = () => draw.waiting(typeof note === "string" ? note : note(), turn++);
    again();
    const timer = setInterval(again, REDRAW_MS);
    const { promise: cancelled, reject } = Promise.withResolvers<never>();
    const cancel = () => reject(new Cancelled());
    const stop = listen((chunk) => {
      if (chunk.includes(KEY.interrupt)) cancel();
      else if (chunk.includes(KEY.enter)) onEnter?.();
    }, cancel);
    try {
      return await Promise.race([work, cancelled]);
    } finally {
      clearInterval(timer);
      stop();
      draw.rewind();
    }
  }

  return { ...draw, read, pick, agree, during, close };
}
type Ui = ReturnType<typeof terminalUi>;

export { terminalUi, Cancelled };
export type { Ui };
