// 판정: 청취 기록의 재생 종류, 끝난 원인, 시간 단위. 화면도 타입을 읽으므로 Node 모듈을 부르지 않는다(키는 rules/listening-keys)

/** 재생의 종류. 라이브와 라디오는 길이가 없어 끝까지 들었는지 판정하지 않는다 */
type PlayKind = "track" | "live" | "radio" | "file";

/**
 * 기록할 끝난 원인. 플레이어의 곡 끝 원인(onTrackEnd의 reason), 플레이어를 버린 원인(dispose의 end), 봇 종료(shutdown).
 * switched: 곡이 끝나기 전에 다른 곡의 소리로 바뀌었다(기록기가 정한다). 모르는 것은 other
 */
type EndKind = "finished" | "skipped" | "jumped" | "previous" | "stopped" | "left" | "shutdown" | "sponsorblock" | "overflow" | "stalled" | "error" | "switched" | "other";

const END_KINDS: Record<string, EndKind> = {
  idle: "finished",
  skip: "skipped",
  jump: "jumped",
  previous: "previous",
  stop: "stopped",
  // 플레이어를 버렸다. 봇이 채널에서 나갔으면(사람이 시켰든, 혼자 남았든, 디스코드 쪽이든) left, 봇 쪽 문제면 오류.
  // stopped(사람이 정지)와 나눈다. 정지는 그 곡을 그만 들은 것이고, 나감은 곡과 상관없이 끝난 것이다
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
  sponsorblock: "sponsorblock",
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

/** 30초 넘게 들어야 한 번 들은 것으로 센다(유효 재생, 30초 넘게 들은 인원) */
const COUNTED_MS = 30_000;

export { endKindOf, hourOf, HOUR_MS, COUNTED_MS };
/**
 * 요청 메타데이터: 곡을 넣을 때 요청한 쪽(Spotify 곡, 자동재생 후보)이 준 메타데이터(곡 객체의 requestMeta). 청취 기록이 재생 행에 남긴다. 출처마다 필드를 하나 둔다.
 * 출처가 준 곡 이름은 요청마다 다를 수 있어 재생 항목이 아니라 여기에 둔다. spotify의 title, artists, album, isrc는 없을 수 있다
 */
type RequestMeta = { spotify?: { id: string | null; releaseDate: string | null; title?: string | null; artists?: string[]; album?: string | null; isrc?: string | null }; autoplay?: Record<string, unknown> };

/** 그 사람의 개인 기록 상태. on: 켜짐, paused: 사용 중지이고 지난 기록이 있다, off: 꺼짐(켠 적이 없거나 기록을 삭제했다) */
type PersonalState = { kind: "on" } | { kind: "paused" } | { kind: "off" };

/** 요청한 쪽이 준 곡 이름(Spotify 링크, 자동재생 후보). 재생 항목에 이름이 아직 없을 때 대신 보여 준다 */
function requestNames(extra: { request?: RequestMeta }): { title: string | null; artist: string | null } {
  const spotify = extra.request?.spotify;
  if (spotify?.title) return { title: spotify.title, artist: spotify.artists?.join(", ") || null };
  const autoplay = extra.request?.autoplay;
  const title = typeof autoplay?.title === "string" && autoplay.title ? autoplay.title : null;
  return { title, artist: title && typeof autoplay?.artist === "string" && autoplay.artist ? autoplay.artist : null };
}

/** 재생 항목의 이름(title, uploader). 항목에 이름이 없으면 요청한 쪽이 준 이름을 쓴다 */
function withNames<T extends { extra: { request?: RequestMeta } }>(row: T, title: string | null, uploader: string | null): T & { title: string | null; uploader: string | null } {
  if (title) return { ...row, title, uploader };
  const names = requestNames(row.extra);
  return { ...row, title: names.title, uploader: uploader ?? names.artist };
}

export { requestNames, withNames };
export type { EndKind, PlayKind, RequestMeta, PersonalState };
