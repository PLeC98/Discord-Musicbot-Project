// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 운영자 패널 격자(캐시 DB, 청취 기록 표)의 필터 식(DB Browser for SQLite의 열 필터 문법)을 읽고 비교한다. 봇과 화면(입력란 미리보기)이 같이 쓰므로 Node를 import하지 않는다.
// 정규식의 시간 상한은 백엔드가 둔다. 여기의 길이 상한과 겹친 반복 거절은 입력란에서 먼저 알리려는 것이다

import type { Code } from "./problems.ts";
import { koMatch } from "./ko-search.ts";

/** 글자 수 상한: 필터 식(열 하나, 아무 열에서나), 그 안의 정규식 */
const FILTER_MAX = 200;
const REGEX_MAX = 100;

/** 열의 형식. time은 시각(ms), seconds는 길이(초) */
type ColumnKind = "text" | "bytes" | "time" | "count" | "seconds";

type Cmp = ">" | "<" | ">=" | "<=";
/** 읽은 식. 값은 열의 형식으로 읽은 것이고, until은 날짜가 덮는 끝(ms, 포함) */
type Filter = { kind: "contains"; text: string } | { kind: "like"; parts: string[] } | { kind: "equals"; value: string | number; until?: number } | { kind: "not-equals"; value: string | number; until?: number } | { kind: "compare"; op: Cmp; value: number } | { kind: "between"; low: number; high: number } | { kind: "regex"; pattern: RegExp } | { kind: "empty" } | { kind: "not-empty" };

type Problem = { ok: false; code: Code; max?: number };
type Parsed = { ok: true; filter: Filter } | Problem;
type Words = { ok: true; words: string[] } | Problem;

const BYTE_UNITS: Record<string, number> = { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3, tb: 1024 ** 4 };
const DAY_MS = 24 * 60 * 60 * 1000;

// 반복(+ * ? {n,})으로 끝나는 그룹 뒤에 또 반복이 붙은 형태: (a+)+, (a*)*, (\w+){2,}처럼 백트래킹이 크게 늘 수 있다
const NESTED_REPEAT = /\((?:[^()\\]|\\.)*(?:[+*]|\{\d+,\d*\})\)(?:[+*]|\{\d+,\d*\})/;

/** 값 하나를 그 열의 형식으로 읽는다. 시각은 이 기기의 시간대로 읽고 그날(또는 그 분)의 처음과 끝을 낸다. 읽을 수 없으면 null */
function readValue(kind: ColumnKind, raw: string): { value: number; until?: number } | null {
  const text = raw.trim();
  if (kind === "bytes") {
    const m = /^(\d+(?:\.\d+)?)\s*([kmgt]?b)?$/i.exec(text);
    return m ? { value: Math.round(Number(m[1]) * BYTE_UNITS[(m[2] ?? "b").toLowerCase()]) } : null;
  }
  if (kind === "seconds") {
    const clock = /^(?:(\d+):)?(\d{1,2}):(\d{2})$/.exec(text);
    if (clock) return { value: Number(clock[1] ?? 0) * 3600 + Number(clock[2]) * 60 + Number(clock[3]) };
    return /^\d+(?:\.\d+)?$/.test(text) ? { value: Number(text) } : null;
  }
  if (kind === "time") {
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?$/.exec(text);
    if (!m) return null;
    const [year, month, day] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
    const start = m[4] === undefined ? new Date(year, month, day).getTime() : new Date(year, month, day, Number(m[4]), Number(m[5])).getTime();
    if (Number.isNaN(start)) return null;
    return { value: start, until: start + (m[4] === undefined ? DAY_MS : 60_000) - 1 };
  }
  if (kind === "count") return /^-?\d+(?:\.\d+)?$/.test(text) ? { value: Number(text) } : null;
  return null;
}

function regexOf(source: string): Parsed {
  if (source.length > REGEX_MAX) return { ok: false, code: "regex-too-long", max: REGEX_MAX };
  if (NESTED_REPEAT.test(source)) return { ok: false, code: "unsafe-regex" };
  try {
    return { ok: true, filter: { kind: "regex", pattern: new RegExp(source, "i") } };
  } catch {
    return { ok: false, code: "bad-filter" };
  }
}

// =값, <>값. 날짜는 그날 안이면 같다
function equality(kind: ColumnKind, raw: string, negate: boolean): Parsed {
  if (raw === "''") return { ok: true, filter: { kind: negate ? "not-empty" : "empty" } };
  if (kind === "text") return { ok: true, filter: { kind: negate ? "not-equals" : "equals", value: raw } };
  const read = readValue(kind, raw);
  if (!read) return { ok: false, code: "bad-filter" };
  return { ok: true, filter: { kind: negate ? "not-equals" : "equals", value: read.value, ...(read.until !== undefined ? { until: read.until } : {}) } };
}

// > < >= <=. 날짜면 > 는 그날 뒤, <= 는 그날 끝까지
function comparison(kind: ColumnKind, op: Cmp, raw: string): Parsed {
  if (kind === "text") return { ok: false, code: "bad-filter" };
  const read = readValue(kind, raw);
  if (!read) return { ok: false, code: "bad-filter" };
  const value = op === ">" || op === "<=" ? (read.until ?? read.value) : read.value;
  return { ok: true, filter: { kind: "compare", op, value } };
}

/** 열 하나의 식을 읽는다. 빈 식은 null(필터링하지 않음) */
function parseFilter(kind: ColumnKind, input: string): Parsed | null {
  const expr = input.trim();
  if (!expr) return null;
  if (expr.length > FILTER_MAX) return { ok: false, code: "filter-too-long", max: FILTER_MAX };
  if (expr.length >= 2 && expr.startsWith("/") && expr.endsWith("/")) return regexOf(expr.slice(1, -1).replaceAll("\\/", "/"));
  const op = /^(<>|>=|<=|=|>|<)(.*)$/.exec(expr);
  if (op) {
    const [, sign, rest] = op;
    if (sign === "=" || sign === "<>") return equality(kind, rest.trim(), sign === "<>");
    return comparison(kind, sign as Cmp, rest);
  }
  const range = /^(.+?)~(.+)$/.exec(expr);
  if (range && kind !== "text") {
    const [low, high] = [readValue(kind, range[1]), readValue(kind, range[2])];
    if (!low || !high) return { ok: false, code: "bad-filter" };
    return { ok: true, filter: { kind: "between", low: low.value, high: high.until ?? high.value } };
  }
  if (expr.includes("%")) return { ok: true, filter: { kind: "like", parts: foldCase(expr).split("%").filter(Boolean) } };
  return { ok: true, filter: { kind: "contains", text: expr } };
}

function sameAs(filter: Extract<Filter, { kind: "equals" | "not-equals" }>, value: string | number) {
  if (typeof filter.value === "string") return String(value) === filter.value;
  const n = Number(value);
  return filter.until === undefined ? n === filter.value : n >= filter.value && n <= filter.until;
}

// foldCase가 그대로 두는 것: 대문자로 바꾸면 여러 글자가 되거나 ASCII 밖에서 ASCII로 가는 BMP 코드 유닛과 서로게이트. 목록은 테스트가 BMP 전체와 대조한다
const FOLDABLE = /[^\u00DF\u0131\u0149\u017F\u01F0\u0390\u03B0\u0587\u1E96-\u1E9A\u1F50\u1F52\u1F54\u1F56\u1F80-\u1FAF\u1FB2-\u1FB4\u1FB6\u1FB7\u1FBC\u1FC2-\u1FC4\u1FC6\u1FC7\u1FCC\u1FD2\u1FD3\u1FD6\u1FD7\u1FE2-\u1FE4\u1FE6\u1FE7\u1FF2-\u1FF4\u1FF6\u1FF7\u1FFC\uFB00-\uFB06\uFB13-\uFB17\uD800-\uDFFF]+/g;

/**
 * 정규식의 i 플래그(u 없음)와 같은 대소문자 변환. 길이가 바뀌지 않는다.
 * toLowerCase는 단어 끝의 Σ를 ς로 바꾸듯 앞뒤를 보아 정규식과 달라진다. toUpperCase는 앞뒤를 보지 않아 구간째 바꿔도 낱글자마다 바꾼 것과 같다
 */
function foldCase(text: string) {
  return text.replace(FOLDABLE, (run) => run.toUpperCase());
}

const LINE_BREAK = /[\n\r\u2028\u2029]/;

/** % 식: 조각이 그 순서대로 한 줄 안에 들어 있다. %를 .*로 바꾼 i 정규식과 같은 결과를 백트래킹 없이 낸다 */
function likeMatch(parts: string[], value: string) {
  return value.split(LINE_BREAK).some((line) => {
    const text = foldCase(line);
    let at = 0;
    for (const part of parts) {
      const found = text.indexOf(part, at);
      if (found < 0) return false;
      at = found + part.length;
    }
    return true;
  });
}

const COMPARE: Record<Cmp, (n: number, value: number) => boolean> = { ">": (n, v) => n > v, "<": (n, v) => n < v, ">=": (n, v) => n >= v, "<=": (n, v) => n <= v };

/** 값이 식에 맞나. 값이 없으면(null, 빈 문자열) 빔, 빔 아님, 같지 않음만 맞을 수 있다 */
function matchFilter(filter: Filter, value: string | number | null): boolean {
  const empty = value === null || value === "";
  if (filter.kind === "empty") return empty;
  if (filter.kind === "not-empty") return !empty;
  if (empty) return filter.kind === "not-equals";
  if (filter.kind === "contains") return koMatch(String(value), filter.text);
  if (filter.kind === "like") return likeMatch(filter.parts, String(value));
  if (filter.kind === "regex") return filter.pattern.test(String(value));
  if (filter.kind === "equals") return sameAs(filter, value);
  if (filter.kind === "not-equals") return !sameAs(filter, value);
  if (filter.kind === "between") return Number(value) >= filter.low && Number(value) <= filter.high;
  return COMPARE[filter.op](Number(value), filter.value);
}

/** 아무 열 검색어를 단어로 나눈다. 빈 문자열은 null */
function parseWords(input: string): Words | null {
  const text = input.trim();
  if (!text) return null;
  if (text.length > FILTER_MAX) return { ok: false, code: "filter-too-long", max: FILTER_MAX };
  return { ok: true, words: text.toLowerCase().split(/\s+/) };
}

const matchWords = (words: string[], values: Array<string | number | null>) => {
  const texts = values.filter((one) => one !== null && one !== "").map((one) => String(one));
  return words.every((word) => texts.some((text) => koMatch(text, word)));
};

export { FILTER_MAX, REGEX_MAX, parseFilter, matchFilter, parseWords, matchWords, readValue, foldCase };
export type { ColumnKind, Filter, Parsed, Words };
