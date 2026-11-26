// 곡 정보 판정을 재생과 떼어 봇 스레드의 빈틈에 돌린다. 재생 항목이 쓰이거나 음원 메타데이터를 받으면 그 항목을 다음 틱에 판정하고,
// 기동하면 판정이 필요한 항목(곡 정보가 없거나 규칙 버전이 낮거나 판정 뒤에 다시 재생된 것)을 키 순서로 조금씩 훑는다.
// 한 틱에 정해진 수만 판정해 봇 스레드를 오래 막지 않는다. 쓰기가 실패하면(잠김 등) 그 항목을 잠시 뒤에 다시 판정한다

import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "player", sub: "listening" });
import { repeatingFailure } from "../infra/repeating-failure.ts";
import * as listening from "../store/listening.ts";
import { inputsOf, putTrackInfo, staleKeys } from "../store/track-info.ts";
import { judgeTrack } from "../rules/track-info.ts";
import { messageOf } from "../rules/error-kind.ts";
import { L } from "../infra/log/text.ts";

/** 한 틱에 판정하는 항목 수 */
const BATCH = 20;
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

// 이번 틱에 판정할 항목(BATCH개까지). 기다리는 항목이 없으면 훑기에서 찾은 것을 먼저 기다리는 항목에 넣는다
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
    if (keys.length) putTrackInfo(inputsOf(keys).map(judgeTrack), Date.now());
    failure.ok();
  } catch (error) {
    for (const key of keys) pending.add(key);
    failure.fail(messageOf(error));
    schedule(RETRY_MS);
    return;
  }
  if (pending.size || scan !== null) schedule();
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
  };
}

/** 지금 판정을 기다리는 일이 없는지(테스트용) */
const _idle = () => timer === null && pending.size === 0 && scan === null;

export { watchTrackInfo, _idle };
