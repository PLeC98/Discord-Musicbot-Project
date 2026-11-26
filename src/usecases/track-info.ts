// 곡 정보 판정을 재생과 떼어 봇 스레드의 빈틈에 돌린다. 재생 항목이 쓰이거나 음원 메타데이터를 받으면 그 항목을 다음 틱에 판정하고,
// 기동하면 판정이 필요한 항목(곡 정보가 없거나 규칙 버전이 낮거나 판정 뒤에 다시 재생된 것)을 키 순서로 조금씩 훑는다.
// 한 틱에 정해진 수만 판정해 봇 스레드를 오래 막지 않는다. 쓰기가 실패하면(잠김 등) 그 항목을 잠시 뒤에 다시 판정한다.
// 판정에는 이미 확인된 곡의 색인을 넘긴다. 판정 대기열이 비면 색인을 다시 만들고, 색인과 맞지 않게 된 항목(확인된 곡과 같아진 후보 등)을 다시 판정한다

import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "player", sub: "listening" });
import { repeatingFailure } from "../infra/repeating-failure.ts";
import * as listening from "../store/listening.ts";
import { allLinks, inputsOf, knownRows, putTrackInfo, staleKeys } from "../store/track-info.ts";
import { EMPTY_CONTEXT, judgeTrack } from "../rules/track-info.ts";
import type { KnownRow } from "../store/track-info.ts";
import { KnownIndex } from "./track-known.ts";
import { messageOf } from "../rules/error-kind.ts";
import { L } from "../infra/log/text.ts";

/** 한 틱에 판정하는 항목 수 */
const BATCH = 20;
/** 색인을 다시 만들 때 한 틱에 읽는 곡 정보 수(1만 개를 한 번에 읽으면 30ms쯤 걸린다) */
const INDEX_PAGE = 2_000;
/** 기동 뒤의 훑기가 한 틱에 보는 항목 수 */
const SCAN = 200;
/** 실패한 뒤 다시 시도하기까지(ms) */
const RETRY_MS = 5_000;

const failure = repeatingFailure({ error: (line) => log.warn(line), info: (line) => log.info(line) }, L.player.trackInfoLabel());

const pending = new Set<string>();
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

/** 판정 한 틱. 할 일이 남으면 다음 틱을 잡는다 */
function step() {
  let keys: string[] = [];
  try {
    keys = next();
    if (keys.length) {
      const context = index?.context() ?? EMPTY_CONTEXT;
      putTrackInfo(
        inputsOf(keys).map((input) => judgeTrack(input, context)),
        Date.now(),
      );
      dirty = true;
      if (building) building.changed = true;
    } else if (dirty) {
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
    for (const key of keys) pending.add(key);
    schedule();
  });
  scan = "";
  schedule();
  return () => {
    off();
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
 * 사람이 곡 정보를 고친 뒤: 고친 대상을 바로 다시 판정하고, 색인을 낡았다고 표시한다(이름 짝을 잇거나 끊었으면 색인을 다시 만들며 맞지 않게 된 항목을 다시 판정한다)
 */
function judgeEdited(targets: readonly string[]) {
  for (const key of targets) pending.add(key);
  dirty = true;
  if (building) building.changed = true;
  schedule();
}

/** 지금 판정을 기다리는 일이 없는지(테스트용) */
const _idle = () => timer === null && pending.size === 0 && scan === null && !dirty;

export { watchTrackInfo, judgeEdited, _idle };
