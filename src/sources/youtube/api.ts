// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 유튜브 영상 정보, 스트림, 재생목록(yt-dlp). 글자 검색은 text-search.

import logger from "../../infra/log/logger.ts";
import { artOf, youtubeArt } from "../../rules/track-art.ts";
const log = logger.child({ category: "youtube" });
import * as links from "../../rules/links.ts";
import { codedError, codeOf, messageOf } from "../../rules/error-kind.ts";
import { canonicalUrl } from "../../rules/canonical-url.ts";
import { answerShape, readInfo } from "../ytdlp-info.ts";
// yt-dlp는 ytdlp-spawn으로만 띄운다. 바로 띄우면 그 yt-dlp(와 그 자식 ffmpeg)를 추적하지 못해 좀비가 남는다.
import ytdlp from "../ytdlp-spawn.ts";
import { PLAYLIST_ADD_DEFAULT } from "../../rules/limits.ts";
import * as trackLookup from "../../store/track-lookup.ts";
import * as auth from "./auth.ts";
import * as run from "./ytdlp-run.ts";
import * as recentInfo from "./recent-info.ts";
import * as audioMeta from "./audio-meta.ts";
import { withWatchPage } from "./watch-page.ts";
import { ENDED_LIVE_PRINT, STOP_AT_ENDED_LIVE, endedLiveInfo, stoppedAtEndedLive } from "./ended-live.ts";
import * as errors from "./errors.ts";
import type { YtInfo } from "../ytdlp-info.ts";
import type { RunYtDlp, YtDlpFlags } from "../ytdlp-spawn.ts";
import { L } from "../../infra/log/text.ts";
import { logTextError } from "../../infra/log/log-text.ts";

// yt-dlp 정보 하나(검색 항목이거나 상세 정보). 없을 수 있다
type Item = YtInfo | null | undefined;

/**
 * yt-dlp 응답이 "지금 진행 중이거나 예정된 라이브"인지 판별.
 * 라이브는 끝이 없어 캐시 다운로드가 무한히 커지고(yt-dlp가 ffmpeg를 외부 다운로더로 실행한다),
 * Spotify 동등물 후보로서는 언제나 오답이다. flat 검색 항목/상세 정보 양쪽에 같은 필드가 온다.
 */
function _detectLive(item: Item): boolean {
  if (!item) return false;
  return Boolean(item.is_live) || item.live_status === "is_live" || item.live_status === "is_upcoming";
}

/**
 * 라이브의 종류를 구분한다. `_detectLive`는 "라이브 계열인가"만 보지만,
 * 재생은 방송 중(is_live)과 시작 전(is_upcoming)을 다르게 다뤄야 한다. 틀 것이 없는 쪽은 거절한다.
 */
function liveStatusOf(item: Item): "is_live" | "is_upcoming" | null {
  if (!item) return null;
  if (item.live_status === "is_live" || item.live_status === "is_upcoming") return item.live_status;
  // 구버전 응답이나 flat 검색 항목에는 live_status 없이 is_live만 올 수 있다.
  if (item.live_status === undefined && item.is_live) return "is_live";
  return null;
}

// 곡의 id 필드는 문자열이다. yt-dlp는 숫자로 줄 때도 있다
const idOf = (id: unknown) => (id == null ? undefined : String(id));

/**
 * 표시용 제목. 라이브는 yt-dlp가 `title` 뒤에 조회 시각을 붙여 준다(예: `제목 2026-01-02 03:04`).
 * 조회할 때마다 달라지는 값이라 캐시, 매칭에도 나쁘다. `fulltitle`이 그게 빠진 원제이고,
 * 라이브가 아니면 둘이 같다.
 */
function titleOf(item: Item): string | null {
  if (!item) return null;
  const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);
  const full = text(item.fulltitle);
  const title = text(item.title);
  if (liveStatusOf(item) && full) return full;
  return title || full;
}

// yt-dlp가 준 영상 하나 → 곡의 공통 필드. 링크 셋은 같은 주소다(유튜브는 보여 줄 곳이 곧 음원).
// 제목, 가수(올린 사람)가 없으면 비워 둔다(제목은 null). 표시 문구가 매칭 검색어, 중복 판정에 들어가지 않게 그리는 쪽이 채운다
function trackOf(item: YtInfo, url: string, artist: string | null | undefined) {
  const link = canonicalUrl(url);
  return {
    title: titleOf(item) || null,
    artist: artist || undefined,
    pageUrl: link,
    requestKey: link,
    audioUrl: link,
    duration: item.duration || 0,
    // 검색 결과의 thumbnails는 작은 것부터라 [0]은 168×94. 영상 ID로 만든다(rules/track-art)
    thumbnail: typeof item.id === "string" && /^[\w-]{11}$/.test(item.id) ? youtubeArt(item.id) : artOf(item.thumbnail || item.thumbnails?.at(-1)?.url),
    platform: "youtube",
    id: idOf(item.id),
    isLive: _detectLive(item),
    liveStatus: liveStatusOf(item),
  };
}

// 영상 정보 한 번: 재생 주소와 같은 옵션(포맷 선택까지)이라 받은 것을 재생 주소, 다운로드가 그대로 다시 쓴다(recent-info).
// 재생목록이 붙은 영상 주소(watch?v=X&list=Y)도 영상 하나만 조회한다. 재생목록은 getPlaylist가 따로 연다
// infoOnly: 포맷이 없어도 정보를 받는다(시작 전 라이브). 재생, 다운로드에는 쓰지 않는다(포맷이 없다는 실패를 클라이언트 바꾸기가 봐야 한다)
// 추출할 때 받는 시청 페이지를 남기게 해 음악 카드를 읽고, 줄이기 전의 정보와 함께 청취 기록의 음원 메타데이터로 쓴다(audio-meta)
async function extractInfo(url: string, exec?: RunYtDlp, { infoOnly = false } = {}) {
  const { result, page } = await withWatchPage(() => extractOnce(url, exec, { infoOnly }));
  audioMeta.take(result, page);
  return result;
}

// 막 끝난 방송이면 필요한 필드만 다시 받는다(ended-live)
async function extractOnce(url: string, exec?: RunYtDlp, { infoOnly = false } = {}): Promise<unknown> {
  const extract = (flags: YtDlpFlags) => run.runYtDlp(url, (forceCookies) => auth.getYtDlpOptions({ ...flags, format: run.AUDIO_FORMAT, noPlaylist: true, ...(infoOnly ? { ignoreNoFormatsError: true } : {}) }, { forceCookies }), exec);
  try {
    return await extract({ dumpSingleJson: true, ...STOP_AT_ENDED_LIVE });
  } catch (error) {
    if (!stoppedAtEndedLive(error)) throw error;
    return endedLiveInfo(await extract({ print: ENDED_LIVE_PRINT }));
  }
}

// 실패하면 모두 예외를 던진다. 받은 정보는 재생 주소, 다운로드가 다시 쓰게 둔다
async function fetchInfo(url: string, exec: RunYtDlp | undefined, infoOnly = false) {
  const raw = await extractInfo(url, exec, { infoOnly });
  recentInfo.remember(raw);
  const info = readInfo(raw);
  if (!info) throw logTextError(L.youtube.videoInfoNotJson({ shape: answerShape(raw) }));
  if (info._type === "playlist") throw logTextError(L.youtube.videoInfoGotPlaylist({ entries: info.entries?.length ?? 0 }));
  return info;
}

// 시작 전 라이브는 넣을 수 있다(틀 차례에 시작했으면 튼다). 그 정보는 포맷 없이 한 번 더 받는다(recent-info가 기억하지 않는다)
async function getInfo(url: string, { exec }: { exec?: RunYtDlp } = {}) {
  const info = await fetchInfo(url, exec).catch((error: unknown) => {
    if (!errors.isUpcomingError(error)) throw error;
    return fetchInfo(url, exec, true);
  });
  return trackOf(info, info.webpage_url || url, info.uploader || info.channel);
}

async function getFormats(url: string, { exec }: { exec?: RunYtDlp } = {}): Promise<readonly unknown[]> {
  return (await fetchInfo(url, exec)).formats ?? [];
}

// 캐시된 영상 정보가 있으면 그것(known), 없으면 추출해 캐시한다. fresh면 캐시된 것을 버리고(남기면 다음 열기가 같은 막힌 정보를 다시 꺼낸다) 새로 추출한 것도 캐시하지 않는다
async function streamSource(url: string, exec: RunYtDlp | undefined, fresh: boolean): Promise<{ raw: unknown; known: boolean }> {
  const id = links.extractVideoId(url);
  if (fresh && id) recentInfo.forget(id);
  const recalled = !fresh && id ? recentInfo.recall(id) : null;
  if (recalled) return { raw: recalled, known: true };
  const raw = await extractInfo(url, exec);
  if (!fresh) recentInfo.remember(raw);
  return { raw, known: false };
}

/**
 * 재생용 스트림 서술자. 캐시된 영상 정보(곡 정보, 앞선 재생 주소)가 있으면 yt-dlp 없이 그것으로 만들고 reused를 단다(열리지 않으면 재생 쪽이 fresh로 다시 호출한다).
 * fresh: 캐시를 버리고 새로 추출하며 캐시하지 않는다
 */
async function getStream(url: string, { exec, fresh = false }: { exec?: RunYtDlp; fresh?: boolean } = {}) {
  // 실패는 호출부(재생)가 한 번 남긴다. 빈 주소는 호출하는 코드의 잘못이다
  if (!url) throw logTextError(L.youtube.streamUrlEmpty());

  const { raw, known } = await streamSource(url, exec, fresh);
  const info = readInfo(raw);
  if (!info) throw codedError("stream-failed", L.youtube.streamInfoNotJson({ shape: answerShape(raw) }));
  if (!info.url) throw codedError("stream-failed", L.youtube.streamNoUrl({ type: info._type ?? null }));

  // 위치는 주소에 담지 않는다. ffmpeg의 -ss가 정한다
  return {
    url: info.url,
    // 영상 자체의 제목. 재생목록 페이지가 주는 제목과 다를 수 있고, 이쪽이 정본이다
    // (watch 페이지의 videoDetails.title이라 요청 언어와 무관하게 원제가 온다).
    title: titleOf(info),
    duration: info.duration || 0,
    httpHeaders: info.http_headers || {},
    isLive: _detectLive(info),
    liveStatus: liveStatusOf(info),
    // yt-dlp가 알려주는 전송 방식. m3u8 계열은 "다운로드해 둔 바이트"가 아니라 "다운로드할 주소"를
    // 줘야 하는 형식이라 파이프로 먹일 수 없다. 재생 쪽이 이 값으로 분기한다.
    protocol: info.protocol || null,
    // 앞 광고가 붙은 응답이면 광고가 끝나는 시각. 그 전에는 본편 요청이 403일 수 있다(yt-dlp가 광고 길이로 매긴다)
    availableAt: info.available_at ?? null,
    // 세그먼트 목록으로만 주는 포맷이면 세그먼트 주소의 모양. 재생 쪽이 세그먼트를 순서대로 다운로드한다(media/fragment-stream)
    fragments: fragmentsOf(info),
    reused: known,
  };
}

/**
 * 세그먼트 목록(방송이 끝나고 다시보기를 다 만들기 전의 유튜브 오디오)을 base, count로. 세그먼트 주소는 포맷 주소 뒤에 `&sq=번호`다.
 * 세그먼트가 없으면 null. 첫 주소와 끝 주소의 모양이 다르면 예외를 던진다(첫 세그먼트만 틀고 끝난 것처럼 보이지 않게)
 */
function fragmentsOf(info: YtInfo) {
  const list = info.fragments;
  const ends = info.fragment_ends ?? (list?.length ? { first: list[0].url, last: list.at(-1)?.url } : null);
  if (!ends || !info.url) return null;
  const base = info.url;
  const prefix = `${base}&sq=`;
  const lastNumber = ends.last?.startsWith(prefix) ? ends.last.slice(prefix.length) : "";
  const count = Number(lastNumber) + 1;
  if (ends.first !== `${prefix}0` || !/^\d+$/.test(lastNumber) || (list && list.length !== count)) throw codedError("stream-failed", L.youtube.fragmentUrlsUnknown());
  return { base, count };
}

// 재생목록 한 줄. url이 없으면 id가 있다(호출부가 필터링한다)
function playlistTrack(entry: YtInfo) {
  const track = trackOf(entry, entry.webpage_url || entry.url || links.youtubeWatchUrl(String(entry.id)), entry.uploader || entry.channel || entry.uploader_id);
  // 영상 자체에서 확인해 둔 제목이 있으면 그것을 쓴다(로컬 DB 조회). 재생목록 페이지의 제목은 낡을 수 있다
  try {
    const known = trackLookup.getVerifiedTitle(track.requestKey);
    if (known) track.title = known;
  } catch (error) {
    if (codeOf(error) === "DB_NOT_OPEN") throw error;
    // 재생목록 제목 그대로 간다
    log.warn(L.youtube.verifiedTitleReadFailed({ requestKey: track.requestKey, error: messageOf(error) }));
  }
  return track;
}

// 삭제, 비공개 영상. --flat-playlist가 제목, 채널, 길이가 모두 빈 항목으로 준다(옛 yt-dlp는 "[Deleted video]", "[Private video]" 제목을 붙였다).
// 라이브는 길이가 없어도 제목과 채널이 있다
const GONE_TITLE = /^\[(deleted|private) video\]$/i;
const isGone = (entry: YtInfo) => !(entry.uploader || entry.channel || entry.uploader_id) && !entry.duration && (!entry.title || GONE_TITLE.test(entry.title));

// offset부터 limit개만 불러온다. 유튜브는 시작점까지 순서대로 넘겨 가야 해서 비용이 끝 위치에 비례한다.
// 총 곡 수(playlist_count)는 구간만 불러와도 오지만, 믹스(RD…)는 끝이 없어 null이다.
// 그 구간에 항목이 없으면 null(목록 끝을 넘은 이어 불러오기 등). 목록을 불러오지 못한 것(없는, 비공개 목록, 네트워크)은 예외를 던진다.
// 재생할 수 없는 항목(삭제, 비공개 영상)은 빼고 그 위치(0부터 센 목록 안 위치)를 skippedAt에 담는다
async function getPlaylist(url: string, { offset = 0, limit = PLAYLIST_ADD_DEFAULT, exec = ytdlp }: { offset?: number; limit?: number; exec?: RunYtDlp } = {}) {
  const raw = await exec(
    url,
    auth.getYtDlpOptions({
      dumpSingleJson: true,
      flatPlaylist: true,
      playlistItems: `${offset + 1}:${offset + limit}`,
    }),
  );
  const info = readInfo(raw);
  if (!info) throw logTextError(L.youtube.playlistInfoNotJson({ shape: answerShape(raw) }));

  if (!info.entries || info.entries.length === 0) return null;

  const tracks: ReturnType<typeof playlistTrack>[] = [];
  const skippedAt: number[] = [];
  info.entries.forEach((raw, i) => {
    const entry = readInfo(raw);
    if (entry && (entry.id || entry.url) && !isGone(entry)) tracks.push(playlistTrack(entry));
    else skippedAt.push(offset + i);
  });

  return {
    title: info.title || null,
    tracks: tracks,
    total: info.playlist_count ?? null,
    nextOffset: offset + info.entries.length,
    skipped: skippedAt.length,
    skippedAt,
    url: url,
    platform: "youtube",
  };
}

export { _detectLive, liveStatusOf, titleOf, getInfo, getFormats, getStream, getPlaylist };
