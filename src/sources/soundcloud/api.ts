// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 사운드클라우드 곡, 세트, 스트림. 모두 yt-dlp가 읽는다(run.ts).

import { answerShape, readInfo } from "../ytdlp-info.ts";
import { artOf } from "../../rules/track-art.ts";
import { canonicalUrl } from "../../rules/canonical-url.ts";
import { codedError, codeOf } from "../../rules/error-kind.ts";
import ytdlp from "../ytdlp-spawn.ts";
import * as run from "./run.ts";
import * as audioMeta from "./audio-meta.ts";
import type { YtInfo } from "../ytdlp-info.ts";
import type { RunYtDlp, YtDlpFlags } from "../ytdlp-spawn.ts";
import { L } from "../../infra/log/text.ts";
import { logTextError } from "../../infra/log/log-text.ts";

/** 세트에서 한 번에 불러오는 곡 수. 곡마다 요청이 3번 들어 서버의 재생목록 곡 수 설정과 상관없이 이만큼씩 불러오고 나머지는 "더 넣기"로 */
const SET_BATCH = 10;

/** 찾은 곡. 곡 모델(player/track)의 TrackInfo와 같은 필드 */
type ScTrack = { title: string | null; artist?: string; duration: number; thumbnail?: string | null; platform: "soundcloud"; id?: string; pageUrl: string; requestKey: string; audioUrl: string };
/** 세트 한 구간. total은 세트 전체 곡 수, setId는 이어 불러올 때 부를 숫자 id, skipped는 받을 수 없어 뺀 곡 수(미리듣기, 지역 제한 등) */
type ScSet = { title: string | null; setId: string | null; tracks: ScTrack[]; total: number | null; nextOffset: number; skipped: number };
/** 곡 찾기가 받는 것. 짧은 링크는 풀어 봐야 곡인지 세트인지 안다 */
type Found = { kind: "track"; track: ScTrack } | ({ kind: "set" } & ScSet);

const idOf = (id: unknown) => (id == null ? undefined : String(id));

const formatIds = (item: YtInfo) => (item.formats || []).map((f) => String((f as { format_id?: unknown } | null)?.format_id ?? ""));
// 미리듣기(30초 조각)만 있는 곡인가. 조각은 포맷 이름 끝이 _preview다
const previewOnly = (item: YtInfo) => {
  const ids = formatIds(item);
  return ids.length > 0 && ids.every((id) => /_preview$/.test(id));
};

// yt-dlp가 준 곡 하나 → 곡. 링크는 곡 페이지(짧은 링크, API 주소로 들어와도 같은 곡이면 같은 키)
function trackOf(item: YtInfo): ScTrack | null {
  if (!item.webpage_url) return null;
  const link = canonicalUrl(item.webpage_url);
  return {
    title: item.title || item.fulltitle || null,
    artist: item.uploader || undefined,
    duration: item.duration || 0,
    // thumbnail은 올린 원본(3000×3000까지), thumbnails[0]은 16×16이라 artOf로 500×500 주소로 바꾼다
    thumbnail: artOf(item.thumbnail || item.thumbnails?.at(-1)?.url),
    platform: "soundcloud",
    id: idOf(item.id),
    pageUrl: link,
    requestKey: link,
    audioUrl: link,
  };
}

// 곡 하나. 미리듣기만 열린 곡은 30초 조각을 곡처럼 틀지 않는다
function oneTrack(item: YtInfo): ScTrack {
  if (previewOnly(item)) throw codedError("sc-preview-only", L.soundcloud.previewOnly({ title: item.title ?? item.webpage_url ?? null }));
  const track = trackOf(item);
  if (!track) throw logTextError(L.soundcloud.lookupNoPageUrl({ id: item.id ?? null }));
  return track;
}

// 세트의 한 구간. 받을 수 없는 곡(null. 세트는 AAC만 요청해 미리듣기도 여기로 온다)과 미리듣기(짧은 링크로 들어온 세트)는 빼고 센다
function setOf(info: YtInfo, offset: number): ScSet {
  const entries = info.entries || [];
  const tracks = entries.flatMap((raw) => {
    const item = readInfo(raw);
    const track = item && !previewOnly(item) ? trackOf(item) : null;
    return track ? [track] : [];
  });
  return { title: info.title || null, setId: idOf(info.id) ?? null, tracks, total: info.playlist_count ?? null, nextOffset: offset + entries.length, skipped: entries.length - tracks.length };
}

/**
 * 곡 찾기. 곡 링크면 그 곡, 세트 링크면 offset부터 한 구간(SET_BATCH를 넘지 않는다). 짧은 링크는 yt-dlp가 푼 결과로 구분한다.
 * 곡(과 곡인지 모르는 짧은 링크)은 mp3까지 요청해 미리듣기를 원인으로 알리고, 세트는 AAC만 요청해 API 요청을 줄인다(미리듣기도 받을 수 없는 곡으로 센다).
 * 실패는 이름을 단 오류로 던진다(없는 곡, 세트, 지역 차단, 미리듣기, 요청 제한, 네트워크)
 */
async function find(url: string, { offset = 0, limit = SET_BATCH, what = "track" }: { offset?: number; limit?: number; what?: run.What } = {}, exec: RunYtDlp = ytdlp): Promise<Found> {
  const size = Math.max(1, Math.min(limit, SET_BATCH));
  const raw = await run.read(url, what === "set" ? "play" : "lookup", what, { playlistItems: `${offset + 1}:${offset + size}` }, exec);
  const info = readInfo(raw);
  if (!info) throw logTextError(L.soundcloud.lookupNotJson({ shape: answerShape(raw) }));
  if (info._type === "playlist") return { kind: "set", ...setOf(info, offset) };
  audioMeta.take(raw); // 청취 기록의 음원 메타데이터(readInfo가 버리는 필드까지)
  return { kind: "track", track: oneTrack(info) };
}

// 선택한 포맷의 정보. AAC가 없는 곡은 mp3까지 요청해 한 번 더 조회한다
async function streamInfo(url: string, canPlayHls: boolean, exec: RunYtDlp) {
  const ask = (formats: run.Formats) => run.read(url, formats, "track", { format: "bestaudio/best" }, exec);
  try {
    return await ask(canPlayHls ? "play" : "progressive");
  } catch (error) {
    if (codeOf(error) !== "no-formats") throw error;
    // 실패 범위는 이 곡이다(mp3가 있는 곡은 된다)
    if (!canPlayHls) throw Object.assign(codedError("stream-failed", L.soundcloud.hlsNoMp3(), { cause: error }), { scope: "track" });
    return ask("lookup");
  }
}

/**
 * 재생용 스트림 서술자. AAC(HLS)를 요청하고, HLS를 못 여는 ffmpeg면 mp3를 요청한다.
 * AAC가 없는 곡은 mp3까지 요청해 한 번 더 본다. 미리듣기 조각이 선택되면 틀지 않는다. 탐색은 ffmpeg가 한다.
 */
async function getStream(url: string, { canPlayHls = true }: { canPlayHls?: boolean } = {}, exec: RunYtDlp = ytdlp) {
  const raw = await streamInfo(url, canPlayHls, exec);
  audioMeta.take(raw);
  const info = readInfo(raw);
  if (!info) throw codedError("stream-failed", L.soundcloud.streamNotJson({ shape: answerShape(raw) }));
  if (!info.url) throw codedError("stream-failed", L.soundcloud.streamNoUrl({ formatId: info.format_id ?? null }));
  if (/_preview$/.test(info.format_id || "")) throw codedError("sc-preview-only", L.soundcloud.previewOnly({ title: info.title ?? url }));
  return {
    url: info.url,
    protocol: info.protocol || null,
    duration: Math.round(info.duration || 0),
    platform: "soundcloud",
    httpHeaders: info.http_headers || {},
  };
}

/**
 * 캐시로 다운로드한다(extra는 다운로드할 파일, 변환 옵션). AAC를 다운로드하고, AAC가 없는 곡은 mp3까지 요청해 미리듣기 조각이 아닌 것을 다운로드한다.
 * 미리듣기만 열린 곡은 다운로드할 것이 없어 "포맷 없음"으로 실패한다
 */
async function download(url: string, extra: YtDlpFlags, exec: RunYtDlp = ytdlp) {
  try {
    return await run.call(url, "play", "track", extra, exec);
  } catch (error) {
    if (codeOf(error) !== "no-formats") throw error;
    return run.call(url, "lookup", "track", { ...extra, format: "bestaudio[format_id!*=preview]/best[format_id!*=preview]" }, exec);
  }
}

export { SET_BATCH, find, getStream, download, trackOf, previewOnly };
export type { ScTrack, ScSet, Found };
