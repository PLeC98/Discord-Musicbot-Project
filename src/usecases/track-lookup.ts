// 곡 정보의 외부 조회 줄. 판정이 기다린다고 남긴 조회를 서비스마다 하나씩 간격을 두고 묻고, 결과를 쓴 뒤 그 조회를 쓰는 항목을 다시 판정한다.
// 새로 재생된 항목의 조회를 먼저 묻는다. 기동하면, 그리고 6시간마다 결과가 없거나 다시 물을 때가 된 조회를 찾아 줄에 넣는다.
// 바쁘다는 답(MusicBrainz 503, iTunes 403과 429)은 같은 요청을 간격을 늘려 다시 묻는다(10분 넘게 이어지면 경고). 연결 실패와 서버 오류는 그 서비스를 쉬었다 다시 묻는다.
// 묻지 못한 조회는 남기지 않고 줄에 둔다. VocaDB는 자동재생과 합친 하루 요청 수가 상한에 닿으면 다음 날(UTC)까지 묻지 않는다

import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "player", sub: "listening" });
import { repeatingFailure } from "../infra/repeating-failure.ts";
import { callsToday } from "../infra/link-status.ts";
import { L } from "../infra/log/text.ts";
import { messageOf } from "../rules/error-kind.ts";
import { requestOf, retryAtOf, type LookupRequest, type LookupService } from "../rules/track-lookup.ts";
import type { Fetched } from "../rules/lookup-data.ts";
import { dueKeys, lookupReader, putLookup } from "../store/track-lookups.ts";
import * as musicbrainz from "../sources/track-info/musicbrainz.ts";
import * as itunes from "../sources/track-info/itunes.ts";
import * as vocadb from "../sources/track-info/vocadb.ts";

const MINUTE = 60_000;

/** 서비스마다: 요청 간격, 바쁠 때 처음 기다림과 최대, 실패한 뒤 처음 쉬는 시간과 최대, 하루 상한(없으면 null) */
const PACE: Record<LookupService, { gapMs: number; busyMs: number; busyMaxMs: number; failMs: number; failMaxMs: number; dayCap: number | null }> = {
  musicbrainz: { gapMs: 1_500, busyMs: 5_000, busyMaxMs: MINUTE, failMs: MINUTE, failMaxMs: 30 * MINUTE, dayCap: null },
  itunes: { gapMs: 3_500, busyMs: MINUTE, busyMaxMs: 30 * MINUTE, failMs: MINUTE, failMaxMs: 30 * MINUTE, dayCap: null },
  vocadb: { gapMs: 3_000, busyMs: 30_000, busyMaxMs: 30 * MINUTE, failMs: MINUTE, failMaxMs: 30 * MINUTE, dayCap: 300 },
};
const NAMES: Record<LookupService, string> = { musicbrainz: "MusicBrainz", itunes: "iTunes", vocadb: "VocaDB" };
/** 바쁘다는 답이 이만큼 이어지면 경고 */
const BUSY_WARN_MS = 10 * MINUTE;
/** 기다리는 조회를 다시 찾는 간격과 한 번에 보는 수 */
const SCAN_EVERY_MS = 6 * 60 * MINUTE;
const SCAN_PAGE = 500;

type Lane = {
  fresh: Set<string>;
  backlog: Set<string>;
  running: boolean;
  wakeAt: number;
  timer: ReturnType<typeof setTimeout> | null;
  busySince: number | null;
  busyWait: number;
  failWait: number;
  cappedDay: number | null;
  failure: ReturnType<typeof repeatingFailure>;
};

const laneOf = (service: LookupService): Lane => ({
  fresh: new Set(),
  backlog: new Set(),
  running: false,
  wakeAt: 0,
  timer: null,
  busySince: null,
  busyWait: PACE[service].busyMs,
  failWait: PACE[service].failMs,
  cappedDay: null,
  failure: repeatingFailure({ error: (line) => log.warn(line), info: (line) => log.info(line) }, L.player.trackLookupLabel({ service: NAMES[service] })),
});

const lanes = new Map<LookupService, Lane>();
let rejudge: ((targets: string[], first: boolean) => void) | null = null;
let scan: { after: string; timer: ReturnType<typeof setTimeout> | null } | null = null;
let scanEvery: ReturnType<typeof setInterval> | null = null;

function call(r: LookupRequest): Promise<Fetched<unknown>> {
  switch (r.op) {
    case "isrc":
      return musicbrainz.byIsrc(r.isrc);
    case "find-artist":
      return musicbrainz.findArtists(r.name);
    case "find-recording":
      return musicbrainz.findRecordings({ artistId: r.artistId, title: r.title });
    case "recording":
      return musicbrainz.recording(r.id);
    case "artist":
      return musicbrainz.artist(r.id);
    case "search":
      return itunes.searchSongs(r.term, r.country);
    case "youtube":
      return vocadb.songByYoutube(r.videoId);
  }
}

const dayOf = (at: number) => Math.floor(at / 86_400_000);

function wake(service: LookupService, lane: Lane) {
  if (lane.timer || lane.running || !rejudge) return;
  const wait = Math.max(0, lane.wakeAt - Date.now());
  lane.timer = setTimeout(() => {
    lane.timer = null;
    void pump(service, lane);
  }, wait).unref();
}

/** 다음에 물을 조회와 그것이 먼저 묻는 줄에서 왔는지 */
function take(lane: Lane): { key: string; first: boolean } | null {
  const first = lane.fresh.values().next().value;
  if (first !== undefined) {
    lane.fresh.delete(first);
    return { key: first, first: true };
  }
  const later = lane.backlog.values().next().value;
  if (later === undefined) return null;
  lane.backlog.delete(later);
  return { key: later, first: false };
}

// 이미 답이 있고 다시 물을 때가 아니면 묻지 않는다(다른 항목이 같은 조회를 먼저 물었다)
function answered(key: string, now: number) {
  const row = lookupReader()(key);
  return row !== null && (row.retryAt === null || row.retryAt > now);
}

// 묻지 못한 조회를 줄에 되돌린다. front: 다음에 바로 다시 묻는다(바쁘다는 답)
function putBack(lane: Lane, key: string, first: boolean, front: boolean) {
  const queue = first ? lane.fresh : lane.backlog;
  const next = front ? new Set([key, ...queue]) : queue.add(key);
  if (first) lane.fresh = next;
  else lane.backlog = next;
}

// 하루 상한에 닿았으면 다음 날(UTC)까지 묻지 않는다(그날 처음 닿을 때 한 번 남긴다)
function capped(service: LookupService, lane: Lane, key: string, first: boolean, now: number): boolean {
  const cap = PACE[service].dayCap;
  if (cap === null || callsToday(service) < cap) return false;
  putBack(lane, key, first, true);
  if (lane.cappedDay !== dayOf(now)) log.info(L.player.trackLookupDailyCap({ service: NAMES[service], cap }));
  lane.cappedDay = dayOf(now);
  lane.wakeAt = (dayOf(now) + 1) * 86_400_000;
  return true;
}

// 받은 결과를 다룬다: 바쁨은 같은 요청을 늘린 간격 뒤에 먼저, 실패는 줄 뒤에 두고 쉼, 답은 쓰고 그 조회를 쓰는 항목을 다시 판정
function settle(service: LookupService, lane: Lane, key: string, first: boolean, result: Fetched<unknown>) {
  const pace = PACE[service];
  const now = Date.now();
  lane.wakeAt = now + pace.gapMs;
  if (result.kind === "busy") {
    putBack(lane, key, first, true);
    lane.busySince ??= now;
    lane.wakeAt = now + (result.retryAfterMs ?? lane.busyWait);
    lane.busyWait = Math.min(lane.busyWait * 2, pace.busyMaxMs);
    if (now - lane.busySince >= BUSY_WARN_MS) lane.failure.fail("busy");
    return;
  }
  if (result.kind === "failed") {
    putBack(lane, key, first, false);
    lane.wakeAt = now + lane.failWait;
    lane.failWait = Math.min(lane.failWait * 2, pace.failMaxMs);
    lane.failure.fail(result.reason);
    return;
  }
  lane.busySince = null;
  lane.busyWait = pace.busyMs;
  lane.failWait = pace.failMs;
  const targets = putLookup(key, result.kind === "found" ? { status: "found", value: result.value } : { status: "none" }, now, (misses) => retryAtOf(misses, now));
  lane.failure.ok();
  if (targets.length) rejudge?.(targets, first);
}

/** 그 서비스의 조회 하나를 묻고 다음을 잡는다 */
async function pump(service: LookupService, lane: Lane) {
  const next = take(lane);
  if (next === null) return;
  const { key, first } = next;
  const request = requestOf(key);
  try {
    if (!request || answered(key, Date.now()) || capped(service, lane, key, first, Date.now())) return;
    lane.running = true;
    const result = await call(request);
    lane.running = false;
    settle(service, lane, key, first, result);
  } catch (error) {
    // 결과를 쓰지 못했다(잠김 등). 줄에 다시 넣고 쉬었다 묻는다
    lane.running = false;
    putBack(lane, key, first, false);
    lane.wakeAt = Date.now() + lane.failWait;
    lane.failure.fail(messageOf(error));
  } finally {
    if (lane.fresh.size || lane.backlog.size) wake(service, lane);
  }
}

/**
 * 판정이 기다리는 조회(결과가 없거나 다시 물을 때가 된 것)를 줄에 넣는다. fresh: 새로 재생된 항목의 조회(먼저 묻는다).
 * 기동 전(watchTrackLookups 전)에는 넣지 않는다(기동하면 저장된 것에서 찾는다)
 */
function wantLookups(keys: readonly string[], fresh: boolean) {
  if (!rejudge) return;
  for (const key of keys) {
    const request = requestOf(key);
    if (!request) continue;
    const lane = lanes.get(request.service);
    if (!lane || lane.fresh.has(key)) continue;
    if (fresh) {
      lane.backlog.delete(key);
      lane.fresh.add(key);
    } else if (!lane.backlog.has(key)) lane.backlog.add(key);
    wake(request.service, lane);
  }
}

// 기다리는 조회를 한 쪽씩 찾아 줄에 넣는다(봇 스레드를 오래 막지 않게 쪽마다 다음 틱에)
function scanStep() {
  if (!scan) return;
  scan.timer = null;
  try {
    const found = dueKeys(scan.after, SCAN_PAGE, Date.now());
    wantLookups(found.keys, false);
    if (found.next === null) {
      scan = null;
      return;
    }
    scan.after = found.next;
  } catch (error) {
    lanes.get("musicbrainz")?.failure.fail(messageOf(error));
  }
  if (scan) scan.timer = setTimeout(scanStep, 0).unref();
}

function startScan() {
  if (scan) return;
  scan = { after: "", timer: setTimeout(scanStep, 0).unref() };
}

/** 기동: 조회 결과가 오면 그 조회를 쓰는 항목을 again으로 다시 판정한다(first: 먼저 묻는 줄의 조회였다). 떼는 함수를 돌려준다 */
function watchTrackLookups(again: (targets: string[], first: boolean) => void): () => void {
  rejudge = again;
  for (const service of Object.keys(PACE) as LookupService[]) lanes.set(service, laneOf(service));
  startScan();
  scanEvery = setInterval(startScan, SCAN_EVERY_MS).unref();
  return () => {
    rejudge = null;
    for (const lane of lanes.values()) if (lane.timer) clearTimeout(lane.timer);
    lanes.clear();
    if (scan?.timer) clearTimeout(scan.timer);
    scan = null;
    if (scanEvery) clearInterval(scanEvery);
    scanEvery = null;
  };
}

/** 테스트: 요청 간격과 기다림을 바꾼다(실제 간격이면 테스트가 몇 분씩 걸린다) */
function _pace(over: Partial<Record<LookupService, Partial<(typeof PACE)[LookupService]>>>) {
  for (const [service, value] of Object.entries(over) as Array<[LookupService, Partial<(typeof PACE)[LookupService]>]>) Object.assign(PACE[service], value);
}

/** 테스트: 줄이 비었고 묻는 중인 것이 없는지 */
const _idle = () => [...lanes.values()].every((lane) => !lane.running && !lane.timer && !lane.fresh.size && !lane.backlog.size) && scan === null;

export { watchTrackLookups, wantLookups, _pace, _idle };
