// 판정: 청취 기록의 재생 종류, 끝난 원인, 시간 단위. 화면도 타입을 읽으므로 Node 모듈을 부르지 않는다(키는 rules/listening-keys)

/** 재생의 종류. 라이브와 라디오는 길이가 없어 끝까지 들었는지 판정하지 않는다 */
type PlayKind = "track" | "live" | "radio" | "file";

/**
 * 기록할 끝난 원인. 플레이어의 곡 끝 원인(onTrackEnd의 reason), 플레이어를 버린 원인(dispose의 end), 봇 종료(shutdown).
 * switched: 곡이 끝나기 전에 다른 곡의 소리로 바뀌었다(기록기가 정한다). 모르는 것은 other
 */
type EndKind = "finished" | "skipped" | "jumped" | "previous" | "stopped" | "sponsorblock" | "overflow" | "stalled" | "error" | "switched" | "other";

const END_KINDS: Record<string, EndKind> = {
  idle: "finished",
  skip: "skipped",
  jump: "jumped",
  previous: "previous",
  stop: "stopped",
  // 플레이어를 버렸다. 사람이나 디스코드 쪽이 끝냈으면 정지, 봇 쪽 문제면 오류
  leave: "stopped",
  "alone-timeout": "stopped",
  kicked: "stopped",
  "stage-ended": "stopped",
  "stage-disconnect": "stopped",
  "channel-gone": "stopped",
  "guild-gone": "stopped",
  "operator-leave": "stopped",
  "dashboard-leave": "stopped",
  "queue-drained": "stopped",
  shutdown: "stopped",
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
export type { EndKind, PlayKind };
