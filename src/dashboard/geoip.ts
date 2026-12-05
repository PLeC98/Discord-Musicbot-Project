// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// IP 위치 DB(DB-IP City Lite, MMDB, CC BY 4.0, 위치를 표시하는 화면에 출처 링크를 단다). 로그인한 기기 목록이 공인 주소의 도시, 지역, 나라를 조회한다(login-devices).
// 실행 파일이 아니라 숫자 표라 버전을 고정하지 않고 봇이 다운로드한다: database/geoip/dbip-city-lite-YYYY-MM.mmdb(버전은 파일 이름).
//   자동(GEOIP_AUTO_UPDATE): 가진 버전이 이번 달이 아니면 하루에 한 번 이번 달 버전에 HEAD 요청만 보내고, 있으면 다운로드한다.
//   수동: 운영자 패널의 확인(이번 달, 지난달 중 가장 새 버전), 업데이트.
// 다운로드: 임시 파일에 압축을 풀며 받고 → 열어서 읽히는지 확인 → 옛 버전을 삭제하고 이름을 바꾼다. 실패하면 쓰던 파일을 그대로 쓴다.
// 읽기: 파일 전체를 메모리에 올린다(약 130MB). 목록을 볼 때만 올리고 한동안 쓰지 않으면 내린다.
// 끄면(GEOIP_ENABLED) 받지도 읽지도 않는다. 받은 파일은 삭제하지 않는다

import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import maxmind, { type CityResponse, type Reader } from "maxmind";
import config from "../config/index.ts";
import logger from "../infra/log/logger.ts";
import { httpFor } from "../infra/http.ts";
import { PROJECT } from "../infra/project-paths.ts";
import { onTunablesChanged } from "../config/tunables-changed.ts";
import { repeatingFailure } from "../infra/repeating-failure.ts";
import { codeOf, errorProblem, messageOf } from "../rules/error-kind.ts";
import { rule, type RuleProblem } from "../rules/rule-problem.ts";
import { logRuleLine } from "../rules/text/index.ts";
import type { DevicePlace } from "./contract/identity.ts";
import { nameFor, type Language } from "../rules/languages.ts";
import type { GeoipCheck, GeoipStatus } from "./contract/admin.ts";
import { L } from "../infra/log/text.ts";
import { logTextError } from "../infra/log/log-text.ts";
import { ruleLogText } from "../rules/text/index.ts";
const log = logger.child({ category: "dashboard", sub: "geoip" });

const http = httpFor("dbip");
let DIR = path.join(PROJECT.database, "geoip");
const FILE = /^dbip-city-lite-(\d{4}-\d{2})\.mmdb$/;
const urlOf = (version: string) => `https://download.db-ip.com/free/dbip-city-lite-${version}.mmdb.gz`;
/** 자동 확인 간격 */
const CHECK_EVERY_MS = 24 * 60 * 60_000;
/** 기동 뒤 첫 자동 확인(기동을 늦추지 않게) */
const FIRST_CHECK_MS = 60_000;
/** 쓰지 않으면 내리는 시간 */
const IDLE_MS = 10 * 60_000;

/** 파일을 여는 것(테스트는 가짜를 넘긴다: 작은 MMDB를 만들 도구가 없다) */
type Open = (file: string) => Promise<Pick<Reader<CityResponse>, "get" | "metadata">>;
let open: Open = (file) => maxmind.open<CityResponse>(file);

let reader: Pick<Reader<CityResponse>, "get" | "metadata"> | null = null;
let readerVersion: string | null = null;
let idleTimer: NodeJS.Timeout | null = null;
let job: GeoipStatus["job"] = "idle";
let progress: { received: number; total: number | null } | null = null;
let lastError: RuleProblem | null = null;
let busy: Promise<unknown> | null = null;
const folderFailure = repeatingFailure({ error: (line) => log.warn(line), info: (line) => log.info(line) }, L.dashboard.geoipFolderRead());
const statFailure = repeatingFailure({ error: (line) => log.warn(line), info: (line) => log.info(line) }, L.dashboard.geoipFileStat());
const loggedErrors = new WeakSet<object>();
const markLogged = (error: unknown) => {
  if (error && typeof error === "object") loggedErrors.add(error);
};
const alreadyLogged = (error: unknown) => Boolean(error && typeof error === "object" && loggedErrors.has(error));

/** 이번 달, 지난달(YYYY-MM, UTC) */
function monthsNow(now = new Date()) {
  const ym = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  return [ym(now), ym(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)))];
}

/** 가진 버전들(새 것부터) */
function versionsOnDisk(): string[] {
  try {
    const versions = fs
      .readdirSync(DIR)
      .flatMap((name) => FILE.exec(name)?.[1] ?? [])
      .sort()
      .reverse();
    folderFailure.ok();
    return versions;
  } catch (error) {
    // 폴더가 아직 없다(다운로드한 적이 없다)
    if (codeOf(error) !== "ENOENT") folderFailure.fail(L.dashboard.geoipFolderFailure({ dir: DIR, reason: codeOf(error) ?? messageOf(error) }));
    return [];
  }
}

const fileOf = (version: string) => path.join(DIR, `dbip-city-lite-${version}.mmdb`);
const current = () => versionsOnDisk()[0] ?? null;

function status(): GeoipStatus {
  const version = current();
  let bytes: number | null = null;
  if (version) {
    try {
      bytes = fs.statSync(fileOf(version)).size;
      statFailure.ok();
    } catch (error) {
      // 그새 새 버전으로 바뀌었다
      if (codeOf(error) !== "ENOENT") statFailure.fail(L.dashboard.geoipStatFailure({ file: fileOf(version), reason: codeOf(error) ?? messageOf(error) }));
      bytes = null;
    }
  }
  return { enabled: config.geoip.enabled, autoUpdate: config.geoip.autoUpdate, version, bytes, job, received: progress?.received ?? null, total: progress?.total ?? null, error: lastError };
}

function unload() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
  reader = null;
  readerVersion = null;
}

/** 목록을 그리기 전에 호출한다. 켜져 있고 파일이 있으면 올린다(이미 올렸으면 내릴 때를 미룬다). 쓸 수 있으면 true */
async function load(): Promise<boolean> {
  const version = current();
  if (!config.geoip.enabled || !version) {
    unload();
    return false;
  }
  if (!reader || readerVersion !== version) {
    try {
      reader = await open(fileOf(version));
      readerVersion = version;
    } catch (error) {
      log.warn(L.dashboard.geoipOpenFailed({ error: messageOf(error) }));
      unload();
      return false;
    }
  }
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(unload, IDLE_MS);
  idleTimer.unref();
  return true;
}

// DB 이름 중 해당 언어의 이름, 없으면 영어
const nameIn = (names: { en?: string } | undefined, language: Language) => nameFor(names, language) ?? names?.en ?? null;

/** 공인 주소의 위치. 올리지 않았거나 모르면 null. 이름은 사용자 언어(없으면 영어) */
function locate(ip: string, language: Language): DevicePlace {
  const hit = reader?.get(ip);
  if (!hit) return null;
  return { kind: "geo", city: nameIn(hit.city?.names, language), region: nameIn(hit.subdivisions?.[0]?.names, language), country: nameIn(hit.country?.names, language) };
}

/** 그 버전이 올라와 있으면 받는 크기, 없으면 null(HEAD 요청만 보낸다) */
async function sizeOf(version: string): Promise<number | null> {
  const res = await http.fetch(urlOf(version), { method: "HEAD", signal: AbortSignal.timeout(15_000) });
  if (!res.ok) {
    // 없는 버전이면 404. 다른 거절도 없는 버전으로 보되 원인을 남긴다
    if (res.status !== 404) log.warn(L.dashboard.geoipVersionCheckHttp({ version, status: res.status }));
    return null;
  }
  return Number(res.headers.get("content-length")) || 0;
}

/** 받을 수 있는 가장 새 버전(이번 달, 지난달) */
async function check(): Promise<GeoipCheck> {
  // 받는 중이면 그 표시를 덮지 않는다
  const mine = job === "idle";
  if (mine) job = "checking";
  try {
    for (const version of monthsNow()) {
      const size = await sizeOf(version);
      if (size !== null) return { current: current(), latest: version, size };
    }
    // 이번 달 것은 아직 없을 수 있지만 지난달 것까지 없으면 배포 주소가 바뀐 것일 수 있다
    log.warn(L.dashboard.geoipNoVersion({ versions: monthsNow().join(", ") }));
    return { current: current(), latest: null, size: null };
  } finally {
    if (mine) job = "idle";
  }
}

/** 그 버전을 받아 교체한다. 실패하면 예외를 던지고 쓰던 파일은 그대로 */
async function download(version: string) {
  fs.mkdirSync(DIR, { recursive: true });
  const temp = path.join(DIR, `.download-${process.pid}.mmdb`);
  job = "downloading";
  progress = { received: 0, total: null };
  try {
    const res = await http.fetch(urlOf(version), { signal: AbortSignal.timeout(30 * 60_000) });
    if (!res.ok || !res.body) throw logTextError(L.net.httpStatus({ status: res.status }));
    progress.total = Number(res.headers.get("content-length")) || null;
    const body = Readable.fromWeb(res.body as import("node:stream/web").ReadableStream<Uint8Array>);
    body.on("data", (chunk: Buffer) => {
      if (progress) progress.received += chunk.length;
    });
    await pipeline(body, createGunzip(), fs.createWriteStream(temp));
    // 읽히는지 본다(도시 DB 인지까지)
    const probe = await open(temp);
    if (!/City/i.test(probe.metadata.databaseType)) {
      const problem = rule("geoip-not-city", { type: probe.metadata.databaseType });
      throw Object.assign(new Error(logRuleLine(problem)), { problem });
    }
    unload();
    for (const old of versionsOnDisk()) fs.rmSync(fileOf(old), { force: true });
    fs.renameSync(temp, fileOf(version));
    lastError = null;
    log.info(L.dashboard.geoipDownloaded({ version, megabytes: Math.round(fs.statSync(fileOf(version)).size / 1e6) }));
  } catch (error) {
    lastError = errorProblem(error);
    log.warn(L.dashboard.geoipDownloadFailed({ error: ruleLogText(lastError) }));
    markLogged(error);
    throw error;
  } finally {
    job = "idle";
    progress = null;
    fs.rmSync(temp, { force: true });
  }
}

/** 하나씩만. 하는 중이면 그것을 기다린다 */
function once<T>(work: () => Promise<T>): Promise<T> {
  if (busy) return busy as Promise<T>;
  const run = work().finally(() => (busy = null));
  busy = run;
  return run;
}

/** 운영자의 업데이트: 가장 새 버전을 받는다. 이미 그 버전이면 받지 않는다. 받은 버전(없으면 null) */
const update = () =>
  once(async () => {
    // 받기 실패는 download가 남긴다
    const { latest } = await check().catch((error: unknown) => {
      log.warn(L.dashboard.geoipVersionCheckFailed({ error: messageOf(error) }));
      markLogged(error);
      throw error;
    });
    if (latest && latest !== current()) await download(latest);
    return current();
  });

/** 자동: 켜져 있고 자동 업데이트이고 가진 버전이 이번 달이 아니면, 이번 달 버전이 올라왔을 때 받는다(파일이 아예 없으면 지난달 버전이라도) */
async function autoCheck() {
  if (!config.geoip.enabled || !config.geoip.autoUpdate || busy) return;
  const [thisMonth, lastMonth] = monthsNow();
  const have = current();
  if (have === thisMonth) return;
  const probe = (version: string) =>
    sizeOf(version).catch((error: unknown) => {
      log.warn(L.dashboard.geoipVersionLookupFailed({ version, error: messageOf(error) }));
      markLogged(error);
      throw error;
    });
  try {
    await once(async () => {
      if ((await probe(thisMonth)) !== null) return download(thisMonth);
      if (!have && (await probe(lastMonth)) !== null) return download(lastMonth);
      log.debug(L.dashboard.geoipVersionNotYet({ version: thisMonth }));
    });
  } catch (error) {
    // 내일 다시 본다(원인은 probe, download가 남겼다)
    if (!alreadyLogged(error)) log.warn(L.dashboard.geoipFetchFailed({ error: messageOf(error) }));
  }
}

/** 기동 시 한 번. 받다 꺼진 임시 파일을 치우고 자동 확인을 건다(봇이 꺼지는 것을 막지 않는다). 위치 DB 설정을 바꾸면: 끄면 올린 것을 내리고, 켜면 바로 한 번 본다 */
function start() {
  try {
    for (const name of fs.readdirSync(DIR)) if (name.startsWith(".download-")) fs.rmSync(path.join(DIR, name), { force: true });
  } catch (error) {
    // 폴더가 아직 없다
    if (codeOf(error) !== "ENOENT") log.warn(L.dashboard.geoipTempRemoveFailed({ error: messageOf(error) }));
  }
  setTimeout(() => void autoCheck(), FIRST_CHECK_MS).unref();
  setInterval(() => void autoCheck(), CHECK_EVERY_MS).unref();
  let before = `${config.geoip.enabled}|${config.geoip.autoUpdate}`;
  onTunablesChanged(() => {
    const now = `${config.geoip.enabled}|${config.geoip.autoUpdate}`;
    if (now === before) return; // 다른 설정값을 저장했다
    before = now;
    if (!config.geoip.enabled) unload();
    else void autoCheck();
  });
}

// 테스트용: 폴더, 여는 함수를 바꾼다. 인자 없이 호출하면 실제 구현으로 되돌린다
function _use({ dir = path.join(PROJECT.database, "geoip"), opener = (file: string) => maxmind.open<CityResponse>(file) }: { dir?: string; opener?: Open } = {}) {
  DIR = dir;
  open = opener;
  unload();
  lastError = null;
}

export { status, load, locate, check, update, autoCheck, start, monthsNow, alreadyLogged, http as _http, _use };
