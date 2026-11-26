<template>
  <!-- 캐시 DB(운영자 패널 DB 브라우저의 "캐시 DB"). 격자는 db-grid, 공유 타입 contract/track-cache.
       변경은 모아 두었다가 운영자 패널의 저장 바에서 쓴다(재생 테스트만 바로) -->
  <DbGridTable :grid="grid" :table-names="T.tables" :database="database" :column-tips="T.columnTips" :cell-class="cellClass" :row-head-class="rowHeadClass" :tip-of="tipOf" @update:database="emit('update:database', $event)" @cell-menu="openCellMenu">
    <template #tools>
      <button type="button" :class="[ICON_BTN, 'size-8']" :disabled="grid.table.value !== 'requests'" :aria-label="T.tools.newRow" v-tooltip="grid.table.value === 'requests' ? T.tools.newRow : T.tools.newRowOff" @click="addNewRow()"><Icon name="add" :size="18" /></button>
      <button type="button" :class="[ICON_BTN, 'size-8']" class="hover:text-error" :disabled="!grid.selectedKeys().length" :aria-label="G.tools.deleteRows" v-tooltip="G.tools.deleteRows" @click="deleteSelected()"><Icon name="delete" :size="18" /></button>
      <span class="mx-1 h-5 w-px bg-outline-variant"></span>
      <BaseButton variant="ghost" size="sm" :disabled="grid.table.value === 'age' || !grid.selectedKeys().length" v-tooltip="T.tools.probeTip" @click="probe(grid.selectedKeys())"><Icon name="fact_check" :size="16" />{{ checking.length ? T.tools.probing(checking.length) : T.tools.probe }}</BaseButton>
      <BaseButton v-if="grid.botChanged.value" type="button" size="sm" @click="grid.reload()">{{ T.botChanged }}</BaseButton>
    </template>

    <template #top-rows>
      <tr v-for="(row, n) in changes.newRows" :key="`new${row.id}`" class="h-7">
        <th class="sticky left-0 z-10 px-1 text-right font-normal border-b border-r border-outline-variant/30 bg-secondary-container text-on-secondary-container">*</th>
        <td v-for="(c, i) in grid.shown.value" :key="c" class="p-0 border-b border-r border-outline-variant/30 bg-secondary-container" :class="grid.frozenClass(i, true, 'bg-')" :style="grid.frozenStyle(i)">
          <input v-if="c === 'requestKey' || c === 'audioUrl'" v-model="row[c]" type="text" :data-new="`${row.id}:${c}`" class="w-full h-7 px-2 bg-transparent border border-transparent text-xs outline-none select-text transition-[border-color] effects-fast focus:border-primary" :class="newProblem(row.id, c) && 'text-error'" v-tooltip="newProblem(row.id, c)" :placeholder="T.columns[c]" @input="inspectNew(row, c)" @keydown.stop="onNewKey($event, n)" />
        </td>
      </tr>
    </template>

    <template #cell="{ r, c }">
      <input v-if="editing && editing.r === r && editing.c === c" ref="inlineInput" v-model="editing.value" type="text" class="w-full h-6 -mx-1 px-1 bg-surface-container-highest outline-1 outline-primary select-text" @keydown.stop="onInlineKey" @blur="commitInline()" />
      <template v-else><Icon v-if="c === 'audioUrl' && isPinned(r)" name="keep" :size="13" class="mr-0.5 text-primary align-[-2px]" />{{ shownText(r, c) }}</template>
    </template>

    <template #pane>
      <template v-if="focusInfo">
        <p class="text-xs font-medium text-on-surface">{{ G.editPane.title(T.columns[focusInfo.column] ?? focusInfo.column, focusInfo.label) }}</p>
        <textarea v-model="pane.value" rows="5" :readonly="!focusInfo.editable" :class="AREA" class="text-xs! break-all" @keydown.ctrl.enter.prevent="applyPane(true)" @keydown.esc.prevent="cancelPane()" @input="pane.dirty = true"></textarea>
        <p v-if="focusInfo.editable && pane.info" class="text-xs" :class="pane.info.ok ? 'text-on-surface-variant' : 'text-error'">{{ pane.info.text }}</p>
        <template v-if="focusInfo.editable">
          <p class="text-xs text-on-surface-variant">{{ T.editPane.pinNote }}</p>
          <p v-if="paneNote" class="text-xs text-on-surface-variant break-all">{{ paneNote }}</p>
        </template>
        <p v-else class="text-xs text-on-surface-variant">{{ T.editPane.readonly }}</p>
        <div class="flex flex-wrap justify-end gap-2">
          <BaseButton v-if="paneLink" variant="ghost" size="sm" :href="paneLink" target="_blank" rel="noopener noreferrer"><Icon name="open_in_new" :size="16" />{{ G.editPane.open }}</BaseButton>
          <BaseButton v-if="focusInfo.editable" variant="ghost" size="sm" @click="clearCells([grid.focus.value!])">{{ G.editPane.clear }}</BaseButton>
          <BaseButton v-if="focusInfo.editable" variant="secondary" size="sm" :disabled="!pane.dirty" v-tooltip="G.editPane.applyTip" @click="applyPane(true)">{{ G.editPane.apply }}</BaseButton>
        </div>
      </template>
      <p v-else class="text-xs text-on-surface-variant">{{ G.editPane.empty }}</p>
    </template>

    <template #below>
      <NoticeBox v-if="changeCount(changes)" variant="note" tone="notice" icon="info" class="mt-0!">{{ T.changes.summary(changeCount(changes), summaryOf(changes)) }}</NoticeBox>
      <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-on-surface-variant">
        <span class="inline-flex items-center gap-1.5"><span class="size-3 rounded-xs bg-tertiary-container"></span>{{ G.legend.changed }}</span>
        <span class="inline-flex items-center gap-1.5"><span class="size-3 rounded-xs bg-secondary-container"></span>{{ G.legend.newRow }}</span>
        <span class="inline-flex items-center gap-1.5"><span class="size-3 rounded-xs bg-error-container"></span>{{ G.legend.deleted }}</span>
        <span class="inline-flex items-center gap-1.5"><span class="size-3 rounded-xs outline-2 -outline-offset-2 outline-error"></span>{{ G.legend.failed }}</span>
        <span v-if="grid.table.value === 'requests'" class="inline-flex items-center gap-1"><Icon name="keep" :size="14" class="text-primary" />{{ T.legend.pinned }}</span>
      </div>
    </template>
  </DbGridTable>
</template>

<script setup lang="ts">
import { computed, nextTick, onUnmounted, reactive, ref, watch } from "vue";
import axios from "axios";
import BaseButton from "./BaseButton.vue";
import Icon from "./BaseIcon.vue";
import NoticeBox from "./NoticeBox.vue";
import DbGridTable from "../db-grid/DbGridTable.vue";
import { useDbGrid, type DbGridOf, type MenuItem, type Pos } from "../db-grid/use-db-grid.ts";
import { useSaveTarget } from "../composables/save-targets.ts";
import { createPoller } from "../composables/poller.ts";
import { notify, notifyDone, notifyProblem } from "../composables/toasts.ts";
import { noticeText } from "../utils/problem.ts";
import { replyOf } from "../utils/request.ts";
import { AREA } from "../utils/field.ts";
import { ICON_BTN } from "../utils/icon-button.ts";
import type { Code } from "../../../src/rules/problems.ts";
import {
  TRACK_CACHE_COLUMNS,
  TRACK_CACHE_COLUMN_KINDS,
  TRACK_CACHE_DEFAULT_SORT,
  TRACK_CACHE_FILE_DELETES_MAX,
  TRACK_CACHE_OPS_MAX,
  TRACK_CACHE_PAGE_MAX,
  TRACK_CACHE_TABLES,
  trackCacheSearch,
  type TrackCacheChecks,
  type TrackCacheInspected,
  type TrackCacheOp,
  type TrackCacheOpResult,
  type TrackCachePage,
  type TrackCacheProbeQueued,
  type TrackCacheQuery,
  type TrackCacheRevision,
  type TrackCacheTable,
  type TrackCacheWritten,
  type TrackFileRow,
  type TrackRequestRow,
  type TrackAgeRow,
} from "../../../src/dashboard/contract/track-cache.ts";
import { cellText, changeCount, editable, emptyChanges, keyOf, opsOf, rawText, stamp, summaryOf, type AnyRow, type Changes, type NewRow } from "../cache-db/model.ts";
import { text } from "../text/index.ts";
const T = text.cacheDb;
const G = text.dbGrid;

defineProps<{ database: string }>();
const emit = defineEmits<{ "update:database": [value: string] }>();

const API = "/api/admin/track-cache";
const PROBE_POLL_MS = 1500;
const DEFAULT_WIDTH: Record<string, number> = { requestKey: 260, audioUrl: 260, audioKey: 200, title: 180, artist: 120, channel: 120, platform: 90, pinnedAt: 136, file: 84, status: 84, size: 76, plays: 64, requests: 64, duration: 64, lastPlayedAt: 136, downloadedAt: 136, ageMarkedAt: 136, markedAt: 136, check: 88, source: 88, videoId: 140 };

const grid: DbGridOf<TrackCacheTable, AnyRow> = useDbGrid<TrackCacheTable, AnyRow>(
  {
    storageKey: "cacheDb",
    tables: TRACK_CACHE_TABLES,
    initialTable: "requests",
    columns: (t) => TRACK_CACHE_COLUMNS[t],
    kinds: (t) => TRACK_CACHE_COLUMN_KINDS[t],
    defaultSort: (t) => TRACK_CACHE_DEFAULT_SORT[t],
    defaultWidth: DEFAULT_WIDTH,
    columnName: (c) => T.columns[c] ?? c,
    keyOf,
    rawText,
    load: async (read, signal) => (await axios.get<TrackCachePage>(`${API}?${trackCacheSearch(read as TrackCacheQuery)}`, { signal })).data,
    loadFailed: () => T.loadFailed,
  },
  {
    editable: (c) => editable(grid.table.value, c),
    isDeleted: (r) => isDeleted(r),
    startEdit: (r, c) => startEdit(r, c),
    clearCells: (cells) => clearCells(cells),
    deleteRows: (keys) => deleteRows(keys),
    paste: (cell, value) => {
      const row = grid.rowAt(cell.r) as TrackRequestRow | undefined;
      if (row) change(() => setPin(row, value));
      syncPane();
    },
    undo: () => undo(),
    save: () => {
      if (editing.value) commitInline();
      if (pane.dirty) applyPane(false);
      void save();
    },
    beforeMove: (next) => {
      const now = grid.focus.value;
      if (pane.dirty && now && (now.r !== next.r || now.i !== next.i)) applyPane(false);
    },
    moved: () => syncPane(),
    headRows: () => changes.newRows.length,
    pageLoaded: (page) => {
      checkRevision.value = (page as TrackCachePage).checkRevision;
    },
  },
);
const rowAt = grid.rowAt;
const table = grid.table;
const say = grid.say;
const refocus = grid.refocus;

// ── 변경(저장 전). change()로 감싸면 Ctrl+Z로 되돌릴 수 있다 ──

const changes = reactive<Changes>(emptyChanges());
const failures = reactive(new Map<string, string>());
let nextNewId = 1;
const cellId = (key: string, column: string | null) => `${table.value}|${key}|${column ?? "*"}`;

const history: string[] = [];
const snapshot = () => JSON.stringify({ pins: [...changes.pins], unpins: [...changes.unpins], clears: [...changes.clears], deleteRequests: [...changes.deleteRequests], deleteFiles: [...changes.deleteFiles], clearAges: [...changes.clearAges], newRows: changes.newRows });
function change(run: () => void) {
  const before = snapshot();
  run();
  if (snapshot() !== before) history.push(before);
}
function undo() {
  const last = history.pop();
  if (!last) return say(G.hints.nothingToUndo);
  const one = JSON.parse(last);
  Object.assign(changes, { pins: new Map(one.pins), unpins: new Map(one.unpins), clears: new Map(one.clears), deleteRequests: new Map(one.deleteRequests), deleteFiles: new Map(one.deleteFiles), clearAges: new Map(one.clearAges), newRows: one.newRows });
  syncPane();
  say(G.hints.undone);
}

function setPin(row: TrackRequestRow, value: string) {
  const audioUrl = value.trim();
  const rk = row.requestKey;
  changes.unpins.delete(rk);
  changes.clears.delete(rk);
  if (!audioUrl || audioUrl === row.audioUrl) changes.pins.delete(rk);
  else changes.pins.set(rk, { audioUrl, expect: row.pinnedAt !== null ? row.audioUrl : null });
}
/** 셀 지우기: 열마다 정해진 조작 하나. 지울 것이 없으면 false */
function clearCell(row: AnyRow, column: string): boolean {
  if (table.value !== "requests") return false;
  const r = row as TrackRequestRow;
  if (column === "audioUrl") {
    const pending = changes.pins.delete(r.requestKey);
    if (r.pinnedAt !== null) changes.unpins.set(r.requestKey, r.audioUrl);
    else if (!r.sameAsRequest && r.ledgerAudioUrl) changes.clears.set(r.requestKey, r.ledgerAudioUrl);
    else return pending;
    return true;
  }
  if (column === "file" && r.audioKey && r.file !== "none") {
    changes.deleteFiles.set(r.audioKey, r.downloadedAt);
    return true;
  }
  if (column === "ageMarkedAt" && r.ageMarkedAt !== null && r.audioKey?.startsWith("yt:")) {
    changes.clearAges.set(r.audioKey.slice(3), r.ageMarkedAt);
    return true;
  }
  return false;
}
function clearCells(cells: Pos[]) {
  let cleared = false;
  change(() => {
    for (const p of cells) {
      const row = rowAt(p.r);
      if (row && !isDeleted(p.r) && clearCell(row, grid.shown.value[p.i]!)) cleared = true;
    }
  });
  if (!cleared && cells.length) say(table.value === "requests" ? T.hints.cantClear(T.columns[grid.shown.value[cells[0]!.i]!] ?? "") : T.hints.cantClearRow);
  syncPane();
}
function deleteRows(keys: string[]) {
  const max = table.value === "files" ? TRACK_CACHE_FILE_DELETES_MAX : TRACK_CACHE_OPS_MAX;
  if (keys.length > max) return say(T.hints.tooMany(max));
  change(() => {
    for (const key of keys) {
      const row = [...grid.rows.values()].find((one) => keyOf(table.value, one) === key);
      if (!row) continue;
      if (table.value === "requests") {
        const r = row as TrackRequestRow;
        changes.deleteRequests.set(key, { ledgerAudioUrl: r.ledgerAudioUrl, pinned: r.pinnedAt !== null ? r.audioUrl : null });
      } else if (table.value === "files") changes.deleteFiles.set(key, (row as TrackFileRow).downloadedAt);
      else changes.clearAges.set(key, (row as TrackAgeRow).markedAt);
    }
  });
  syncPane();
}
function deleteSelected() {
  deleteRows(grid.selectedKeys());
  refocus();
}
function addNewRow() {
  const id = nextNewId++;
  change(() => changes.newRows.unshift({ id, requestKey: "", audioUrl: "" }));
  void nextTick(() => grid.scroller.value?.querySelector<HTMLInputElement>(`[data-new="${id}:requestKey"]`)?.focus());
}

const isDeleted = (r: number) => {
  const row = rowAt(r);
  if (!row) return false;
  const key = keyOf(table.value, row);
  return table.value === "requests" ? changes.deleteRequests.has(key) : table.value === "files" ? changes.deleteFiles.has(key) : changes.clearAges.has(key);
};
/** 재생 음원이 직접 지정한 것인가(저장 전 변경까지 계산에 넣는다) */
function isPinned(r: number): boolean {
  const row = rowAt(r) as TrackRequestRow | undefined;
  if (!row || table.value !== "requests") return false;
  if (changes.pins.has(row.requestKey)) return true;
  return row.pinnedAt !== null && !changes.unpins.has(row.requestKey);
}
// 재생 음원 셀의 바뀐 값(지정, 해제, 자동 검색 결과 삭제). 안 바뀌었으면 null
function changedAudio(one: TrackRequestRow): string | null {
  if (changes.pins.has(one.requestKey)) return changes.pins.get(one.requestKey)!.audioUrl;
  if (changes.unpins.has(one.requestKey)) return one.ledgerAudioUrl ?? G.values.none;
  if (changes.clears.has(one.requestKey)) return G.values.none;
  return null;
}
function changedText(r: number, c: string): string | null {
  const row = rowAt(r);
  if (!row || table.value !== "requests") return null;
  const one = row as TrackRequestRow;
  if (c === "audioUrl") return changedAudio(one);
  if (c === "pinnedAt" && changes.unpins.has(one.requestKey)) return "";
  if (c === "file" && one.audioKey && changes.deleteFiles.has(one.audioKey)) return T.values.file.none;
  if (c === "ageMarkedAt" && one.audioKey && changes.clearAges.has(one.audioKey.slice(3))) return "";
  return null;
}
const shownText = (r: number, c: string) => changedText(r, c) ?? cellText(table.value, rowAt(r)!, c);

// 셀의 저장 실패. 캐시 파일 삭제는 캐시 키로 든다(요청 테이블의 캐시 파일 셀도 그 키로 찾는다)
function failureOf(row: AnyRow, c: string): string | undefined {
  const key = keyOf(table.value, row);
  const audioKey = table.value === "requests" && c === "file" ? (row as TrackRequestRow).audioKey : null;
  return failures.get(cellId(key, c)) ?? failures.get(cellId(key, null)) ?? (audioKey ? failures.get(`requests|${audioKey}|file`) : undefined);
}
// 선택 색은 반투명이라, 고정한 열에서는 바탕을 깔고 그 위에 덧씌운다(스크롤하는 셀이 비치지 않게)
const SELECTED = "bg-primary/20";
const SELECTED_FROZEN = "bg-surface-container before:absolute before:inset-0 before:bg-primary/20 before:pointer-events-none";
function cellClass(r: number, c: string) {
  const i = grid.shown.value.indexOf(c);
  const row = rowAt(r)!;
  const selected = i < grid.layout.value.frozen ? SELECTED_FROZEN : SELECTED;
  if (failureOf(row, c)) return "outline-2 -outline-offset-2 outline-error " + (grid.isSelected(r, i) ? selected : "");
  const changed = changedText(r, c) !== null;
  if (grid.isSelected(r, i)) return changed ? "bg-tertiary-container text-on-tertiary-container outline-2 -outline-offset-2 outline-primary" : `${selected} text-on-surface`;
  if (changed) return "bg-tertiary-container text-on-tertiary-container";
  if (isDeleted(r)) return "text-on-surface-variant";
  return failing(row, c) ? "text-error" : "text-on-surface";
}
// 재생 테스트 실패인가. 라이브는 지정한 음원일 때만(라이브는 지정할 수 없어 재생할 때 건너뛴다)
const checkFailed = (one: TrackRequestRow) => !!one.check && !one.check.ok && (one.check.code !== "live" || one.pinnedAt !== null);
// 빨갛게 보일 셀: 재생 테스트 실패와 그 음원, 다운로드 실패, 원본이 바뀌었거나 없음
function failing(row: AnyRow, c: string): boolean {
  if (table.value === "files") {
    const one = row as TrackFileRow;
    return (c === "status" && one.status === "error") || (c === "source" && (one.source?.state === "changed" || one.source?.state === "gone"));
  }
  if (table.value !== "requests") return false;
  const one = row as TrackRequestRow;
  if (c === "check" || c === "audioUrl") return checkFailed(one);
  return c === "file" && one.file === "error";
}
function rowHeadClass(r: number) {
  if (isDeleted(r)) return "bg-error-container text-on-error-container";
  if (grid.rowSel.has(r)) return "bg-primary text-on-primary";
  return "bg-surface-container text-on-surface-variant";
}
// 툴팁은 값만으로 알 수 없는 것에만: 저장 실패, 재생 불가 원인, 원본 상태의 뜻
function tipOf(r: number, c: string): string {
  const row = rowAt(r)!;
  const failure = failureOf(row, c);
  if (failure) return failure;
  if (table.value === "files" && c === "source") return sourceTip((row as TrackFileRow).source);
  if (table.value === "requests" && c === "check") {
    const one = row as TrackRequestRow;
    const check = one.check;
    if (check && !check.ok && checkFailed(one)) return T.tips.checkFailed(check.code === "live" ? T.tips.pinnedLive : noticeText(check.code).title, stamp(check.at));
  }
  return "";
}

function sourceTip(source: TrackFileRow["source"]): string {
  if (!source || source.state === "same") return "";
  if (source.state === "gone") return T.tips.sourceGone(source.code === "live" ? T.values.checkLive : noticeText(source.code).title, stamp(source.at));
  return source.state === "changed" ? T.tips.sourceChanged(stamp(source.at)) : T.tips.sourceOk(stamp(source.at));
}

// ── 셀 안 편집, 셀 편집 창 ──

const editing = ref<{ r: number; c: string; value: string } | null>(null);
// 셀 안 입력란은 슬롯 안에 하나만 그려져 배열이 아니라 요소 하나다
const inlineInput = ref<HTMLInputElement | null>(null);
function startEdit(r: number, c: string) {
  const row = rowAt(r);
  if (!row || isDeleted(r)) return;
  if (!editable(table.value, c)) return say(G.hints.readonly(T.columns[c] ?? c));
  editing.value = { r, c, value: changedText(r, c) ?? rawText(row, c) };
  void nextTick(() => inlineInput.value?.select());
}
function commitInline() {
  const one = editing.value;
  if (!one) return;
  editing.value = null;
  const row = rowAt(one.r) as TrackRequestRow | undefined;
  if (row) change(() => setPin(row, one.value));
  syncPane();
  refocus();
}
function onInlineKey(event: KeyboardEvent) {
  if (event.isComposing) return;
  if (event.key === "Enter" || event.key === "Tab") {
    event.preventDefault();
    commitInline();
    if (event.key === "Tab") grid.moveBy(event, { r: 0, i: event.shiftKey ? -1 : 1 });
  }
  if (event.key === "Escape") {
    event.preventDefault();
    editing.value = null;
    refocus();
  }
}

const pane = reactive<{ value: string; dirty: boolean; info: { ok: boolean; text: string } | null }>({ value: "", dirty: false, info: null });
const focusInfo = computed(() => {
  const focus = grid.focus.value;
  if (!focus) return null;
  const row = rowAt(focus.r);
  const column = grid.shown.value[focus.i];
  if (!row || !column) return null;
  return { column, label: focus.r + 1, editable: editable(table.value, column) && !isDeleted(focus.r) };
});
// 재생 음원 셀: 지정을 해제하면 돌아갈 곳, 요청 링크 그대로인지
const paneNote = computed(() => {
  const focus = grid.focus.value;
  if (!focus || table.value !== "requests") return "";
  const row = rowAt(focus.r) as TrackRequestRow | undefined;
  if (!row) return "";
  if (isPinned(focus.r)) return row.ledgerAudioUrl ? T.editPane.unpinTo(row.ledgerAudioUrl) : T.editPane.unpinToNone;
  return row.sameAsRequest ? T.editPane.sameAsRequest : "";
});
let inspectTimer = 0;
function syncPane() {
  const focus = grid.focus.value;
  if (!focus || !focusInfo.value) return;
  const row = rowAt(focus.r)!;
  pane.value = changedText(focus.r, focusInfo.value.column) ?? rawText(row, focusInfo.value.column);
  pane.dirty = false;
  pane.info = null;
  // 드래그하거나 방향키를 누르고 있으면 셀마다 조회하지 않게 잠깐 기다린다
  clearTimeout(inspectTimer);
  if (focusInfo.value.editable) {
    const value = pane.value;
    inspectTimer = window.setTimeout(() => void inspect(value), 300);
  }
}
function applyPane(back: boolean) {
  const focus = grid.focus.value;
  if (!focus || !focusInfo.value?.editable) return;
  const row = rowAt(focus.r) as TrackRequestRow;
  const value = pane.value;
  change(() => setPin(row, value));
  pane.dirty = false;
  if (back) refocus();
}
function cancelPane() {
  syncPane();
  refocus();
}
watch(
  () => pane.value,
  (value) => {
    if (!pane.dirty) return;
    clearTimeout(inspectTimer);
    inspectTimer = window.setTimeout(() => void inspect(value), 300);
  },
);
async function inspect(audioUrl: string) {
  if (!audioUrl.trim()) return (pane.info = null);
  const { data } = await axios.post<TrackCacheInspected>(`${API}/inspect`, { audioUrl });
  const audio = data.audio;
  if (!audio) return;
  pane.info = audio.ok ? { ok: true, text: T.editPane.audioInfo(T.editPane.kinds[audio.kind] ?? audio.kind, audio.audioKey) } : { ok: false, text: noticeText(audio.code).title };
}
// 새 행의 값 검사(입력란 툴팁)
const newProblems = reactive(new Map<string, string>());
const newProblem = (id: number, c: string) => newProblems.get(`${id}:${c}`) ?? "";
let newTimer = 0;
function inspectNew(row: NewRow, c: "requestKey" | "audioUrl") {
  clearTimeout(newTimer);
  newTimer = window.setTimeout(async () => {
    const value = row[c].trim();
    if (!value) return newProblems.delete(`${row.id}:${c}`);
    const { data } = await axios.post<TrackCacheInspected>(`${API}/inspect`, c === "requestKey" ? { requestKey: value } : { audioUrl: value });
    const one = c === "requestKey" ? data.request : data.audio;
    if (one && !one.ok) newProblems.set(`${row.id}:${c}`, noticeText(one.code).title);
    else newProblems.delete(`${row.id}:${c}`);
  }, 300);
}
function onNewKey(event: KeyboardEvent, n: number) {
  if (event.isComposing) return;
  if (event.key === "Escape") {
    event.preventDefault();
    change(() => changes.newRows.splice(n, 1));
    refocus();
  }
}
const isLink = (value: string) => /^https?:\/\//.test(value.trim());
// 요청을 여는 곳. 자동재생 키(amq:, vocadb: 등)는 주소가 아니라 링크 데이터의 페이지 링크로 연다
const requestLink = (row: TrackRequestRow) => [row.requestKey, row.pageUrl].find((one) => one !== null && isLink(one)) ?? null;
// 셀 편집 창의 열기: 셀 값이 주소면 그 주소, 요청 셀이면 요청을 여는 곳
const paneLink = computed(() => {
  if (isLink(pane.value)) return pane.value.trim();
  const focus = grid.focus.value;
  if (!focus || table.value !== "requests" || grid.shown.value[focus.i] !== "requestKey") return null;
  const row = rowAt(focus.r) as TrackRequestRow | undefined;
  return row ? requestLink(row) : null;
});

// ── 셀 오른쪽 클릭 메뉴(공통 항목 다음에 캐시 DB의 조작) ──

function openCellMenu(event: MouseEvent, r: number, i: number) {
  const items = grid.cellMenuBase(r, i);
  const row = rowAt(r);
  const c = grid.shown.value[i];
  if (!items || !row || !c) return;
  if (table.value === "requests") {
    const one = row as TrackRequestRow;
    const clear = () => clearCells([{ r, i }]);
    if (c === "audioUrl") {
      items.push({ label: G.cellMenu.edit, hint: "F2", off: isDeleted(r), run: () => startEdit(r, c) });
      if (isPinned(r)) items.push({ label: T.cellMenu.unpin, hint: "Delete", run: clear });
      else items.push({ label: T.cellMenu.clearResult, hint: "Delete", off: one.sameAsRequest || !one.ledgerAudioUrl, run: clear });
    }
    if (c === "file") items.push({ label: T.cellMenu.deleteFile(one.sharedBy), hint: "Delete", danger: true, off: one.file === "none", run: clear });
    if (c === "ageMarkedAt") items.push({ label: T.cellMenu.clearAge, hint: "Delete", off: one.ageMarkedAt === null, run: clear });
    const link = requestLink(one);
    items.push({ label: T.cellMenu.openRequest, off: !link, run: () => window.open(link!, "_blank", "noopener") });
  }
  if (table.value !== "age") {
    items.push({ label: T.cellMenu.openAudio, off: !isLink(rawText(row, "audioUrl")), run: () => window.open(rawText(row, "audioUrl"), "_blank", "noopener") });
    items.push({ label: T.cellMenu.probe, run: () => void probe(grid.selectedKeys()) });
  }
  const keys = grid.selectedKeys();
  items.push("-", { label: G.cellMenu.deleteRows(keys.length), danger: true, run: () => deleteRows(keys) } satisfies MenuItem);
  grid.place(event, items, true);
}

// ── 재생 테스트 ──

const checking = ref<string[]>([]);
const checkRevision = ref(0);
async function probe(keys: string[]) {
  const urls = keys
    .map((key) => [...grid.rows.values()].find((one) => keyOf(table.value, one) === key))
    .map((row) => (row ? (table.value === "requests" ? (changes.pins.get((row as TrackRequestRow).requestKey)?.audioUrl ?? (row as TrackRequestRow).audioUrl) : (row as TrackFileRow).audioUrl) : null))
    .filter((url): url is string => Boolean(url))
    .slice(0, 20);
  if (!urls.length) return;
  try {
    const { data } = await axios.post<TrackCacheProbeQueued>(`${API}/probe`, { audioUrls: urls });
    checking.value = [...new Set([...checking.value, ...data.keys.filter(Boolean)])];
    checkPoller.start();
  } catch (e) {
    notifyProblem(e, T.probeFailed);
  }
}
// 확인 번호가 바뀌었으면 보이는 행의 확인 결과, 원본만 다시 불러온다(다시 읽지 않아 선택, 바꾼 것이 남는다)
async function refreshChecks(latest: number, gen = grid.gens.id, signal?: AbortSignal) {
  if (latest === checkRevision.value) return;
  const keys = [...new Set([...grid.rows.values()].map((row) => (row as TrackRequestRow).audioKey ?? (row as TrackFileRow).audioKey).filter(Boolean))].slice(0, TRACK_CACHE_PAGE_MAX);
  const got = (await axios.get<TrackCacheChecks>(`${API}/checks?keys=${encodeURIComponent(keys.join(","))}`, { signal })).data;
  // 응답을 기다리는 동안 다시 읽었으면 현재 행들의 결과가 아니므로 무시한다
  if (!grid.gens.isCurrent(gen)) return;
  for (const row of grid.rows.values()) {
    if (table.value === "requests" && (row as TrackRequestRow).audioKey && got.checks[(row as TrackRequestRow).audioKey!]) (row as TrackRequestRow).check = got.checks[(row as TrackRequestRow).audioKey!]!;
    if (table.value === "files" && got.sources[(row as TrackFileRow).audioKey]) (row as TrackFileRow).source = got.sources[(row as TrackFileRow).audioKey]!;
  }
  checkRevision.value = got.checkRevision;
}
// 확인 중인 것이 남아 있는 동안 조회한다. 요청이 실패하면 간격을 늘려 재시도하고(확인 중 표시가 남지 않게), 화면을 떠나면 멈춘다
const checkPoller = createPoller(
  async (signal) => {
    const gen = grid.gens.id;
    const { data } = await axios.get<TrackCacheRevision>(`${API}/revision`, { signal });
    await refreshChecks(data.checkRevision, gen, signal);
    // 응답을 기다리는 동안 다시 읽었으면 이 응답은 버리고 다시 조회한다(stale 목록으로 현재의 확인 중 표시를 덮어쓰지 않기 위해서다. 폴링을 멈추면 확인 중 표시가 그대로 남는다)
    if (!grid.gens.isCurrent(gen)) return true;
    checking.value = data.checking;
    return data.checking.length > 0;
  },
  { intervalMs: PROBE_POLL_MS },
);
onUnmounted(() => checkPoller.stop());

// ── 변경 번호(탭이 보이는 동안 운영자 패널의 3초 읽기가 부른다) ──

/** 봇이 이 테이블들을 바꿨는지 번호만 본다. 바뀌었으면 "새 변경 사항 불러오기" 버튼(선택해 둔 것, 바꾼 것을 지키려고 저절로 다시 읽지 않는다). 확인 결과는 셀만 갱신한다 */
async function checkChanged() {
  if (!grid.loadedRevision.value) return;
  const gen = grid.gens.id;
  try {
    const { data } = await axios.get<TrackCacheRevision>(`${API}/revision`);
    // 요청을 보낸 뒤 다시 읽었으면 이전 세대의 번호이므로 무시한다
    if (!grid.gens.isCurrent(gen) || !grid.loadedRevision.value) return;
    if (data.revision !== grid.loadedRevision.value) grid.botChanged.value = true;
    if (!checking.value.length) await refreshChecks(data.checkRevision, gen);
  } catch {
    // 다음 주기에 다시 조회한다
  }
}
defineExpose({ checkChanged });

// ── 저장(저장 바, Ctrl+S) ──

const saving = ref(false);
const dirty = computed(() => changeCount(changes) > 0);
const RESULT_TEXT = (result: Exclude<TrackCacheOpResult, { ok: true }>) => (result.code === "in-use" ? T.results.inUse[result.where] : T.results[result.code]);
async function save(): Promise<boolean> {
  if (!dirty.value || saving.value) return true;
  const list = opsOf(changes);
  saving.value = true;
  failures.clear();
  try {
    const { data } = await axios.post<TrackCacheWritten>(API, { ops: list.map((one) => one.op) });
    let failed = 0;
    data.results.forEach((result, n) => {
      const { op, where } = list[n]!;
      if (result.ok) return forgetSaved(op, where.key);
      failed++;
      failures.set(`${where.table === "files" && table.value === "requests" ? "requests" : where.table}|${where.key}|${where.column ?? "*"}`, RESULT_TEXT(result));
    });
    // 저장한 것은 되돌리기 대상이 아니다
    history.length = 0;
    if (failed) notify({ title: G.results.partialTitle, body: G.results.done(data.results.length - failed, failed), severity: "warning" });
    else notifyDone(T.results.doneTitle, G.results.done(data.results.length, 0));
    await grid.reload();
    return failed === 0;
  } catch (e) {
    markRefused(e, list);
    notifyProblem(e, G.results.partialTitle);
    return false;
  } finally {
    saving.value = false;
  }
}
// 저장한 조작을 바뀐 것에서 뺀다(새 행은 행째)
function forgetSaved(op: TrackCacheOp, key: string) {
  if (op.op === "pin" && key.startsWith("new:"))
    changes.newRows.splice(
      changes.newRows.findIndex((row) => `new:${row.id}` === key),
      1,
    );
  else if (op.op === "pin") changes.pins.delete(op.requestKey);
  if (op.op === "unpin") changes.unpins.delete(op.requestKey);
  if (op.op === "clearResult") changes.clears.delete(op.requestKey);
  if (op.op === "deleteRequest") changes.deleteRequests.delete(op.requestKey);
  if (op.op === "deleteFile") changes.deleteFiles.delete(op.audioKey);
  if (op.op === "clearAge") changes.clearAges.delete(op.videoId);
}
// 검사에 걸린 조작은 셀에 표시한다(아무것도 쓰지 않았다)
function markRefused(e: unknown, list: ReturnType<typeof opsOf>) {
  const errors = (replyOf(e) as { errors?: Array<{ pointer?: string; code: Code }> } | undefined)?.errors ?? [];
  for (const one of errors) {
    const n = Number(/^\/ops\/(\d+)/.exec(one.pointer ?? "")?.[1]);
    if (!Number.isInteger(n) || !list[n]) continue;
    const { where } = list[n]!;
    failures.set(`requests|${where.key}|${where.column ?? "*"}`, noticeText(one.code).title);
    if (where.key.startsWith("new:")) newProblems.set(`${where.key.slice(4)}:${/requestKey$/.test(one.pointer ?? "") ? "requestKey" : "audioUrl"}`, noticeText(one.code).title);
  }
}
function revert() {
  Object.assign(changes, emptyChanges());
  history.length = 0;
  failures.clear();
  newProblems.clear();
  syncPane();
}
useSaveTarget({ tab: "db", dirty, saving, save: () => save(), revert });
</script>
