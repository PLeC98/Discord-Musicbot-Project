// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 화면에 보내는 플레이어 모양(contract/player)

import type { Request } from "express";
import { artOf } from "../rules/track-art.ts";
import * as embeddedArt from "../sources/embedded-art.ts";
import { QUEUE_PAGE, QUEUE_WINDOW_MAX, type PlayerState, type PlayingView, type QueueTrackView, type SearchTrack } from "./contract/player.ts";
import { canonicalUrl } from "../rules/canonical-url.ts";
import type { Song } from "../usecases/song-search.ts";
import type { Player } from "../player/player.ts";
import type { QueuedTrack } from "../player/track.ts";
import * as trackState from "../player/track-state.ts";
import { playingLengthSec } from "../player/current-playback.ts";
// 라벨은 재생 패널과 같은 표에서 나온다. 화면이 따로 들지 않게 서버가 담아 보낸다
import * as genreConfig from "../config/genres.ts";
import { playbackStatus, soundAttached } from "../ui/player-status.ts";
import { autoplayGenre, type Autoplay } from "../rules/autoplay-mode.ts";

// 켜 둔 장르의 보여 줄 이름(꺼져 있으면 null)
const autoplayLabel = (autoplay: Autoplay) => {
  const genre = autoplayGenre(autoplay);
  return genre ? genreConfig.labelOf(genre) : null;
};

/**
 * 화면에 거는 앨범 아트. 앨범 아트 주소가 있으면 그것, 직접 링크 곡이면 찾아 둔 파일 태그의 이미지(이 봇의 경로, 해시가 이미지 내용을 가리킨다). 모르면 null(아이콘).
 * 찾기를 시작하지 않는다(읽기만. 찾으면 플레이어가 새로 그리게 알린다)
 */
function trackArtUrl(guildId: string | undefined, track: Pick<QueuedTrack, "thumbnail" | "audioUrl">): string | null {
  const known = artOf(track.thumbnail);
  if (known || !guildId) return known;
  const art = embeddedArt.artFor(track);
  return art ? `/api/guilds/${guildId}/art/${art.fingerprint}.jpg` : null;
}

function queueTrack(guildId: string | undefined, t: QueuedTrack, i: number): QueueTrackView {
  return {
    index: i,
    // 대기열 ID. 빼기, 옮기기는 순번이 아니라 이것으로 가리킨다(그 사이 대기열이 바뀌어도 그 곡)
    entry: t.entry ?? null,
    title: t.title,
    artist: t.artist,
    duration: t.duration,
    isLive: Boolean(t.isLive),
    upcoming: t.liveStatus === "is_upcoming",
    thumbnail: trackArtUrl(guildId, t),
    platform: t.platform,
    autoplay: Boolean(t.autoplay), // 자동재생이 미리 선택해 둔 곡. 화면에서 사용자 곡과 구분한다
    requestedBy: t.requestedBy ? { id: t.requestedBy.id } : null,
  };
}

/**
 * 지금 곡과 대기열 전체에 있는 곡의 주소 집합(정본으로 다듬은 것). 검색 결과에 "대기열" 배지를 달 때 본다.
 * 세 주소를 다 넣는다: 고정한 곡은 pageUrl이 입력 그대로, 출처가 있는 자동재생 곡은 유튜브 영상이 audioUrl에만 있다(스포티파이 곡을 유튜브로 튼 것도 같은 음원)
 */
function queuedUrls(player: Pick<Player, "currentTrack" | "queue">): Set<string> {
  const urls = new Set<string>();
  for (const t of [player.currentTrack, ...player.queue]) {
    if (!t) continue;
    for (const url of [t.requestKey, t.pageUrl, t.audioUrl]) if (typeof url === "string" && url) urls.add(canonicalUrl(url));
  }
  return urls;
}

/** 곡 추가 칸의 검색 결과 한 곡. queued는 queuedUrls */
function searchTrack(guildId: string, song: Song, queued: Set<string>): SearchTrack {
  const url = canonicalUrl(song.pageUrl);
  return {
    title: song.title ?? null,
    artist: song.artist ?? null,
    duration: song.duration,
    thumbnail: trackArtUrl(guildId, { thumbnail: song.thumbnail, audioUrl: "audioUrl" in song ? song.audioUrl : undefined }),
    platform: song.platform,
    url,
    isLive: "isLive" in song && Boolean(song.isLive),
    upcoming: "liveStatus" in song && song.liveStatus === "is_upcoming",
    inQueue: queued.has(url),
  };
}

// 요청의 정수. parseInt와 달리 "50junk", Infinity, 소수를 전부 NaN으로 거부한다
function toInt(value: unknown) {
  const n = Number(value);
  return Number.isInteger(n) ? n : NaN;
}

// 화면이 이미 펼쳐 둔 만큼을 그대로 반환해야 조작 직후 목록이 접히지 않는다. 0이면 대기열을 담지 않는다(재생 바처럼 대기열을 안 보는 화면)
function queueWindow(req: Request) {
  if (req.query?.queue === "0") return 0;
  const n = toInt(req.query?.queue);
  if (isNaN(n) || n <= 0) return QUEUE_PAGE;
  return Math.min(n, QUEUE_WINDOW_MAX);
}

// 지금 곡
function playingView(player: Player, track: QueuedTrack): PlayingView {
  return {
    // 대기열 ID. 넘기기, 이동이 보던 곡일 때만 하도록 담아 보낸다
    entry: track.entry ?? null,
    title: track.title,
    artist: track.artist,
    duration: track.duration,
    length: playingLengthSec(player, track),
    thumbnail: trackArtUrl(player.guild?.id, track),
    url: track.pageUrl,
    platform: track.platform,
    isLive: Boolean(player.isLive),
    // 밀리초까지 담는다. 1초 미만을 버리면 화면이 다시 읽을 때마다 진행 바가 최대 1초 뒤로 튄다
    currentTime: Math.round(player.getCurrentTime?.() || 0) / 1000,
    requestedBy: track.requestedBy ? { id: track.requestedBy.id } : null,
    // SponsorBlock 자동 스킵 구간(초, 카테고리 포함) + 하이라이트 지점. 대시보드 진행바 마커용
    sponsorSegments: (player.sponsor?.skipSegments || []).map((s) => ({ start: s.start, end: s.end, categories: s.categories || [] })),
    highlightAt: player.sponsor?.highlightAt ?? null,
  };
}

// 만든 순서. 화면이 늦게 온 옛 응답으로 새 상태를 덮지 않게 상태를 만들 때마다 오른다. 서버는 단일 스레드로 돌아
// 나중에 만든 상태가 그 전의 변경을 모두 담는다. boot는 봇을 다시 시작하면 바뀌어 순서가 처음부터임을 알린다
const BOOT = Date.now();
let made = 0;

// 이전 곡의 앨범 아트. 가짜 플레이어(테스트)는 필드가 없을 수 있다
function previousArt(player: Player) {
  if (!player.previousTracks || !player.queue) return null;
  const prev = trackState.previousOf(player);
  return prev ? trackArtUrl(player.guild?.id, prev) : null;
}

// 곡이 없을 때도 혼자 남음이면 멈춤이 참이다. 보이는 곡이 있을 때만 멈춤, 억제 사유로 보인다
function pauseView(player: Player, paused: boolean, shown: boolean) {
  return { paused: shown && paused, userPaused: player.pause.userPaused, heldBy: shown ? player.pause.heldBy : null };
}

function playerState(player: Player | null | undefined, queueLimit = QUEUE_PAGE): PlayerState {
  const order = { boot: BOOT, seq: ++made };
  if (!player) return { ...order, playing: false, paused: false, userPaused: false, heldBy: null, queue: [], queueTotal: 0, currentTrack: null, hasLive: false };
  const status = playbackStatus(player);
  // 재생이 실제로 시작되기 전(곡 해석/스트림 셋업 중)에는 곡을 노출하지 않는다. 그래야
  // 대시보드가 '재생 중 + 진행바'로 유령 재생을 보여주지 않는다.
  const track = soundAttached(player) ? player.currentTrack : null;
  return {
    ...order,
    playing: status.playing,
    ...pauseView(player, status.paused, Boolean(track)),
    volume: status.volume,
    loop: status.loop,
    currentTrack: track ? playingView(player, track) : null,
    hasPrevious: (player.previousTracks?.length ?? 0) > 0,
    previousThumbnail: previousArt(player),
    // 대기열이 비어도 자동재생이 켜져 있으면 넘기기가 된다
    autoplay: autoplayGenre(player.autoplay) !== null,
    autoplayGenre: autoplayGenre(player.autoplay),
    autoplayGenreLabel: autoplayLabel(player.autoplay),
    // 반복 버튼을 비활성화할지 정한다. 대기열 창 밖의 곡도 봐야 해서 클라이언트가 목록으로 셀 수 없다.
    hasLive: player.hasLiveTrack?.() ?? false,
    queue: (player.queue || []).slice(0, queueLimit).map((t, i) => queueTrack(player.guild?.id, t, i)),
    queueTotal: player.queue?.length ?? 0,
  };
}

export { queueTrack, queueWindow, playerState, toInt, trackArtUrl, queuedUrls, searchTrack };
