// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 곡 정보 외부 조회의 큐. 서비스마다 간격을 두고 하나씩 조회하고, 결과를 저장한 뒤 그 조회를 쓰는 항목을 다시 판정한다.
// 실행하지 못한 조회(속도 제한이나 과부하, 실패)는 버리지 않고 큐에 남긴다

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

/** 서비스마다의 간격(ms). 속도 제한이나 과부하, 실패 뒤의 기다림은 두 배씩 최대까지 늘린다. dayCap: 자동재생과 합친 하루 요청 수 상한(UTC 날짜) */
const PACE: Record<LookupService, { gapMs: number; busyMs: number; busyMaxMs: number; failMs: number; failMaxMs: number; dayCap: number | null }> = {
  musicbrainz: { gapMs: 1_500, busyMs: 5_000, busyMaxMs: MINUTE, failMs: MINUTE, failMaxMs: 30 * MINUTE, dayCap: null },
  itunes: { gapMs: 3_500, busyMs: MINUTE, busyMaxMs: 30 * MINUTE, failMs: MINUTE, failMaxMs: 30 * MINUTE, dayCap: null },
  vocadb: { gapMs: 3_000, busyMs: 30_000, busyMaxMs: 30 * MINUTE, failMs: MINUTE, failMaxMs: 30 * MINUTE, dayCap: 300 },
  acoustid: { gapMs: 1_000, busyMs: 5_000, busyMaxMs: MINUTE, failMs: MINUTE, failMaxMs: 30 * MINUTE, dayCap: null },
};
const NAMES: Record<LookupService, string> = { musicbrainz: "MusicBrainz", itunes: "iTunes", vocadb: "VocaDB", acoustid: "AcoustID" };
/** 속도 제한이나 과부하 응답이 이만큼 이어지면 경고 */
const BUSY_WARN_MS = 10 * MINUTE;
/** 기다리는 조회를 다시 찾는 간격과 한 번에 보는 수 */
const SCAN_EVERY_MS = 6 * 60 * MINUTE;
const SCAN_PAGE = 500;
/** 다운로드 중인 항목의 AcoustID 조회를 보류하는 시간(ms). 다운로드가 끝나면 그 전에 다시 넣는다 */
const PARK_MS = 10 * MINUTE;
/** 한 항목의 지문 만들기가 이만큼 이어서 실패하면 그 항목은 결과 없음으로 쓴다(파일 하나 때문에 서비스별 큐가 계속 쉬지 않게) */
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

/** 조회 한 번의 결과. 서비스의 응답에 AcoustID만의 것(키 거절, 요청을 보내지 못한 것)을 더했다 */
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

// AcoustID를 쓸 수 있는지 판별하는 상태. on: 판정에 마지막으로 알린 값
const acoustidState = { chromaprint: false, rejectedKey: null as string | null, appRejected: false, on: false, warned: new Set<string>() };
// 지문을 만드는 ffmpeg(테스트가 교체한다)
let runFingerprint: Run | undefined;
// 다운로드 중이라 보류한 AcoustID 조회
const parked = new Map<string, { timer: ReturnType<typeof setTimeout>; first: boolean }>();
// 항목마다 지문 만들기가 이어서 실패한 횟수
const envFails = new Map<string, number>();
const acoustidListeners = new Set<(on: boolean) => void>();

/** AcoustID를 못 쓰는 이유(상태 탭에 보인다) */
type AcoustidBlock = "no-key" | "no-app-key" | "no-chromaprint" | "rejected" | "app-rejected";

/** 쓸 수 있으면 null */
function acoustidBlock(): AcoustidBlock | null {
  const key = config.listening.acoustidUserKey;
  if (!key) return "no-key";
  if (!acoustid.hasAppKey()) return "no-app-key";
  if (!acoustidState.chromaprint) return "no-chromaprint";
  if (acoustidState.appRejected) return "app-rejected";
  return acoustidState.rejectedKey === key ? "rejected" : null;
}

const acoustidOn = () => !!rejudge && acoustidBlock() === null;

/** AcoustID를 쓸 수 있는지가 바뀌면 호출한다. 떼는 함수를 돌려준다 */
function onAcoustidChanged(listener: (on: boolean) => void): () => void {
  acoustidListeners.add(listener);
  return () => acoustidListeners.delete(listener);
}

// 운영자가 고칠 수 있는 이유만 실행마다 한 번 남긴다(키 거절은 거절한 자리에서 남긴다)
function warnAcoustid() {
  const why = acoustidBlock();
  if (!rejudge || (why !== "no-app-key" && why !== "no-chromaprint") || acoustidState.warned.has(why)) return;
  acoustidState.warned.add(why);
  log.warn(why === "no-app-key" ? L.player.acoustidNoAppKey() : L.player.acoustidNoChromaprint());
}

// force: 바뀌지 않아도 알린다(기동. 꺼진 채 떠도 지난 실행에서 AcoustID를 기다리던 항목이 이름 찾기로 가게)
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

// 여러 항목이 같은 조회를 기다리므로 그사이 응답이 왔을 수 있다. 조회할 수 없었던 것은 다시 조회한다(그사이 캐시 파일이 생겼을 수 있다)
function answered(key: string, now: number) {
  const row = lookupReader()(key);
  return row !== null && !isUnavailable(row) && (row.retryAt === null || row.retryAt > now);
}

// front: 다음에 바로 다시 조회한다
function putBack(lane: Lane, key: string, first: boolean, front: boolean) {
  const queue = first ? lane.fresh : lane.backlog;
  const next = front ? new Set([key, ...queue]) : queue.add(key);
  if (first) lane.fresh = next;
  else lane.backlog = next;
}

function capped(service: LookupService, lane: Lane, key: string, first: boolean, now: number): boolean {
  const cap = PACE[service].dayCap;
  if (cap === null || callsToday(service) < cap) return false;
  putBack(lane, key, first, true);
  if (lane.cappedDay !== dayOf(now)) log.info(L.player.trackLookupDailyCap({ service: NAMES[service], cap }));
  lane.cappedDay = dayOf(now);
  lane.wakeAt = (dayOf(now) + 1) * 86_400_000;
  return true;
}

// 서비스별 큐 전체를 멈추지 않게 그 항목만 보류한다. 다운로드가 끝나면(cached) 먼저 다시 넣는다
function park(key: string, first: boolean) {
  if (parked.has(key)) return;
  const timer = setTimeout(() => {
    parked.delete(key);
    wantLookups([key], first);
  }, PARK_MS).unref();
  parked.set(key, { timer, first });
}

type Asked = { service: LookupService; lane: Lane; key: string; first: boolean };

// 조회는 큐에 남는다. 키를 다시 입력하면 이어서 조회한다
function rejected({ lane, key, first }: Asked, by: acoustid.Rejected["by"]) {
  putBack(lane, key, first, true);
  if (by === "user") acoustidState.rejectedKey = config.listening.acoustidUserKey;
  else acoustidState.appRejected = true;
  log.warn(by === "user" ? L.player.acoustidKeyRejected() : L.player.acoustidAppKeyRejected());
  acoustidChanged();
}

function busy({ service, lane, key, first }: Asked, retryAfterMs: number | null, now: number) {
  putBack(lane, key, first, true);
  lane.busySince ??= now;
  lane.wakeAt = now + (retryAfterMs ?? lane.busyWait);
  lane.busyWait = Math.min(lane.busyWait * 2, PACE[service].busyMaxMs);
  if (now - lane.busySince >= BUSY_WARN_MS) lane.failure.fail("busy");
}

function failed({ service, lane, key, first }: Asked, why: string | LogText, now: number) {
  putBack(lane, key, first, false);
  lane.wakeAt = now + lane.failWait;
  lane.failWait = Math.min(lane.failWait * 2, PACE[service].failMaxMs);
  lane.failure.fail(why);
}

function record({ key, first }: Asked, answer: Parameters<typeof putLookup>[1], now: number) {
  const targets = putLookup(key, answer, now, (misses) => retryAtOf(misses, now));
  if (targets.length) rejudge?.(targets, first);
}

function envFailed(asked: Asked, why: LogText, now: number) {
  const fails = (envFails.get(asked.key) ?? 0) + 1;
  failed(asked, why, now);
  if (fails < ENV_FAILS_PER_ITEM) return void envFails.set(asked.key, fails);
  envFails.delete(asked.key);
  asked.lane.fresh.delete(asked.key);
  asked.lane.backlog.delete(asked.key);
  record(asked, { status: "none" }, now);
}

// 요청을 보내지 않았으니 간격, 속도 제한이나 과부하, 실패 상태는 그대로 둔다(앞 요청이 정한 기다림을 지우지 않게)
function settleUnsent(asked: Asked, result: { kind: "downloading" | "unavailable" | "silent" }, now: number) {
  envFails.delete(asked.key);
  if (result.kind === "downloading") return park(asked.key, asked.first);
  record(asked, { status: result.kind === "unavailable" ? "unavailable" : "none" }, now);
}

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
    // 결과를 저장하지 못했다(DB 잠김 등)
    lane.running = false;
    putBack(lane, key, first, false);
    lane.wakeAt = Date.now() + lane.failWait;
    lane.failure.fail(messageOf(error));
  } finally {
    if (lane.fresh.size || lane.backlog.size) wake(service, lane);
  }
}

/** 판정이 기다리는 조회를 큐에 넣는다. fresh: 먼저 조회한다. 기동 전에는 넣지 않는다(기동하면 저장된 것에서 찾는다) */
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

// 막 재생된 항목이라 먼저 조회한다
function cached(audioKey: string) {
  const key = ACOUSTID + audioKey;
  const was = parked.get(key);
  if (was) {
    clearTimeout(was.timer);
    parked.delete(key);
  }
  if (was || isUnavailable(lookupReader()(key))) wantLookups([key], true);
}

// 한 페이지씩 다음 틱에 찾는다(봇 스레드를 오래 막지 않게)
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

/** 기동. again: 조회 결과를 쓰는 항목을 다시 판정한다. chromaprint: ffmpeg에 소리 지문 출력이 있다. fingerprint: 테스트의 ffmpeg. 떼는 함수를 돌려준다 */
function watchTrackLookups(again: (targets: string[], first: boolean) => void, { chromaprint = false, fingerprint }: { chromaprint?: boolean; fingerprint?: Run } = {}): () => void {
  rejudge = again;
  acoustidState.chromaprint = chromaprint;
  runFingerprint = fingerprint;
  for (const service of Object.keys(PACE) as LookupService[]) lanes.set(service, laneOf(service));
  unhook = [
    onCached(cached),
    onServiceKeysChanged((service) => {
      if (service !== "acoustid") return;
      // 같은 키를 다시 넣어도 한 번은 다시 조회한다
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

/** 테스트: 간격과 기다림을 바꾼다 */
function _pace(over: Partial<Record<LookupService, Partial<(typeof PACE)[LookupService]>>>) {
  for (const [service, value] of Object.entries(over) as Array<[LookupService, Partial<(typeof PACE)[LookupService]>]>) Object.assign(PACE[service], value);
}

/** 테스트: 큐가 비었고 조회 중인 것이 없는지(못 쓰는 AcoustID 큐에 남은 것은 빼고) */
const _idle = () => [...lanes.entries()].every(([service, lane]) => !lane.running && !lane.timer && ((service === "acoustid" && !acoustidOn()) || (!lane.fresh.size && !lane.backlog.size))) && scan === null;

export { watchTrackLookups, wantLookups, acoustidOn, acoustidBlock, onAcoustidChanged, _pace, _idle };
export type { AcoustidBlock };
