// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// yt-dlp 실행. 플레이어 클라이언트를 바꿔 가며 재시도하고, 쿠키로 한 번 더 시도한다.

import logger from "../../infra/log/logger.ts";
const log = logger.child({ category: "youtube" });
import * as links from "../../rules/links.ts";
// yt-dlp는 ytdlp-spawn으로만 띄운다. 바로 띄우면 그 yt-dlp(와 그 자식 ffmpeg)를 추적하지 못해 좀비가 남는다.
import ytdlp from "../ytdlp-spawn.ts";

import type { YtDlpFlags as Flags, RunYtDlp } from "../ytdlp-spawn.ts";
import { argList } from "../ytdlp-options.ts";

/** forceCookies를 받아 yt-dlp 옵션을 만든다(연령 제한이면 쿠키를 붙여 다시 만든다) */
type BuildOptions = (forceCookies: boolean) => Flags;
import * as externalCaches from "../../store/external-caches.ts";
import * as cookieJar from "../../store/cookie-jar.ts";
import { assertAgeAllowed, markedAgeRestricted } from "../age-gate.ts";
import { codedError, codeOf, messageOf } from "../../rules/error-kind.ts";
import { NEEDS_POT, playerClients } from "./clients.ts";
import * as auth from "./auth.ts";
import * as errors from "./errors.ts";
import * as recentInfo from "./recent-info.ts";
import fs from "node:fs";
import path from "node:path";
import { clearOutput, familyOf } from "../ytdlp-spawn.ts";
import { L } from "../../infra/log/text.ts";
import { logTextError } from "../../infra/log/log-text.ts";
// 어긋난 미디어 주소를 다시 받기 전에 잠깐 쉰다. 곧바로 다시 요청하면 같은 것을 받기 쉽다.
const STALE_RETRY_MS = 700;
// 미디어 주소가 403으로 막히면 같은 클라이언트로 주소를 새로 받아 시도하는 횟수(첫 시도 포함).
// 유튜브가 추출마다 무작위로 막힌 주소를 줘서 새로 받으면 대부분 풀린다. 클라이언트를 바꾸는 것보다 빠르다
const MEDIA_TRIES = 3;

/** 음원 포맷 선택. 오디오 전용이 없으면 영상이 섞인 것도 받는다. 시도마다 좁히고 넓히는 것은 formatFor가 한다 */
const AUDIO_FORMAT = "bestaudio/best";
// 영상이 섞인 포맷은 작은 것부터 선택한다(해상도가 달라도 소리는 같은 AAC다)
const SMALL_VIDEO = ["res:360"] as unknown as Flags["formatSort"];

/**
 * yt-dlp 호출을 연령 제한 폴백과 함께 실행.
 *  - 해당 videoId가 이미 연령 제한으로 알려져 있으면 처음부터 쿠키 사용(실패 시도 생략 → 영상당 실패 1회 보장). 쿠키가 없으면 호출하지 않고 거절.
 *  - 평상시(bgutil) 시도가 연령 제한으로 실패하면 videoId를 기록하고(쿠키, 판정과 상관없이) 쿠키로 1회 재시도.
 *  - 틀어도 되는 곳이 아니면(운영자가 껐거나 서버가 연령 제한 채널에서만인데 아닌 채널) 둘 다 하지 않고 거절한다(sources/age-gate).
 * exec: yt-dlp를 실행하는 함수. 생략하면 실제 구현(ytdlp-spawn)
 */
async function runYtDlp(url: string, buildOptions: BuildOptions, exec: RunYtDlp = ytdlp): Promise<unknown> {
  const videoId = links.extractVideoId(url);
  const known = markedAgeRestricted(videoId);
  if (known && videoId) {
    assertAgeAllowed(videoId);
    if (!auth.cookiesConfigured()) throw codedError("yt-age-no-cookies", L.youtube.ageRestrictedNoCookies({ videoId }));
  }

  try {
    return await _runWithClients(url, buildOptions, known, exec);
  } catch (error) {
    if (!known && videoId && errors.isAgeRestrictedError(error)) return await _retryWithCookies(url, videoId, buildOptions, exec, error);

    // 서명된 미디어 주소가 어긋난 경우. 한 번 더 받아 새 주소를 얻는다.
    // 클라이언트 목록을 안 쓰는 설치에서는 이 재시도가 유일한 회복 수단이다.
    if (errors.isStaleMediaError(error)) {
      log.warn({ tags: ["retry"] }, L.youtube.staleMediaReextract({ target: videoId || url }));
      await new Promise((done) => setTimeout(done, STALE_RETRY_MS));
      // 다운로드면 받다 만 파일을 지운다(다시 받을 때 포맷이 다르면 이어 붙인 파일이 깨진다)
      const output = buildOptions(known).output;
      if (output) clearOutput(output);
      return await _runWithClients(url, buildOptions, known, exec, true);
    }

    throw error;
  }
}

/** 처음 알게 된 연령 제한. 적어 두고(다음부터 캐시로 틀 때도 판정한다), 틀어도 되는 곳이 아니면 거절, 쿠키가 있으면 쿠키로 한 번 더, 없으면 그 실패 그대로 */
async function _retryWithCookies(url: string, videoId: string, buildOptions: BuildOptions, exec: RunYtDlp, error: unknown): Promise<unknown> {
  try {
    externalCaches.markAgeRestricted(videoId);
  } catch (error) {
    if (codeOf(error) === "DB_NOT_OPEN") throw error;
    log.warn(L.youtube.ageMarkFailed({ videoId, error: messageOf(error) }));
  }
  assertAgeAllowed(videoId, error);
  if (!auth.cookiesConfigured()) throw error;
  log.warn({ tags: ["retry", "fallback"] }, L.youtube.ageRestrictedRetryCookies({ videoId }));
  return await _runWithClients(url, buildOptions, true, exec, true);
}

/**
 * player_client를 순서대로 시도한다. 지정이 없으면 호출 한 번으로 끝.
 *
 * 클라이언트 탓으로 보이는 실패에서만 다음으로 넘어가고 빈도를 기록한다. 영상이 없어졌거나
 * 연령 제한이거나 네트워크가 끊긴 것은 클라이언트 잘못이 아니므로 그대로 위로 예외를 던진다.
 * 그걸 섞어 세면 멀쩡한 클라이언트가 제외된다. 쿠키를 못 받아 건너뛴 클라이언트는 세지 않고 다음으로 간다.
 * 미디어 주소가 막힌 것은 같은 클라이언트로 다시 받아 보고, 끝내 막혔을 때 실패 한 번으로 센다.
 * 쿠키 없는 클라이언트 시도는 오디오 전용만 받는다(SABR이 걸리면 영상이 섞인 포맷만 남는 클라이언트가 있다). 마지막 시도, 쿠키 시도는 무엇이든 받는다.
 * retry: 재시도다. 첫 시도 뒤의 시도도 재시도라 yt-dlp 대기열의 맨 앞에 선다(곡 찾기 하나가 대기열 끝을 여러 번 기다리지 않게)
 */
async function _runWithClients(url: string, buildOptions: BuildOptions, forceCookies: boolean, exec: RunYtDlp, retry = false): Promise<unknown> {
  const table = playerClients();
  const clients = table.idle ? [] : table.list();

  if (clients.length === 0) {
    if (!table.idle) table.noteExhausted(); // 지정은 했는데 전부 제외됨
    return _runOnce(url, formatFor(buildOptions(forceCookies), false), null, exec, retry);
  }

  let lastError: unknown = null;
  // 다운로드를 다른 클라이언트로 다시 받기 전에 받다 만 파일을 지운다(클라이언트마다 고르는 포맷이 달라 이어 붙인 파일이 깨진다)
  const output = buildOptions(forceCookies).output;
  const fresh = () => {
    if (output) clearOutput(output);
  };
  for (let i = 0; i < clients.length; i++) {
    const client = clients[i];
    if (i > 0) fresh();
    const options = formatFor(buildOptions(forceCookies), !forceCookies);
    try {
      const once = (again: boolean) => _runOnce(url, options, client, exec, again || retry || i > 0);
      // 쿠키 시도는 되풀이하지 않는다(계정으로 가는 요청을 늘리지 않게)
      const result = await (forceCookies ? once(false) : _withFreshMedia(client, once, fresh));
      if (!forceCookies) requireAudioOnly(result, options);
      table.record(client, true);
      return result;
    } catch (error) {
      const next = clients[i + 1];
      if (errors.isSkippedClientError(error)) {
        lastError = error;
        log.debug(L.youtube.clientSkippedNoCookies({ client, next: next ?? null }));
        continue;
      }
      if (!errors.isClientFault(error)) throw error; // 영상, 네트워크 문제. 클라이언트 바꿔봐야 소용없다
      lastError = error;
      table.record(client, false);
      log.warn({ tags: ["fallback"] }, L.youtube.clientFailed({ client, reason: errors.faultReason(error), next: next ?? null }));
    }
  }

  // 지정한 것이 다 안 됐다. yt-dlp 기본값에 한 번 맡겨 본다(yt-dlp가 유지보수하는 기본값이 더 나을 수 있다).
  log.warn({ tags: ["fallback"] }, L.youtube.clientsExhaustedDefault());
  fresh();
  try {
    return await _runOnce(url, formatFor(buildOptions(forceCookies), false), null, exec, true);
  } catch (error) {
    log.debug(L.youtube.defaultClientFailed({ error: errors.briefError(error, 1) }));
    throw lastError; // 원인 파악에는 클라이언트별 실패가 더 유용하다
  }
}

/** 미디어 주소가 403으로 막히면 다운로드하다 만 파일을 삭제(fresh)하고 같은 클라이언트로 다시 실행한다. MEDIA_TRIES번 모두 막히거나 다른 실패면 예외를 던진다 */
async function _withFreshMedia(client: string, once: (again: boolean) => Promise<unknown>, fresh: () => void): Promise<unknown> {
  for (let tries = 1; ; tries++) {
    try {
      return await once(tries > 1);
    } catch (error) {
      if (tries >= MEDIA_TRIES || !errors.isMediaBlocked(error)) throw error;
      log.info({ tags: ["retry"] }, L.youtube.mediaBlockedRetry({ client, tries: tries + 1, max: MEDIA_TRIES }));
      fresh();
    }
  }
}

/**
 * 시도에 맞춘 포맷 선택. AUDIO_FORMAT을 쓰는 실행만 바꾼다.
 * audioOnly: 오디오 전용만 받는다. 다운로드는 선택을 좁히고(라이브는 받지 않는다), 정보 추출은 선택된 것을 requireAudioOnly가 본다(라이브는 오디오 전용이 없다).
 * 아니면 영상이 섞인 것도 받되 작은 것부터
 */
function formatFor(options: Flags, audioOnly: boolean): Flags {
  if (options.format !== AUDIO_FORMAT) return options;
  if (!audioOnly) return { ...options, formatSort: SMALL_VIDEO };
  return options.dumpSingleJson ? options : { ...options, format: "bestaudio" };
}

/** 정보 추출이 영상이 섞인 포맷을 선택했으면(라이브가 아닌데) 그 클라이언트의 실패로 친다 */
function requireAudioOnly(result: unknown, options: Flags) {
  if (options.format !== AUDIO_FORMAT || !options.dumpSingleJson) return;
  const info = result as { vcodec?: string | null; format_id?: string; is_live?: boolean; live_status?: string } | null;
  if (!info?.vcodec || info.vcodec === "none") return;
  if (info.is_live || info.live_status === "is_live" || info.live_status === "is_upcoming") return;
  throw Object.assign(logTextError(L.youtube.noAudioOnlyFormat({ formatId: info.format_id ?? null })), { code: errors.NO_AUDIO_ONLY });
}

/**
 * 한 번 호출 + 경고 훑기.
 * 호출부가 유튜브 추출기 인자(youtube:…)를 직접 넘겼으면 그쪽이 이긴다. 명시적 지정을 폴백이 덮지 않는다. 다른 추출기 인자(POToken 주소 등)에는 이어 붙인다.
 * 클라이언트를 하나씩만 넘긴다. 여러 개 넘기면 yt-dlp가 전부 호출해 포맷을 병합할 뿐 폴백하지 않는다(clients.ts).
 */
async function _runOnce(url: string, options: Flags, client: string | null, exec: RunYtDlp = ytdlp, retry = false): Promise<unknown> {
  const own = argList(options.extractorArgs);
  const clientArg = `youtube:player_client=${client ?? ""}`;
  const opts = client && !own.some((arg) => arg.startsWith("youtube:")) ? { ...options, extractorArgs: own.length ? [...own, clientArg] : clientArg } : options;
  // 대시보드에 입력한 쿠키는 이 실행만의 파일로 복호화해 넘기고, 끝나면 yt-dlp가 갱신한 쿠키를 다시 저장하고 파일을 삭제한다(store/cookie-jar)
  const held = opts.cookies === cookieJar.JAR ? cookieJar.checkout() : null;
  const sent = opts.cookies === cookieJar.JAR ? { ...opts, cookies: held?.file } : opts;
  if (sent.cookies === undefined) delete sent.cookies;
  try {
    const result = await exec(url, sent, retry ? { retry } : undefined);
    _inspectWarnings((result as { _stderr?: string } | null)?._stderr, client);
    return result;
  } finally {
    if (held) cookieJar.release(held);
  }
}

// POToken을 쓰는데도 토큰을 받지 못한 클라이언트와 마지막으로 알린 시각(곡마다 되풀이되지 않게 클라이언트마다 POT_TOLD_MS에 한 번만 알린다)
const potTold = new Map<string, number>();
const POT_TOLD_MS = 60 * 60_000;
function potMissing(client: string, now: number) {
  if (now - (potTold.get(client) ?? -Infinity) < POT_TOLD_MS) return;
  potTold.set(client, now);
  log.warn(L.youtube.potMissing({ who: client }));
}

/**
 * 성공했어도 경고는 볼 값어치가 있다. 특히 "POToken이 필요하다"는, 안 쓰던 클라이언트가
 * 쓰기 시작했다는 신호다. 유튜브 정책 변경을 가장 먼저 알 수 있는 지점이다.
 */
function _inspectWarnings(stderr: unknown, client: string | null, { pot = auth.potEnabled(), now = Date.now() } = {}) {
  if (!stderr) return;
  for (const line of String(stderr).split("\n")) {
    if (!/^WARNING/i.test(line)) continue;
    // yt-dlp가 모르는 이름은 실패가 아니라 기본 클라이언트로 조용히 떨어져 성공한다.
    // 그러면 폴백 루프가 첫 항목에서 끝나 뒤 목록이 모두 쓸모없어지므로 알린다.
    const skipped = line.match(/Skipping unsupported client "?([\w-]+)"?/i);
    if (skipped) {
      log.warn(L.youtube.clientUnsupported({ client: skipped[1] }));
      continue;
    }
    if (/require[sd]? a .*PO Token|PO Token which was not provided/i.test(line)) {
      // 요구한 클라이언트 이름은 경고 본문에 적혀 온다("web_creator client https formats require...").
      // 지정한 값을 쓰면 안 된다. 연령 제한 영상에서는 설정하지 않은 web_creator가
      // yt-dlp 판단으로 끼어들기 때문에, 지정값으로 찍으면 엉뚱한 이름이 남는다.
      const named = line.match(/\b([a-z][\w-]*) client\b/i);
      const asked = named ? named[1] : client;
      const who = asked || L.youtube.defaultClient();
      const known = NEEDS_POT.includes(asked ?? "");
      if (!known) log.warn({ tags: ["youtube-change"] }, L.youtube.potRequiredUnexpected({ who }));
      else if (pot) potMissing(asked!, now);
      else log.debug(L.youtube.potRequiredKnown({ who }));
      continue;
    }
    log.debug(L.youtube.ytdlpWarning({ clientSuffix: client ? ` (${client})` : "", line: line.replace(/^WARNING:\s*/i, "").trim() }));
  }
}

// 캐시된 정보로 다운로드하다 실패했을 때 추출부터 다시 할 원인: 다운로드 자체가 실패했다(낡은 주소, 요청 제한, 연결, 멎음). 변환 실패, 종료 중은 다시 해도 같다
const FETCH_FAILED = new Set(["stale-media", "rate-limited", "network-error"]);

/**
 * 유튜브 음원 다운로드(buildOptions의 output으로). 캐시된 영상 정보(recent-info)가 있으면 다시 추출하지 않고 그것으로 한 번 다운로드한다
 * (--load-info-json. 불러온 정보에는 클라이언트 바꾸기, 낡은 주소 다시 받기, 쿠키가 소용없어 그 길을 타지 않는다).
 * 다운로드가 실패하면 받다 만 파일을 지우고 추출부터 다시 한다. 끝나면(성공, 실패) 캐시된 정보를 지운다(다음부터는 캐시 파일로 튼다)
 */
async function downloadAudio(url: string, buildOptions: BuildOptions, exec: RunYtDlp = ytdlp): Promise<unknown> {
  const id = links.extractVideoId(url);
  try {
    const known = id ? recentInfo.recall(id, { forDownload: true }) : null;
    const output = buildOptions(false).output;
    if (known && output) {
      const done = await fromInfo(known, buildOptions(false), output, exec);
      if (done) return done.result;
    }
    return await runYtDlp(url, buildOptions, exec);
  } finally {
    if (id) recentInfo.forget(id);
  }
}

// 캐시된 정보로 한 번 다운로드한다. 다운로드가 실패했으면 출력 파일 그룹을 지우고 null(추출부터 다시 하게), 그 밖의 실패면 예외를 던진다
async function fromInfo(info: unknown, options: Flags, output: string, exec: RunYtDlp): Promise<{ result: unknown } | null> {
  const { dir, stem } = familyOf(output);
  // 출력 파일 그룹 안에 둔다(임시 파일 정리, 멎은 다운로드 감시가 그대로 적용된다)
  const file = path.join(dir, `${stem}.load.json`);
  // 불러온 정보에서 포맷을 다시 선택한다. 추출 때의 선택과 같게, 오디오 전용이 없으면 작은 영상부터
  const { cookies: _cookies, cookiesFromBrowser: _browser, ...flags } = formatFor(options, false);
  try {
    fs.writeFileSync(file, JSON.stringify(info));
    return { result: await exec("", { ...flags, loadInfoJson: file }) };
  } catch (error) {
    if (!FETCH_FAILED.has(String((error as { code?: unknown } | null)?.code))) throw error;
    const line = L.youtube.cachedInfoDownloadFailed({ error: errors.briefError(error, 1) });
    if (codeOf(error) === "stale-media") log.debug(line);
    else log.warn(line);
    clearOutput(output);
    return null;
  } finally {
    fs.rmSync(file, { force: true });
  }
}

export { AUDIO_FORMAT, runYtDlp, downloadAudio, _runWithClients, _runOnce, _inspectWarnings };
export type { BuildOptions };
