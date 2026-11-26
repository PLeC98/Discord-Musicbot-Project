// 청취 기록 표(운영자 패널 DB 브라우저의 "청취 기록")의 모양. /api/admin/listening-db. 봇과 화면이 같이 읽으므로 Node를 부르지 않는다.
// 표 셋: 곡 정보(재생 항목과 판정 결과), 이름 짝(판정이 남긴 자동 짝, 사람이 이은 짝, 끊은 짝), 수정 내역. listening.db의 표를 조회 워커가 이어 붙인 것이다.
// 읽기는 캐시 DB 격자와 같은 쿼리(rules/grid-query), 쓰기는 정해진 조작(ListeningOp) 목록. 서버는 열 이름을 받지 않는다.
// 곡 정보는 판정할 때마다 바뀌므로 리비전으로 "새 변경 사항"을 알리지 않는다. 그사이 바뀐 것은 조작마다 화면이 본 수정 상태(expect)로 막는다

import { LISTENING_TABLES, LISTENING_COLUMNS, LISTENING_COLUMN_KINDS, LISTENING_KEY, isListeningTable, type ListeningTable, type ListeningColumn, type ListeningTrackRow, type ListeningLinkRow, type ListeningEditRow, type ListeningRow } from "../../rules/listening-grid.ts";

/** 한 번에 읽는 행 수, 한 번에 쓰는 조작 수의 상한 */
const LISTENING_PAGE_MAX = 200;
const LISTENING_OPS_MAX = 200;
/** 사람이 고치는 칸의 글자 수 상한과 가수 수 상한 */
const LISTENING_TEXT_MAX = 300;
const LISTENING_ARTISTS_MAX = 20;

/** 사람이 고를 수 있는 종류(방송은 재생의 종류에서 정해져 고치지 않는다) */
const EDITABLE_KINDS = ["song", "cover", "derivative", "soundtrack", "not-music", "unknown"] as const;
type EditableKind = (typeof EDITABLE_KINDS)[number];

// ── 읽기(GET /api/admin/listening-db) ──

type ListeningSort<T extends ListeningTable = ListeningTable> = ReadonlyArray<{ column: ListeningColumn<T>; dir: "asc" | "desc" }>;

/** 처음 정렬 */
const LISTENING_DEFAULT_SORT: { readonly [T in ListeningTable]: ListeningSort<T> } = {
  tracks: [{ column: "lastPlayedAt", dir: "desc" }],
  links: [{ column: "items", dir: "desc" }],
  edits: [{ column: "at", dir: "desc" }],
};

/** 읽기. 필터 식과 정렬은 캐시 DB 격자와 같다(contract/track-cache의 TrackCacheQuery) */
type ListeningQuery<T extends ListeningTable = ListeningTable> = {
  [K in T]: { table: K; filters: Partial<Record<ListeningColumn<K>, string>>; q: string; sort: ListeningSort<K>; offset: number; limit: number };
}[T];

/** 읽은 구간. total: 그 표의 전부, matched: 필터에 맞는 것 */
type ListeningPage<T extends ListeningTable = ListeningTable> = {
  [K in T]: { table: K; rows: Array<ListeningRow<K>>; offset: number; total: number; matched: number };
}[T];

/** 읽기를 URL 쿼리로(f.<열>=식, q, sort, offset, limit) */
function listeningSearch(query: ListeningQuery): URLSearchParams {
  const search = new URLSearchParams({ table: query.table, offset: String(query.offset), limit: String(query.limit) });
  if (query.q) search.set("q", query.q);
  for (const [column, expr] of Object.entries(query.filters) as Array<[string, string | undefined]>) if (expr) search.set(`f.${column}`, expr);
  if (query.sort.length) search.set("sort", query.sort.map((one) => `${one.column}:${one.dir}`).join(","));
  return search;
}

// ── 쓰기(POST /api/admin/listening-db) ──

/** 고칠 칸. 빠진 칸은 그대로, title, work의 null은 비우기 */
type ListeningFields = { kind?: EditableKind; artists?: string[]; title?: string | null; work?: string | null };

/**
 * 조작 하나. expect는 화면이 본 그 항목의 수정 번호(곡 정보 행의 edited). 그사이 다른 수정이 걸렸으면 "changed"로 막힌다.
 * set: 항목의 칸 고치기, confirm: 후보를 맞다고 확인(본 가수와 곡 제목), link: 두 이름을 같은 가수(artist)나 같은 곡(song, 가수 목록과 두 곡 제목)으로 잇기,
 * cut: 자동 짝 끊기(이름 짝 행의 두 키), undo: 수정 되돌리기
 */
type ListeningOp = { op: "set"; target: string; fields: ListeningFields; expect: number | null } | { op: "confirm"; target: string; artists: string[]; title: string; expect: number | null } | { op: "link"; kind: "artist"; a: string; b: string } | { op: "link"; kind: "song"; artists: string[]; a: string; b: string } | { op: "cut"; kind: "artist" | "song"; aKey: string; bKey: string } | { op: "undo"; id: number };
type ListeningOpName = ListeningOp["op"];

/** 쓰기. 먼저 모두 검사한다: 하나라도 걸리면 아무것도 쓰지 않고 문제로 응답한다(errors의 pointer가 /ops/<번호>/<필드>) */
type ListeningWrite = { ops: ListeningOp[] };

/**
 * 조작 하나의 결과. changed: 화면이 본 수정 번호와 지금이 다르다(current: 지금 번호), gone: 가리킨 항목이나 수정이 없다,
 * already: 이미 그렇다(같은 짝을 이미 이었거나 끊었다, 이미 되돌렸다), not-candidate: 확인할 후보가 아니다(이미 확인됐거나 판정이 바뀌었다)
 */
type ListeningOpResult = { ok: true; id?: number } | { ok: false; code: "changed"; current: number | null } | { ok: false; code: "gone" } | { ok: false; code: "already" } | { ok: false; code: "not-candidate" };

/** 쓰기의 응답. results는 조작 순서 그대로. 고친 항목은 곧 다시 판정된다(화면은 잠시 뒤 다시 읽는다) */
type ListeningWritten = { results: ListeningOpResult[] };

export { LISTENING_TABLES, LISTENING_COLUMNS, LISTENING_COLUMN_KINDS, LISTENING_KEY, LISTENING_DEFAULT_SORT, LISTENING_PAGE_MAX, LISTENING_OPS_MAX, LISTENING_TEXT_MAX, LISTENING_ARTISTS_MAX, EDITABLE_KINDS, isListeningTable, listeningSearch };
export type { ListeningTable, ListeningColumn, EditableKind, ListeningTrackRow, ListeningLinkRow, ListeningEditRow, ListeningRow, ListeningSort, ListeningQuery, ListeningPage, ListeningFields, ListeningOp, ListeningOpName, ListeningWrite, ListeningOpResult, ListeningWritten };
