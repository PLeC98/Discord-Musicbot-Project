<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!--
  자동재생 장르 편집기 (운영자 패널).

  설정은 settings.db의 "genres" 문서다. 저장 번호로 두 탭이 서로 덮지 않게 한다.
-->
<template>
  <!-- 목록(첫 항목 "전역 설정", 그 아래 장르들)과 선택한 것의 편집. 좁으면 1열로 하나씩 보이고 방문 기록이 쌓여 뒤로 가기를 누르면 목록으로 돌아온다.
       선택한 것은 주소(?genre=이름, 이름이 비었거나 겹치면 @순번, 전역 설정은 @defaults)에 둬 새로고침, 저장 뒤에도 다시 찾는다 -->
  <div class="flex flex-col gap-(--gap-in)">
    <div ref="paneEl" :class="paneClass">
      <!-- 장르 목록. 2열이면 내려도 제자리에 붙어 있고, 길면 그 안에서 스크롤된다 -->
      <BaseCard v-if="showList" icon="library_music" :title="T.title" :class="listCardClass">
        <template #actions><BaseSwitch v-model="draft.enabled" :label="T.enable" :class="!ready && 'invisible'" /></template>
        <p class="mb-3 text-sm text-on-surface-variant">{{ T.desc }}</p>
        <!-- 어느 항목의 것도 아닌 문제(저장할 때 서버가 가리킨 것 등), 읽기 실패 -->
        <NoticeBox v-if="listProblems.length" variant="note" tone="error" icon="error" class="mt-0! mb-3">{{ listProblems.join("\n") }}</NoticeBox>
        <NoticeBox v-if="loadError" variant="note" tone="error" icon="cancel" class="mt-0! mb-3">{{ loadError }}</NoticeBox>
        <div class="shrink-0 -mx-2 px-2">
          <!-- 첫 항목: 전역 설정. 누르면 상세 영역에 전역 값(핸들 공간은 비워 장르 항목과 아이콘 줄을 맞춘다) -->
          <div role="button" tabindex="0" :class="[LIST_ROW, globalOn && SELECT_ROW_ON]" :aria-current="globalOn ? 'true' : undefined" @click="openGlobal" @keydown.enter="openGlobal">
            <span class="size-5 shrink-0" />
            <Icon name="tune" :size="24" class="shrink-0" :class="!globalOn && 'text-on-surface-variant'" />
            <span class="min-w-0 flex-1 truncate">{{ T.global }}</span>
            <Icon v-if="globalProblems.length" name="error" :size="20" fill class="shrink-0" :class="!globalOn && 'text-error'" v-tooltip="globalProblems.join('\n')" />
            <Icon name="chevron_right" :size="20" class="shrink-0 -mr-1" :class="!globalOn && 'text-on-surface-variant'" />
          </div>
          <div class="h-px my-1 mx-3 bg-outline-variant/40" />
          <!-- 장르 줄: 왼쪽에 개수, 오른쪽에 추가와 메뉴. 2열에서 목록을 스크롤해도 제자리에 남는다 -->
          <div class="flex items-center gap-1 h-10 pl-3 pr-1">
            <span class="min-w-0 flex-1 truncate text-xs font-medium text-on-surface-variant"
              >{{ T.genres }}<span v-if="ready" class="nums ml-1">{{ rows.length }}/{{ SELECT_MAX }}</span></span
            >
            <button type="button" :class="[ICON_BTN, 'size-8']" :disabled="!ready || rows.length >= SELECT_MAX" :aria-label="T.addGenre" v-tooltip="rows.length >= SELECT_MAX ? T.atMost(SELECT_MAX) : text.common.add" @click="addRow"><Icon name="add" :size="20" /></button>
            <!-- 기본값, 장르 파일은 편집기에 불러오기만 한다(저장 바에서 저장하거나 되돌린다) -->
            <!-- 읽기 전에는 막는다(다 읽으면 편집기를 새로 채워 그 전에 고친 것이 사라진다) -->
            <MoreMenu
              :disabled="!ready"
              :label="text.editor.more"
              :button-class="[ICON_BTN, 'size-8']"
              :items="[
                { label: text.editor.importFile, icon: 'upload', select: () => fileEl?.click() },
                { label: text.editor.exportAll, icon: 'download', disabled: !exportable, select: exportAll },
                { label: text.editor.reset, icon: 'restart_alt', select: loadDefault },
              ]"
            />
            <input ref="fileEl" type="file" accept=".json,application/json" multiple class="hidden" @change="importPicked" />
          </div>
        </div>
        <div ref="listEl" class="min-h-0 overflow-y-auto -mx-2 px-2" :style="listFade">
          <!-- 처음 읽는 동안은 장르 없음 대신 뼈대 -->
          <div v-if="skeletonShown" role="progressbar" :aria-label="text.common.loading">
            <div v-for="i in 4" :key="i" class="flex items-center gap-3 h-12 pl-1 pr-3"><span class="bone size-6 shrink-0 rounded-full" :style="{ '--i': i - 1 }"></span><span class="bone h-3.5 w-1/2 rounded-full" :style="{ '--i': i - 0.5 }"></span></div>
          </div>
          <div v-for="(row, i) in ready ? rows : []" :key="row.key" role="button" tabindex="0" :class="[LIST_ROW, isOn(i) && SELECT_ROW_ON]" :aria-current="isOn(i) ? 'true' : undefined" data-reorder @click="select(i)" @keydown.enter="select(i)">
            <span class="shrink-0 flex touch-none cursor-grab active:cursor-grabbing" :class="isOn(i) ? '' : 'text-outline'" v-tooltip="T.dragToReorder" @pointerdown="startDrag($event, i)" @click.stop><Icon name="drag_indicator" :size="20" /></span>
            <EmojiGlyph v-if="row.emoji" :char="row.emoji" :size="24" class="shrink-0" />
            <Icon v-else name="music_note" :size="24" class="shrink-0" :class="!isOn(i) && 'text-on-surface-variant'" />
            <span class="min-w-0 flex-1 truncate" :class="!shownName(row) && !isOn(i) && 'text-on-surface-variant'">{{ shownName(row) || T.noName }}</span>
            <Icon v-if="rowProblem(row)" name="error" :size="20" fill class="shrink-0" :class="!isOn(i) && 'text-error'" v-tooltip="rowProblem(row)" />
            <Icon v-else-if="rowWarning(row)" name="warning" :size="20" fill class="shrink-0" :class="!isOn(i) && 'text-(--warn-ink)'" v-tooltip="rowWarning(row)" />
            <span class="shrink-0 text-xs nums" :class="!isOn(i) && 'text-on-surface-variant'">{{ T.sourceCount(row.sources.length) }}</span>
            <Icon name="chevron_right" :size="20" class="shrink-0 -mr-1" :class="!isOn(i) && 'text-on-surface-variant'" />
          </div>
          <p v-if="ready && !rows.length" class="px-3 py-3 text-sm text-on-surface-variant">{{ T.empty }}</p>
        </div>
      </BaseCard>

      <!-- 전역 설정 편집 -->
      <!-- 상세는 선택이 바뀌면 사라진 뒤 나타난다 -->
      <Transition name="fade" mode="out-in">
        <BaseCard v-if="!ready && showGlobal && !loadError" key="wait">
          <Transition name="fade"><SkeletonBlock v-if="skeletonShown" shape="fields" :count="4" :columns="1" /></Transition>
        </BaseCard>
        <BaseCard v-else-if="ready && showGlobal" key="global">
          <div class="flex flex-col gap-4">
            <div class="flex items-center gap-3 min-h-10">
              <span class="size-10 shrink-0 rounded-(--r-inner) bg-surface-container-highest flex items-center justify-center text-on-surface-variant"><Icon name="tune" :size="24" /></span>
              <h3 class="flex-1 min-w-0 truncate text-base font-semibold text-on-surface">{{ T.global }}</h3>
            </div>
            <NoticeBox v-if="globalProblems.length" variant="note" tone="error" icon="error" class="mt-0!">{{ globalProblems.join("\n") }}</NoticeBox>
            <GenreGlobalForm v-model="draft.defaults" />
          </div>
        </BaseCard>

        <!-- 선택한 장르 편집 -->
        <BaseCard v-else-if="selected" :key="selected.key">
          <div class="flex flex-col gap-4">
            <div class="flex items-center gap-3">
              <EmojiInput v-model="selected.emoji" />
              <input :value="selected.label" :placeholder="selected.name.trim() || T.labelPlaceholder" :aria-label="T.label" :class="[FIELD, 'min-w-0 flex-1']" @input="selected.label = valueOf($event)" />
              <button type="button" :class="[ICON_BTN, 'size-8', 'hover:text-error']" :aria-label="T.removeGenre" v-tooltip="text.common.remove" @click="removeRow(selectedIndex)"><Icon name="delete" :size="20" /></button>
            </div>
            <!-- 식별자: 주소, 디스코드 버튼, AI의 {{genre}}. 라벨(위 입력란)은 보여 줄 이름이라 바꿔도 깨지지 않는다 -->
            <label class="block">
              <span :class="FIELD_LABEL" class="flex items-center gap-1">{{ T.id }}<Icon name="info" :size="14" class="cursor-help" v-tooltip="T.idTip" /></span>
              <input :value="selected.name" :placeholder="T.idPlaceholder" spellcheck="false" :class="[FIELD, 'w-full font-mono placeholder:font-sans']" @input="selected.name = valueOf($event)" />
            </label>
            <NoticeBox v-if="rowProblems(selected).length" variant="note" tone="error" icon="error" class="mt-0!">{{ rowProblems(selected).join("\n") }}</NoticeBox>

            <section class="flex flex-col gap-2">
              <div>
                <h3 class="text-sm font-semibold text-on-surface">{{ T.sources }}</h3>
                <p class="mt-1 text-xs text-on-surface-variant">{{ T.sourcesDesc }}</p>
              </div>
              <SourceEditor :key="selected.key" v-model="selected.sources" :types="sourceTypes" :types-state="sourceTypesState" :types-error="sourceTypesError" :suggest="suggestFor" :genre-index="selectedIndex" />
            </section>

            <!-- 전역 설정 오버라이드: 채운 입력란만 이 장르에서 전역 값을 대신한다(비우면 전역 값). 제외 키워드는 키워드 출처마다 둔다 -->
            <section class="flex flex-col gap-2 pt-3 border-t border-outline-variant/40">
              <h3 class="text-sm font-semibold text-on-surface">{{ T.overrides }}</h3>
              <div class="grid grid-cols-1 @md/card:grid-cols-2 gap-3">
                <label class="block">
                  <span :class="FIELD_LABEL">{{ T.minDuration }}</span>
                  <NumberInput v-model="selected.minDurationSec" :placeholder="T.currentGlobal(draft.defaults.minDurationSec ?? GENRE_DEFAULTS.minDurationSec)" :class="[FIELD, 'w-full']" />
                </label>
                <label class="block">
                  <span :class="FIELD_LABEL">{{ T.maxDuration }}</span>
                  <NumberInput v-model="selected.maxDurationSec" :placeholder="draft.defaults.maxDurationSec ? T.currentGlobal(draft.defaults.maxDurationSec) : T.noGlobalLimit" :class="[FIELD, 'w-full']" />
                </label>
              </div>
            </section>

            <!-- 이 장르를 파일 하나로(저장하지 않은 편집도 담긴다). 불러오기는 목록의 ⋯ 메뉴 -->
            <div class="flex pt-3 border-t border-outline-variant/40">
              <BaseButton variant="secondary" size="sm" @click="exportRow(selected)"><Icon name="download" :size="16" />{{ T.exportGenre }}</BaseButton>
            </div>
          </div>
        </BaseCard>
      </Transition>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ICON_BTN } from "../utils/icon-button.ts";
import { valueOf } from "../utils/dom.ts";
import { ref, computed, onMounted, watch } from "vue";
import GenreGlobalForm from "./GenreGlobalForm.vue";
import { useListDetail, LIST_ROW } from "../composables/list-detail.ts";
import axios from "axios";
import BaseCard from "./BaseCard.vue";
import BaseButton from "./BaseButton.vue";
import Icon from "./BaseIcon.vue";
import SourceEditor from "./SourceEditor.vue";
import NumberInput from "./NumberInput.vue";
import EmojiInput from "./EmojiInput.vue";
import NoticeBox from "./NoticeBox.vue";
import SkeletonBlock from "./SkeletonBlock.vue";
import { useDelayedBusy } from "../composables/delayed-busy.ts";
import BaseSwitch from "./BaseSwitch.vue";
import MoreMenu from "./MoreMenu.vue";
import EmojiGlyph from "./EmojiGlyph.vue";
import { FIELD, FIELD_LABEL } from "../utils/field.ts";
import { SELECT_ROW_ON } from "../utils/select-row.ts";
import { useScrollFade } from "../composables/scroll-fade.ts";
import { reorderGenres } from "../composables/config-folds.ts";
import { configFileIo, useConfigFile } from "../composables/config-file.ts";
import { useSaveTarget } from "../composables/save-targets.ts";
import { useDragReorder } from "../composables/drag-reorder.ts";
import { problemText } from "../utils/problem.ts";
import { toRows, toMap, newRow, shownName, type GenreData, type GenreRow } from "../utils/genre-rows.ts";
import { downloadText } from "../utils/download.ts";
import { autoplayOn } from "../composables/autoplay-switch.ts";
import { genreFile, parseGenreFile, genresFile, parseGenresFile, importedRows } from "../utils/genre-file.ts";
import { notify, notifyDone } from "../composables/toasts.ts";
import { genreProblems, GENRE_DEFAULTS } from "../../../src/config/schema/genres.ts";
import { ruleLine } from "../utils/rule-line.ts";
import { SELECT_MAX } from "../../../src/rules/limits.ts";
import { TYPES, type SourceTypeView } from "../../../src/config/schema/genre-sources.ts";
import type { SourceTypes, Suggestions } from "../../../src/dashboard/contract/admin.ts";
import { text, textLanguage } from "../text/index.ts";
const T = text.genres;

/** 전역 값(장르 설정의 defaults) */
type Defaults = { prefetchCount: number | null; minDurationSec: number | null; maxDurationSec: number | null; blockedKeywords: string[] } & Record<string, unknown>;

const draft = ref<{ enabled: boolean; defaults: Defaults; genres: Record<string, GenreData> }>({ enabled: true, defaults: { ...GENRE_DEFAULTS, blockedKeywords: [] }, genres: {} });
const rows = ref<GenreRow[]>([]);
const sourceTypes = ref<SourceTypeView[]>([]);
const sourceTypesState = ref<"loading" | "ready" | "failed">("loading"); // 목록이 오기 전에는 "모르는 종류"로 판정하지 않는다
const sourceTypesError = ref("");

const payload = computed(() => ({ enabled: draft.value.enabled, defaults: draft.value.defaults, genres: toMap(rows.value) }));

function apply(data: Record<string, unknown>) {
  // 파일에 필드가 없을 때의 값은 봇이 그때 쓰는 값(GENRE_DEFAULTS)이다. 다른 값을 채워 두면 손대지 않고 저장해도 동작이 바뀐다
  const defaults: Defaults = { ...GENRE_DEFAULTS, blockedKeywords: [], ...((data.defaults as Partial<Defaults> | undefined) || {}) };
  // 제외 키워드는 제목을 소문자로 바꿔 비교하므로, 입력되는 값도 소문자로 둔다. 대문자로 입력해 두면 아무것도 필터링하지 못한다
  defaults.blockedKeywords = [...new Set((defaults.blockedKeywords || []).map((k) => String(k).trim().toLowerCase()))];
  const genres = (data.genres as Record<string, GenreData> | undefined) || {};
  draft.value = { enabled: data.enabled !== false, defaults, genres };
  rows.value = toRows(genres, rows.value);
}

const savedNote = () => (draft.value.enabled && rows.value.length ? T.savedNote : T.savedOffNote);
// 초기화는 켜고 끄는 스위치를 바꾸지 않는다
const io = configFileIo("genres");
const { loaded, dirty, saving, loadError, serverProblems, fetch, save, revert, loadDefault } = useConfigFile({ tab: "autoplay", savedNote, payload: () => payload.value, apply, ...io, readDefault: async () => ({ ...(await io.readDefault()), enabled: draft.value.enabled }) });
// 저장된 스위치(읽기, 저장, 되돌리기 뒤). 끄면 AI 보조 탭이 사라진다
watch([loaded, dirty], () => {
  if (loaded.value && !dirty.value) autoplayOn.value = draft.value.enabled;
});

// 저장할 때 서버가 보는 검사 그대로(schema/genres). 저장 버튼을 누르기 전에 알려 준다
const { shown: skeletonShown, done: skeletonDone } = useDelayedBusy(() => !loaded.value && !loadError.value);
// 다 읽었고 뼈대도 내려갔다(읽기 전의 빈 초안을 장르 없음, 기본값으로 보이지 않는다)
const ready = computed(() => loaded.value && skeletonDone.value);
const problems = computed(() => (loaded.value ? [...genreProblems(payload.value).map(ruleLine), ...serverProblems.value] : []));
useSaveTarget({ tab: "autoplay", dirty, saving, blocked: computed(() => problems.value.length > 0), save: () => save(), revert });

// ── 순서 바꾸기. 접어 둔 기억도 그 장르를 따라간다 ─────────────────────────
const { startDrag } = useDragReorder(rows, reorderGenres);

// 자동완성 후보. 브라우저가 외부 서비스에 바로 요청하지 않고 서버를 거친다(GET /api/admin/source-suggest)
const suggestFor = async (type: string, field: string, term: string) => (await axios.get<Suggestions>("/api/admin/source-suggest", { params: { type, field, q: term } })).data.items || [];

// 목록, 상세. 주소는 ?genre=
const paneEl = ref<HTMLElement | null>(null);
const { listCardClass, paneClass, selectedIndex, selected, showGlobal, showList, isOn, globalOn, select, openGlobal, afterRemove } = useListDetail({ param: "genre", rows, paneEl });
const listEl = ref<HTMLElement | null>(null);
// 더 있는 쪽 끝 반 줄(24px)을 페이드 처리한다
const listFade = useScrollFade(listEl, () => true, 24);

// 항목마다의 문제: 이름이 비었거나 겹침 + 서버 검사(schema/genres)를 그 장르 하나에만 돌린 것. 목록 항목의 아이콘(툴팁)과 편집 영역 맨 위에 보인다.
// 이름이 비었으면 검사에는 "이름 없는 장르"로 넘긴다(빈 이름으로 돌리면 ": 소스…" 같은 문장이 나오고, 빈 이름은 위에서 이미 알린다)
function rowProblems(row: GenreRow) {
  const name = row.name.trim();
  const out: string[] = [];
  if (!name) out.push(T.problems.noName);
  else if (rows.value.filter((r) => r.name.trim() === name).length > 1) out.push(T.problems.duplicate);
  out.push(...genreProblems({ defaults: {}, genres: toMap([{ ...row, name: name || T.problems.unnamed }]) }).map(ruleLine));
  return out;
}
const rowProblem = (row: GenreRow) => rowProblems(row).join("\n");
// 전역 설정의 문제: 멀쩡한 장르 하나를 붙여 전역 값만 본다
const SOUND_GENRE = { sources: [{ type: "keyword", keywords: ["-"] }] };
const globalProblems = computed(() => (loaded.value ? genreProblems({ defaults: draft.value.defaults, genres: { "-": SOUND_GENRE } }).map(ruleLine) : []));
// 특정 항목에 속하지 않는 문제: 저장할 때 서버가 알려 준 것
const listProblems = computed(() => serverProblems.value);

// 목록에 표시할 경고: 쓰이지 않는 출처(.env에 키가 없음), 모르는 종류. 출처 편집기의 안내와 같은 말
function rowWarning(row: GenreRow) {
  if (sourceTypesState.value !== "ready") return "";
  const lines = row.sources.flatMap((one) => {
    const spec = sourceTypes.value.find((t) => t.type === one.type);
    if (!spec) return [T.problems.unknownType(String(one.type ?? "?"))];
    if (!spec.usable) return [T.problems.unusable(spec.label)];
    return [];
  });
  return [...new Set(lines)].join("\n");
}

function removeRow(i: number) {
  const wasSelected = i === selectedIndex.value;
  reorderGenres(rows.value.map((_, at) => at).filter((at) => at !== i));
  rows.value.splice(i, 1);
  afterRemove(i, wasSelected);
}

function addRow() {
  rows.value.push(newRow());
  select(rows.value.length - 1);
}

// 내보내기(장르 하나, 전체), 불러오기. 브라우저 안에서만 하고 검사는 저장할 때 서버가 평소처럼 한다
const fileEl = ref<HTMLInputElement | null>(null);

function exportRow(row: GenreRow) {
  const { name, body } = genreFile(row);
  downloadText(name, body);
}

// 파일은 식별자가 키라 비었거나 겹치면 장르가 빠진다. 고칠 때까지 막는다
const exportable = computed(() => {
  const names = rows.value.map((r) => r.name.trim());
  return names.every(Boolean) && new Set(names).size === names.length;
});
function exportAll() {
  const { name, body } = genresFile(rows.value, draft.value.defaults);
  downloadText(name, body);
}

async function importPicked(event: Event) {
  const input = event.target as HTMLInputElement;
  const files = [...(input.files ?? [])];
  input.value = ""; // 같은 파일을 다시 선택해도 change가 오게 한다
  const parsed = await Promise.all(
    files.map(async (file) => {
      const body = await file.text();
      return { name: file.name, all: parseGenresFile(body), one: parseGenreFile(body) };
    }),
  );
  const bad = parsed.filter(({ all, one }) => !all && !one).map(({ name }) => name);
  // 전체 파일은 지금 설정을 대체하고, 장르 하나짜리는 그 뒤에 추가한다
  const [whole, ...moreWholes] = parsed.filter(({ all }) => all);
  if (whole?.all) apply({ enabled: draft.value.enabled, defaults: whole.all.defaults, genres: {} });
  const good = [...(whole?.all?.genres ?? []), ...parsed.flatMap(({ one }) => (one ? [one] : []))];
  const room = Math.max(0, SELECT_MAX - rows.value.length);
  // 지원하는 출처는 이 화면과 함께 빌드된 봇의 표(schema/genre-sources)로 본다. 서버의 목록을 기다리지 않아도 된다
  const {
    rows: added,
    renamed,
    dropped,
  } = importedRows(
    good.slice(0, room),
    rows.value.map((r) => r.name.trim()),
    new Set(TYPES),
  );
  rows.value.push(...added);
  if (whole) notifyDone(T.importedAll, text.editor.defaultLoadedNote);
  else if (added.length) {
    select(rows.value.length - 1);
    notifyDone(T.imported(added.length), T.importedNote(renamed));
  }
  if (moreWholes.length) notify({ title: T.importOneAll, body: moreWholes.map(({ name }) => name).join("\n") });
  if (dropped.length) notify({ title: T.importDropped, body: dropped.map(({ name, types }) => T.droppedLine(name || T.noName, types)).join("\n"), severity: "warning" });
  if (good.length > room) notify({ title: T.importOver(good.length - room, SELECT_MAX) });
  if (bad.length) notify({ title: T.importBad, body: bad.join("\n") });
}

// 어떤 출처를 쓸 수 있고 무슨 필드를 받는지는 서버가 안다(.env의 키 유무까지).
// 못 읽어도 편집은 막지 않는다. 그때는 이미 입력돼 있는 것만 보이고 새로 선택하지는 못한다.
async function fetchSourceTypes() {
  try {
    sourceTypes.value = (await axios.get<SourceTypes>("/api/admin/source-types")).data.types || [];
    sourceTypesState.value = "ready";
  } catch (error) {
    sourceTypes.value = [];
    sourceTypesState.value = "failed";
    sourceTypesError.value = problemText(error, "");
  }
}

// 이름, 설명, 선택지 이름은 서버가 그 언어로 채운다. 표시 언어를 바꾸면 다시 받는다
watch(textLanguage, () => void fetchSourceTypes());

onMounted(() => {
  void fetchSourceTypes();
  void fetch();
});
</script>
