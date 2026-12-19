<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- DB 브라우저 격자의 화면. 표마다의 편집은 호출하는 쪽이 슬롯으로 그린다 -->
  <section class="pane rounded-(--r-window) p-(--pad-window) flex flex-col gap-2 min-w-0" @click="grid.closePopups()" @keydown.capture="grid.onCardKey">
    <!-- 위 줄 -->
    <div class="relative flex flex-wrap items-center gap-1">
      <span class="text-xs text-on-surface-variant mr-1">{{ G.databaseLabel }}</span>
      <SingleSelect :model-value="database" :options="databaseOptions" small class="w-28" @update:model-value="emit('update:database', $event as string)" />
      <span class="text-xs text-on-surface-variant mx-1">{{ G.tableLabel }}</span>
      <SingleSelect :model-value="grid.table.value" :options="tableOptions" small class="w-32" @update:model-value="grid.switchTable($event as Tb)" />
      <span class="mx-1 h-5 w-px bg-outline-variant"></span>
      <RefreshButton :button-class="[ICON_BTN, 'size-8']" :loading="grid.loading.value" :label="G.tools.refresh" :icon-size="18" @click="grid.reload()" />
      <button type="button" :class="[ICON_BTN, 'size-8']" :disabled="!grid.hasFilters.value" :aria-label="G.tools.clearFilters" v-tooltip="G.tools.clearFilters" @click="grid.clearFilters()"><Icon name="filter_list_off" :size="18" /></button>
      <button type="button" :class="[ICON_BTN, 'size-8']" :disabled="!grid.sort.value.length" :aria-label="G.tools.clearSort" v-tooltip="G.tools.clearSort" @click="grid.setSort([])"><Icon name="mobiledata_off" :size="18" /></button>
      <span class="mx-1 h-5 w-px bg-outline-variant"></span>
      <slot name="tools"></slot>
      <SearchInput :model-value="grid.q.value" class="ml-auto" size="sm" :clear-label="G.tools.clearFilter" :placeholder="G.tools.search" :aria-label="G.tools.search" :input-class="[FIELD, 'h-8! pl-8! text-xs! w-56', grid.problems.q && 'border-error!']" v-tooltip="grid.problems.q ?? ''" @update:model-value="grid.setQ($event)">
        <template #leading><Icon name="search" :size="16" class="absolute left-2.5 top-1/2 -translate-y-1/2 text-on-surface-variant pointer-events-none" /></template>
      </SearchInput>
      <button type="button" :class="[ICON_BTN, 'size-8']" :aria-label="G.tools.shortcuts" :aria-expanded="grid.showKeys.value" v-tooltip="G.tools.shortcuts" @click.stop="grid.toggleKeys()"><Icon name="help" :size="18" /></button>
      <!-- 단축키 -->
      <Transition name="menu">
        <div v-if="grid.showKeys.value" class="absolute right-0 top-10 z-150 w-md max-w-full p-3 rounded-(--r-inner) pane-menu text-xs origin-top-right" @click.stop>
          <p class="mb-2 text-sm font-medium text-on-surface">{{ G.tools.shortcuts }}</p>
          <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
            <template v-for="[keys, what] in G.shortcuts" :key="keys">
              <dt class="text-on-surface whitespace-nowrap">{{ keys }}</dt>
              <dd class="text-on-surface-variant">{{ what }}</dd>
            </template>
          </dl>
        </div>
      </Transition>
    </div>

    <div :ref="(el) => grid.bindSplitRow(el)" class="flex flex-col lg:flex-row min-w-0">
      <!-- 격자. 좁은 화면의 높이는 아래 경계가 정한다 -->
      <div :ref="(el) => grid.bindScroller(el)" tabindex="0" class="relative min-w-0 lg:flex-1 overflow-auto lg:h-128 rounded-(--r-inner) border border-outline-variant/40 outline-none focus-visible:border-primary" :style="grid.wide.value ? undefined : { height: `${grid.gridH.value}px` }" @scroll="grid.onScroll" @keydown="grid.onKey">
        <table class="text-xs nums border-separate border-spacing-0 table-fixed select-none" :style="{ width: `${grid.tableWidth.value}px` }">
          <colgroup>
            <col :style="{ width: `${grid.HEAD_W}px` }" />
            <col v-for="c in grid.shown.value" :key="c" :style="{ width: `${grid.widthOf(c)}px` }" />
          </colgroup>
          <thead class="sticky top-0 z-20 bg-surface-container">
            <tr>
              <th class="sticky left-0 z-30 bg-surface-container border-b border-r border-outline-variant/40 h-7"></th>
              <th v-for="(c, i) in grid.shown.value" :key="c" class="relative px-2 h-7 text-left font-medium whitespace-nowrap border-b border-r border-outline-variant/40 cursor-pointer" :class="[grid.frozenClass(i), grid.hooks.editable(c) ? 'text-primary' : 'text-on-surface-variant']" :style="grid.frozenStyle(i)" v-tooltip="columnTip(c)" @click="grid.toggleSort(c, $event)" @contextmenu.prevent.stop="grid.openHeaderMenu($event, c, i)">
                <span class="inline-flex items-center gap-0.5 truncate"
                  ><Icon v-if="grid.hooks.editable(c)" name="keep" :size="14" />{{ grid.source.columnName(c) }}<Icon v-if="grid.sortOf(c)" :name="grid.sortOf(c) === 'desc' ? 'arrow_downward' : 'arrow_upward'" :size="14" class="text-primary" /><span v-if="grid.sortRank(c)" class="text-xs text-primary">{{ grid.sortRank(c) }}</span></span
                >
                <span class="absolute right-0 top-0 h-full w-1.5 cursor-col-resize" @mousedown.stop.prevent="grid.startResize($event, c)" @click.stop></span>
              </th>
            </tr>
            <tr>
              <th class="sticky left-0 z-30 bg-surface-container border-b border-r border-outline-variant/40"></th>
              <th v-for="(c, i) in grid.shown.value" :key="c" class="relative p-0.5 border-b border-r border-outline-variant/40" :class="grid.frozenClass(i)" :style="grid.frozenStyle(i)">
                <!-- 격자 단축키가 받지 않게 키는 여기서 멈춘다 -->
                <SearchInput
                  :model-value="grid.filters[grid.table.value][c] ?? ''"
                  size="xs"
                  :clear-label="G.tools.clearFilter"
                  type="text"
                  :placeholder="G.filterPlaceholder"
                  :aria-label="`${grid.source.columnName(c)} ${G.filterPlaceholder}`"
                  :input-class="['w-full h-6 px-1.5 rounded-xs bg-surface-container-highest border border-transparent text-xs font-normal outline-none placeholder:text-on-surface-variant/60 transition-[border-color] effects-fast focus:border-primary', grid.problems[c] && 'border-error! focus:border-error!']"
                  v-tooltip="grid.problems[c] ?? ''"
                  @update:model-value="grid.setFilter(c, $event)"
                  @contextmenu.prevent.stop="grid.openFilterMenu($event, c)"
                  @keydown.stop
                />
              </th>
            </tr>
          </thead>
          <tbody>
            <!-- 필터와 상관없이 맨 위에 있는 행(새 행) -->
            <slot name="top-rows"></slot>
            <tr v-if="grid.topPad.value">
              <td :colspan="grid.shown.value.length + 1" :style="{ height: `${grid.topPad.value}px` }"></td>
            </tr>
            <tr v-for="r in grid.visibleIndexes.value" :key="r" class="h-7" :class="grid.hooks.isDeleted(r) && 'line-through'">
              <th class="sticky left-0 z-10 px-1 text-right font-normal border-b border-r border-outline-variant/30 cursor-pointer" :class="rowHeadClass(r)" @mousedown.prevent="grid.pickRow(r, $event)" @mouseenter="grid.dragRow(r, $event)">{{ r + 1 }}</th>
              <template v-if="grid.rowAt(r) !== undefined">
                <td
                  v-for="(c, i) in grid.shown.value"
                  :key="c"
                  class="px-2 h-7 truncate whitespace-nowrap border-b border-r border-outline-variant/30"
                  :class="[cellClass(r, c), grid.frozenClass(i, true, cellClass(r, c)), grid.hooks.editable(c) ? 'cursor-text' : 'cursor-default']"
                  :style="grid.frozenStyle(i)"
                  v-tooltip="tipOf(r, c)"
                  @mousedown="grid.pickCell(r, i, $event)"
                  @mouseenter="grid.dragTo(r, i, $event)"
                  @dblclick="grid.hooks.startEdit(r, c)"
                  @contextmenu.prevent.stop="emit('cell-menu', $event, r, i)"
                >
                  <slot name="cell" :r="r" :c="c" :row="grid.rowAt(r) as R"></slot>
                </td>
              </template>
              <!-- 아직 받지 않은 줄: 칸마다 뼈대 -->
              <template v-else>
                <td v-for="(c, i) in grid.shown.value" :key="c" class="px-2 h-7 border-b border-r border-outline-variant/30" :class="grid.frozenClass(i, true)" :style="grid.frozenStyle(i)">
                  <span class="bone h-2.5 rounded-full" :style="{ width: `${BONE_WIDTHS[(r + i) % BONE_WIDTHS.length]}%`, '--i': i * 0.3 }"></span>
                </td>
              </template>
            </tr>
            <tr v-if="grid.bottomPad.value">
              <td :colspan="grid.shown.value.length + 1" :style="{ height: `${grid.bottomPad.value}px` }"></td>
            </tr>
          </tbody>
        </table>
        <p v-if="!grid.loading.value && grid.matched.value === 0 && !(grid.hooks.headRows?.() ?? 0)" class="py-10 text-center text-sm text-on-surface-variant">{{ G.values.noRows }}</p>
      </div>

      <!-- 격자와 편집 창 사이 경계. 넓은 화면은 편집 창 폭, 좁은 화면은 격자 높이를 바꾼다 -->
      <div role="separator" tabindex="0" :aria-orientation="grid.wide.value ? 'vertical' : 'horizontal'" :aria-label="G.editPane.resize" class="group shrink-0 flex items-center justify-center h-2 cursor-row-resize touch-none outline-none lg:h-auto lg:w-2 lg:cursor-col-resize" @pointerdown="grid.startSplit" @dblclick="grid.resetSplit" @keydown="grid.splitKey">
        <span class="w-8 h-1 rounded-full bg-outline-variant transition-colors group-hover:bg-primary group-focus-visible:bg-primary lg:w-1 lg:h-8"></span>
      </div>

      <!-- 셀 편집 창(DB4S의 Edit Database Cell) -->
      <aside class="shrink-0 flex flex-col gap-2 rounded-(--r-inner) border border-outline-variant/40 p-3" :style="grid.wide.value ? { width: `${grid.paneW.value}px` } : undefined">
        <slot name="pane"></slot>
      </aside>
    </div>

    <!-- 아래 줄 -->
    <div class="flex flex-wrap items-center gap-1 text-xs text-on-surface-variant nums">
      <button v-for="b in grid.PAGER.value" :key="b.label" type="button" :class="[ICON_BTN, 'size-7']" :aria-label="b.label" v-tooltip="b.label" @click="b.go()"><Icon :name="b.icon" :size="16" /></button>
      <span class="px-1">{{ grid.rangeText.value }}</span>
      <span v-if="grid.total.value !== grid.matched.value" class="text-on-surface-variant/70">({{ grid.total.value }})</span>
      <span class="ml-3 text-on-surface" role="status">{{ grid.hint.value }}</span>
      <span class="ml-auto">{{ G.pager.goTo }}</span>
      <input :value="grid.goTo.value" type="number" min="1" :aria-label="G.pager.goTo" class="w-16 h-7 px-1.5 rounded-xs bg-surface-container-highest text-xs outline-none" @input="grid.setGoTo(Number(($event.target as HTMLInputElement).value))" @keydown.enter="grid.jumpTo(grid.goTo.value - 1)" />
    </div>

    <slot name="below"></slot>

    <!-- 오른쪽 클릭 메뉴 -->
    <Transition name="menu">
      <div v-if="grid.menu.value" class="fixed z-150 min-w-56 py-1 rounded-(--r-inner) pane-menu text-sm text-on-surface origin-top-left" :style="{ left: `${grid.menu.value.x}px`, top: `${grid.menu.value.y}px` }" @click.stop @mousedown.prevent>
        <template v-for="(item, k) in grid.menu.value.items" :key="k">
          <div v-if="item === '-'" class="my-1 h-px bg-outline-variant/50"></div>
          <p v-else-if="!item.run" class="max-w-72 px-3 py-1.5 text-xs text-on-surface-variant">{{ item.label }}</p>
          <button v-else type="button" class="tap state-layer w-full flex items-center justify-between gap-6 px-3 h-8 text-left disabled:opacity-38" :class="item.danger && 'text-error'" :disabled="item.off" @click="grid.runMenu(item)">
            <span>{{ item.label }}</span><span class="text-xs text-on-surface-variant">{{ item.hint ?? "" }}</span>
          </button>
        </template>
      </div>
    </Transition>
  </section>
</template>

<script setup lang="ts" generic="Tb extends string, R">
import { computed } from "vue";
import Icon from "../components/BaseIcon.vue";
import RefreshButton from "../components/RefreshButton.vue";
import SingleSelect from "../components/SingleSelect.vue";
import SearchInput from "../components/SearchInput.vue";
import { FIELD } from "../utils/field.ts";
import { ICON_BTN } from "../utils/icon-button.ts";
import type { useDbGrid } from "./use-db-grid.ts";
import { text } from "../text/index.ts";
const G = text.dbGrid;

const props = defineProps<{
  grid: ReturnType<typeof useDbGrid<Tb, R>>;
  /** 테이블 고르기의 이름 */
  tableNames: Readonly<Record<Tb, string>>;
  /** 지금 DB(캐시 DB, 청취 기록) */
  database: string;
  /** 열 헤더 툴팁(이름만으로 뜻이 덜 읽히는 열) */
  columnTips?: Readonly<Record<string, string>>;
  cellClass: (r: number, c: string) => string;
  rowHeadClass: (r: number) => string;
  tipOf: (r: number, c: string) => string;
}>();
const emit = defineEmits<{ "update:database": [value: string]; "cell-menu": [event: MouseEvent, r: number, i: number] }>();

const tableOptions = computed(() => props.grid.source.tables.map((one) => ({ value: one, label: props.tableNames[one] })));
const databaseOptions = computed(() => (Object.entries(G.databases) as Array<[string, string]>).map(([value, label]) => ({ value, label })));
const columnTip = (c: string) => props.columnTips?.[c] ?? "";
// 받지 않은 줄의 뼈대 길이(칸 폭의 %). 줄마다 다르게 보이게 돌려 쓴다
const BONE_WIDTHS = [70, 45, 60, 35, 80];
</script>
