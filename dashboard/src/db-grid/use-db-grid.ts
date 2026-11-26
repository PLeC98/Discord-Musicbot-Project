// 운영자 패널 DB 브라우저의 격자(DB Browser for SQLite의 데이터 보기를 본뜬 것). 캐시 DB와 청취 기록이 함께 쓴다.
// 테이블, 필터, 정렬, 열 모양(너비, 숨김, 고정), 격자와 편집 창 사이 경계, 보이는 구간만 이어 불러오기, 셀과 행 선택, 키보드 단축키, 복사와 붙여넣기, 오른쪽 클릭 메뉴를 맡는다.
// 무엇을 편집하고 어떻게 저장하는지는 부르는 쪽(components/CacheDb, components/ListeningDb)이 hooks로 넘긴다. 그리는 것은 db-grid/DbGridTable

import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch, type Ref } from "vue";
import { useElementSize, useMediaQuery, useWindowSize } from "@vueuse/core";
import { useCloseLayer } from "../composables/close-layer.ts";
import { createLoadGenerations, type BlockResult } from "../composables/load-generations.ts";
import { notifyProblem } from "../composables/toasts.ts";
import { noticeText } from "../utils/problem.ts";
import { readStored, writeStored } from "../utils/storage.ts";
import type { IconName } from "../icons.ts";
import { parseFilter, parseWords, type ColumnKind } from "../../../src/rules/grid-filter.ts";
import { GRID_HEIGHT, KEY_STEP, PANE_WIDTH, gridHeight, paneWidth } from "../cache-db/split.ts";
import { text } from "../text/index.ts";
const G = text.dbGrid;

const ROW_H = 28;
const HEAD_W = 44;
const BLOCK = 100;
const HINT_MS = 4000;
// 스크롤이 멈춘 뒤 보이는 구간을 불러오기까지(ms)
const SCROLL_LOAD_MS = 80;

// 필터 입력란 오른쪽 클릭: 차례, 보기, 넣는 글(필터 문법은 DB Browser for SQLite와 같다). 항목 이름은 문구표에 둔다
const FILTER_OPS: ReadonlyArray<{ id: keyof typeof G.filterMenu; hint: string; insert: string }> = [
  { id: "contains", hint: "abc", insert: "" },
  { id: "equal", hint: "=abc", insert: "=" },
  { id: "notEqual", hint: "<>abc", insert: "<>" },
  { id: "greater", hint: ">10", insert: ">" },
  { id: "less", hint: "<10", insert: "<" },
  { id: "atLeast", hint: ">=10", insert: ">=" },
  { id: "atMost", hint: "<=10", insert: "<=" },
  { id: "range", hint: "10~20", insert: "~" },
  { id: "regex", hint: "/abc/", insert: "//" },
  { id: "empty", hint: "=''", insert: "=''" },
  { id: "notEmpty", hint: "<>''", insert: "<>''" },
];

type Pos = { r: number; i: number };
type GridSort = ReadonlyArray<{ column: string; dir: "asc" | "desc" }>;
/** 읽기 하나(서버의 rules/grid-query와 같은 모양) */
type GridRead<Tb extends string> = { table: Tb; filters: Record<string, string>; q: string; sort: GridSort; offset: number; limit: number };
/** 읽은 구간. revision: 데이터의 리비전 번호(블록끼리 다르면 반영하지 않는다. 번호가 없는 표는 0) */
type GridPage<R> = { rows: R[]; offset: number; matched: number; total: number; revision: number };
type MenuItem = { label: string; hint?: string; danger?: boolean; off?: boolean; run?: () => void } | "-";

/** 격자 하나의 표들. columnName은 열 헤더 이름 */
type GridSource<Tb extends string, R> = {
  /** 브라우저에 열 모양, 경계 크기를 둘 키의 앞부분 */
  storageKey: string;
  tables: readonly Tb[];
  initialTable: Tb;
  columns: (table: Tb) => readonly string[];
  kinds: (table: Tb) => Readonly<Record<string, ColumnKind>>;
  defaultSort: (table: Tb) => GridSort;
  defaultWidth: Readonly<Record<string, number>>;
  columnName: (column: string) => string;
  keyOf: (table: Tb, row: R) => string;
  rawText: (row: R, column: string) => string;
  load: (read: GridRead<Tb>, signal: AbortSignal) => Promise<GridPage<R>>;
  /** 불러오지 못했을 때의 알림 제목(언어를 바꾸면 따라 바뀌게 그때 읽는다) */
  loadFailed: () => string;
};

/** 편집과 저장(부르는 쪽). 선택한 셀이 옮겨 가기 전후, 지우기, 행 삭제, 붙여넣기, 되돌리기, 저장(Ctrl+S) */
type GridHooks<R> = {
  editable: (column: string) => boolean;
  isDeleted: (r: number) => boolean;
  startEdit: (r: number, column: string) => void;
  clearCells: (cells: Pos[]) => void;
  deleteRows: (keys: string[]) => void;
  paste: (cell: Pos, value: string) => void;
  undo: () => void;
  save: () => void;
  /** 선택한 셀이 바뀌기 직전(편집 창에 적용하지 않은 편집을 적용) */
  beforeMove?: (next: Pos) => void;
  /** 선택한 셀이 바뀐 뒤(편집 창 다시 채우기) */
  moved?: () => void;
  /** 필터와 상관없이 맨 위에 있는 행 수(새 행) */
  headRows?: () => number;
  /** 구간 하나를 반영한 뒤 */
  pageLoaded?: (page: GridPage<R>) => void;
};

// ── 열 모양(열 너비, 숨김, 고정은 브라우저에 사람마다) ──

type Layout = { widths: Record<string, number>; hidden: string[]; frozen: number };

function useLayout<Tb extends string, R>(source: GridSource<Tb, R>, table: Ref<Tb>) {
  const key = `${source.storageKey}.layout`;
  const blank = (): Layout => ({ widths: {}, hidden: [], frozen: 1 });
  let saved: Partial<Record<string, Layout>> = {};
  try {
    saved = JSON.parse(readStored(key) ?? "{}") as Partial<Record<string, Layout>>;
  } catch {
    // 읽지 못하면 처음 모양으로
  }
  const layouts = reactive<Record<string, Layout>>(Object.fromEntries(source.tables.map((t) => [t, { ...blank(), ...saved[t] }])));
  const saveLayouts = () => writeStored(key, JSON.stringify(layouts));
  const layout = computed(() => layouts[table.value] ?? blank());
  const shown = computed(() => source.columns(table.value).filter((c) => !layout.value.hidden.includes(c)));
  const widthOf = (c: string) => layout.value.widths[c] ?? source.defaultWidth[c] ?? 100;
  const tableWidth = computed(() => HEAD_W + shown.value.reduce((sum, c) => sum + widthOf(c), 0));
  // 고정한 열: 행 번호 오른쪽으로 붙는다
  const frozenLeft = (i: number) => HEAD_W + shown.value.slice(0, i).reduce((sum, c) => sum + widthOf(c), 0);
  const frozenStyle = (i: number) => (i < layout.value.frozen ? { left: `${frozenLeft(i)}px` } : undefined);
  // 고정한 열은 스크롤할 때 뒤 셀이 비치지 않게 바탕을 깐다(셀에 바탕색이 따로 없으면)
  const frozenClass = (i: number, body = false, cls = "") => (i < layout.value.frozen ? ["sticky", body ? "z-5" : "z-30", !body || !cls.includes("bg-") ? "bg-surface-container" : ""] : []);
  function startResize(event: MouseEvent, c: string) {
    const from = { x: event.clientX, w: widthOf(c) };
    const move = (e: MouseEvent) => (layout.value.widths[c] = Math.max(40, from.w + e.clientX - from.x));
    const up = () => {
      saveLayouts();
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  }
  return { layout, saveLayouts, shown, widthOf, tableWidth, frozenLeft, frozenStyle, frozenClass, startResize };
}

// ── 격자와 편집 창 사이 경계(크기는 브라우저에 사람마다) ──

function useSplit(storageKey: string) {
  const key = `${storageKey}.split`;
  // 나란히 놓이는 화면. 템플릿의 lg:와 같은 기준이다
  const wide = useMediaQuery("(min-width: 64rem)");
  const splitRow = ref<HTMLElement | null>(null);
  const { width: rowWidth } = useElementSize(splitRow);
  const { height: windowHeight } = useWindowSize();
  const split = reactive({ pane: PANE_WIDTH.initial, grid: GRID_HEIGHT.initial });
  try {
    const saved = JSON.parse(readStored(key) ?? "{}") as { pane?: unknown; grid?: unknown };
    Object.assign(split, { pane: Number(saved.pane) || PANE_WIDTH.initial, grid: Number(saved.grid) || GRID_HEIGHT.initial });
  } catch {
    // 읽지 못하면 처음 크기로
  }
  const saveSplit = () => writeStored(key, JSON.stringify(split));
  // 저장한 크기를 지금 화면에 맞춘다(창을 줄였으면 격자 최소 폭, 창 높이의 80%까지)
  const paneW = computed(() => paneWidth(split.pane, rowWidth.value));
  const gridH = computed(() => gridHeight(split.grid, windowHeight.value));
  function startSplit(event: PointerEvent) {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget as HTMLElement;
    handle.setPointerCapture(event.pointerId);
    const from = { x: event.clientX, y: event.clientY, pane: paneW.value, grid: gridH.value };
    const move = (e: PointerEvent) => {
      // 편집 창이 오른쪽이라 왼쪽으로 끌면 넓어진다
      if (wide.value) split.pane = paneWidth(from.pane - (e.clientX - from.x), rowWidth.value);
      else split.grid = gridHeight(from.grid + (e.clientY - from.y), windowHeight.value);
    };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      saveSplit();
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  }
  function splitKey(event: KeyboardEvent) {
    if (wide.value && (event.key === "ArrowLeft" || event.key === "ArrowRight")) split.pane = paneWidth(paneW.value + (event.key === "ArrowLeft" ? KEY_STEP : -KEY_STEP), rowWidth.value);
    else if (!wide.value && (event.key === "ArrowUp" || event.key === "ArrowDown")) split.grid = gridHeight(gridH.value + (event.key === "ArrowDown" ? KEY_STEP : -KEY_STEP), windowHeight.value);
    else return;
    event.preventDefault();
    saveSplit();
  }
  function resetSplit() {
    Object.assign(split, { pane: PANE_WIDTH.initial, grid: GRID_HEIGHT.initial });
    saveSplit();
  }
  return { wide, splitRow, paneW, gridH, startSplit, splitKey, resetSplit };
}

// ── 테이블, 필터, 정렬 ──

function useQuery<Tb extends string, R>(source: GridSource<Tb, R>, reload: () => Promise<void>) {
  const table = ref(source.initialTable) as Ref<Tb>;
  const filters = reactive<Record<string, Record<string, string>>>(Object.fromEntries(source.tables.map((t) => [t, {}])));
  const sorts = reactive<Record<string, GridSort>>(Object.fromEntries(source.tables.map((t) => [t, [...source.defaultSort(t)]])));
  const q = ref("");
  const sort = computed(() => sorts[table.value] ?? []);
  const filtersNow = () => (filters[table.value] ??= {});
  const hasFilters = computed(() => Object.values(filtersNow()).some(Boolean) || Boolean(q.value.trim()));
  let filterTimer = 0;
  const later = () => {
    clearTimeout(filterTimer);
    filterTimer = window.setTimeout(() => void reload(), 300);
  };
  function setFilter(c: string, value: string) {
    filtersNow()[c] = value;
    later();
  }
  watch(q, later);
  onUnmounted(() => clearTimeout(filterTimer));
  function clearFilters() {
    filters[table.value] = {};
    q.value = "";
    void reload();
  }
  function setSort(next: GridSort) {
    sorts[table.value] = next;
    void reload();
  }
  const sortOf = (c: string) => sort.value.find((one) => one.column === c)?.dir;
  const sortRank = (c: string) => (sort.value.length > 1 ? sort.value.findIndex((one) => one.column === c) + 1 || 0 : 0);
  // 헤더 클릭: 오름 ↔ 내림. Ctrl을 누르면 여러 열
  function toggleSort(c: string, event: MouseEvent) {
    const now = sortOf(c);
    const one = { column: c, dir: now === "asc" ? "desc" : "asc" } as const;
    if (event.ctrlKey || event.metaKey) setSort(now ? sort.value.map((s) => (s.column === c ? one : s)) : [...sort.value, one]);
    else setSort([one]);
  }
  const setQ = (value: string) => (q.value = value);
  return { table, filters, filtersNow, q, setQ, sort, hasFilters, setFilter, clearFilters, setSort, sortOf, sortRank, toggleSort };
}

// ── 행 읽기(이어 불러오기: 보이는 구간의 청크만 불러온다) ──

type RowsContext<Tb extends string, R> = { query: ReturnType<typeof useQuery<Tb, R>>; scrollTop: Ref<number>; ensureVisible: () => void; clearRowSel: () => void };

function useRows<Tb extends string, R>(source: GridSource<Tb, R>, hooks: GridHooks<R>, ctx: RowsContext<Tb, R>) {
  const { query } = ctx;
  const rows = reactive(new Map<number, R>()) as Map<number, R>;
  const matched = ref(0);
  const total = ref(0);
  const loading = ref(false);
  const loadedRevision = ref(0);
  const botChanged = ref(false);
  const problems = reactive<Record<string, string>>({});
  // 다시 읽을 때마다 새 세대를 연다. 이전 세대의 요청은 취소하고, 늦게 끝난 이전 세대가 새 세대의 행과 로딩 표시를 건드리지 않는다
  const gens = createLoadGenerations();
  const readOf = (offset: number, limit: number): GridRead<Tb> => ({ table: query.table.value, filters: query.filtersNow(), q: query.q.value.trim(), sort: query.sort.value, offset, limit });
  // 필터 식은 화면에서 먼저 읽어 입력란에 문제를 보인다(서버도 같은 규칙으로 다시 본다)
  function checkFilters(): boolean {
    for (const key of Object.keys(problems)) delete problems[key];
    const kinds = source.kinds(query.table.value);
    for (const [c, expr] of Object.entries(query.filtersNow())) {
      const kind = kinds[c];
      const parsed = kind ? parseFilter(kind, expr) : null;
      if (parsed && !parsed.ok) problems[c] = noticeText(parsed.code).title;
    }
    const words = parseWords(query.q.value);
    if (words && !words.ok) problems.q = noticeText(words.code).title;
    return Object.keys(problems).length === 0;
  }
  // 현재 세대의 블록 하나를 불러와 반영한다. 블록을 불러오는 사이에 데이터가 바뀌었으면(리비전이 다름) 반영하지 않고 변경 알림을 표시한다. 실패하면 오류를 알리고 예외를 던진다
  async function fetchBlock(block: number): Promise<BlockResult> {
    const gen = gens.id;
    const apply = (data: GridPage<R>) => {
      data.rows.forEach((row, i) => rows.set(data.offset + i, row));
      matched.value = data.matched;
      total.value = data.total;
      hooks.pageLoaded?.(data);
    };
    try {
      const result = await gens.load(block, (signal) => source.load(readOf(block * BLOCK, BLOCK), signal), apply);
      if (result === "changed") botChanged.value = true;
      return result;
    } catch (e) {
      if (gens.isCurrent(gen)) notifyProblem(e, source.loadFailed());
      throw e;
    }
  }
  /** 보이는 구간의 블록을 불러온다(실패는 fetchBlock이 알린다) */
  async function loadBlock(block: number, gen = gens.id) {
    if (!gens.isCurrent(gen)) return;
    await fetchBlock(block).catch(() => undefined);
  }
  /** 아직 불러오지 않은 블록을 모두 불러온다(모든 행 선택). 시작한 세대의 모든 블록이 같은 리비전으로 다 왔을 때만 true */
  const loadAll = () => gens.loadAll(Math.ceil(matched.value / BLOCK), (b) => rows.has(b * BLOCK), fetchBlock);
  /** 처음부터 다시 읽는다(테이블, 필터, 정렬이 바뀌었거나 새로고침) */
  async function reload() {
    if (!checkFilters()) return;
    const gen = gens.begin();
    rows.clear();
    ctx.clearRowSel();
    botChanged.value = false;
    // 새 세대의 블록을 불러올 때까지 변경 확인을 멈춘다(이전 번호와 비교하면 방금 닫은 변경 알림 버튼이 다시 표시된다)
    const before = loadedRevision.value;
    loadedRevision.value = 0;
    loading.value = true;
    await loadBlock(Math.floor(ctx.scrollTop.value / ROW_H / BLOCK), gen);
    // 그사이 또다시 읽었으면 이후 처리는 새 세대가 맡는다
    if (!gens.isCurrent(gen)) return;
    // 세대의 리비전은 처음 반영한 블록의 것이다. 불러오지 못했으면 이전 번호로 변경 확인을 이어 간다
    loadedRevision.value = gens.revision ?? before;
    loading.value = false;
    ctx.ensureVisible();
  }
  onUnmounted(() => gens.dispose());
  return { rows, matched, total, loading, loadedRevision, botChanged, problems, gens, loadBlock, loadAll, reload };
}

// ── 보이는 구간, 쪽 넘기기, 상태 줄 안내 ──

function useViewport(matched: Ref<number>, loadBlock: (block: number) => Promise<void>, has: (r: number) => boolean) {
  const scroller = ref<HTMLElement | null>(null);
  const scrollTop = ref(0);
  const viewHeight = ref(512);
  const visibleFrom = computed(() => Math.max(0, Math.floor(scrollTop.value / ROW_H) - 10));
  const visibleTo = computed(() => Math.min(matched.value, Math.ceil((scrollTop.value + viewHeight.value) / ROW_H) + 10));
  const visibleIndexes = computed(() => Array.from({ length: Math.max(0, visibleTo.value - visibleFrom.value) }, (_, i) => visibleFrom.value + i));
  const topPad = computed(() => visibleFrom.value * ROW_H);
  const bottomPad = computed(() => Math.max(0, (matched.value - visibleTo.value) * ROW_H));
  function ensureVisible() {
    for (let b = Math.floor(visibleFrom.value / BLOCK); b * BLOCK < visibleTo.value; b++) if (!has(b * BLOCK)) void loadBlock(b);
  }
  // 스크롤하는 동안에는 불러오지 않고 멈춘 뒤에 불러온다(스크롤 막대를 빠르게 끌 때 지나가는 구간마다 읽지 않게)
  let scrollTimer = 0;
  function onScroll() {
    scrollTop.value = scroller.value?.scrollTop ?? 0;
    clearTimeout(scrollTimer);
    scrollTimer = window.setTimeout(ensureVisible, SCROLL_LOAD_MS);
  }
  // 보이는 행(앞뒤 여유 행은 빼고)
  const rangeText = computed(() => {
    if (!matched.value) return G.pager.range(0, 0, 0);
    const first = Math.floor(scrollTop.value / ROW_H);
    return G.pager.range(first + 1, Math.min(matched.value, first + Math.floor((viewHeight.value - 60) / ROW_H)), matched.value);
  });
  const scrollToRow = (r: number) => scroller.value?.scrollTo({ top: Math.max(0, Math.min(matched.value - 1, r)) * ROW_H });
  const pageRows = () => Math.max(1, Math.floor(viewHeight.value / ROW_H) - 3);
  const PAGER = computed<Array<{ icon: IconName; label: string; go: () => void }>>(() => [
    { icon: "skip_previous", label: G.pager.first, go: () => scrollToRow(0) },
    { icon: "arrow_back", label: G.pager.prev, go: () => scrollToRow(Math.floor(scrollTop.value / ROW_H) - pageRows()) },
    { icon: "arrow_forward", label: G.pager.next, go: () => scrollToRow(Math.floor(scrollTop.value / ROW_H) + pageRows()) },
    { icon: "skip_next", label: G.pager.last, go: () => scrollToRow(matched.value - 1) },
  ]);
  const hint = ref("");
  let hintTimer = 0;
  function say(line: string) {
    hint.value = line;
    clearTimeout(hintTimer);
    hintTimer = window.setTimeout(() => (hint.value = ""), HINT_MS);
  }
  const refocus = () => void nextTick(() => scroller.value?.focus({ preventScroll: true }));
  let resizeObserver: ResizeObserver | null = null;
  onMounted(() => {
    if (!scroller.value) return;
    resizeObserver = new ResizeObserver(() => {
      viewHeight.value = scroller.value?.clientHeight ?? 512;
      ensureVisible();
    });
    resizeObserver.observe(scroller.value);
  });
  onUnmounted(() => {
    clearTimeout(hintTimer);
    clearTimeout(scrollTimer);
    resizeObserver?.disconnect();
  });
  return { scroller, scrollTop, visibleIndexes, topPad, bottomPad, ensureVisible, onScroll, rangeText, scrollToRow, pageRows, PAGER, hint, say, refocus };
}

// ── 선택(셀, 행). 행 번호로 든다 ──

type SelectionContext<R> = { hooks: GridHooks<R>; rows: Map<number, R>; matched: Ref<number>; loadAll: () => Promise<boolean>; say: (line: string) => void; hint: Ref<string>; scroller: Ref<HTMLElement | null> };

function useSelection<R>(ctx: SelectionContext<R>) {
  const focus = ref<Pos | null>(null);
  const anchor = ref<Pos | null>(null);
  const extra = reactive(new Set<string>());
  const rowSel = reactive(new Set<number>());
  const rowAnchor = ref<number | null>(null);
  const drag = { cells: false, rows: false };
  // Ctrl을 누르고 행을 드래그할 때 그 전에 선택해 둔 행
  let rowBase: number[] = [];
  const inRange = (r: number, i: number) => {
    if (!focus.value || !anchor.value) return false;
    const [r0, r1] = [Math.min(focus.value.r, anchor.value.r), Math.max(focus.value.r, anchor.value.r)];
    const [i0, i1] = [Math.min(focus.value.i, anchor.value.i), Math.max(focus.value.i, anchor.value.i)];
    return r >= r0 && r <= r1 && i >= i0 && i <= i1;
  };
  const isSelected = (r: number, i: number) => rowSel.has(r) || inRange(r, i) || extra.has(`${r}:${i}`);
  /** 선택한 셀을 옮긴다(옮기기 전후에 부르는 쪽의 편집 창을 맞춘다) */
  function moveFocus(next: Pos, extend: boolean) {
    ctx.hooks.beforeMove?.(next);
    focus.value = next;
    if (!extend) anchor.value = next;
    ctx.hooks.moved?.();
  }
  const until = (key: "cells" | "rows") => window.addEventListener("mouseup", () => (drag[key] = false), { once: true });
  function pickCell(r: number, i: number, event: MouseEvent) {
    if (event.button !== 0) return;
    const ctrl = event.ctrlKey || event.metaKey;
    // Ctrl+클릭: 지금 선택한 것은 두고 더한다
    if (ctrl) for (const p of selectedCells()) extra.add(`${p.r}:${p.i}`);
    else if (!event.shiftKey) extra.clear();
    rowSel.clear();
    moveFocus({ r, i }, event.shiftKey && !ctrl);
    drag.cells = true;
    until("cells");
  }
  const dragTo = (r: number, i: number, event: MouseEvent) => drag.cells && event.buttons === 1 && moveFocus({ r, i }, true);
  function selectRowRange(from: number, to: number) {
    rowSel.clear();
    for (const one of rowBase) rowSel.add(one);
    for (let k = Math.min(from, to); k <= Math.max(from, to); k++) rowSel.add(k);
  }
  function pickRow(r: number, event: MouseEvent) {
    if (event.button !== 0) return;
    const ctrl = event.ctrlKey || event.metaKey;
    rowBase = ctrl ? [...rowSel] : [];
    if (event.shiftKey && rowAnchor.value !== null) selectRowRange(rowAnchor.value, r);
    else {
      rowAnchor.value = r;
      if (ctrl && rowSel.has(r)) rowSel.delete(r);
      else selectRowRange(r, r);
    }
    extra.clear();
    moveFocus({ r, i: focus.value?.i ?? 0 }, false);
    drag.rows = true;
    until("rows");
    ctx.scroller.value?.focus({ preventScroll: true });
  }
  function dragRow(r: number, event: MouseEvent) {
    if (!drag.rows || event.buttons !== 1 || rowAnchor.value === null) return;
    selectRowRange(rowAnchor.value, r);
    moveFocus({ r, i: focus.value?.i ?? 0 }, false);
  }
  async function selectAll() {
    extra.clear();
    rowBase = [];
    rowAnchor.value = 0;
    if (ctx.rows.size < ctx.matched.value) {
      ctx.say(G.hints.loadingAll);
      const complete = await ctx.loadAll();
      ctx.hint.value = "";
      // 그사이 새로고침했거나, 블록을 불러오는 사이에 데이터가 바뀌었거나, 불러오지 못했으면 선택하지 않는다(일부만 선택하거나 다른 세대의 행을 선택하지 않게)
      if (!complete) return;
    }
    selectRowRange(0, ctx.matched.value - 1);
  }
  function selectedCells(): Pos[] {
    const out: Pos[] = [];
    const [f, a] = [focus.value, anchor.value];
    if (f && a) for (let r = Math.min(f.r, a.r); r <= Math.max(f.r, a.r); r++) for (let i = Math.min(f.i, a.i); i <= Math.max(f.i, a.i); i++) out.push({ r, i });
    for (const one of extra) {
      const [r = 0, i = 0] = one.split(":").map(Number);
      if (!out.some((p) => p.r === r && p.i === i)) out.push({ r, i });
    }
    return out;
  }
  /** 선택한 행 번호(행 번호로 선택한 행, 없으면 선택한 셀의 행) */
  function selectedRows(): number[] {
    const set = new Set<number>(rowSel);
    if (!set.size) for (const p of selectedCells()) set.add(p.r);
    return [...set].sort((a, b) => a - b);
  }
  function forget() {
    focus.value = null;
    anchor.value = null;
    rowAnchor.value = null;
    extra.clear();
  }
  return { focus, anchor, extra, rowSel, isSelected, moveFocus, pickCell, dragTo, pickRow, dragRow, selectAll, selectedCells, selectedRows, forget };
}

type Parts<Tb extends string, R> = {
  source: GridSource<Tb, R>;
  hooks: GridHooks<R>;
  query: ReturnType<typeof useQuery<Tb, R>>;
  layout: ReturnType<typeof useLayout<Tb, R>>;
  view: ReturnType<typeof useViewport>;
  data: ReturnType<typeof useRows<Tb, R>>;
  sel: ReturnType<typeof useSelection<R>>;
  selectedKeys: () => string[];
};

// ── 복사, 붙여넣기: 브라우저의 copy, paste 이벤트로(보안 연결이 아닌 주소에서도 된다) ──

function useClipboard<Tb extends string, R>({ source, hooks, layout, view, data, sel }: Parts<Tb, R>) {
  const pending = { headers: false, plain: null as string | null };
  function copyText(withHeaders: boolean): { text: string; rows: number } | null {
    const cells = sel.selectedCells();
    if (!cells.length && !sel.rowSel.size) return null;
    const shown = layout.shown.value;
    const picked = sel.rowSel.size ? [...sel.rowSel].sort((a, b) => a - b) : [...new Set(cells.map((p) => p.r))].sort((a, b) => a - b);
    const cols = sel.rowSel.size ? shown.map((_, i) => i) : [...new Set(cells.map((p) => p.i))].sort((a, b) => a - b);
    const cell = (r: number, i: number) => {
      const row = data.rows.get(r);
      return row ? source.rawText(row, shown[i] ?? "") : "";
    };
    const lines = picked.map((r) => cols.map((i) => cell(r, i)).join("\t"));
    if (withHeaders) lines.unshift(cols.map((i) => source.columnName(shown[i] ?? "")).join("\t"));
    return { text: lines.join("\n"), rows: picked.length };
  }
  const gridFocused = () => document.activeElement === view.scroller.value;
  function onCopy(event: ClipboardEvent) {
    if (!gridFocused()) return;
    if (pending.plain !== null) {
      event.preventDefault();
      event.clipboardData?.setData("text/plain", pending.plain);
      pending.plain = null;
      return view.say(G.hints.copiedText);
    }
    const got = copyText(pending.headers);
    pending.headers = false;
    if (!got) return;
    event.preventDefault();
    event.clipboardData?.setData("text/plain", got.text);
    view.say(G.hints.copied(got.rows));
  }
  /** 메뉴의 복사: 격자에 포커스를 두고 브라우저 복사를 부른다(onCopy가 받는다). plain이 있으면 셀 대신 그 글(열 이름) */
  function copy(withHeaders: boolean, plain: string | null = null) {
    view.scroller.value?.focus({ preventScroll: true });
    pending.headers = withHeaders;
    pending.plain = plain;
    document.execCommand("copy");
    pending.plain = null;
  }
  function pasteText(value: string) {
    const cells = sel.selectedCells();
    const [cell] = cells;
    if (cells.length !== 1 || !cell || !hooks.editable(layout.shown.value[cell.i] ?? "") || hooks.isDeleted(cell.r)) return view.say(G.pasteMany);
    hooks.paste(cell, value.trim().split(/\r?\n/)[0] ?? "");
  }
  function onPaste(event: ClipboardEvent) {
    if (!gridFocused()) return;
    event.preventDefault();
    pasteText(event.clipboardData?.getData("text/plain") ?? "");
  }
  // 메뉴의 붙여넣기는 클립보드 API가 있을 때만(보안 연결) 된다. 없으면 Ctrl+V로 안내
  function menuPaste() {
    if (!navigator.clipboard?.readText) return view.say(G.hints.noClipboard);
    navigator.clipboard
      .readText()
      .then(pasteText)
      .catch(() => view.say(G.hints.noClipboard));
  }
  onMounted(() => {
    document.addEventListener("copy", onCopy);
    document.addEventListener("paste", onPaste);
  });
  onUnmounted(() => {
    document.removeEventListener("copy", onCopy);
    document.removeEventListener("paste", onPaste);
  });
  return { copy, menuPaste };
}

// ── 키 ──

function useKeys<Tb extends string, R>({ hooks, layout, view, data, sel, selectedKeys }: Parts<Tb, R>) {
  // 카드 어디서든(필터, 편집 창 안이어도): F5 새로고침, Ctrl+S 저장
  function onCardKey(event: KeyboardEvent) {
    const ctrl = event.ctrlKey || event.metaKey;
    if (event.key === "F5") {
      event.preventDefault();
      void data.reload();
    } else if (ctrl && event.key.toLowerCase() === "s") {
      event.preventDefault();
      hooks.save();
    }
  }
  /** 키보드로 옮긴 셀이 보이게 스크롤한다(고정한 열, 행 번호, 헤더에 가리지 않게) */
  function keepInView(r: number, i: number, toStart = false) {
    const el = view.scroller.value;
    if (!el) return;
    const top = r * ROW_H;
    const head = 60 + (hooks.headRows?.() ?? 0) * ROW_H;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + ROW_H > el.scrollTop + el.clientHeight - head) el.scrollTop = top + ROW_H - el.clientHeight + head;
    // 고정한 열은 늘 보인다. Home이면 가로도 처음으로
    const frozen = layout.layout.value.frozen;
    if (i < frozen) return void (toStart && (el.scrollLeft = 0));
    const left = layout.frozenLeft(i);
    const right = left + layout.widthOf(layout.shown.value[i] ?? "");
    const covered = layout.frozenLeft(frozen);
    if (left - covered < el.scrollLeft) el.scrollLeft = left - covered;
    else if (right > el.scrollLeft + el.clientWidth) el.scrollLeft = right - el.clientWidth;
  }
  function moveBy(event: KeyboardEvent, delta: Pos, absolute?: Partial<Pos>) {
    const focus = sel.focus.value;
    if (!focus) return;
    const r = absolute?.r ?? focus.r + delta.r;
    const i = absolute?.i ?? focus.i + delta.i;
    const next = { r: Math.max(0, Math.min(data.matched.value - 1, r)), i: Math.max(0, Math.min(layout.shown.value.length - 1, i)) };
    const extend = event.shiftKey && event.key !== "Tab";
    if (!extend) {
      sel.rowSel.clear();
      sel.extra.clear();
    }
    sel.moveFocus(next, extend);
    keepInView(next.r, next.i, absolute?.i === 0);
  }
  // 셀에서의 편집 키: F2, Enter 편집, Esc 선택 풀기, Delete 지우기
  function onCellKey(event: KeyboardEvent, { r, i }: Pos) {
    const key = event.key;
    if (key === "F2" || key === "Enter") return void (event.preventDefault(), hooks.startEdit(r, layout.shown.value[i] ?? ""));
    if (key === "Escape") {
      event.preventDefault();
      sel.rowSel.clear();
      sel.extra.clear();
      sel.anchor.value = { r, i };
    }
    if (key === "Delete" || key === "Backspace") {
      event.preventDefault();
      if (sel.rowSel.size) hooks.deleteRows(selectedKeys());
      else hooks.clearCells(sel.selectedCells());
    }
  }
  function onKey(event: KeyboardEvent) {
    if (event.target !== view.scroller.value || event.isComposing) return;
    const ctrl = event.ctrlKey || event.metaKey;
    const key = event.key;
    if (ctrl && key.toLowerCase() === "a") return void (event.preventDefault(), sel.selectAll());
    if (ctrl && key.toLowerCase() === "z") return void (event.preventDefault(), hooks.undo());
    const focus = sel.focus.value;
    if (!focus) return void (key.startsWith("Arrow") && data.matched.value && sel.moveFocus({ r: 0, i: 0 }, false));
    const last = { r: data.matched.value - 1, i: layout.shown.value.length - 1 };
    const moves: Record<string, () => void> = {
      ArrowUp: () => moveBy(event, { r: -1, i: 0 }),
      ArrowDown: () => moveBy(event, { r: 1, i: 0 }),
      ArrowLeft: () => moveBy(event, { r: 0, i: -1 }),
      ArrowRight: () => moveBy(event, { r: 0, i: 1 }),
      Tab: () => moveBy(event, { r: 0, i: event.shiftKey ? -1 : 1 }),
      PageUp: () => moveBy(event, { r: -view.pageRows(), i: 0 }),
      PageDown: () => moveBy(event, { r: view.pageRows(), i: 0 }),
      Home: () => moveBy(event, { r: 0, i: 0 }, ctrl ? { r: 0 } : { i: 0 }),
      End: () => moveBy(event, { r: 0, i: 0 }, ctrl ? { r: last.r } : { i: last.i }),
    };
    const move = moves[key];
    if (!move) return onCellKey(event, focus);
    event.preventDefault();
    move();
  }
  return { onCardKey, onKey, moveBy };
}

// ── 오른쪽 클릭 메뉴, 단축키 도움말 ──

function useMenus<Tb extends string, R>(parts: Parts<Tb, R>, clip: ReturnType<typeof useClipboard<Tb, R>>) {
  const { source, hooks, query, layout, view, data, sel } = parts;
  const menu = ref<{ x: number; y: number; items: MenuItem[]; grid: boolean } | null>(null);
  const showKeys = ref(false);
  function closePopups() {
    menu.value = null;
    showKeys.value = false;
  }
  useCloseLayer(
    computed(() => menu.value != null || showKeys.value),
    () => (closePopups(), view.refocus()),
  );
  function place(event: MouseEvent, items: MenuItem[], grid: boolean) {
    showKeys.value = false;
    menu.value = { x: Math.min(event.clientX, innerWidth - 260), y: Math.min(event.clientY, innerHeight - items.length * 32 - 16), items, grid };
  }
  function runMenu(item: Exclude<MenuItem, "-">) {
    const grid = menu.value?.grid;
    menu.value = null;
    if (grid) view.scroller.value?.focus({ preventScroll: true });
    item.run?.();
  }
  const keep = (run: () => void) => () => (run(), layout.saveLayouts());
  function openHeaderMenu(event: MouseEvent, c: string, i: number) {
    const l = layout.layout.value;
    const items: MenuItem[] = [{ label: G.headerMenu.hide, off: layout.shown.value.length <= 1, run: keep(() => l.hidden.push(c)) }, { label: G.headerMenu.showAll, off: !l.hidden.length, run: keep(() => (l.hidden = [])) }, { label: G.headerMenu.freeze, run: keep(() => (l.frozen = i + 1)) }, { label: G.headerMenu.unfreeze, off: !l.frozen, run: keep(() => (l.frozen = 0)) }, "-", { label: G.headerMenu.copyName, run: () => clip.copy(false, source.columnName(c)) }];
    place(event, items, false);
  }
  function openFilterMenu(event: MouseEvent, c: string) {
    const now = () => query.filtersNow()[c] ?? "";
    const bare = () => now().replace(/^(<>|>=|<=|=|>|<)/, "");
    const exprOf = (insert: string) => (insert === "~" ? `${now()}~` : insert === "//" ? `/${now()}/` : `${insert}${bare()}`);
    place(event, [...FILTER_OPS.map((one): MenuItem => ({ label: G.filterMenu[one.id], hint: one.hint, run: () => query.setFilter(c, exprOf(one.insert)) })), "-", { label: G.filterHelp }], false);
  }
  /** 셀 오른쪽 클릭: 선택을 맞추고 공통 항목(복사, 붙여넣기, 이 값으로 필터)을 돌려준다. 부르는 쪽이 항목을 더해 place로 연다 */
  function cellMenuBase(r: number, i: number): MenuItem[] | null {
    if (!sel.isSelected(r, i)) {
      sel.rowSel.clear();
      sel.extra.clear();
      sel.moveFocus({ r, i }, false);
    }
    const row = data.rows.get(r);
    const c = layout.shown.value[i];
    if (row === undefined || !c) return null;
    const raw = source.rawText(row, c);
    const filterBy = (expr: string) => () => query.setFilter(c, expr);
    const compared: MenuItem[] =
      source.kinds(query.table.value)[c] !== "text" && raw !== ""
        ? [
            { label: G.cellMenu.filterGreater, run: filterBy(`>${raw}`) },
            { label: G.cellMenu.filterLess, run: filterBy(`<${raw}`) },
          ]
        : [];
    return [
      { label: G.cellMenu.copy, hint: "Ctrl+C", run: () => clip.copy(false) },
      { label: G.cellMenu.copyWithHeaders, run: () => clip.copy(true) },
      { label: G.cellMenu.paste, hint: "Ctrl+V", off: !hooks.editable(c) || hooks.isDeleted(r), run: clip.menuPaste },
      "-",
      { label: G.cellMenu.filterEquals, run: filterBy(raw === "" ? "=''" : `=${raw}`) },
      { label: G.cellMenu.filterContains, off: raw === "", run: filterBy(raw) },
      { label: G.cellMenu.filterNotEquals, run: filterBy(raw === "" ? "<>''" : `<>${raw}`) },
      ...compared,
      "-",
    ];
  }
  const toggleKeys = () => (showKeys.value = !showKeys.value);
  return { menu, showKeys, toggleKeys, closePopups, place, runMenu, openHeaderMenu, openFilterMenu, cellMenuBase };
}

function useDbGrid<Tb extends string, R>(source: GridSource<Tb, R>, hooks: GridHooks<R>) {
  // 서로 부르는 조각을 이어 둔다(reload는 행 읽기가, 행 읽기는 보이는 구간과 선택을 부른다)
  const query = useQuery(source, () => data.reload());
  const layout = useLayout(source, query.table);
  const split = useSplit(source.storageKey);
  const view: ReturnType<typeof useViewport> = useViewport(
    computed(() => data.matched.value),
    (block) => data.loadBlock(block),
    (r) => data.rows.has(r),
  );
  const data: ReturnType<typeof useRows<Tb, R>> = useRows(source, hooks, { query, scrollTop: view.scrollTop, ensureVisible: () => view.ensureVisible(), clearRowSel: () => sel.rowSel.clear() });
  const sel: ReturnType<typeof useSelection<R>> = useSelection({ hooks, rows: data.rows, matched: data.matched, loadAll: () => data.loadAll(), say: view.say, hint: view.hint, scroller: view.scroller });
  const rowAt = (r: number) => data.rows.get(r);
  /** 선택한 행의 키 */
  const selectedKeys = () =>
    sel
      .selectedRows()
      .map(rowAt)
      .filter((row): row is R => row !== undefined)
      .map((row) => source.keyOf(query.table.value, row));
  const parts: Parts<Tb, R> = { source, hooks, query, layout, view, data, sel, selectedKeys };
  const clip = useClipboard(parts);
  const keys = useKeys(parts);
  const menus = useMenus(parts, clip);
  function switchTable(next: Tb) {
    query.table.value = next;
    sel.forget();
    view.scroller.value?.scrollTo({ top: 0, left: 0 });
    view.scrollTop.value = 0;
    void data.reload();
  }
  const goTo = ref(1);
  function jumpTo(r: number) {
    const target = Math.max(0, Math.min(data.matched.value - 1, r));
    view.scrollToRow(target);
    sel.rowSel.clear();
    sel.extra.clear();
    sel.moveFocus({ r: target, i: sel.focus.value?.i ?? 0 }, false);
    view.scroller.value?.focus({ preventScroll: true });
  }
  onMounted(() => void data.reload());
  return {
    ROW_H,
    HEAD_W,
    source,
    hooks,
    ...query,
    ...layout,
    ...split,
    ...view,
    ...data,
    ...sel,
    ...keys,
    ...menus,
    rowAt,
    selectedKeys,
    switchTable,
    goTo,
    setGoTo: (value: number) => (goTo.value = value),
    jumpTo,
    bindScroller: (el: unknown) => (view.scroller.value = el instanceof HTMLElement ? el : null),
    bindSplitRow: (el: unknown) => (split.splitRow.value = el instanceof HTMLElement ? el : null),
  };
}

/** 격자 하나(부르는 쪽이 hooks 안에서 격자를 부르므로 타입을 적어 둔다) */
type DbGridOf<Tb extends string, R> = ReturnType<typeof useDbGrid<Tb, R>>;

export { useDbGrid, ROW_H };
export type { DbGridOf, GridSource, GridHooks, GridRead, GridPage, GridSort, MenuItem, Pos };
