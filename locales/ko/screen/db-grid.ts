// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 운영자 패널 DB 브라우저 격자(캐시 DB, 청취 기록)가 함께 쓰는 문구. 표마다의 열 이름, 조작, 결과는 cache-db, listening-db에 둔다.
// 단어는 DB 도구, 엑셀에서 흔히 쓰는 말을 그대로 쓴다(테이블, 행, 열, 셀, 필터, 헤더, 정렬)

const databaseLabel = "DB";
const databases = { cache: "캐시 DB", listening: "청취 기록" };
const tableLabel = "테이블";

const tools = {
  refresh: "새로고침 (F5)",
  clearFilters: "모든 필터 지우기",
  clearFilter: "필터 지우기",
  clearSort: "정렬 해제",
  deleteRows: "선택한 행 삭제",
  search: "모든 열에서 필터",
  shortcuts: "단축키",
};

const filterPlaceholder = "필터";
/** 필터 입력란 오른쪽 클릭의 항목 이름(차례, 넣는 글, 보기는 db-grid/use-db-grid의 FILTER_OPS) */
const filterMenu = {
  contains: "포함",
  equal: "같음",
  notEqual: "같지 않음",
  greater: "보다 큼",
  less: "보다 작음",
  atLeast: "이상",
  atMost: "이하",
  range: "범위",
  regex: "정규식",
  empty: "비어 있음",
  notEmpty: "비어 있지 않음",
};
const filterHelp = "필터 문법은 DB Browser for SQLite와 같아요. 크기는 10MB, 날짜는 2026-10-17, 길이는 3:30처럼 적어요. 여러 열에 필터를 걸면 모두 맞는 행만 남아요.";

const headerMenu = { hide: "열 숨기기", showAll: "모든 열 표시", freeze: "여기까지 열 고정", unfreeze: "열 고정 해제", copyName: "열 이름 복사" };

const cellMenu = {
  copy: "복사",
  copyWithHeaders: "헤더 포함 복사",
  paste: "붙여넣기",
  filterEquals: "필터: 이 값과 같음",
  filterContains: "필터: 이 값 포함",
  filterNotEquals: "필터: 이 값과 다름",
  filterGreater: "필터: 이 값보다 큼",
  filterLess: "필터: 이 값보다 작음",
  edit: "셀 편집",
  deleteRows: (n: number) => (n > 1 ? `행 ${n}개 삭제` : "행 삭제"),
};

const values = { none: "—", noRows: "행이 없어요" };

/** 격자 아래 상태 줄에 잠깐 보이는 안내 */
const hints = {
  readonly: (column: string) => `${column} 열은 편집할 수 없어요`,
  noClipboard: "이 주소에서는 메뉴로 붙여넣을 수 없어요. Ctrl+V를 눌러 주세요",
  copied: (rows: number) => `${rows}행 복사했어요`,
  copiedText: "복사했어요",
  loadingAll: "모든 행을 불러오는 중…",
  nothingToUndo: "되돌릴 변경이 없어요",
  undone: "마지막 변경을 되돌렸어요",
};

const pager = { first: "처음", prev: "이전 페이지", next: "다음 페이지", last: "끝", goTo: "행으로 이동", range: (from: number, to: number, total: number) => `${from}–${to} / ${total}행` };

const editPane = {
  title: (column: string, row: number) => `셀 편집 · ${column} · ${row}행`,
  empty: "셀을 선택하면 값이 여기에 보여요.",
  apply: "적용",
  applyTip: "Ctrl+Enter",
  clear: "지우기",
  open: "열기",
  resize: "편집 창 크기 조절",
};

const legend = { changed: "변경됨", newRow: "새 행", deleted: "삭제 예정", failed: "저장 실패" };

/** 단축키 도움말(편집할 수 있는 열은 표마다 다르다) */
const shortcuts: Array<[string, string]> = [
  ["클릭, 드래그, Shift+클릭", "셀 선택, 범위 선택"],
  ["Ctrl+클릭", "셀 추가 선택"],
  ["행 번호 클릭, 드래그, Shift+클릭", "행 선택"],
  ["방향키, Tab, Home, End, PgUp, PgDn", "이동 (Shift와 함께 범위 선택)"],
  ["Ctrl+Home, Ctrl+End", "첫 행, 마지막 행"],
  ["Ctrl+A", "모든 행 선택"],
  ["더블클릭, F2, Enter", "셀 편집"],
  ["Esc", "편집 취소, 선택 해제"],
  ["Delete", "셀 지우기 (행을 선택했으면 행 삭제)"],
  ["Ctrl+C, Ctrl+V", "복사, 붙여넣기"],
  ["Ctrl+Z", "마지막 변경 되돌리기"],
  ["Ctrl+S", "저장"],
  ["F5", "새로고침"],
  ["열 헤더 클릭, Ctrl+클릭", "정렬, 여러 열 정렬"],
];

const results = {
  partialTitle: "일부 변경을 저장하지 못했어요",
  done: (ok: number, failed: number) => `${ok}건 저장${failed ? ` · ${failed}건 실패(셀에 표시)` : ""}`,
};

const pasteMany = "붙여넣기는 편집할 수 있는 셀 하나에만 할 수 있어요";

export { databaseLabel, databases, tableLabel, tools, filterPlaceholder, filterMenu, filterHelp, headerMenu, cellMenu, values, hints, pager, editPane, legend, shortcuts, results, pasteMany };
