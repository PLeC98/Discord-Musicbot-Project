// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 곡 정보 판정을 재생과 떼어 봇 스레드의 빈틈에서 조금씩 돌린다.
// 판정에는 이미 확인된 곡의 인덱스와 저장된 외부 조회 결과를 붙이고, 결과가 없는 조회는 조회 대기열에 넣는다

import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "player", sub: "listening" });
import { repeatingFailure } from "../infra/repeating-failure.ts";
import * as listening from "../store/listening.ts";
import { inputsOf, knownRows, linksPage, putTrackInfo, staleKeys } from "../store/track-info.ts";
import type { NameLink } from "../rules/name-groups.ts";
import { lookupReader, missingAcoustid, waitingAcoustid } from "../store/track-lookups.ts";
import { EMPTY_CONTEXT, chapterTexts, judgeTrack, type TrackInfo, type TrackInput } from "../rules/track-info.ts";
import { albumSegmentKeyOf, segmentKeyOf } from "../rules/listening-keys.ts";
import { heardOf, planLookups, recordedReader } from "../rules/track-lookup-plan.ts";
import { acoustidOn, onAcoustidChanged, wantLookups } from "./track-lookup.ts";
import type { KnownRow } from "../store/track-info.ts";
import { KnownIndex } from "./track-known.ts";
import { messageOf } from "../rules/error-kind.ts";
import { L } from "../infra/log/text.ts";

/** 한 틱에 판정하는 항목 수 */
const BATCH = 20;
/** 한 틱에 판정에 쓰는 시간(ms). 음성 프레임 간격(20ms)보다 짧다 */
const TICK_BUDGET_MS = 6;
/** 인덱스를 다시 만들 때 한 번에 읽는 곡 정보 수와 이름 짝 수 */
const INDEX_PAGE = 2_000;
const LINK_PAGE = 2_000;
/** 인덱스를 나눠 만들 때 한 배치의 작업 수 */
const INDEX_SLICE = 250;
/** 기동 뒤의 훑기가 한 틱에 보는 항목 수 */
const SCAN = 200;
/** 실패한 뒤 다시 시도하기까지(ms) */
const RETRY_MS = 5_000;

const failure = repeatingFailure({ error: (line) => log.warn(line), info: (line) => log.info(line) }, L.player.trackInfoLabel());

const pending = new Set<string>();
// 새로 재생됐거나 사람이 고친 항목. 그 외부 조회를 먼저 한다(조회 결과로 다시 판정할 때도)
const fresh = new Set<string>();
// 판정이 필요한 항목 훑기의 다음 위치(키 순서). null이면 끝났다
let scan: string | null = null;
// AcoustID 키를 아직 쓰지 않은 항목 훑기의 다음 위치. null이면 훑지 않는다
let acoustidScan: string | null = null;
// 잡아 둔 다음 틱. 봇 종료를 막지 않는다
let timer: { cancel(): void } | null = null;
// 이미 확인된 곡의 인덱스. 처음 만들기 전에는 빈 정보로 판정한다. dirty: 인덱스에 쓰이는 값이 바뀐 판정이 저장됐다
let index: KnownIndex | null = null;
let dirty = true;
// 나눠 다시 만드는 중인 인덱스. changed: 그사이 인덱스에 쓰이는 값이 바뀐 판정이 저장됐다
type Building = { phase: "rows" | "links" | "index" | "stale"; rows: KnownRow[]; after: string; links: NameLink[]; linkAfter: number; job: Generator<void, KnownIndex> | null; built: KnownIndex | null; stale: Generator<void, string[]> | null; changed: boolean };
let building: Building | null = null;
// 항목마다 인덱스에서 마지막으로 본 상태(같은 상태면 다시 판정하지 않는다)
const seen = new Map<string, string>();
// 항목마다 지난 판정의 인덱스에 쓰이는 값(같으면 인덱스를 낡았다고 보지 않는다)
const indexed = new Map<string, string>();

const indexedOf = (r: TrackInfo) => JSON.stringify([r.kind, r.songKey, r.evidence, r.evidenceSource, r.links.map((l) => [l.kind, l.a, l.b, l.aName, l.bName])]);

// 다 끝났으면 true
function buildMove(b: Building): boolean {
  if (b.phase === "rows") {
    const page = knownRows(b.after, INDEX_PAGE);
    b.rows.push(...page);
    b.after = page.at(-1)?.target ?? b.after;
    if (page.length < INDEX_PAGE) b.phase = "links";
  } else if (b.phase === "links") {
    const page = linksPage(b.linkAfter, LINK_PAGE);
    b.links.push(...page.links);
    if (page.next !== null) b.linkAfter = page.next;
    else {
      b.phase = "index";
      b.job = KnownIndex.build(b.rows, b.links, INDEX_SLICE);
    }
  } else if (b.phase === "index" && b.job) {
    const step = b.job.next();
    if (step.done) {
      b.built = step.value;
      b.stale = step.value.staleJob(b.rows, seen, INDEX_SLICE);
      b.phase = "stale";
    }
  } else if (b.stale && b.built) {
    const step = b.stale.next();
    if (step.done) {
      index = b.built;
      for (const key of step.value) pending.add(key);
      return true;
    }
  }
  return false;
}

// 이 틱의 시간만큼 만든다. 다 만들면 인덱스를 교체하고 맞지 않게 된 항목을 판정 대기열에 넣는다
function buildStep() {
  building ??= { phase: "rows", rows: [], after: "", links: [], linkAfter: 0, job: null, built: null, stale: null, changed: false };
  const started = performance.now();
  do {
    if (buildMove(building)) {
      dirty = building.changed;
      building = null;
      return;
    }
  } while (performance.now() - started < TICK_BUDGET_MS);
}

// 기다리는 조회는 wants에 모은다
function withLookups(input: TrackInput, info: TrackInfo, { read, now, wants, acoustid }: { read: ReturnType<typeof lookupReader>; now: number; wants: { fresh: string[]; later: string[] }; acoustid: boolean }) {
  const plan = planLookups(input, info, read, now, { acoustid });
  (fresh.has(input.key) ? wants.fresh : wants.later).push(...plan.wants);
  return { ...info, genres: plan.genres, releaseYear: plan.releaseYear, links: [...info.links, ...plan.links], lookups: plan.keys, recordingBy: plan.byIsrc ? ("isrc" as const) : null };
}

function schedule(delayMs = 0) {
  if (timer) return;
  const run = () => {
    timer = null;
    step();
  };
  if (delayMs) {
    const t = setTimeout(run, delayMs).unref();
    timer = { cancel: () => clearTimeout(t) };
  } else {
    const t = setImmediate(run).unref();
    timer = { cancel: () => clearImmediate(t) };
  }
}

// 대기열이 비면 훑기에서 찾은 것을 넣는다
function next(): string[] {
  if (!pending.size && scan !== null) {
    const found = staleKeys(scan, SCAN);
    scan = found.next;
    for (const key of found.keys) pending.add(key);
  } else if (!pending.size && acoustidScan !== null) {
    const found = missingAcoustid(acoustidScan, SCAN);
    acoustidScan = found.next;
    for (const key of found.targets) pending.add(key);
  }
  const keys = [...pending].slice(0, BATCH);
  for (const key of keys) pending.delete(key);
  return keys;
}

// 한 틱의 시간을 넘으면 남은 것은 다음 틱에 판정한다
function judgeSome(keys: string[]) {
  const now = Date.now();
  const read = lookupReader();
  const context = { ...(index?.context() ?? EMPTY_CONTEXT), recorded: recordedReader(read, now) };
  const wants: { fresh: string[]; later: string[] } = { fresh: [], later: [] };
  const acoustid = acoustidOn();
  const started = performance.now();
  const inputs = inputsOf(keys);
  const rows: ReturnType<typeof withLookups>[] = [];
  for (const input of inputs) {
    if (rows.length && performance.now() - started > TICK_BUDGET_MS) break;
    rows.push(withLookups(input, judgeTrack({ ...input, heard: heardOf(read, input.key) }, context), { read, now, wants, acoustid }));
  }
  for (const input of inputs.slice(rows.length)) pending.add(input.key);
  putTrackInfo(rows, now);
  putChapters(inputs, rows, now);
  let changed = false;
  for (const row of rows) {
    fresh.delete(row.target);
    const mark = indexedOf(row);
    if (indexed.get(row.target) !== mark) changed = true;
    indexed.set(row.target, mark);
  }
  wantLookups(wants.fresh, true);
  wantLookups(wants.later, false);
  if (!changed) return;
  dirty = true;
  if (building) building.changed = true;
}

// 믹스로 판정한 영상의 챕터마다 곡 구간을 쓴다(쓰면 판정 대기열에 들어간다). 판정할 글은 규칙의 chapterTexts 가 정한다.
// 앨범 통째 영상의 챕터는 영상마다 따로인 열쇠, 그 밖의 믹스는 챕터 제목이 같으면 같은 열쇠다. 열쇠는 번호를 떼기 전 챕터 제목으로 만든다(통계가 그 제목으로 찾는다)
function putChapters(inputs: TrackInput[], rows: TrackInfo[], at: number) {
  const mixes = new Map(rows.filter((r) => r.kind === "mix").map((r) => [r.target, r]));
  const titles = inputs.flatMap((input) => {
    const mix = mixes.get(input.key);
    if (!mix) return [];
    return chapterTexts(mix, input.raw ?? {}).map(({ chapter, text, album }) => (album ? { target: albumSegmentKeyOf(input.key, chapter), text, source: "album" as const, itemKey: input.key, seenAt: at } : { target: segmentKeyOf(chapter), text, source: "chapter" as const, itemKey: input.key, seenAt: at }));
  });
  if (titles.length) listening.write({ titles });
}

function step() {
  let keys: string[] = [];
  try {
    keys = next();
    if (keys.length) judgeSome(keys);
    else if (dirty) {
      // 판정 대기열이 빌 때만 인덱스를 다시 만든다
      buildStep();
    }
    failure.ok();
  } catch (error) {
    for (const key of keys) pending.add(key);
    failure.fail(messageOf(error));
    schedule(RETRY_MS);
    return;
  }
  if (pending.size || scan !== null || acoustidScan !== null || dirty) schedule();
}

/** 기동. 떼는 함수를 돌려준다 */
function watchTrackInfo(): () => void {
  const off = listening.onItemsChanged((keys) => {
    for (const key of keys) {
      pending.add(key);
      fresh.add(key);
    }
    schedule();
  });
  const offAcoustid = onAcoustidChanged((on) => {
    if (on) acoustidScan = "";
    else {
      acoustidScan = null;
      for (const key of waitingAcoustid()) pending.add(key);
    }
    schedule();
  });
  scan = "";
  schedule();
  return () => {
    off();
    offAcoustid();
    acoustidScan = null;
    fresh.clear();
    timer?.cancel();
    timer = null;
    pending.clear();
    scan = null;
    index = null;
    dirty = true;
    building = null;
    seen.clear();
    indexed.clear();
  };
}

/** 외부 조회 결과가 온 뒤. first: 그 외부 조회를 먼저 한다 */
function judgeAgain(targets: readonly string[], first = false) {
  for (const key of targets) {
    pending.add(key);
    if (first) fresh.add(key);
  }
  schedule();
}

/** 사람이 고친 뒤. 인덱스도 낡았다고 본다(이름 짝을 잇거나 끊으면 곡 정보가 그대로여도 그룹이 바뀐다) */
function judgeEdited(targets: readonly string[]) {
  dirty = true;
  if (building) building.changed = true;
  judgeAgain(targets, true);
}

/** 판정을 기다리는 작업이 없으면 true(테스트용) */
const _idle = () => timer === null && pending.size === 0 && scan === null && acoustidScan === null && !dirty;

export { watchTrackInfo, judgeAgain, judgeEdited, _idle };
