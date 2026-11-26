<template>
  <!-- 청취 기록(운영자 패널 DB 브라우저의 "청취 기록"). 격자는 db-grid, 공유 타입 contract/listening-db.
       곡 정보의 칸 고치기, 후보 확인, 이름 짝 끊기와 잇기, 수정 되돌리기를 모아 두었다가 운영자 패널의 저장 바에서 쓴다 -->
  <DbGridTable :grid="grid" :table-names="T.tables" :database="database" :column-tips="T.columnTips" :cell-class="cellClass" :row-head-class="rowHeadClass" :tip-of="tipOf" @update:database="emit('update:database', $event)" @cell-menu="openCellMenu">
    <template #tools>
      <button type="button" :class="[ICON_BTN, 'size-8']" :disabled="grid.table.value !== 'links'" :aria-label="T.tools.newLink" v-tooltip="grid.table.value === 'links' ? T.tools.newLink : T.tools.newLinkOff" @click="addNewLink()"><Icon name="add" :size="18" /></button>
      <button type="button" :class="[ICON_BTN, 'size-8']" class="hover:text-error" :disabled="grid.table.value === 'tracks' || !grid.selectedKeys().length" :aria-label="G.tools.deleteRows" v-tooltip="G.tools.deleteRows" @click="deleteRows(grid.selectedKeys())"><Icon name="delete" :size="18" /></button>
      <span class="mx-1 h-5 w-px bg-outline-variant"></span>
      <BaseButton variant="ghost" size="sm" :disabled="grid.table.value !== 'tracks' || !grid.selectedKeys().length" v-tooltip="T.tools.confirmTip" @click="confirmRows(grid.selectedRows())"><Icon name="check" :size="16" />{{ T.tools.confirm }}</BaseButton>
    </template>

    <template #top-rows>
      <template v-if="grid.table.value === 'links'">
        <tr v-for="(row, n) in changes.newLinks" :key="`new${row.id}`" class="h-7">
          <th class="sticky left-0 z-10 px-1 text-right font-normal border-b border-r border-outline-variant/30 bg-secondary-container text-on-secondary-container">*</th>
          <td v-for="(c, i) in grid.shown.value" :key="c" class="p-0 border-b border-r border-outline-variant/30 bg-secondary-container" :class="grid.frozenClass(i, true, 'bg-')" :style="grid.frozenStyle(i)">
            <select v-if="c === 'kind'" v-model="row.kind" :aria-label="T.newLink.kind" class="w-full h-7 px-1 bg-transparent text-xs outline-none" @keydown.stop="onNewKey($event, n)">
              <option value="artist">{{ T.values.kinds.artist }}</option>
              <option value="song">{{ T.values.kinds.song }}</option>
            </select>
            <input v-else-if="c === 'aName' || c === 'bName'" v-model="row[c === 'aName' ? 'a' : 'b']" type="text" :data-new="`${row.id}:${c}`" :placeholder="c === 'aName' ? T.newLink.a : T.newLink.b" class="w-full h-7 px-2 bg-transparent border border-transparent text-xs outline-none select-text focus:border-primary" @keydown.stop="onNewKey($event, n)" />
            <input v-else-if="c === 'source' && row.kind === 'song'" v-model="row.artists" type="text" :placeholder="T.newLink.artists" class="w-full h-7 px-2 bg-transparent border border-transparent text-xs outline-none select-text focus:border-primary" @keydown.stop="onNewKey($event, n)" />
          </td>
        </tr>
      </template>
    </template>

    <template #cell="{ r, c }">
      <input v-if="editing && editing.r === r && editing.c === c" ref="inlineInput" v-model="editing.value" type="text" class="w-full h-6 -mx-1 px-1 bg-surface-container-highest outline-1 outline-primary select-text" @keydown.stop="onInlineKey" @blur="commitInline()" />
      <template v-else>{{ shownText(r, c) }}</template>
    </template>

    <template #pane>
      <template v-if="focusInfo">
        <p class="text-xs font-medium text-on-surface">{{ G.editPane.title(T.columns[focusInfo.column] ?? focusInfo.column, focusInfo.label) }}</p>
        <textarea v-model="pane.value" rows="5" :readonly="!focusInfo.editable" :class="AREA" class="text-xs! break-all" @keydown.ctrl.enter.prevent="applyPane(true)" @keydown.esc.prevent="cancelPane()" @input="pane.dirty = true"></textarea>
        <template v-if="focusInfo.editable">
          <p v-if="focusInfo.column === 'kind'" class="text-xs text-on-surface-variant">{{ T.editPane.kindNote(kindNames) }}</p>
          <p v-if="focusInfo.column === 'artists'" class="text-xs text-on-surface-variant">{{ T.editPane.artistsNote }}</p>
          <p class="text-xs text-on-surface-variant">{{ T.editPane.editNote }}</p>
        </template>
        <p v-else class="text-xs text-on-surface-variant">{{ T.editPane.readonly }}</p>
        <div class="flex flex-wrap justify-end gap-2">
          <BaseButton v-if="paneLink" variant="ghost" size="sm" :href="paneLink" target="_blank" rel="noopener noreferrer"><Icon name="open_in_new" :size="16" />{{ G.editPane.open }}</BaseButton>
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
        <span class="inline-flex items-center gap-1.5"><span class="size-3 rounded-xs bg-primary-container"></span>{{ T.legend.edited }}</span>
        <span class="inline-flex items-center gap-1.5 text-on-surface-variant/70">{{ T.legend.candidate }}</span>
      </div>
    </template>
  </DbGridTable>
</template>

<script setup lang="ts">
import { computed, nextTick, reactive, ref } from "vue";
import axios from "axios";
import BaseButton from "./BaseButton.vue";
import Icon from "./BaseIcon.vue";
import NoticeBox from "./NoticeBox.vue";
import DbGridTable from "../db-grid/DbGridTable.vue";
import { useDbGrid, type DbGridOf, type Pos } from "../db-grid/use-db-grid.ts";
import { useSaveTarget } from "../composables/save-targets.ts";
import { notify, notifyDone, notifyProblem } from "../composables/toasts.ts";
import { noticeText } from "../utils/problem.ts";
import { replyOf } from "../utils/request.ts";
import { AREA } from "../utils/field.ts";
import { ICON_BTN } from "../utils/icon-button.ts";
import type { Code } from "../../../src/rules/problems.ts";
import { EDITABLE_KINDS, LISTENING_COLUMNS, LISTENING_COLUMN_KINDS, LISTENING_DEFAULT_SORT, LISTENING_OPS_MAX, LISTENING_TABLES, listeningSearch, type ListeningEditRow, type ListeningLinkRow, type ListeningOp, type ListeningOpResult, type ListeningPage, type ListeningQuery, type ListeningRow, type ListeningTable, type ListeningTrackRow, type ListeningWritten } from "../../../src/dashboard/contract/listening-db.ts";
import { cellText, changeCount, changedField, editable, emptyChanges, fieldsOf, keyOf, opsOf, rawText, summaryOf, type Changes, type Where } from "../listening-db/model.ts";
import { text } from "../text/index.ts";
const T = text.listeningDb;
const G = text.dbGrid;

defineProps<{ database: string }>();
const emit = defineEmits<{ "update:database": [value: string] }>();

const API = "/api/admin/listening-db";
// 저장한 뒤 다시 읽기까지(고친 항목을 봇이 다시 판정할 틈)
const AFTER_SAVE_MS = 600;
const DEFAULT_WIDTH: Record<string, number> = { target: 150, videoTitle: 260, channel: 140, kind: 84, artists: 160, title: 180, work: 140, evidence: 64, source: 110, version: 90, plays: 64, lastPlayedAt: 136, length: 64, edited: 72, aName: 180, bName: 180, state: 64, items: 64, aKey: 200, bKey: 200, id: 64, op: 84, change: 260, by: 120, at: 136, undoneAt: 136, undoneBy: 120 };
const kindNames = computed(() => EDITABLE_KINDS.map((one) => T.values.kinds[one] ?? one).join(", "));

const grid: DbGridOf<ListeningTable, ListeningRow> = useDbGrid<ListeningTable, ListeningRow>(
  {
    storageKey: "listeningDb",
    tables: LISTENING_TABLES,
    initialTable: "tracks",
    columns: (t) => LISTENING_COLUMNS[t],
    kinds: (t) => LISTENING_COLUMN_KINDS[t],
    defaultSort: (t) => LISTENING_DEFAULT_SORT[t],
    defaultWidth: DEFAULT_WIDTH,
    columnName: (c) => T.columns[c] ?? c,
    keyOf,
    rawText,
    // 청취 기록은 판정마다 바뀌어 리비전 번호로 막지 않는다
    load: async (read, signal) => ({ ...(await axios.get<ListeningPage>(`${API}?${listeningSearch(read as ListeningQuery)}`, { signal })).data, revision: 0 }),
    loadFailed: () => T.loadFailed,
  },
  {
    editable: (c) => editable(grid.table.value, c),
    isDeleted: (r) => isDeleted(r),
    startEdit: (r, c) => startEdit(r, c),
    clearCells: (cells) => clearCells(cells),
    deleteRows: (keys) => deleteRows(keys),
    paste: (cell, value) => {
      setField(cell.r, grid.shown.value[cell.i] ?? "", value);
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
    headRows: () => (grid.table.value === "links" ? changes.newLinks.length : 0),
  },
);
const rowAt = grid.rowAt;
const table = grid.table;
const say = grid.say;
const refocus = grid.refocus;
const trackAt = (r: number) => (table.value === "tracks" ? (rowAt(r) as ListeningTrackRow | undefined) : undefined);

// ── 고친 것(저장 전). change()로 감싸면 Ctrl+Z로 되돌릴 수 있다 ──

const changes = reactive<Changes>(emptyChanges());
const failures = reactive(new Map<string, string>());
let nextNewId = 1;
const cellId = (t: ListeningTable, key: string, column: string | null) => `${t}|${key}|${column ?? "*"}`;

const history: string[] = [];
const snapshot = () => JSON.stringify({ sets: [...changes.sets], confirms: [...changes.confirms], cuts: [...changes.cuts], undos: [...changes.undos], newLinks: changes.newLinks });
function change(run: () => void) {
  const before = snapshot();
  run();
  if (snapshot() !== before) history.push(before);
}
function undo() {
  const last = history.pop();
  if (!last) return say(G.hints.nothingToUndo);
  const one = JSON.parse(last);
  Object.assign(changes, { sets: new Map(one.sets), confirms: new Map(one.confirms), cuts: new Map(one.cuts), undos: new Map(one.undos), newLinks: one.newLinks });
  syncPane();
  say(G.hints.undone);
}

/** 곡 정보 셀 하나에 값을 넣는다(판정 결과와 같으면 고친 것에서 뺀다). 종류를 읽지 못하면 알린다 */
function setField(r: number, column: string, value: string) {
  const row = trackAt(r);
  if (!row || !editable(table.value, column)) return;
  const fields = fieldsOf(column, value);
  if (!fields) return say(T.hints.badKind(kindNames.value));
  change(() => {
    const now = changes.sets.get(row.target) ?? { fields: {}, expect: row.edited };
    const next = { ...now.fields, ...fields };
    const same = column === "artists" ? row.artistList.join(", ") === (fields.artists ?? []).join(", ") : column === "kind" ? row.kind === fields.kind : (row[column] ?? null) === (fields[column] ?? null);
    if (same) delete (next as Record<string, unknown>)[column];
    if (Object.keys(next).length) changes.sets.set(row.target, { fields: next, expect: row.edited });
    else changes.sets.delete(row.target);
  });
}
/** 셀 지우기: 가수, 곡 제목, 작품을 비운다(종류는 지우지 않는다. 가수 비우기는 음악 아님 같은 종류와 함께 쓴다) */
function clearCells(cells: Pos[]) {
  if (table.value !== "tracks") return say(T.hints.cantDelete);
  for (const p of cells) {
    const column = grid.shown.value[p.i] ?? "";
    if (column !== "kind" && editable(table.value, column)) setField(p.r, column, "");
  }
  syncPane();
}
/** 행 삭제: 이름 짝은 자동 짝을 끊거나 사람이 걸어 둔 수정을 되돌리고, 수정 내역은 되돌린다. 곡 정보는 지울 수 없다 */
function deleteRows(keys: string[]) {
  if (table.value === "tracks") return say(T.hints.cantDelete);
  if (keys.length > LISTENING_OPS_MAX) return say(T.hints.tooMany(LISTENING_OPS_MAX));
  change(() => {
    for (const key of keys) {
      const row = [...grid.rows.values()].find((one) => keyOf(table.value, one) === key);
      if (!row) continue;
      if (table.value === "links") {
        const link = row as ListeningLinkRow;
        if (link.state === "auto") changes.cuts.set(link.id, { kind: link.kind, aKey: link.a, bKey: link.b });
        else if (link.editId !== null) changes.undos.set(link.editId, { table: "links", key: link.id });
      } else {
        const edit = row as ListeningEditRow;
        if (edit.undoneAt === null) changes.undos.set(edit.id, { table: "edits", key: String(edit.id) });
      }
    }
  });
  syncPane();
}
/** 선택한 후보 행을 맞다고 확인한다(그때 보인 가수와 곡 제목으로) */
function confirmRows(picked: number[]) {
  let any = false;
  change(() => {
    for (const r of picked) {
      const row = trackAt(r);
      if (!row || row.evidence !== "candidate" || !row.title || !row.artistList.length) continue;
      changes.confirms.set(row.target, { artists: row.artistList, title: row.title, expect: row.edited });
      any = true;
    }
  });
  if (!any) say(T.hints.notCandidate);
}
/** 이 항목의 마지막 수정 되돌리기 */
function undoLatest(r: number) {
  const row = trackAt(r);
  if (row?.edited) change(() => changes.undos.set(row.edited!, { table: "tracks", key: row.target }));
}
function addNewLink() {
  const id = nextNewId++;
  change(() => changes.newLinks.unshift({ id, kind: "artist", a: "", b: "", artists: "" }));
  void nextTick(() => grid.scroller.value?.querySelector<HTMLInputElement>(`[data-new="${id}:aName"]`)?.focus());
}
function onNewKey(event: KeyboardEvent, n: number) {
  if (event.isComposing) return;
  if (event.key === "Escape") {
    event.preventDefault();
    change(() => changes.newLinks.splice(n, 1));
    refocus();
  }
}

// 지워질(끊기거나 되돌려질) 행
function isDeleted(r: number) {
  const row = rowAt(r);
  if (!row || table.value === "tracks") return false;
  if (table.value === "links") {
    const link = row as ListeningLinkRow;
    return changes.cuts.has(link.id) || (link.editId !== null && changes.undos.has(link.editId));
  }
  return changes.undos.has((row as ListeningEditRow).id);
}
function changedText(r: number, c: string): string | null {
  const row = trackAt(r);
  if (!row) return null;
  if (c === "evidence" && changes.confirms.has(row.target)) return T.values.evidence.confirmed ?? null;
  return changedField(changes.sets.get(row.target)?.fields, c);
}
const shownText = (r: number, c: string) => changedText(r, c) ?? cellText(rowAt(r)!, c);

const failureOf = (r: number, c: string) => {
  const row = rowAt(r);
  if (!row) return undefined;
  const key = keyOf(table.value, row);
  return failures.get(cellId(table.value, key, c)) ?? failures.get(cellId(table.value, key, null));
};
// 선택 색은 반투명이라, 고정한 열에서는 바탕을 깔고 그 위에 덧씌운다(스크롤하는 셀이 비치지 않게)
const SELECTED = "bg-primary/20";
const SELECTED_FROZEN = "bg-surface-container before:absolute before:inset-0 before:bg-primary/20 before:pointer-events-none";
function cellClass(r: number, c: string) {
  const i = grid.shown.value.indexOf(c);
  const selected = i < grid.layout.value.frozen ? SELECTED_FROZEN : SELECTED;
  if (failureOf(r, c)) return "outline-2 -outline-offset-2 outline-error " + (grid.isSelected(r, i) ? selected : "");
  const changed = changedText(r, c) !== null;
  if (grid.isSelected(r, i)) return changed ? "bg-tertiary-container text-on-tertiary-container outline-2 -outline-offset-2 outline-primary" : `${selected} text-on-surface`;
  if (changed) return "bg-tertiary-container text-on-tertiary-container";
  if (isDeleted(r)) return "text-on-surface-variant";
  return trackAt(r)?.evidence === "candidate" && editable(table.value, c) ? "text-on-surface-variant/70" : "text-on-surface";
}
function rowHeadClass(r: number) {
  if (isDeleted(r)) return "bg-error-container text-on-error-container";
  if (grid.rowSel.has(r)) return "bg-primary text-on-primary";
  if (trackAt(r)?.edited != null) return "bg-primary-container text-on-primary-container";
  return "bg-surface-container text-on-surface-variant";
}
// 툴팁은 값만으로 알 수 없는 것에만: 저장 실패
const tipOf = (r: number, c: string) => failureOf(r, c) ?? "";

// ── 셀 안 편집, 셀 편집 창 ──

const editing = ref<{ r: number; c: string; value: string } | null>(null);
// 셀 안 입력란은 슬롯 안에 하나만 그려져 배열이 아니라 요소 하나다
const inlineInput = ref<HTMLInputElement | null>(null);
const editValue = (r: number, c: string) => {
  const row = trackAt(r);
  const fields = row ? changes.sets.get(row.target)?.fields : undefined;
  const changed = changedField(fields, c);
  if (changed !== null) return changed === G.values.none ? "" : changed;
  return row ? (c === "artists" ? row.artistList.join(", ") : c === "kind" ? (T.values.kinds[row.kind] ?? row.kind) : rawText(row, c)) : "";
};
function startEdit(r: number, c: string) {
  const row = rowAt(r);
  if (!row || isDeleted(r)) return;
  if (!editable(table.value, c)) return say(G.hints.readonly(T.columns[c] ?? c));
  editing.value = { r, c, value: editValue(r, c) };
  void nextTick(() => inlineInput.value?.select());
}
function commitInline() {
  const one = editing.value;
  if (!one) return;
  editing.value = null;
  setField(one.r, one.c, one.value);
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

const pane = reactive<{ value: string; dirty: boolean }>({ value: "", dirty: false });
const focusInfo = computed(() => {
  const focus = grid.focus.value;
  if (!focus) return null;
  const row = rowAt(focus.r);
  const column = grid.shown.value[focus.i];
  if (!row || !column) return null;
  return { column, label: focus.r + 1, editable: editable(table.value, column) && !isDeleted(focus.r) };
});
function syncPane() {
  const focus = grid.focus.value;
  if (!focus || !focusInfo.value) return;
  const row = rowAt(focus.r)!;
  pane.value = focusInfo.value.editable ? editValue(focus.r, focusInfo.value.column) : rawText(row, focusInfo.value.column);
  pane.dirty = false;
}
function applyPane(back: boolean) {
  const focus = grid.focus.value;
  if (!focus || !focusInfo.value?.editable) return;
  setField(focus.r, focusInfo.value.column, pane.value);
  pane.dirty = false;
  if (back) refocus();
}
function cancelPane() {
  syncPane();
  refocus();
}
// 유튜브 항목은 영상을 연다
const videoLink = (row: ListeningTrackRow | undefined) => (row?.target.startsWith("yt:") ? `https://www.youtube.com/watch?v=${row.target.slice(3)}` : null);
const paneLink = computed(() => {
  const focus = grid.focus.value;
  return focus ? videoLink(trackAt(focus.r)) : null;
});

// ── 셀 오른쪽 클릭 메뉴(공통 항목 다음에 청취 기록의 조작) ──

function openCellMenu(event: MouseEvent, r: number, i: number) {
  const items = grid.cellMenuBase(r, i);
  const row = rowAt(r);
  const c = grid.shown.value[i];
  if (!items || !row || !c) return;
  if (table.value === "tracks") {
    const one = row as ListeningTrackRow;
    if (editable(table.value, c)) items.push({ label: G.cellMenu.edit, hint: "F2", run: () => startEdit(r, c) });
    items.push({ label: T.cellMenu.confirm, off: one.evidence !== "candidate", run: () => confirmRows(grid.selectedRows()) });
    items.push({ label: T.cellMenu.undoEdit, off: one.edited === null, run: () => undoLatest(r) });
    const link = videoLink(one);
    items.push({ label: T.cellMenu.openItem, off: !link, run: () => window.open(link!, "_blank", "noopener") });
  } else if (table.value === "links") {
    const one = row as ListeningLinkRow;
    const label = one.state === "auto" ? T.cellMenu.cut : one.state === "cut" ? T.cellMenu.uncut : T.cellMenu.unlink;
    items.push({ label, hint: "Delete", danger: one.state !== "cut", run: () => deleteRows(grid.selectedKeys()) });
  } else {
    const one = row as ListeningEditRow;
    items.push({ label: T.cellMenu.undo, hint: "Delete", off: one.undoneAt !== null, run: () => deleteRows(grid.selectedKeys()) });
  }
  grid.place(event, items, true);
}

// ── 저장(저장 바, Ctrl+S) ──

const saving = ref(false);
const dirty = computed(() => changeCount(changes) > 0);
const RESULT_TEXT = (result: Exclude<ListeningOpResult, { ok: true }>) => T.results[result.code];
async function save(): Promise<boolean> {
  if (!dirty.value || saving.value) return true;
  const list = opsOf(changes);
  saving.value = true;
  failures.clear();
  try {
    const { data } = await axios.post<ListeningWritten>(API, { ops: list.map((one) => one.op) });
    let failed = 0;
    data.results.forEach((result, n) => {
      const { op, where } = list[n]!;
      if (result.ok) return forgetSaved(op, where);
      failed++;
      failures.set(cellId(where.table, where.key, where.column), RESULT_TEXT(result));
    });
    // 저장한 것은 되돌리기 대상이 아니다. 실패한 것은 고친 것에 남겨 셀에 표시한다
    history.length = 0;
    if (failed) notify({ title: G.results.partialTitle, body: G.results.done(data.results.length - failed, failed), severity: "warning" });
    else notifyDone(T.results.doneTitle, G.results.done(data.results.length, 0));
    window.setTimeout(() => void grid.reload(), AFTER_SAVE_MS);
    return failed === 0;
  } catch (e) {
    markRefused(e, list);
    notifyProblem(e, G.results.partialTitle);
    return false;
  } finally {
    saving.value = false;
  }
}
// 저장한 조작을 고친 것에서 뺀다
function forgetSaved(op: ListeningOp, where: Where) {
  if (op.op === "set") changes.sets.delete(op.target);
  if (op.op === "confirm") changes.confirms.delete(op.target);
  if (op.op === "cut") changes.cuts.delete(where.key);
  if (op.op === "undo") changes.undos.delete(op.id);
  if (op.op === "link")
    changes.newLinks.splice(
      changes.newLinks.findIndex((one) => `new:${one.id}` === where.key),
      1,
    );
}
// 검사에 걸린 조작은 셀에 표시한다(아무것도 저장하지 않았다)
function markRefused(e: unknown, list: ReturnType<typeof opsOf>) {
  const errors = (replyOf(e) as { errors?: Array<{ pointer?: string; code: Code }> } | undefined)?.errors ?? [];
  for (const one of errors) {
    const n = Number(/^\/ops\/(\d+)/.exec(one.pointer ?? "")?.[1]);
    const entry = Number.isInteger(n) ? list[n] : undefined;
    if (entry) failures.set(cellId(entry.where.table, entry.where.key, entry.where.column), noticeText(one.code).title);
  }
}
function revert() {
  Object.assign(changes, emptyChanges());
  history.length = 0;
  failures.clear();
  syncPane();
}
useSaveTarget({ tab: "db", dirty, saving, save: () => save(), revert });
</script>
