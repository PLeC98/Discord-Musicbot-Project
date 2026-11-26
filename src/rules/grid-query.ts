// 운영자 패널 격자(캐시 DB, 청취 기록 표)의 읽기 규칙: URL 쿼리를 읽기로 바꾸고, 행을 필터와 아무 열 검색으로 거르고, 정렬해 한 구간을 자른다.
// 행을 만드는 일(어느 DB의 어느 표인지)은 부르는 쪽이 하고, 여기는 열 이름, 열의 형식, 키 열, 셀의 원시 값만 받는다.
// 정규식은 infra/regex-match의 별도 스레드에서 검사한다(백트래킹이 길어져도 부른 스레드를 막지 않게)

import { matchFilter, matchWords, parseFilter, parseWords, type ColumnKind, type Filter } from "./grid-filter.ts";
import type { Code } from "./problems.ts";
import { matchRegexes } from "../infra/regex-match.ts";

/** 문제 하나(pointer는 읽기의 /filters/<열>, /q, /sort, /page) */
type GridProblem = { pointer: string; code: Code; max?: number };
/** 거절. 부르는 쪽이 문제로 응답한다. detail: 정규식 스레드가 실패한 까닭(filter-failed. 부르는 쪽이 로그로 남긴다) */
type GridRefusal = { ok: false; code: Code; params?: { max: number }; errors?: GridProblem[]; detail?: string };
type GridSort = ReadonlyArray<{ column: string; dir: "asc" | "desc" }>;
/** 읽기 하나. filters는 열마다의 필터 식, q는 아무 열에서나 찾을 단어들, 정렬은 앞 열부터 */
type GridQuery = { filters: Record<string, string | undefined>; q: string; sort: GridSort; offset: number; limit: number };
/**
 * 표 하나의 모양. columns: 열 이름(필터, 정렬, 아무 열 검색의 대상), kinds: 열의 형식, key: 정렬의 끝 기준(같은 값의 행이 흔들리지 않게),
 * rawOf: 셀의 원시 값(필터, 정렬), sortValueOf: 정렬 값이 원시 값과 다른 열(없으면 원시 값)
 */
type GridSpec<R> = {
  columns: readonly string[];
  kinds: Readonly<Record<string, ColumnKind>>;
  key: string;
  rawOf(row: R, column: string): string | number | null;
  sortValueOf?(row: R, column: string): string | number | null;
};

/** 필터링 한 번의 시간 상한(정규식 제외. 정규식은 infra/regex-match의 상한). 부른 스레드를 길게 막지 않는다 */
const FILTER_TIME_MS = 100;
// 시각을 이 행 수마다 본다
const FILTER_CHECK_EVERY = 256;

const refusal = (code: Code, errors?: GridProblem[], params?: { max: number }): GridRefusal => ({ ok: false, code, ...(params ? { params } : {}), ...(errors ? { errors } : {}) });
const firstOf = (errors: GridProblem[]): GridRefusal => refusal(errors[0].code, errors, errors[0].max !== undefined ? { max: errors[0].max } : undefined);
const problemOf = (pointer: string, problem: { code: Code; max?: number }): GridProblem => ({ pointer, code: problem.code, ...(problem.max ? { max: problem.max } : {}) });

// 값 하나만 받는 키(없으면 fallback). 여럿이면 null
function single(search: URLSearchParams, name: string, fallback: string) {
  const all = search.getAll(name);
  return all.length > 1 ? null : (all[0] ?? fallback);
}
const inRange = (value: number, min: number, max: number) => Number.isInteger(value) && value >= min && value <= max;

function filtersOf(columns: readonly string[], search: URLSearchParams, errors: GridProblem[]) {
  const filters: Record<string, string> = {};
  for (const [name, expr] of search) {
    if (!name.startsWith("f.")) continue;
    const column = name.slice(2);
    if (!columns.includes(column) || column in filters) errors.push({ pointer: `/filters/${column}`, code: "bad-request" });
    else filters[column] = expr;
  }
  return filters;
}

// raw: 정렬 값(없으면 빈 문자열, 여럿이면 null)
function sortOf(columns: readonly string[], raw: string | null, errors: GridProblem[]) {
  const sort: Array<{ column: string; dir: "asc" | "desc" }> = [];
  for (const part of raw === "" ? [] : (raw ?? "").split(",")) {
    const [column = "", dir] = part.split(":");
    if (!columns.includes(column) || (dir !== "asc" && dir !== "desc") || sort.some((one) => one.column === column)) {
      errors.push({ pointer: "/sort", code: "bad-request" });
      break;
    }
    sort.push({ column, dir });
  }
  return sort;
}

/**
 * URL 쿼리(f.<열>=식, q, sort=<열>:asc,<열>:desc, offset, limit)를 읽기로. 모르는 열, 같은 키가 여럿, 정렬 열이 겹치면 거절한다.
 * 필터 식은 여기서 읽지 않는다(gridRead가 읽는다). pageMax: 한 번에 읽는 행 수 상한
 */
function gridQueryOf(search: URLSearchParams, columns: readonly string[], pageMax: number): { ok: true; query: GridQuery } | GridRefusal {
  // 여럿이면 NaN이라 범위 밖
  const [offset, limit] = [single(search, "offset", "0"), single(search, "limit", "50")].map((raw) => (raw === null ? NaN : Number(raw))) as [number, number];
  if (!inRange(offset, 0, Number.MAX_SAFE_INTEGER) || !inRange(limit, 1, pageMax)) return refusal("bad-page-range");
  const errors: GridProblem[] = [];
  const filters = filtersOf(columns, search, errors);
  const q = single(search, "q", "");
  if (q === null) errors.push({ pointer: "/q", code: "bad-request" });
  const sort = sortOf(columns, single(search, "sort", ""), errors);
  if (errors.length) return firstOf(errors);
  return { ok: true, query: { filters, q: q ?? "", sort, offset, limit } };
}

// 열별 필터 식과 아무 열 검색어를 읽어 행 하나를 검사하는 함수를 만든다. 정규식은 따로 추려 별도 스레드에서 검사한다
function matcherOf<R>(spec: GridSpec<R>, query: GridQuery): { ok: true; matches: (row: R) => boolean; regexes: Array<{ column: string; source: string }> } | GridRefusal {
  const errors: GridProblem[] = [];
  const filters: Array<{ column: string; filter: Filter }> = [];
  for (const [column, expr] of Object.entries(query.filters)) {
    const kind = spec.kinds[column];
    const parsed = kind ? parseFilter(kind, expr ?? "") : null;
    if (parsed?.ok) filters.push({ column, filter: parsed.filter });
    else if (parsed) errors.push(problemOf(`/filters/${column}`, parsed));
  }
  const words = parseWords(query.q);
  if (words && !words.ok) errors.push(problemOf("/q", words));
  if (errors.length) return firstOf(errors);
  const anyColumn = words?.ok ? words.words : null;
  const regexes = filters.flatMap(({ column, filter }) => (filter.kind === "regex" ? [{ column, source: filter.pattern.source }] : []));
  const plain = filters.filter(({ filter }) => filter.kind !== "regex");
  const inColumns = (row: R) => plain.every(({ column, filter }) => matchFilter(filter, spec.rawOf(row, column)));
  const inAny = (row: R) =>
    !anyColumn ||
    matchWords(
      anyColumn,
      spec.columns.map((column) => spec.rawOf(row, column)),
    );
  return { ok: true, matches: (row) => inColumns(row) && inAny(row), regexes };
}

// 다른 조건에 맞는 행 가운데 정규식에도 맞는 행만 추린다. 시간 상한을 넘기면 "timeout", 부른 쪽이 취소했으면 "aborted", 스레드가 실패하면 그 결과
async function withRegexes<R>(spec: GridSpec<R>, rows: R[], regexes: Array<{ column: string; source: string }>, signal?: AbortSignal): Promise<R[] | "timeout" | "aborted" | { kind: "failed"; detail: string }> {
  if (!regexes.length || !rows.length) return rows;
  const valueOf = (row: R, column: string) => {
    const raw = spec.rawOf(row, column);
    return raw === null ? null : String(raw);
  };
  const result = await matchRegexes(
    regexes.map((one) => one.source),
    rows.map((row) => regexes.map((one) => valueOf(row, one.column))),
    { signal },
  );
  if (result.kind === "hits") return result.hits.map((i) => rows[i] as R);
  return result.kind === "failed" ? result : result.kind;
}

/** 빈 값은 방향과 상관없이 뒤로. text: 글끼리의 비교(봇 언어의 정렬 순서) */
function compareValues(a: string | number | null, b: string | number | null, dir: "asc" | "desc", text: (a: string, b: string) => number) {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  const order = typeof a === "number" && typeof b === "number" ? a - b : text(String(a), String(b));
  return dir === "desc" ? -order : order;
}

/**
 * 행들을 거르고 정렬해 한 구간을 자른다. matched: 필터에 맞는 행 수. compare: 글끼리의 비교. signal: 부른 쪽이 기다리다 취소하면 null.
 * 정규식 스레드가 실패하면 filter-failed 거절(detail에 까닭)
 */
async function gridRead<R>(rows: readonly R[], spec: GridSpec<R>, query: GridQuery, { compare, signal }: { compare: (a: string, b: string) => number; signal?: AbortSignal }): Promise<{ ok: true; rows: R[]; matched: number } | GridRefusal | null> {
  const matcher = matcherOf(spec, query);
  if (!matcher.ok) return matcher;
  const started = performance.now();
  const plain: R[] = [];
  for (const [i, row] of rows.entries()) {
    if (i % FILTER_CHECK_EVERY === FILTER_CHECK_EVERY - 1 && performance.now() - started > FILTER_TIME_MS) return refusal("filter-timeout");
    if (matcher.matches(row)) plain.push(row);
  }
  const matched = await withRegexes(spec, plain, matcher.regexes, signal);
  // 이미 실행 중이던 정규식 검사는 끝까지 돌리므로, 끝난 뒤에도 그사이 취소되었는지 확인한다
  if (matched === "aborted" || signal?.aborted) return null;
  if (matched === "timeout") return refusal("filter-timeout");
  if (!Array.isArray(matched)) return { ...refusal("filter-failed"), detail: matched.detail };
  const sortValue = spec.sortValueOf ?? spec.rawOf;
  matched.sort((a, b) => {
    for (const { column, dir } of query.sort) {
      const order = compareValues(sortValue(a, column), sortValue(b, column), dir, compare);
      if (order) return order;
    }
    return compareValues(spec.rawOf(a, spec.key), spec.rawOf(b, spec.key), "asc", compare);
  });
  return { ok: true, rows: matched.slice(query.offset, query.offset + query.limit), matched: matched.length };
}

export { gridQueryOf, gridRead };
export type { GridProblem, GridRefusal, GridSort, GridQuery, GridSpec };
