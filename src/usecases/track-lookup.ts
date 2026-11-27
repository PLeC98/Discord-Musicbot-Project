// 곡 정보의 외부 조회 줄. 판정이 기다린다고 남긴 조회를 서비스마다 하나씩 간격을 두고 묻고, 결과를 쓴 뒤 그 조회를 쓰는 항목을 다시 판정한다.
// 새로 재생된 항목의 조회를 먼저 묻는다. 기동하면, 그리고 6시간마다 결과가 없거나 다시 물을 때가 된 조회를 찾아 줄에 넣는다.
// 바쁘다는 답(MusicBrainz 503, iTunes 403과 429, AcoustID 429와 503)은 같은 요청을 간격을 늘려 다시 묻는다(10분 넘게 이어지면 경고). 연결 실패와 서버 오류는 그 서비스를 쉬었다 다시 묻는다.
// 묻지 못한 조회는 남기지 않고 줄에 둔다. VocaDB는 자동재생과 합친 하루 요청 수가 상한에 닿으면 다음 날(UTC)까지 묻지 않는다.
// AcoustID는 운영자가 user key를 넣었고 ffmpeg에 chromaprint가 있을 때만 묻는다. 묻기 바로 앞에 그 항목의 캐시 파일로 소리 지문을 만들고(media/fingerprint),
// 내려받는 중이면 그 항목만 비켜 두고, 캐시 파일이 없으면 물을 수 없었다고 쓴다(그 항목이 나중에 캐시되면 다시 묻는다). 키가 거절되면 그 키로는 묻지 않는다

import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "player", sub: "listening" });
import config from "../config/index.ts";
import { repeatingFailure } from "../infra/repeating-failure.ts";
import { callsToday } from "../infra/link-status.ts";
import { L } from "../infra/log/text.ts";
import type { LogText } from "../infra/log/log-text.ts";
import { messageOf } from "../rules/error-kind.ts";
import { ACOUSTID, requestOf, retryAtOf, type LookupRequest, type LookupService } from "../rules/track-lookup.ts";
import type { Fetched } from "../rules/lookup-data.ts";
import { dueKeys, isUnavailable, lookupReader, putLookup } from "../store/track-lookups.ts";
import { onCached } from "../store/audio-cache.ts";
import { onServiceKeysChanged } from "../store/service-keys.ts";
import { fingerprintOf, type Run } from "../media/fingerprint.ts";
import * as musicbrainz from "../sources/track-info/musicbrainz.ts";
import * as itunes from "../sources/track-info/itunes.ts";
import * as vocadb from "../sources/track-info/vocadb.ts";
import * as acoustid from "../sources/track-info/acoustid.ts";

const MINUTE = 60_000;

/** 서비스마다: 요청 간격, 바쁠 때 처음 기다림과 최대, 실패한 뒤 처음 쉬는 시간과 최대, 하루 상한(없으면 null) */
const PACE: Record<LookupService, { gapMs: number; busyMs: number; busyMaxMs: number; failMs: number; failMaxMs: number; dayCap: number | null }> = {
  musicbrainz: { gapMs: 1_500, busyMs: 5_000, busyMaxMs: MINUTE, failMs: MINUTE, failMaxMs: 30 * MINUTE, dayCap: null },
  itunes: { gapMs: 3_500, busyMs: MINUTE, busyMaxMs: 30 * MINUTE, failMs: MINUTE, failMaxMs: 30 * MINUTE, dayCap: null },
  vocadb: { gapMs: 3_000, busyMs: 30_000, busyMaxMs: 30 * MINUTE, failMs: MINUTE, failMaxMs: 30 * MINUTE, dayCap: 300 },
  acoustid: { gapMs: 1_000, busyMs: 5_000, busyMaxMs: MINUTE, failMs: MINUTE, failMaxMs: 30 * MINUTE, dayCap: null },
};
const NAMES: Record<LookupService, string> = { musicbrainz: "MusicBrainz", itunes: "iTunes", vocadb: "VocaDB", acoustid: "AcoustID" };
/** 바쁘다는 답이 이만큼 이어지면 경고 */
const BUSY_WARN_MS = 10 * MINUTE;
/** 기다리는 조회를 다시 찾는 간격과 한 번에 보는 수 */
const SCAN_EVERY_MS = 6 * 60 * MINUTE;
const SCAN_PAGE = 500;
/** 캐시 파일을 내려받는 중인 항목을 비켜 두는 시간. 내려받기가 끝나면 그 전에 다시 넣는다 */
const PARK_MS = 10 * MINUTE;
/** 한 항목의 지문을 만드는 ffmpeg가 이만큼 이어서 실패하면 그 항목은 없다는 답으로 쓴다(그 파일 하나 때문에 칸이 계속 실패하지 않게) */
const ENV_FAILS_PER_ITEM = 3;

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

/**
 * 한 번 묻기의 결과. 서비스의 답에 더해 AcoustID 칸의 것: 키 거절, 그리고 요청을 보내지 않은 것(내려받는 중, 캐시 파일 없음, 지문이 빔, 지문을 만드는 ffmpeg의 실패)
 */
type Outcome = Fetched<unknown> | acoustid.Rejected | { kind: "downloading" } | { kind: "unavailable" } | { kind: "silent" } | { kind: "env"; why: LogText };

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
let unhook: Array<() => void> = [];

// AcoustID를 쓸 수 있는지의 재료: ffmpeg에 chromaprint가 있는지, 거절된 user key, 앱 키가 거절됐는지, 이미 남긴 경고
const acoustidState = { chromaprint: false, rejectedKey: null as string | null, appRejected: false, on: false, warned: new Set<string>() };
// 지문을 만드는 ffmpeg(테스트가 바꿔 끼운다)
let runFingerprint: Run | undefined;
// 캐시 파일을 내려받는 중이라 비켜 둔 AcoustID 조회와 다시 넣을 타이머, 먼저 묻는 줄의 것인지
const parked = new Map<string, { timer: ReturnType<typeof setTimeout>; first: boolean }>();
// 항목마다 지문을 만드는 ffmpeg가 이어서 실패한 횟수
const envFails = new Map<string, number>();
const acoustidListeners = new Set<(on: boolean) => void>();

/** AcoustID를 못 쓰는 까닭: user key가 없다, 코드에 앱 키가 없다, ffmpeg에 chromaprint가 없다, user key가 거절됐다, 앱 키가 거절됐다 */
type AcoustidBlock = "no-key" | "no-app-key" | "no-chromaprint" | "rejected" | "app-rejected";

/** AcoustID를 못 쓰는 까닭(쓸 수 있으면 null). 상태 탭에 보인다 */
function acoustidBlock(): AcoustidBlock | null {
  const key = config.listening.acoustidUserKey;
  if (!key) return "no-key";
  if (!acoustid.hasAppKey()) return "no-app-key";
  if (!acoustidState.chromaprint) return "no-chromaprint";
  if (acoustidState.appRejected) return "app-rejected";
  return acoustidState.rejectedKey === key ? "rejected" : null;
}

/** AcoustID로 물을 수 있는지: 줄이 떴고 못 쓰는 까닭이 없다 */
const acoustidOn = () => !!rejudge && acoustidBlock() === null;

/** AcoustID를 쓸 수 있게 되거나 못 쓰게 되면 부른다(판정이 듣는다). 떼는 함수를 돌려준다 */
function onAcoustidChanged(listener: (on: boolean) => void): () => void {
  acoustidListeners.add(listener);
  return () => acoustidListeners.delete(listener);
}

// user key가 있는데 못 쓰는 까닭을 남긴다(까닭마다 실행에 한 번)
function warnAcoustid() {
  const why = acoustidBlock();
  if (!rejudge || (why !== "no-app-key" && why !== "no-chromaprint") || acoustidState.warned.has(why)) return;
  acoustidState.warned.add(why);
  log.warn(why === "no-app-key" ? L.player.acoustidNoAppKey() : L.player.acoustidNoChromaprint());
}

// 쓸 수 있는지가 바뀌었거나 force(기동)면 알리고, 쓸 수 있으면 AcoustID 칸을 깨운다.
// 꺼진 채 기동해도 알린다(지난 실행에서 AcoustID 답을 기다리던 항목이 이름 찾기로 가게)
function acoustidChanged(force = false) {
  warnAcoustid();
  const on = acoustidOn();
  const lane = lanes.get("acoustid");
  if (on && lane) wake("acoustid", lane);
  if (on === acoustidState.on && !force) return;
  acoustidState.on = on;
  for (const listener of acoustidListeners) listener(on);
}

function call(r: Exclude<LookupRequest, { service: "acoustid" }>): Promise<Fetched<unknown>> {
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

// AcoustID: 그 항목의 캐시 파일로 지문을 만들고 묻는다
async function askAcoustid(target: string): Promise<Outcome> {
  const made = await fingerprintOf(target, runFingerprint);
  if (made.kind === "ok") return acoustid.lookup(made.fingerprint, made.durationSec, config.listening.acoustidUserKey ?? "");
  if (made.kind === "empty") return { kind: "silent" };
  if (made.kind === "no-audio") return { kind: "unavailable" };
  return made;
}

const ask = (r: LookupRequest): Promise<Outcome> => (r.service === "acoustid" ? askAcoustid(r.target) : call(r));

const dayOf = (at: number) => Math.floor(at / 86_400_000);

function wake(service: LookupService, lane: Lane) {
  if (lane.timer || lane.running || !rejudge) return;
  if (service === "acoustid" && !acoustidOn()) return;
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

// 이미 답이 있고 다시 물을 때가 아니면 묻지 않는다(다른 항목이 같은 조회를 먼저 물었다). 물을 수 없었던 것은 다시 묻는다(그사이 캐시됐다)
function answered(key: string, now: number) {
  const row = lookupReader()(key);
  return row !== null && !isUnavailable(row) && (row.retryAt === null || row.retryAt > now);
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

// 내려받는 중인 항목의 AcoustID 조회를 비켜 둔다. 내려받기가 끝나거나 PARK_MS가 지나면 다시 넣는다
function park(key: string, first: boolean) {
  if (parked.has(key)) return;
  const timer = setTimeout(() => {
    parked.delete(key);
    wantLookups([key], first);
  }, PARK_MS).unref();
  parked.set(key, { timer, first });
}

/** 물은 조회 하나: 서비스, 그 칸, 키, 먼저 묻는 줄에서 왔는지 */
type Asked = { service: LookupService; lane: Lane; key: string; first: boolean };

// 키가 거절됐다: 그 키로는 묻지 않는다(조회는 줄에 남는다. 키를 다시 넣으면 이어서 묻는다)
function rejected({ lane, key, first }: Asked, by: acoustid.Rejected["by"]) {
  putBack(lane, key, first, true);
  if (by === "user") acoustidState.rejectedKey = config.listening.acoustidUserKey;
  else acoustidState.appRejected = true;
  log.warn(by === "user" ? L.player.acoustidKeyRejected() : L.player.acoustidAppKeyRejected());
  acoustidChanged();
}

// 바쁨: 간격을 늘려 같은 요청을 먼저 다시 묻는다. 이어지면 경고
function busy({ service, lane, key, first }: Asked, retryAfterMs: number | null, now: number) {
  putBack(lane, key, first, true);
  lane.busySince ??= now;
  lane.wakeAt = now + (retryAfterMs ?? lane.busyWait);
  lane.busyWait = Math.min(lane.busyWait * 2, PACE[service].busyMaxMs);
  if (now - lane.busySince >= BUSY_WARN_MS) lane.failure.fail("busy");
}

// 실패: 줄 뒤에 두고 쉰다
function failed({ service, lane, key, first }: Asked, why: string | LogText, now: number) {
  putBack(lane, key, first, false);
  lane.wakeAt = now + lane.failWait;
  lane.failWait = Math.min(lane.failWait * 2, PACE[service].failMaxMs);
  lane.failure.fail(why);
}

// 답을 저장하고 그 조회를 쓰는 항목을 다시 판정한다
function record({ key, first }: Asked, answer: Parameters<typeof putLookup>[1], now: number) {
  const targets = putLookup(key, answer, now, (misses) => retryAtOf(misses, now));
  if (targets.length) rejudge?.(targets, first);
}

// 지문을 만드는 ffmpeg가 실패했다: 칸을 쉬게 하고, 그 항목에서 ENV_FAILS_PER_ITEM번 이어서 실패했으면 없다는 답으로 쓴다
function envFailed(asked: Asked, why: LogText, now: number) {
  const fails = (envFails.get(asked.key) ?? 0) + 1;
  failed(asked, why, now);
  if (fails < ENV_FAILS_PER_ITEM) return void envFails.set(asked.key, fails);
  envFails.delete(asked.key);
  asked.lane.fresh.delete(asked.key);
  asked.lane.backlog.delete(asked.key);
  record(asked, { status: "none" }, now);
}

// 요청을 보내지 않은 결과는 간격, 바쁨, 실패 상태를 건드리지 않는다(앞 요청이 정한 것을 지우지 않게)
function settleUnsent(asked: Asked, result: { kind: "downloading" | "unavailable" | "silent" }, now: number) {
  envFails.delete(asked.key);
  if (result.kind === "downloading") return park(asked.key, asked.first);
  record(asked, { status: result.kind === "unavailable" ? "unavailable" : "none" }, now);
}

// 받은 결과를 다룬다: 바쁨, 실패, 거절, 비켜 둠은 묻지 못한 것이고, 답(찾음, 없음, 물을 수 없었음)은 쓰고 그 조회를 쓰는 항목을 다시 판정한다
function settle(asked: Asked, result: Outcome) {
  const { service, lane } = asked;
  const pace = PACE[service];
  const now = Date.now();
  if (result.kind === "downloading" || result.kind === "unavailable" || result.kind === "silent") return settleUnsent(asked, result, now);
  if (result.kind === "env") return envFailed(asked, result.why, now);
  lane.wakeAt = now + pace.gapMs;
  if (result.kind === "busy") return busy(asked, result.retryAfterMs, now);
  if (result.kind === "failed") return failed(asked, result.reason, now);
  if (result.kind === "rejected") return rejected(asked, result.by);
  envFails.delete(asked.key);
  lane.busySince = null;
  lane.busyWait = pace.busyMs;
  lane.failWait = pace.failMs;
  record(asked, result.kind === "found" ? { status: "found", value: result.value } : { status: "none" }, now);
  lane.failure.ok();
}

/** 그 서비스의 조회 하나를 묻고 다음을 잡는다 */
async function pump(service: LookupService, lane: Lane) {
  if (service === "acoustid" && !acoustidOn()) return;
  const next = take(lane);
  if (next === null) return;
  const { key, first } = next;
  const request = requestOf(key);
  try {
    if (!request || answered(key, Date.now()) || capped(service, lane, key, first, Date.now())) return;
    lane.running = true;
    const result = await ask(request);
    lane.running = false;
    settle({ service, lane, key, first }, result);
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

// 캐시 파일을 다 받았다: 그 항목의 AcoustID 조회가 비켜 있었거나 물을 수 없었으면 다시 넣는다(새로 재생된 항목이라 먼저 묻는다)
function cached(audioKey: string) {
  const key = ACOUSTID + audioKey;
  const was = parked.get(key);
  if (was) {
    clearTimeout(was.timer);
    parked.delete(key);
  }
  if (was || isUnavailable(lookupReader()(key))) wantLookups([key], true);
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

/**
 * 기동: 조회 결과가 오면 그 조회를 쓰는 항목을 again으로 다시 판정한다(first: 먼저 묻는 줄의 조회였다). 떼는 함수를 돌려준다.
 * chromaprint: ffmpeg에 소리 지문 출력이 있는지(없으면 AcoustID를 묻지 않는다), fingerprint: 지문을 만드는 ffmpeg(테스트가 바꿔 끼운다)
 */
function watchTrackLookups(again: (targets: string[], first: boolean) => void, { chromaprint = false, fingerprint }: { chromaprint?: boolean; fingerprint?: Run } = {}): () => void {
  rejudge = again;
  acoustidState.chromaprint = chromaprint;
  runFingerprint = fingerprint;
  for (const service of Object.keys(PACE) as LookupService[]) lanes.set(service, laneOf(service));
  unhook = [
    onCached(cached),
    onServiceKeysChanged((service) => {
      if (service !== "acoustid") return;
      // 키를 바꿨으면 거절을 푼다(같은 키를 다시 넣어도 한 번은 다시 묻는다)
      acoustidState.rejectedKey = null;
      acoustidChanged();
    }),
  ];
  startScan();
  scanEvery = setInterval(startScan, SCAN_EVERY_MS).unref();
  acoustidChanged(true);
  return () => {
    rejudge = null;
    for (const lane of lanes.values()) if (lane.timer) clearTimeout(lane.timer);
    lanes.clear();
    for (const off of unhook) off();
    unhook = [];
    for (const { timer } of parked.values()) clearTimeout(timer);
    parked.clear();
    envFails.clear();
    if (scan?.timer) clearTimeout(scan.timer);
    scan = null;
    if (scanEvery) clearInterval(scanEvery);
    scanEvery = null;
    Object.assign(acoustidState, { chromaprint: false, rejectedKey: null, appRejected: false, on: false, warned: new Set() });
    runFingerprint = undefined;
  };
}

/** 테스트: 요청 간격과 기다림을 바꾼다(실제 간격이면 테스트가 몇 분씩 걸린다) */
function _pace(over: Partial<Record<LookupService, Partial<(typeof PACE)[LookupService]>>>) {
  for (const [service, value] of Object.entries(over) as Array<[LookupService, Partial<(typeof PACE)[LookupService]>]>) Object.assign(PACE[service], value);
}

/** 테스트: 줄이 비었고 묻는 중인 것이 없는지(쓸 수 없는 AcoustID 칸에 남은 것은 기다리는 것이 아니다) */
const _idle = () => [...lanes.entries()].every(([service, lane]) => !lane.running && !lane.timer && ((service === "acoustid" && !acoustidOn()) || (!lane.fresh.size && !lane.backlog.size))) && scan === null;

export { watchTrackLookups, wantLookups, acoustidOn, acoustidBlock, onAcoustidChanged, _pace, _idle };
export type { AcoustidBlock };
