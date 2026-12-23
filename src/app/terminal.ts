// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 봇 프로세스의 터미널 입력. readline 인터페이스는 하나만 연다(둘을 열면 입력한 글자가 두 번 찍힌다). 종료 처리(Windows Ctrl+C)와 기동 질문에서 함께 쓴다.
// 실행기(app/launcher)는 표준 입력을 봇에 그대로 넘기므로 pnpm start로 켜도 봇이 묻고 답을 받는다

import readline from "readline";

/** 바깥 경계. 테스트는 가짜 입출력을 넘긴다 */
type TerminalProc = { stdin: NodeJS.ReadableStream & { isTTY?: boolean }; stdout: NodeJS.WritableStream & { isTTY?: boolean } };

/** 묻기의 답. interrupt: 묻는 동안 Ctrl+C를 눌렀다 */
type Answer = "yes" | "no" | "interrupt";

let line: readline.Interface | null = null;
// 종료 처리가 Ctrl+C를 받는 동안은 묻기가 끝나도 닫지 않는다
let onInterrupt: (() => void) | null = null;

const lineOf = (proc: TerminalProc) => (line ??= readline.createInterface({ input: proc.stdin, output: proc.stdout }));

/**
 * 표준 입력을 멈춘(pause) 뒤 읽기가 실제로 멈출 때까지 기다린다. Node는 pause를 다음 틱에 반영한다.
 * 읽는 중에 raw를 풀면 Windows 콘솔이 줄 단위 읽기를 시작해, 다음 물음의 입력이 Enter를 누를 때까지 들어오지 않는다
 */
const readingStopped = () => new Promise<void>((resolve) => setImmediate(resolve));

async function closeLine(rl: readline.Interface): Promise<void> {
  rl.pause();
  await readingStopped();
  rl.close();
}

/** 표준 입력과 출력이 둘 다 터미널인가(pm2, systemd, 도커, 서비스로 켰으면 아니다) */
const isTerminal = (proc: TerminalProc) => Boolean(proc.stdin.isTTY && proc.stdout.isTTY);

/** 터미널의 Ctrl+C를 받는다(Windows 콘솔의 Ctrl+C는 프로세스 신호로 오지 않는 때가 있다). 인터페이스를 끝까지 열어 둔다 */
function onTerminalInterrupt(proc: TerminalProc, handler: () => void) {
  onInterrupt = handler;
  lineOf(proc).on("SIGINT", handler);
}

/** 키를 직접 받는 동안(가린 입력) 인터페이스를 닫는다. 열어 두면 넣은 글자가 그대로 찍힌다. 반환하는 함수를 호출하면 다시 연다 */
async function borrowTerminal(proc: TerminalProc): Promise<() => void> {
  const open = line;
  line = null;
  if (open) await closeLine(open);
  return () => {
    if (onInterrupt) lineOf(proc).on("SIGINT", onInterrupt);
  };
}

/**
 * [y/N]으로 묻는다. y, yes는 예, 빈 입력과 n, no는 아니오(대소문자는 가리지 않는다), 그 밖의 입력은 다시 묻는다.
 * 입력이 닫히면(EOF) 아니오, 묻는 동안 Ctrl+C를 누르면 interrupt. question은 줄 끝의 [y/N]까지 담은 글
 */
function askYesNo(proc: TerminalProc, question: string): Promise<Answer> {
  const rl = lineOf(proc);
  return new Promise<Answer>((resolve) => {
    const finish = (answer: Answer, closed = false) => {
      rl.off("close", onClose);
      rl.off("SIGINT", interrupted);
      if (onInterrupt) return resolve(answer);
      line = null;
      if (closed) return resolve(answer);
      void closeLine(rl).then(() => resolve(answer));
    };
    const onClose = () => finish("no", true);
    const interrupted = () => finish("interrupt");
    rl.once("close", onClose);
    rl.once("SIGINT", interrupted);
    const ask = () =>
      rl.question(question, (typed) => {
        const word = typed.trim().toLowerCase();
        if (word === "y" || word === "yes") finish("yes");
        else if (word === "" || word === "n" || word === "no") finish("no");
        else ask();
      });
    ask();
  });
}

export { isTerminal, onTerminalInterrupt, readingStopped, borrowTerminal, askYesNo };
export type { TerminalProc, Answer };
