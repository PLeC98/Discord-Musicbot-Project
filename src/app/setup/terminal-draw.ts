// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 터미널에 그리기. 처음부터 끝까지 왼쪽 선 하나로 잇고, 선 위의 표시로 줄의 뜻을 가른다: 묻는 줄, 답한 줄, 됨, 안 됨, 알림

import { styleText } from "node:util";
import { renderUnicodeCompact } from "uqr";
import type { Refusal } from "../../dashboard/contract/setup.ts";
import type { BotText } from "../../ui/text/index.ts";
import { cells, head, tail, wrapped } from "./terminal-cells.ts";

type SetupText = BotText["setup"];
type Style = Parameters<typeof styleText>[0];

const FANCY = { top: "┌", tee: "├", end: "└", bar: "│", rule: "─", ask: "◆", asked: "◇", ok: "✓", bad: "✗", note: "▲", now: "›", dot: "•", spin: [..."⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏"] };
/** 선과 기호를 두 칸으로 그리거나 못 그리는 터미널(한국어 Windows의 옛 콘솔 창, Linux의 화면 콘솔)에서 쓴다 */
const PLAIN: typeof FANCY = { top: "+", tee: "+", end: "+", bar: "|", rule: "-", ask: "?", asked: "|", ok: "√", bad: "x", note: "!", now: ">", dot: "*", spin: [..."-\\|/"] };
function glyphs({ WT_SESSION, TERM_PROGRAM, TERM, ConEmuTask }: NodeJS.ProcessEnv) {
  if (process.platform !== "win32") return TERM === "linux" ? PLAIN : FANCY;
  return WT_SESSION || ConEmuTask || TERM_PROGRAM || TERM?.startsWith("xterm") ? FANCY : PLAIN;
}

/** 이보다 많은 선택지는 여러 열로 */
const ONE_COLUMN_MAX = 8;
/** 글과 가로선의 최대 폭(칸). 넓은 창에서도 한눈에 읽히게 한다 */
const WIDE = 76;
/** 왼쪽 선과 그 뒤 여백의 폭(칸) */
const RAIL = 3;
/** 묻는 줄에서 넣는 글에 남겨 둘 폭(칸) */
const TYPED_MIN = 12;

/** 가린 입력에 찍는 점의 상한. 토큰은 70자 안팎이라 다 찍으면 좁은 창에서 줄이 넘어간다 */
const MAX_DOTS = 32;
/** QR 코드의 여백(점). 규격은 4지만 작은 창에 다 들어가게 줄인다 */
const QR_MARGIN = 2;
/** 그 줄을 지우고 처음으로 */
const REWIND = "\r\u001b[K";

/** section으로 시작해 end로 끝낸다. T: 지금 진행 언어의 문구 */
function terminalDrawing(stdout: NodeJS.WriteStream, T: () => SetupText) {
  const G = glyphs(process.env);
  // 마지막 칸까지 채우면 줄이 넘어가는 터미널이 있어 한 칸을 비운다
  const width = Math.min((stdout.columns || 80) - 1, WIDE);
  const write = (text: string) => void stdout.write(text);
  const paint = (style: Style, text: string) => styleText(style, text, { stream: stdout });
  const bar = paint("gray", G.bar);
  let started = false;

  /** 선 위의 표시(없으면 선)와 글. lead: 첫 줄 앞에 붙는 것, 이어지는 줄은 그만큼 들여 쓴다 */
  function put(body: string, { mark = bar, lead = "", style }: { mark?: string; lead?: string; style?: Style } = {}) {
    const indent = cells(lead);
    wrapped(body, width - RAIL - indent).forEach((row, i) => {
      write(`${i ? bar : mark}  ${i ? " ".repeat(indent) : lead}${style ? paint(style, row) : row}\n`);
    });
  }
  const gap = () => write(`${bar}\n`);
  /** 줄을 나누지 않는다. 주소는 끊기면 누르거나 복사할 수 없다 */
  const raw = (body: string) => write(`${bar}  ${body}\n`);
  const text = (body: string) => put(body);
  const title = (body: string) => put(body, { style: "bold" });
  const link = (url: string, indent = 0) => raw(" ".repeat(indent) + paint(["cyan", "underline"], url));

  /** 주소를 QR 코드로. 창이 좁으면 줄이 넘어가 읽을 수 없으므로 그리지 않는다. 밝은 테마에서도 읽히게 글자색과 배경색을 함께 정한다 */
  function qr(url: string) {
    const rows = renderUnicodeCompact(url, { border: QR_MARGIN }).split("\n");
    if (RAIL + rows[0].length >= (stdout.columns || 80)) return;
    gap();
    for (const row of rows) raw(`\u001b[97;40m${row}\u001b[0m`);
    gap();
  }

  /** 새 단락. 이름과 가로선 한 줄. count: 몇 번째 단계인지 */
  function section(name: string, count = "") {
    if (started) gap();
    const line = `${paint("gray", (started ? G.tee : G.top) + G.rule)} ${count && `${paint("cyan", count)}  `}${paint("bold", name)} `;
    write(`${started ? "" : "\n"}${line}${paint("gray", G.rule.repeat(Math.max(2, width - cells(line))))}\n`);
    gap();
    started = true;
  }
  /** 사람이 할 일 하나. url: 열거나 복사할 주소 */
  function item(n: number, body: string, url?: string) {
    put(body, { lead: `${paint(["cyan", "bold"], String(n))}  ` });
    if (url) link(url, 3);
  }
  const state = (on: boolean, word: string, body: string) => put(body, { lead: `${paint(on ? "green" : "yellow", word)}  ` });
  const ok = (body: string) => put(body, { mark: paint("green", G.ok) });
  const bad = (body: string) => put(body, { mark: paint("red", G.bad), style: "red" });
  const note = (body: string) => put(body, { mark: paint("yellow", G.note) });
  const refused = ({ reason, status, detail }: Refusal) => bad(`${T().problems[reason]}${reason === "discord" && status ? ` (HTTP ${status})` : detail ? ` (${detail})` : ""}`);
  /** 왼쪽 선을 닫는 마지막 줄 */
  function end(body: string, style: Style = "bold") {
    gap();
    write(`${paint("gray", G.end)}  ${paint(style, body)}\n\n`);
  }
  /** 묻는 줄. asking은 넣는 동안 매번 지우고 다시 그린다. 두 줄로 넘어가면 앞줄이 지워지지 않으므로 입력할 자리가 모자란 물음은 앞부분을 먼저 찍는다 */
  function question(prompt: string, hidden: boolean) {
    const rows = wrapped(prompt, width - RAIL - TYPED_MIN);
    const label = rows.pop()!;
    rows.forEach((row, i) => write(`${i ? bar : paint("cyan", G.ask)}  ${paint("bold", row)}\n`));
    const room = width - RAIL - cells(label) - 2;
    const shown = (typed: string) => (hidden ? G.dot.repeat(Math.min(typed.length, MAX_DOTS, room)) : typed);
    return {
      asking: (typed: string) => write(`${REWIND}${rows.length ? bar : paint("cyan", G.ask)}  ${paint("bold", label)}: ${tail(shown(typed), room)}`),
      answered: (typed: string) => write(`${REWIND}${rows.length ? bar : paint("gray", G.asked)}  ${label}: ${shown(typed)}\n`),
    };
  }
  /** 번호를 매긴 선택지. Enter만 누르면 고를 것(fallback)에 표시를 둔다. 많으면 위에서 아래로 읽는 여러 열로 나눈다 */
  function list(options: readonly string[], fallback: number) {
    const many = options.length > ONE_COLUMN_MAX;
    const digits = many ? String(options.length).length : 1;
    const all = options.map((one, i) => {
      const chosen = i + 1 === fallback;
      return `${chosen ? paint("cyan", G.now) : " "} ${paint("cyan", String(i + 1).padStart(digits))}  ${chosen ? paint("bold", one) : one}`;
    });
    if (!many) return all.forEach(raw);
    const wide = Math.max(...all.map(cells)) + 3;
    const rows = Math.ceil(all.length / Math.max(1, Math.floor((width - RAIL) / wide)));
    for (let row = 0; row < rows; row++) {
      const here = all.filter((_one, i) => i % rows === row);
      raw(here.map((one, i) => (i < here.length - 1 ? one + " ".repeat(wide - cells(one)) : one)).join(""));
    }
  }
  /** 기다리는 줄. turn: 몇 번째 그림인지 */
  const waiting = (note: string, turn: number) => write(`${REWIND}${paint("cyan", G.spin[turn % G.spin.length])}  ${head(note, width - RAIL)}`);
  const rewind = () => write(REWIND);
  return { section, title, text, item, link, qr, gap, state, ok, bad, note, refused, end, question, list, waiting, rewind };
}

export { terminalDrawing };
export type { SetupText };
