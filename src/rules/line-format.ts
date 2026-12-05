// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 후보 줄 형식, 프롬프트의 플레이스홀더. RisuAI의 CBS 템플릿을 따르되 필요한 것만 둔다. 봇(autoplay/assist)과 대시보드(미리보기, 검사)가 같이 import한다.
//
//   {{이름}}, {{이름::인자}}                       값으로 바뀐다. 모르는 이름은 그대로 둔다(오타를 조용히 지우면 왜 사라졌는지 모른다)
//   {{#if-exist 값}} … {{:else}} … {{/}}          값이 비어 있지 않으면 앞, 비면 {{:else}} 뒤(없으면 아무것도). 닫기는 {{/if-exist}}도. 겹쳐 쓸 수 있다
//
// 참, 거짓을 구분하는 if는 두지 않는다. 값이 모두 문자열(번호, 장르, 제목, 길이)이라 "있나 없나"만 구분한다. 블록 안 공백은 그대로 둔다(한 줄 형식이라).
// 검사는 문제마다 글자 위치(at부터 end 앞까지, 0부터)를 함께 돌려준다(화면이 그 구간을 표시한다).

import { rule, type RuleProblem } from "./rule-problem.ts";

/** 문제 하나. at부터 end 앞까지가 그 위치(태그 하나, 닫히지 않은 블록의 여는 태그) */
type Problem = { at: number; end: number; rule: RuleProblem };

type Node = { kind: "text"; text: string } | { kind: "mark"; name: string; arg: string | null; raw: string; at: number } | { kind: "exist"; test: Node[]; then: Node[]; otherwise: Node[]; at: number; end: number };

/** 이름 → 값. 인자({{이름::인자}})가 없으면 null */
type Values = Record<string, (arg: string | null) => string>;

/** 이름마다 인자를 받는지 */
type Names = Record<string, { arg: boolean }>;

/** 후보 한 줄의 이름 */
const LINE_NAMES: Names = { index: { arg: false }, genre: { arg: false }, title: { arg: false }, duration: { arg: true } };
/** 프롬프트 섹션의 이름(목록 위치, 장르는 한 요청에 하나라 프롬프트에서도 쓴다) */
const PROMPT_NAMES: Names = { list: { arg: false }, genre: { arg: false } };

/** 옛 한글 이름 → 새 이름(남아 있으면 검사가 알린다) */
const GONE_NAMES: Record<string, string> = {
  번호: "{{index}}",
  장르: "{{genre}}",
  제목: "{{title}}",
  길이분: "{{duration::m}}",
  길이초: "{{duration::s}}",
  목록: "{{list}}",
};

const OPEN = "{{";
const CLOSE = "}}";
const EXIST = "#if-exist";

/** at에서 시작한 {{ 의 짝 }} 위치(겹친 {{ }}를 센다). 없으면 -1 */
function closingOf(text: string, at: number): number {
  let depth = 0;
  for (let i = at; i < text.length - 1; i++) {
    if (text.startsWith(OPEN, i)) {
      depth += 1;
      i += 1;
    } else if (text.startsWith(CLOSE, i)) {
      depth -= 1;
      if (!depth) return i;
      i += 1;
    }
  }
  return -1;
}

type Frame = { node: Extract<Node, { kind: "exist" }>; inElse: boolean };

/** 텍스트를 읽어 노드로. offset: 이 텍스트가 원래 텍스트의 어디서 시작하나(겹친 값의 문제 위치를 원래 텍스트 기준으로) */
function parseAt(text: string, names: Names, offset: number, problems: Problem[]): Node[] {
  const root: Node[] = [];
  const stack: Frame[] = [];
  const here = () => (stack.length ? (stack[stack.length - 1].inElse ? stack[stack.length - 1].node.otherwise : stack[stack.length - 1].node.then) : root);
  const pushText = (t: string) => {
    if (!t) return;
    const list = here();
    const last = list[list.length - 1];
    if (last?.kind === "text") last.text += t;
    else list.push({ kind: "text", text: t });
  };

  let i = 0;
  while (i < text.length) {
    const open = text.indexOf(OPEN, i);
    if (open < 0) {
      pushText(text.slice(i));
      break;
    }
    pushText(text.slice(i, open));
    const close = closingOf(text, open);
    if (close < 0) {
      problems.push({ at: offset + open, end: offset + text.length, rule: rule("format-unclosed") });
      pushText(text.slice(open));
      break;
    }
    const inner = text.slice(open + 2, close);
    const at = offset + open;
    const raw = text.slice(open, close + 2);
    tag(inner, raw, at, open + 2);
    i = close + 2;
  }
  for (const frame of stack) problems.push({ at: frame.node.at, end: frame.node.end, rule: rule("format-block-unclosed", { exist: EXIST }) });
  return root;

  // 태그 하나를 읽는다. 블록 여닫기가 아니면 이름이다
  function tag(inner: string, raw: string, at: number, innerStart: number) {
    const word = inner.trim();
    const end = at + raw.length;
    if (word === EXIST || word.startsWith(`${EXIST} `)) return openExist(inner, at, end, innerStart);
    if (word === ":else") return elseOf(at, end);
    if (word === "/" || word === `/${EXIST.slice(1)}`) {
      if (!stack.pop()) problems.push({ at, end, rule: rule("format-stray-close") });
      return;
    }
    if (/^[#/:]/.test(word)) {
      problems.push({ at, end, rule: rule("format-unknown-block", { raw, exist: EXIST }) });
      return pushText(raw);
    }
    mark(word, raw, at, end);
  }

  function openExist(inner: string, at: number, end: number, innerStart: number) {
    const from = inner.indexOf(EXIST) + EXIST.length;
    const testText = inner.slice(from);
    if (!testText.trim()) problems.push({ at, end, rule: rule("format-block-test", { exist: EXIST }) });
    const node: Extract<Node, { kind: "exist" }> = { kind: "exist", test: parseAt(testText, names, offset + innerStart + from, problems), then: [], otherwise: [], at, end };
    here().push(node);
    stack.push({ node, inElse: false });
  }

  function elseOf(at: number, end: number) {
    const frame = stack[stack.length - 1];
    if (!frame) problems.push({ at, end, rule: rule("format-stray-else", { exist: EXIST }) });
    else if (frame.inElse) problems.push({ at, end, rule: rule("format-double-else") });
    else frame.inElse = true;
  }

  function mark(word: string, raw: string, at: number, end: number) {
    const cut = word.indexOf("::");
    const name = (cut < 0 ? word : word.slice(0, cut)).trim();
    const arg = cut < 0 ? null : word.slice(cut + 2);
    const spec = names[name];
    const now = GONE_NAMES[name];
    const known = Object.keys(names)
      .map((n) => `{{${n}}}`)
      .join(", ");
    if (!spec) problems.push({ at, end, rule: now ? rule("format-renamed", { name, now }) : rule("format-unknown-name", { raw, known }) });
    else if (arg !== null && !spec.arg) problems.push({ at, end, rule: rule("format-no-arg", { name }) });
    here().push({ kind: "mark", name, arg, raw, at });
  }
}

/** 텍스트를 읽는다. 문제는 글자 위치(0부터)와 함께 */
function parseFormat(text: string, names: Names): { nodes: Node[]; problems: Problem[] } {
  const problems: Problem[] = [];
  const nodes = parseAt(text, names, 0, problems);
  return { nodes, problems: problems.sort((a, b) => a.at - b.at) };
}

/** 노드를 값으로 채운다. 모르는 이름은 적힌 그대로 */
function renderNodes(nodes: Node[], values: Values): string {
  return nodes
    .map((node) => {
      if (node.kind === "text") return node.text;
      if (node.kind === "mark") return values[node.name] ? values[node.name](node.arg) : node.raw;
      return renderNodes(node.test, values).trim() ? renderNodes(node.then, values) : renderNodes(node.otherwise, values);
    })
    .join("");
}

/** 그 이름이 어딘가(블록 안 포함)에 있는가 */
function usesName(nodes: Node[], name: string): boolean {
  return nodes.some((node) => (node.kind === "mark" ? node.name === name : node.kind === "exist" ? usesName(node.test, name) || usesName(node.then, name) || usesName(node.otherwise, name) : false));
}

/**
 * 길이(초)를 형식대로. 모르면(0 이하, 수가 아님) 빈 문자열. 형식 글자: h 시간, m 전체 분, mm 남은 분 두 자리, s 전체 초, ss 남은 초 두 자리,
 * 그 밖의 글자는 그대로. 형식이 없으면 m:ss(예: 3:05)
 */
function formatDuration(seconds: number | null | undefined, format: string | null): string {
  const sec = Math.round(Number(seconds));
  if (!Number.isFinite(sec) || sec <= 0) return "";
  const two = (n: number) => String(n).padStart(2, "0");
  const parts: Record<string, string> = { h: String(Math.floor(sec / 3600)), m: String(Math.floor(sec / 60)), mm: two(Math.floor(sec / 60) % 60), s: String(sec), ss: two(sec % 60) };
  return (format ?? "m:ss").replace(/mm|ss|h|m|s/g, (part) => parts[part]);
}

export { LINE_NAMES, PROMPT_NAMES, GONE_NAMES, parseFormat, renderNodes, usesName, formatDuration };
export type { Problem, Node, Values, Names };
