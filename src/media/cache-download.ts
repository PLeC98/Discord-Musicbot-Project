// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { codedError, codeOf, messageOf } from "../rules/error-kind.ts";
import config from "../config/index.ts";
import fsModule from "fs";
const fs = fsModule.promises;
import path from "path";
import crypto from "crypto";
import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "track" });
import { repeatingFailure } from "../infra/repeating-failure.ts";
import fsSync from "fs";
import { pipeline } from "stream/promises";
import * as audioConvert from "./convert.ts";
import { probeDurationSec } from "./ffmpeg/process.ts";
import { shownDuration } from "../rules/duration-shown.ts";
import * as versionOf from "./audio-version.ts";
import { readInfo } from "../sources/ytdlp-info.ts";
import * as youtubeSource from "../sources/youtube/index.ts";
import * as equivalent from "../sources/youtube/equivalent.ts";
import { openDirectInput, type DirectInput } from "./direct-input.ts";
import { applyTags } from "../sources/direct-tags.ts";
import * as Tags from "../sources/file-tags.ts";
import { bakeCover, type Cover } from "../sources/cover.ts";
import * as embeddedArt from "../sources/embedded-art.ts";
import type { CacheTags } from "./convert.ts";
import type { TagInfo } from "../rules/track-tags.ts";
import * as soundcloudSource from "../sources/soundcloud/index.ts";
import * as audioCache from "../store/audio-cache.ts";
import * as trackLookup from "../store/track-lookup.ts";
import * as SponsorBlock from "../sources/sponsor-block.ts";
import { leaveDeadPin } from "../sources/pinned-fallback.ts";
import { inputKind } from "../rules/input-kind.ts";
import { audioKeyOf } from "../rules/audio-key-of.ts";
import type { TrackInfo } from "../player/track.ts";

/** 다운로드하는 곡. 제목과 요청 키 말고는 없을 수 있다. 추가된 곡(TrackInfo)이 그대로 맞는다 */
type DownloadTrack = Pick<TrackInfo, "title" | "requestKey"> & Partial<TrackInfo>;
/** 음원 주소만 보는 판정 */
type HasAudio = Partial<TrackInfo> | null | undefined;
import { bestEffort } from "../infra/best-effort.ts";
import { logTitle } from "../infra/log/title.ts";
import { addDownloaded } from "../infra/download-meter.ts";
import { sec } from "../infra/log/seconds.ts";
import { L } from "../infra/log/text.ts";
import { logTextError, type LogText } from "../infra/log/log-text.ts";

// 다운로드에 호출하는 소스와 변환에서 여기서 호출하는 필드만
type Sources = {
  youtube: Pick<typeof youtubeSource, "downloadAudio" | "getYtDlpOptions">;
  soundcloud: Pick<typeof soundcloudSource, "download">;
  direct: { getStream(url: string): Promise<DirectInput> };
  convert: { toCacheOpus(srcFile: string, outFile: string, cache?: CacheTags): Promise<{ durationSec: number | null }> };
  tags: { fromFile(file: string): Promise<(TagInfo & { picture?: { data: Uint8Array } | null }) | null> };
  measure: { durationSec(file: string): Promise<number | null> };
  sponsor: { forTrack(track: DownloadTrack, guildId: string): Promise<unknown> };
  equivalent: { findYouTubeEquivalent(track: DownloadTrack, opts?: { skipPin?: boolean }): Promise<string | null>; reresolveYouTube(track: DownloadTrack): Promise<string | null> };
};
/** 다운로드하는 쪽 플레이어에서 읽는 필드 */
type Owner = { guild: { id: string }; currentTrack?: unknown };
/**
 * 진행 중인 다운로드: 최종 경로 → 끝나면 최종 경로를 주는 promise. 기다리는 쪽은 이 promise를 그대로 await 한다.
 * 프로세스 전역이다. 재생 경로와 예열뿐 아니라 서버끼리도 같은 맵을 봐야 같은 곡을 두 번 다운로드하지 않는다(캐시 파일 경로는 서버와 무관하다).
 *
 * 다운로드하는 동안에는 자기 임시 파일에만 쓰고 끝난 뒤 최종 경로로 옮긴다. 그래야 같은 곡이 겹쳐도
 * 서로의 작업 파일에 쓰지 않고, 실패 정리가 남의 파일을 삭제하지 않는다.
 */
const inFlight = new Map<string, Promise<string>>();

/**
 * 이 곡은 음원을 남에게서 빌려 와야 하는가. 음원 주소가 없는 곡, 곧 영상을 아직 못 찾은 스포티파이 곡뿐이다.
 *
 * 사운드클라우드는 DRM이 없고 제 음원을 주므로 여기 해당하지 않는다. 묶어 두면 `sc:` 키 안에
 * 유튜브 음원이 들어가, 같은 곡이 처음 틀 때와 캐시로 틀 때 서로 다른 녹음이 된다.
 * 조건문 안에 묻어 두면 다시 끼워 넣게 되므로 규칙에 이름을 준다.
 */
function needsBorrowedAudio(track: HasAudio): boolean {
  return !!track && !track.audioUrl;
}

/** 내 임시 경로. 같은 폴더여야 옮기기가 원자적이고, .opus여야 yt-dlp가 확장자를 바꾸지 않는다 */
function tempPathFor(filepath: string): string {
  const stem = path.basename(filepath, ".opus");
  return path.join(path.dirname(filepath), `${stem}.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}.opus`);
}

/** 내 임시 파일과 그 부스러기(.part, 조각, info.json)만 삭제한다. 남이 다운로드 중인 파일은 건드리지 않는다 */
function cleanTemp(tempPath: string, title?: string | null): number {
  const dir = path.dirname(tempPath);
  let removed = 0;
  let names: string[];
  try {
    names = fsSync.readdirSync(dir);
  } catch (error) {
    if (codeOf(error) !== "ENOENT") log.warn(L.track.downloadTempDirReadFailed({ dir, title: logTitle(title), error: messageOf(error), code: String(codeOf(error)) }));
    return 0;
  }
  let left = 0;
  let first: { name: string; code: string } | null = null;
  for (const name of names) {
    if (!audioCache.isTempPiece(name, path.basename(tempPath))) continue;
    try {
      fsSync.unlinkSync(path.join(dir, name));
      removed++;
    } catch (error) {
      // 아직 잠겨 있거나 이미 없음. 기동 스윕이 처리
      if (codeOf(error) === "ENOENT") continue;
      left++;
      first ??= { name, code: String(codeOf(error) ?? messageOf(error)) };
    }
  }
  if (first) log.warn(L.track.downloadTempRemoveFailed({ remaining: left, file: first.name, code: first.code, title: logTitle(title) }));
  return removed;
}

/**
 * 다운로드한 것. verifiedTitle: 영상 자체의 제목(유튜브만), tags: 받은 파일의 태그(직접 링크만), audioDurationSec: 캐시에 남길 오디오 길이(track.duration은 요청 쪽
 * 메타데이터라 오디오와 다를 수 있다), audioVersion: 다운로드한 음원의 버전(같은 주소에서 음원이 바뀐 것을 알아볼 값, audio-version.ts)
 */
// how: 어떻게 다운로드했나(로그 한 줄). 걸린 시간, 포맷, 리먹싱, 인코딩 여부
type Fetched = { verifiedTitle: string | null; tags?: TagInfo | null; cover?: Cover | null; audioDurationSec: number | null; audioVersion: string | null; how: LogText };

// 다운로드한 포맷(로그용). info.json의 필드
const formatOf = (info: { format_id?: string | null; protocol?: string | null; acodec?: string | null } | null | undefined) => ({ formatId: info?.format_id ?? null, protocol: info?.protocol ?? null, acodec: info?.acodec ?? null });
// yt-dlp가 파일을 다 쓴 뒤 이보다 늦게 끝났으면 적는다(다운로드, 인코딩과 따로 걸린 시간)
const LINGER_LOG_MS = 5_000;

// 유튜브 곡만 영상 자체의 제목으로 교정한다. 스포티파이 곡의 유튜브 동등물 제목은 다른 문자열이고
// (「(Official Video)」 등이 붙는다), 사용자가 추가한 것은 스포티파이 곡이므로 표시는 그쪽이 맞다.
// 직접 지정한 음원으로 받은 곡도 교정하지 않는다(곡 정보는 요청의 것, 음원은 다른 곡일 수 있다). 직접 링크는 파일 태그로 고친다(sources/direct-tags)
function correctTitle(track: DownloadTrack, verifiedTitle: string | null) {
  if (!verifiedTitle || track.platform !== "youtube" || track.audioFoundBy === "pinned" || verifiedTitle === track.title) return;
  log.debug(L.track.titleCorrected({ title: logTitle(track.title), correctedTitle: verifiedTitle }));
  track.title = verifiedTitle;
}

// 다운로드한 것으로 곡 정보를 고친다. 유튜브는 영상 자체의 제목, 직접 링크는 받은 파일의 태그
// 추가할 때 태그를 읽지 못한 곡(끝 moov에 이어 받기가 없는 서버, 시간 초과, 통신 오류)도 여기서 고쳐진다
function correctInfo(track: DownloadTrack, got: Fetched) {
  correctTitle(track, got.verifiedTitle);
  if (got.tags) applyTags(track, got.tags);
}

// 파일 검증. 최종 경로로 올리기 전에
async function ensureNotEmpty(tempPath: string) {
  const stats = await fs.stat(tempPath);
  if (stats.size > 0) return;
  await bestEffort(log, fs.unlink(tempPath), L.track.emptyTempRemove());
  throw codedError("stream-failed", L.track.downloadedFileEmpty());
}

// 완료된 다운로드를 DB에 남긴다. 못 남겨도 파일은 이미 올라갔다. 기록 없는 파일은 기동 정리가 치운다
function record(audioKey: string, filepath: string, track: DownloadTrack, { verifiedTitle, audioDurationSec, audioVersion }: Fetched) {
  try {
    const { size } = fsSync.statSync(filepath);
    audioCache.recordDownloadComplete(audioKey, filepath, size, track, { durationSec: audioDurationSec, audioVersion });
    trackLookup.recordTrackLookup(track, { verified: !!verifiedTitle && track.platform === "youtube" });
  } catch (error) {
    log.warn(L.track.cacheRecordFailed({ title: logTitle(track.title), error: error instanceof Error ? error.message : String(error) }));
  }
}

// 다운로드를 기록하고, 직접 링크면 캐시 파일에 넣은 태그, 앨범 아트를 sources/embedded-art가 바로 알게 한다(대시보드, 패널이 기다리지 않게)
function finish(audioKey: string, filepath: string, track: DownloadTrack, got: Fetched) {
  record(audioKey, filepath, track, got);
  if (got.tags !== undefined) embeddedArt.noteFile(audioKey, got.tags, got.cover ?? null);
}

/**
 * 다운로드가 끝난 임시 파일을 최종 경로로 올린다. 그 사이 다른 쪽이 먼저 끝냈으면 내 것을 버리고 false.
 *
 * 올리기 전에 최종 경로를 보호한다. 옮긴 직후부터 DB에 기록되기 전까지는 DB에도 없는 파일이라
 * 그 순간 기동 스윕이 돌면 고아로 보고 삭제한다. 푸는 것은 다운로드가 끝날 때(_performDownload의 finally).
 */
async function publish(tempPath: string, filepath: string, title?: string | null): Promise<boolean> {
  if (fsSync.existsSync(filepath) && fsSync.statSync(filepath).size > 0) {
    try {
      await fs.unlink(tempPath);
    } catch (error) {
      log.warn(L.track.duplicateDownloadTempRemoveFailed({ file: tempPath, title: logTitle(title), error: codeOf(error) ?? messageOf(error) }));
    }
    return false;
  }
  audioCache.protectFile(filepath);
  await fs.rename(tempPath, filepath);
  return true;
}

// 다운로드에 호출하는 소스와 변환. 테스트가 가짜를 넘긴다. 넘기지 않은 것은 진짜
const SOURCES: Sources = { youtube: youtubeSource, soundcloud: soundcloudSource, direct: { getStream: (url) => openDirectInput(url) }, convert: audioConvert, tags: Tags, measure: { durationSec: probeDurationSec }, sponsor: SponsorBlock, equivalent };

// 출처가 유튜브가 아닌 곡을 유튜브에서 받았으면 그 영상(로그 꼬리)
const youtubeNote = (track: DownloadTrack) => (track.audioUrl && inputKind(track.audioUrl) === "youtube" && track.platform !== "youtube" ? ` (yt: ${track.audioUrl})` : "");

// 세그먼트로 다운로드하는 포맷(유튜브 post_live의 DASH 세그먼트, 사운드클라우드 HLS)을 몇 개씩 동시에 다운로드하나. 세그먼트가 아닌 포맷에는 걸리지 않는다.
// 유튜브는 넷 이상이면 도중에 HTTP 401로 막히고 둘은 막히지 않는다(재생이 같은 곡을 동시에 다운로드해도). 사운드클라우드는 여덟까지 막히지 않는다.
const CONCURRENT_FRAGMENTS = { youtube: 2, soundcloud: 4 } as const;
// 캐시를 찾을 때마다 호출되므로 폴더 권한 같은 장애는 처음과 복구만 warn, 파일별 줄은 debug
const cacheFileChecks = repeatingFailure({ error: (line) => log.warn(line), info: (line) => log.info(line) }, L.track.cacheFileCheck());

class TrackDownloader {
  player: Owner;
  deps: Sources;

  constructor(player: Owner, deps: Partial<Sources> = {}) {
    this.player = player;
    this.deps = { ...SOURCES, ...deps };
  }

  /**
   * 곡의 캐시 파일 경로. 음원 주소가 아직 없으면(스포티파이 미해석) 요청 키를 해시한다.
   */
  trackFilePath(track: DownloadTrack): string {
    return audioCache.getFilePath(audioKeyOf(track.audioUrl) || track.requestKey);
  }

  /**
   * 곡의 캐시 파일을 다운로드하고 그 경로를 돌려준다. 이미 있으면 그 경로, 다운로드 중이면 그 다운로드를 기다린다.
   *
   * 다운로드 전에 음원 주소부터 정한다. 캐시 키가 곧 파일 경로인데, 스포티파이는 유튜브 매칭을 찾아야
   * 키가 정해진다. 그 검색을 다운로드 도중에 하면 파일이 요청 키 경로에 저장되고 DB 행도 안 남아,
   * 키가 생긴 다음 번에 같은 곡을 또 다운로드한다.
   */
  async downloadTrack(track: DownloadTrack): Promise<string> {
    // 빌려 와야 하는 곡은 대응되는 YouTube 영상에서 다운로드한다(검색, 캐시는 youtube/equivalent 한 곳에서).
    // 자동재생이 출처에서 가져온 곡(Last.fm, LB Radio, VocaDB, AnimeThemes)은 영상을 이미
    // 찾아 두었으므로 다시 찾지 않는다. 규칙은 needsBorrowedAudio 참조.
    if (needsBorrowedAudio(track)) {
      const found = await this.deps.equivalent.findYouTubeEquivalent(track).catch((error: unknown) => {
        throw this._failed(track, error);
      });
      if (!found) throw this._failed(track, codedError("sp-no-youtube-match", L.track.youtubeMatchNotFound()));
    }
    const filepath = this.trackFilePath(track);

    if (fsSync.existsSync(filepath)) {
      const stats = await fs.stat(filepath).catch((error: unknown) => {
        throw this._failed(track, error);
      });
      if (stats.size > 0) {
        return filepath;
      }
    }

    // 이미 다운로드 중이면 그 promise를 기다린다. 실패도 그대로 전해진다
    const running = inFlight.get(filepath);
    if (running) return await running;

    const downloadPromise = (async () => {
      try {
        return await this._performDownload(track, filepath);
      } catch (err) {
        // 직접 지정한 음원이 사라졌으면 지정을 건너뛰고 다시 찾아 한 번 더(sources/pinned-fallback)
        if (await leaveDeadPin(track, err, this.deps.equivalent)) return await this._redownload(track);
        // 링크 데이터의 유튜브 영상이 내려갔으면(삭제, 비공개) 그 링크 데이터를 버리고 다시 찾아 한 번 더 받는다.
        // 다시 찾은 영상은 ledger 표시가 없어 여기로 다시 오지 않는다(무한 반복 방지)
        if (youtubeSource.isVideoUnavailableError(err) && track.audioFoundBy === "ledger") {
          log.warn({ tags: ["retry"] }, L.track.cachedYoutubeVideoUnavailable({ title: logTitle(track.title) }));
          const fresh = await this.deps.equivalent.reresolveYouTube(track);
          if (!fresh) throw err;
          return await this._redownload(track);
        }
        throw err;
      }
    })();
    inFlight.set(filepath, downloadPromise);

    try {
      return await downloadPromise;
    } finally {
      if (inFlight.get(filepath) === downloadPromise) inFlight.delete(filepath);
    }
  }

  // 음원을 다시 찾았다. 새 음원으로 다운로드한다. 지금 트는 곡이면 캐시 보호도 새 음원으로 옮긴다(재생은 옛 스트림으로 계속되고, 다음 재생부터 새 파일을 쓴다)
  _redownload(track: DownloadTrack) {
    if (this.player.currentTrack === track) audioCache.protect(this.player.guild.id, audioKeyOf(track.audioUrl));
    return this._performDownload(track, this.trackFilePath(track));
  }

  // 다운로드 실패는 여기서 한 번만 원인까지 남긴다. 호출부는 결과만 debug로 남긴다
  _failed(track: DownloadTrack, error: unknown) {
    log.error(L.track.cacheDownloadFailed({ title: logTitle(track.title), error: youtubeSource.briefError(error) }));
    return error;
  }

  async _performDownload(track: DownloadTrack, filepath: string): Promise<string> {
    const player = this.player;
    const audioKey = audioKeyOf(track.audioUrl);
    const tempPath = tempPathFor(filepath); // 다운로드가 끝난 뒤 최종 경로로 옮긴다
    audioCache.protectFile(tempPath); // 기동 스윕이 다운로드 중인 파일을 고아로 보고 삭제하지 않게

    try {
      if (audioKey) audioCache.recordDownloadStart(audioKey, track);
      // 빌려 오는 곡은 downloadTrack이 먼저 채웠다
      const downloadUrl = track.audioUrl;
      if (!downloadUrl) throw logTextError(L.track.downloadUrlMissing());

      // 음원이 정해진 지점. SponsorBlock 구간을 미리 받아 두면 재생할 때 기다리지 않는다.
      // 실패해도 다운로드, 재생을 막지 않는다(DB가 열리지 않은 것만 예외를 던진다).
      await this.deps.sponsor.forTrack(track, player.guild.id).catch((error: unknown) => {
        if (codeOf(error) === "DB_NOT_OPEN") throw error;
        log.warn(L.track.sponsorSegmentsPrefetchFailed({ error: messageOf(error) }));
      });

      // 라이브 스트림은 캐시 다운로드 대상이 아니다. 끝이 없어서 yt-dlp가 외부 다운로더로 실행한
      // ffmpeg가 파일을 끝없이 키운다. 재생(스트리밍)은 그대로 되므로 여기서만 끊는다.
      if (track.isLive) {
        throw logTextError(L.track.liveNotCacheable());
      }

      // yt-dlp가 다운로드하는 것들: 유튜브 영상(스포티파이, 자동재생 곡이 찾아 둔 것 포함)과 사운드클라우드.
      // 남는 것은 직접 링크뿐이다. 곡이 어디서 왔는지가 아니라 음원 주소가 구분한다.
      const got = inputKind(downloadUrl) !== "direct" ? await this._fetchWithYtDlp(downloadUrl, tempPath) : await this._fetchDirect(downloadUrl, tempPath, track);

      await ensureNotEmpty(tempPath);
      // 음원 길이는 만든 .opus를 재서 소수까지 적는다. 출처가 준 정수나 원본 헤더의 값보다 이 파일이 정본이다
      const measureStarted = Date.now();
      const measured = await this.deps.measure.durationSec(tempPath);
      const measureMs = Date.now() - measureStarted;
      // 다운로드한 양(봇 상태 탭의 다운로드). 먼저 끝낸 쪽이 있어 버려도 다운로드한 것은 다운로드한 것이다
      addDownloaded(fsSync.statSync(tempPath).size);
      const mine = await publish(tempPath, filepath, track.title);
      if (!mine) log.debug(L.track.cacheFileDownloadedByOther({ title: logTitle(track.title) }));

      correctInfo(track, got);
      const shown = shownDuration(track, measured, "measured");
      if (shown) Object.assign(track, shown);

      // 먼저 끝낸 쪽이 그 파일의 기록(버전, 길이)을 이미 남겼다. 버린 쪽의 값으로 덮지 않는다
      if (audioKey && mine) finish(audioKey, filepath, track, measured ? { ...got, audioDurationSec: measured } : got);
      // 출처가 유튜브가 아닌 곡은 소리를 가져온 영상도 남긴다. 예열이 곡마다 한 줄씩 남기므로 debug다.
      // 걸린 시간을 단계마다 적는다. 긴 곡의 캐시가 어디서 오래 걸렸는지 구분할 근거다
      log.debug(L.track.cacheDownloadDone({ title: logTitle(track.title), youtubeSuffix: youtubeNote(track), how: got.how, measureSeconds: sec(measureMs) }));
      return filepath;
    } catch (error) {
      // 중단, 실패한 다운로드가 남긴 .part, 조각 파일, 중간 파일을 바로 치운다. 내 임시 파일만
      // (같은 곡의 부스러기를 전부 훑으면 다른 쪽이 다운로드 중인 작업 파일을 삭제한다).
      // 'downloading'이 된 DB 행은 'error'로 되돌린다(아니면 다음 기동까지 'downloading'으로 남는다).
      try {
        const removed = cleanTemp(tempPath, track.title);
        if (removed > 0) log.debug(L.track.downloadPartialFilesRemoved({ count: removed, title: logTitle(track.title) }));
        if (audioKey) audioCache.recordError(audioKey);
      } catch (cleanupError) {
        // 정리 실패는 원래 오류를 가리면 안 된다
        log.warn(L.track.downloadCleanupFailed({ title: logTitle(track.title), error: messageOf(cleanupError) }));
      }
      throw this._failed(track, error);
    } finally {
      audioCache.unprotectFile(tempPath);
      audioCache.unprotectFile(filepath);
    }
  }

  // yt-dlp로 다운로드한다. 변환은 yt-dlp의 ExtractAudio가 소스 코덱을 보고 한다. 사운드클라우드의 HLS도 자체적으로
  // 조립하므로 우리가 손댈 것이 없다.
  async _fetchWithYtDlp(downloadUrl: string, tempPath: string): Promise<Fetched> {
    const flags = {
      output: tempPath,
      // 이 다운로드에 곁들여 메타데이터를 파일로 다운로드한다. 왕복이 늘지 않는다.
      // stdout으로 받는 --print는 쓸 수 없다: yt-dlp가 시스템 코드페이지로 써서
      // 일본어, 한국어 제목이 깨지고(Windows의 cp949), PYTHONIOENCODING으로도 안 바뀐다.
      // 파일은 UTF-8로 쓰이므로 어느 환경에서나 안전하다.
      writeInfoJson: true,
      format: youtubeSource.AUDIO_FORMAT,
      preferFreeFormats: true,
      // 2차 방어선: track.isLive를 못 잡은 경우(링크 데이터 재사용 등)에도 yt-dlp가 알아서 라이브를 건너뛴다.
      // 걸리면 다운로드를 시작조차 하지 않으므로 ffmpeg가 아예 실행되지 않는다.
      matchFilter: "!is_live",
      // 코덱은 yt-dlp가 소스를 보고 정한다. 이미 Opus면 리먹싱, 아니면 libopus.
      // 여기서 코덱을 못 박으면 그 판단을 덮어 251까지 다시 인코딩된다.
      // `-b:a`는 스트림 카피에 무시되므로 두 경우 모두 맞는다.
      // 목표 비트레이트는 직접 링크 분기와 같은 곳에서 가져온다. 숫자가 어긋나지 않게.
      postprocessorArgs: audioConvert.ytdlpPostprocessorArgs(),
      extractAudio: true,
      audioFormat: "opus",
    };
    // 사운드클라우드는 공통 옵션과 재생 포맷만(유튜브 전용 옵션, 클라이언트 바꾸기, 쿠키가 없다)
    const started = Date.now();
    if (inputKind(downloadUrl) === "soundcloud") await this.deps.soundcloud.download(downloadUrl, { ...flags, concurrentFragments: CONCURRENT_FRAGMENTS.soundcloud });
    // 유튜브: 받아 둔 영상 정보의 재사용과 연령 제한 영상의 쿠키 재시도는 downloadAudio가 맡는다
    else await this.deps.youtube.downloadAudio(downloadUrl, (forceCookies) => this.deps.youtube.getYtDlpOptions({ ...flags, concurrentFragments: CONCURRENT_FRAGMENTS.youtube }, { forceCookies }));

    // match-filter에 걸리면 yt-dlp는 "skipping" 후 정상 종료(exit 0)하고 파일을 남기지 않는다.
    // 아래 fs.stat이 ENOENT로 터지면 원인을 알 수 없으므로 여기서 명확한 오류로 바꾼다.
    if (!fsSync.existsSync(tempPath)) {
      throw logTextError(L.track.ytdlpSkippedTarget());
    }
    const ended = Date.now();
    const info = this._takeInfoJson(tempPath);
    // 사운드클라우드가 미리듣기 조각(30초)만 준 곡: 곡처럼 캐시하지 않는다(추가한 뒤 권리자가 미리듣기로 돌린 곡)
    if (/_preview$/.test(info.formatId ?? "")) throw codedError("sc-preview-only", L.track.previewOnlyNotCached({ url: downloadUrl }));
    // 다운로드한 포맷과 리먹싱, 인코딩 여부(yt-dlp의 ExtractAudio는 Opus면 리먹싱하고 아니면 인코딩한다)
    const codec = info.acodec?.split(".")[0] ?? "?";
    const format = L.track.ytdlpFormat({ formatId: info.formatId ?? "?", protocol: info.protocol ?? "?", codec });
    const lingerMs = ended - fsSync.statSync(tempPath).mtimeMs;
    const linger = lingerMs > LINGER_LOG_MS ? L.track.ytdlpLingerSuffix({ seconds: sec(lingerMs) }) : "";
    return { verifiedTitle: info.title, audioDurationSec: info.durationSec, audioVersion: info.version, how: L.track.ytdlpDownloadHow({ seconds: sec(ended - started), format, lingerSuffix: linger }) };
  }

  // 직접 링크(파일, HLS VOD). SSRF 가드(SafeUrl)를 통과해 가져온다(media/direct-input).
  // 재생과 별개의 요청이므로 여기서 음원 주소를 다시 가드를 거쳐 연다.
  async _fetchDirect(downloadUrl: string, tempPath: string, track: DownloadTrack): Promise<Fetched> {
    // 같은 파일의 헤더 읽기(곡 추가, 앨범 아트 찾기)를 끊는다. 연결이 셋 열리지 않게. 태그는 받은 파일이 채운다
    const key = audioKeyOf(downloadUrl);
    if (key) embeddedArt.cancelSource(key);
    const audioStream = await this.deps.direct.getStream(downloadUrl);
    // 끝이 없는 것(인터넷 라디오, 라이브 HLS)은 받지 않는다. 추가할 때 라이브로 적어 여기 오지 않지만, 직접 지정한 음원은 그 검사를 거치지 않는다
    if (audioStream.live) {
      audioStream.destroy();
      throw codedError(track.audioFoundBy === "pinned" ? "pinned-live" : "stream-failed", L.track.endlessLiveNotCached({ url: downloadUrl }));
    }
    const audioVersion = versionOf.fromHeaders(audioStream.headers);

    // 일단 다운로드해 둔 다음에 무엇인지 확인한다. 스트림인 채로는 알 수 없고, 안에 든 것을
    // 모르면 이미 Opus인 음원까지 다시 인코딩하게 된다.
    const rawPath = `${tempPath.replace(/\.opus$/, "")}.raw`;
    audioCache.protectFile(rawPath);
    try {
      const started = Date.now();
      await pipeline(audioStream, fsSync.createWriteStream(rawPath));
      const received = Date.now();
      // 받은 파일이 태그의 정본이다(곡에 반영하는 것은 다운로드를 마친 뒤). 캐시 파일에도 이 태그와 다시 인코딩한 앨범 아트를 적는다
      const tags = await this.deps.tags.fromFile(rawPath);
      const cover = tags?.picture ? await bakeCover(tags.picture.data) : null;
      // 무엇을 할지는 audioConvert 한 곳이 정한다. 리먹싱이냐 변환이냐, 목표가 몇이냐.
      const made = await this.deps.convert.toCacheOpus(rawPath, tempPath, { tags, cover });
      // 리먹싱, 인코딩 여부는 변환이 자기 로그 줄에 남긴다
      const how = L.track.directDownloadHow({ downloadSeconds: sec(received - started), convertSeconds: sec(Date.now() - received) });
      return { verifiedTitle: null, tags, cover, audioDurationSec: made.durationSec || null, audioVersion, how };
    } finally {
      audioCache.unprotectFile(rawPath);
      try {
        fsSync.unlinkSync(rawPath);
      } catch (error) {
        // 이미 없거나 잠겨 있음. cleanTemp와 기동 스윕이 받는다
        if (codeOf(error) !== "ENOENT") log.warn(L.track.rawTempRemoveFailed({ file: rawPath, error: messageOf(error) }));
      }
    }
  }

  /**
   * 다운로드가 곁들여 남긴 info.json에서 제목과 오디오 길이를 꺼내고 파일을 치운다.
   *
   * yt-dlp는 출력 템플릿의 확장자를 벗기지 않고 `.info.json`을 덧붙이므로 `<파일>.info.json`이
   * 되지만, 버전에 따라 확장자를 바꾼 형태로 쓸 수도 있어 둘 다 본다.
   * 실패해도 다운로드 자체는 성공한 것이므로 모르는 값은 null로 돌려준다.
   */
  _takeInfoJson(filepath: string): { title: string | null; durationSec: number | null; version: string | null; formatId?: string | null; protocol?: string | null; acodec?: string | null } {
    const candidates = [`${filepath}.info.json`, filepath.replace(/\.opus$/, "") + ".info.json"];
    for (const p of candidates) {
      try {
        if (!fsSync.existsSync(p)) continue;
        const info = readInfo(JSON.parse(fsSync.readFileSync(p, "utf8")));
        fsSync.unlinkSync(p);
        return {
          title: typeof info?.title === "string" && info.title.trim() ? info.title : null,
          durationSec: Number(info?.duration) > 0 ? Number(info?.duration) : null,
          version: versionOf.fromYtDlpInfo(info),
          ...formatOf(info),
        };
      } catch (error) {
        log.warn(L.track.infoJsonReadFailed({ file: p, error: messageOf(error) }));
        try {
          fsSync.unlinkSync(p);
        } catch (unlinkError) {
          // 남아도 기동 스윕이 치운다
          if (codeOf(unlinkError) !== "ENOENT") log.warn(L.track.infoJsonRemoveFailed({ file: p, error: messageOf(unlinkError) }));
        }
      }
    }
    return { title: null, durationSec: null, version: null };
  }

  /** 캐시 파일이 이미 준비돼 있는가. "다운로드할 필요가 없다"의 유일한 근거다. */
  isCached(track: HasAudio): boolean {
    return TrackDownloader.findCacheFile(track) !== null;
  }

  /**
   * 한 곡을 캐시에 올린다. QueueWarmer가 호출하는 유일한 진입점.
   * 이미 다운로드했는지, 다운로드 중인지는 downloadTrack이 판정하므로 여기서 다시 하지 않는다.
   */
  async warm(track: DownloadTrack | null | undefined): Promise<void> {
    if (!track || !track.requestKey) return;
    await this.downloadTrack(track);
  }

  /** 지금 다운로드 중인 곡 수 */
  static activeCount(): number {
    return inFlight.size;
  }

  /** 이 경로를 지금 다운로드하고 있는가. 서버와 무관하다 */
  static isDownloading(filepath: string): boolean {
    return inFlight.has(filepath);
  }

  /** 다운로드 중이면 그 promise, 아니면 null */
  static waitFor(filepath: string): Promise<string> | null {
    return inFlight.get(filepath) ?? null;
  }

  /**
   * 이 곡의 캐시 파일. 다운로드가 끝난 것만 돌려준다(키 경로에 있고, 비어 있지 않고, 다운로드 중이 아님). 없으면 null.
   * 다운로드는 임시 파일에 쓰고 끝나면 옮기므로 키 경로에 있으면 다운로드가 끝난 것이다. 다운로드 중 확인은 그래도 한 번 더 본다.
   * 음원 주소가 아직 없으면(스포티파이가 영상을 찾기 전) 키도 없어 null이다.
   */
  static findCacheFile(track: HasAudio): string | null {
    return TrackDownloader.cacheFileOf(audioKeyOf(track?.audioUrl));
  }

  /** 이 음원 키의 캐시 파일. 판정은 findCacheFile과 같다 */
  static cacheFileOf(key: string | null): string | null {
    if (!key) return null;
    const file = audioCache.getFilePath(key);
    try {
      const found = fsSync.statSync(file).size > 0 && !TrackDownloader.isDownloading(file) ? file : null;
      cacheFileChecks.ok();
      return found;
    } catch (error) {
      const code = codeOf(error);
      if (code === "ENOENT") {
        cacheFileChecks.ok();
        return null;
      }
      cacheFileChecks.fail(String(code ?? messageOf(error)));
      log.debug(L.track.cacheFileCheckFailed({ file, error: messageOf(error) }));
      return null;
    }
  }

  static _internals = { inFlight, tempPathFor, cleanTemp, publish, needsBorrowedAudio };
}

/** 캐시하기에 너무 긴 길이(초)인가(CACHE_MAX_TRACK_MINUTES, 0이면 상한 없음). 길이를 모르면 아니다 */
function tooLongToCache(seconds: number | null | undefined) {
  const max = config.cache.maxTrackSec;
  return max > 0 && (seconds ?? 0) > max;
}

export { TrackDownloader, tooLongToCache };
export type { DownloadTrack, Sources };
