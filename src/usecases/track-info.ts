// 곡 정보 판정을 재생과 떼어 봇 스레드의 빈틈에 돌린다. 재생 항목이 쓰이거나 음원 메타데이터를 받으면 그 항목을 다음 틱에 판정하고,
// 기동하면 판정이 필요한 항목(곡 정보가 없거나 규칙 버전이 낮거나 판정 뒤에 다시 재생된 것)을 키 순서로 조금씩 훑는다.
// 한 틱에 정해진 수만 판정해 봇 스레드를 오래 막지 않는다. 쓰기가 실패하면(잠김 등) 그 항목을 잠시 뒤에 다시 판정한다.
// 판정에는 이미 확인된 곡의 색인을 넘긴다. 판정 대기열이 비면 색인을 다시 만들고, 색인과 맞지 않게 된 항목(확인된 곡과 같아진 후보 등)을 다시 판정한다.
// 판정한 곡 정보에 저장한 외부 조회 결과(장르, 발매 연도, 이름 짝)를 붙이고, 결과가 없는 조회는 조회 줄(usecases/track-lookup, 앱이 따로 띄운다)에 넣는다. 결과가 오면 그 항목을 다시 판정한다

import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "player", sub: "listening" });
import { repeatingFailure } from "../infra/repeating-failure.ts";
import * as listening from "../store/listening.ts";
import { allLinks, inputsOf, knownRows, putTrackInfo, staleKeys } from "../store/track-info.ts";
import { lookupReader } from "../store/track-lookups.ts";
import { EMPTY_CONTEXT, judgeTrack, type TrackInfo, type TrackInput } from "../rules/track-info.ts";
import { planLookups } from "../rules/track-lookup-plan.ts";
import { wantLookups } from "./track-lookup.ts";
import type { KnownRow } from "../store/track-info.ts";
import { KnownIndex } from "./track-known.ts";
import { messageOf } from "../rules/error-kind.ts";
import { L } from "../infra/log/text.ts";

/** 한 틱에 판정하는 항목 수 */
const BATCH = 20;
/** 한 틱에 판정에 쓰는 시간(ms). 넘으면 남은 항목은 다음 틱에(음성 프레임 간격 20ms보다 짧게) */
const TICK_BUDGET_MS = 6;
/** 색인을 다시 만들 때 한 틱에 읽는 곡 정보 수(1만 개를 한 번에 읽으면 30ms쯤 걸린다) */
const INDEX_PAGE = 2_000;
/** 기동 뒤의 훑기가 한 틱에 보는 항목 수 */
const SCAN = 200;
/** 실패한 뒤 다시 시도하기까지(ms) */
const RETRY_MS = 5_000;

const failure = repeatingFailure({ error: (line) => log.warn(line), info: (line) => log.info(line) }, L.player.trackInfoLabel());

const pending = new Set<string>();
// 새로 재생됐거나 사람이 고친 항목. 그 항목의 외부 조회를 먼저 묻는다(조회 결과로 다시 판정할 때도 이어진다)
const fresh = new Set<string>();
// 기동 뒤 훑기의 다음 위치(키 순서). null이면 훑기가 끝났다
let scan: string | null = null;
// 잡아 둔 다음 틱. 봇 종료를 막지 않는다
let timer: { cancel(): void } | null = null;
// 이미 확인된 곡의 색인. 판정이 쓰이면 낡았다고 표시하고(dirty) 판정 대기열이 비었을 때 나눠 읽어 다시 만든다. 처음 만들기 전에는 빈 정보로 판정한다
let index: KnownIndex | null = null;
let dirty = true;
// 다시 만드는 중: 읽은 곡 정보, 다음에 읽을 위치, 읽는 사이에 판정이 쓰였는지
let building: { rows: KnownRow[]; after: string; changed: boolean } | null = null;
// 항목마다 색인에서 마지막으로 본 상태(같은 상태면 다시 판정하지 않는다)
const seen = new Map<string, string>();

// 색인을 한 페이지 읽는다. 다 읽었으면 색인을 바꾸고, 색인과 맞지 않게 된 항목을 판정 대기열에 넣는다
function buildStep() {
  building ??= { rows: [], after: "", changed: false };
  const page = knownRows(building.after, INDEX_PAGE);
  building.rows.push(...page);
  building.after = page.at(-1)?.target ?? building.after;
  if (page.length === INDEX_PAGE) return;
  index = new KnownIndex(building.rows, allLinks());
  for (const key of index.stale(building.rows, seen)) pending.add(key);
  dirty = building.changed;
  building = null;
}

// 판정한 곡 정보에 저장한 조회 결과를 붙인다. 기다리는 조회는 wants에 모은다(새로 재생된 항목의 것은 먼저 묻는다)
function withLookups(input: TrackInput, info: TrackInfo, read: ReturnType<typeof lookupReader>, now: number, wants: { fresh: string[]; later: string[] }) {
  const plan = planLookups(input, info, read, now);
  (fresh.has(input.key) ? wants.fresh : wants.later).push(...plan.wants);
  return { ...info, genres: plan.genres, releaseYear: plan.releaseYear, links: [...info.links, ...plan.links], lookups: plan.keys };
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

// 이번 틱에 판정할 항목(BATCH개까지). 대기 중인 항목이 없으면 훑기에서 찾은 것을 먼저 대기 목록에 넣는다
function next(): string[] {
  if (!pending.size && scan !== null) {
    const found = staleKeys(scan, SCAN);
    scan = found.next;
    for (const key of found.keys) pending.add(key);
  }
  const keys = [...pending].slice(0, BATCH);
  for (const key of keys) pending.delete(key);
  return keys;
}

// keys를 판정해 쓴다. 한 틱의 시간을 넘으면 판정하지 못한 것은 다음 틱에(재생 항목이 없어진 키는 inputsOf가 뺐다)
function judgeSome(keys: string[]) {
  const context = index?.context() ?? EMPTY_CONTEXT;
  const now = Date.now();
  const read = lookupReader();
  const wants: { fresh: string[]; later: string[] } = { fresh: [], later: [] };
  const started = performance.now();
  const inputs = inputsOf(keys);
  const rows: ReturnType<typeof withLookups>[] = [];
  for (const input of inputs) {
    if (rows.length && performance.now() - started > TICK_BUDGET_MS) break;
    rows.push(withLookups(input, judgeTrack(input, context), read, now, wants));
  }
  for (const input of inputs.slice(rows.length)) pending.add(input.key);
  putTrackInfo(rows, now);
  for (const row of rows) fresh.delete(row.target);
  wantLookups(wants.fresh, true);
  wantLookups(wants.later, false);
  dirty = true;
  if (building) building.changed = true;
}

/** 판정 한 틱. 할 일이 남으면 다음 틱을 잡는다 */
function step() {
  let keys: string[] = [];
  try {
    keys = next();
    if (keys.length) judgeSome(keys);
    else if (dirty) {
      // 판정 대기열이 비었다: 색인을 다시 만들고, 색인과 맞지 않게 된 항목을 판정 대기열에 넣는다(그 판정이 끝나면 한 번 더 만들고 멈춘다)
      buildStep();
    }
    failure.ok();
  } catch (error) {
    for (const key of keys) pending.add(key);
    failure.fail(messageOf(error));
    schedule(RETRY_MS);
    return;
  }
  if (pending.size || scan !== null || dirty) schedule();
}

/** 기동: 재생 항목이 바뀌면 판정하고, 판정이 필요한 항목을 한 바퀴 훑는다. 떼는 함수를 돌려준다 */
function watchTrackInfo(): () => void {
  const off = listening.onItemsChanged((keys) => {
    for (const key of keys) {
      pending.add(key);
      fresh.add(key);
    }
    schedule();
  });
  scan = "";
  schedule();
  return () => {
    off();
    fresh.clear();
    timer?.cancel();
    timer = null;
    pending.clear();
    scan = null;
    index = null;
    dirty = true;
    building = null;
    seen.clear();
  };
}

/**
 * 곡 정보의 재료가 바뀐 뒤(사람의 수정, 외부 조회 결과): 그 대상을 바로 다시 판정하고, 색인을 낡았다고 표시한다(이름 짝이 바뀌었으면 색인을 다시 만들며 맞지 않게 된 항목을 다시 판정한다).
 * first: 그 항목의 외부 조회를 먼저 묻는다(사람이 고친 것, 새로 재생된 항목의 조회 결과)
 */
function judgeAgain(targets: readonly string[], first = false) {
  for (const key of targets) {
    pending.add(key);
    if (first) fresh.add(key);
  }
  dirty = true;
  if (building) building.changed = true;
  schedule();
}

/** 지금 판정을 기다리는 일이 없는지(테스트용) */
const _idle = () => timer === null && pending.size === 0 && scan === null && !dirty;

export { watchTrackInfo, judgeAgain, _idle };
