// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 판정: 청취 기록의 재생 종류, 끝난 원인, 시간 단위. 화면도 타입을 읽으므로 Node 모듈을 import하지 않는다

/** 재생의 종류. 라이브와 라디오는 길이가 없어 끝까지 들었는지 판정하지 않는다 */
type PlayKind = "track" | "live" | "radio" | "file";

/** 기록할 끝난 원인. switched: 곡이 끝나기 전에 다른 곡의 소리로 바뀌었다(기록기가 정한다) */
type EndKind = "finished" | "skipped" | "jumped" | "previous" | "stopped" | "left" | "shutdown" | "overflow" | "stalled" | "error" | "switched" | "other";

const END_KINDS: Record<string, EndKind> = {
  idle: "finished",
  skip: "skipped",
  jump: "jumped",
  previous: "previous",
  stop: "stopped",
  // 플레이어를 버린 원인. 봇이 채널에서 나갔으면 left, 봇 쪽 문제면 error.
  // left는 곡과 상관없이 끝난 것이라 그 곡을 그만 들은 stopped와 나눈다
  leave: "left",
  "alone-timeout": "left",
  kicked: "left",
  "stage-ended": "left",
  "stage-disconnect": "left",
  "channel-gone": "left",
  "guild-gone": "left",
  "operator-leave": "left",
  "dashboard-leave": "left",
  "queue-drained": "left",
  shutdown: "shutdown",
  "voice-lost": "error",
  fault: "error",
  "fault-cleared": "error",
  "fault-restart": "error",
  "connect-failed": "error",
  "restore-failed": "error",
  "adopt-failed": "error",
  switched: "switched",
  // SponsorBlock으로 끝 구간을 건너뛰어 끝난 곡도 끝까지 재생한 것으로 본다
  sponsorblock: "finished",
  overflow: "overflow",
  "buffering-stall": "stalled",
  stuck: "stalled",
  "stream-error": "error",
  error: "error",
};

const endKindOf = (reason: string): EndKind => END_KINDS[reason] ?? "other";

const HOUR_MS = 3_600_000;

/** 그 시각이 속한 UTC 한 시간의 시작(밀리초) */
const hourOf = (at: number) => Math.floor(at / HOUR_MS) * HOUR_MS;

/** 30초 넘게 들어야 한 번 들은 것으로 집계한다(유효 재생, 30초 넘게 들은 인원) */
const COUNTED_MS = 30_000;

/**
 * 기록 보관 기간(개월). 정하지 않으면 무기한. 12, 24가 아니라 13, 25인 것은 해가 바뀐 뒤에도 지난해가 통째로 남아
 * 지난해의 연간 리캡을 볼 수 있어서다
 */
const RETENTIONS = [13, 25] as const;
type Retention = (typeof RETENTIONS)[number];
const isRetention = (v: unknown): v is Retention => RETENTIONS.some((r) => r === v);
/** next가 now보다 짧은 보관 기간인가(null은 무기한). 줄이면 다음 정리 때 기록이 지워져 진입점마다 확인을 받는다 */
const shortens = (next: number | null, now: number | null) => (next ?? Infinity) < (now ?? Infinity);

/** 비공개 세션의 길이(분). 기본은 6시간(Spotify 비공개 세션과 같다), 직접 넣을 수 있는 것은 1분 ~ 24시간, INCOGNITO_MINUTES는 미리 보여 주는 길이 */
const INCOGNITO_MINUTES = [30, 60, 120, 180, 360, 720, 1440] as const;
const INCOGNITO_DEFAULT_MINUTES = 360;
const INCOGNITO_MAX_MINUTES = 1440;
const isIncognitoMinutes = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= INCOGNITO_MAX_MINUTES;

/** 지금 개인 기록을 쌓는가: 켜져 있고 비공개 세션이 아니다. setting은 개인 청취 기록 설정(없으면 null), at은 지금(밀리초) */
const recordsNow = (setting: { on: boolean; incognitoUntil?: number | null } | null, at: number) => Boolean(setting?.on) && !(setting?.incognitoUntil && setting.incognitoUntil > at);

/** 개인 청취 기록을 켜라는 안내를 보고 답하지 않은 사람에게 다시 안내하지 않는 기간. 지나면 안내한 기록도 지운다 */
const OFFER_QUIET_MS = 90 * 24 * HOUR_MS;

/** 재생 하나에 남기는 라디오 곡 구간의 상한. 한 곡 3분 기준 하루 종일 튼 방송(480곡) 분량 */
const SEGMENTS_MAX = 500;

export { endKindOf, hourOf, isRetention, shortens, isIncognitoMinutes, recordsNow, HOUR_MS, COUNTED_MS, SEGMENTS_MAX, OFFER_QUIET_MS, RETENTIONS, INCOGNITO_MINUTES, INCOGNITO_DEFAULT_MINUTES, INCOGNITO_MAX_MINUTES };
/**
 * 요청 메타데이터: 곡을 추가할 때 요청 측(Spotify 곡, 자동재생 후보)이 준 것. 곡 이름이 요청마다 다를 수 있어 재생 항목이 아니라 재생 행에 남긴다.
 * art: 재생 중 패널에 표시된 앨범 아트(Spotify 앨범 아트 등). 요청 측과 재생 항목의 플랫폼이 다를 때만 남긴다
 */
type RequestMeta = { art?: string | null; spotify?: { id: string | null; releaseDate: string | null; title?: string | null; artists?: string[]; album?: string | null; isrc?: string | null }; autoplay?: Record<string, unknown> };

/**
 * 해당 사용자의 개인 기록 상태. on: 켜짐, incognito: 켜져 있지만 until(밀리초)까지 비공개 세션이라 쌓지 않는다, paused: 사용 중지이고 지난 기록이 있다,
 * off: 꺼짐(켠 적이 없거나 기록을 삭제했다)
 */
type PersonalState = { kind: "on" } | { kind: "incognito"; until: number } | { kind: "paused" } | { kind: "off" };

/** 요청 측이 준 곡 이름(Spotify 링크, 자동재생 후보). 재생 항목에 이름이 아직 없을 때 대신 보여 준다 */
function requestNames(extra: { request?: RequestMeta }): { title: string | null; artist: string | null } {
  const spotify = extra.request?.spotify;
  if (spotify?.title) return { title: spotify.title, artist: spotify.artists?.join(", ") || null };
  const autoplay = extra.request?.autoplay;
  const title = typeof autoplay?.title === "string" && autoplay.title ? autoplay.title : null;
  return { title, artist: title && typeof autoplay?.artist === "string" && autoplay.artist ? autoplay.artist : null };
}

/** 재생 한 줄에 보일 이름과 앨범 아트. 요청 측이 이름을 줬으면 그 이름과 앨범 아트(재생 중 패널에 표시된 것), 아니면 재생 항목의 것 */
function withShown<T extends { extra: { request?: RequestMeta } }>(row: T, item: { title: string | null; uploader: string | null; thumbnail: string | null }): T & { title: string | null; uploader: string | null; thumbnail: string | null } {
  const names = requestNames(row.extra);
  if (!names.title) return { ...row, ...item };
  return { ...row, title: names.title, uploader: names.artist ?? item.uploader, thumbnail: row.extra.request?.art ?? item.thumbnail };
}

/** 계정을 지운 사람이 고치거나 되돌린 곡 정보 수정(track_edits)의 by, undone_by 에 사용자 id 대신 남기는 값 */
const ERASED_EDITOR = "deleted";

export { requestNames, withShown, ERASED_EDITOR };
export type { EndKind, PlayKind, RequestMeta, PersonalState, Retention };
