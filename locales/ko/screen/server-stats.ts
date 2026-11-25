// 서버 통계 화면(그 서버의 멤버면 본다. 볼 수 없는 음성 채널의 재생은 빠진다)

const backToPlayer = "재생 화면으로";
const back = "돌아가기";

/** 최근 재생 기록. heard: 한 명 이상 듣던 시간과 곡 길이(모르면 길이를 뺀다), listeners: 가장 많을 때의 인원과 30초 넘게 들은 인원 */
const recent = {
  title: "최근 재생 기록",
  empty: "아직 기록된 재생이 없어요.",
  loadFailed: "재생 기록을 불러오지 못했어요.",
  more: "더 보기",
  playing: "재생 중",
  heard: (heard: string, length: string | null) => (length ? `${heard} / ${length} 들음` : `${heard} 들음`),
  nobody: "듣는 사람 없음",
  listeners: (max: number, over30s: number) => `최대 ${max}명 · 30초 넘게 들은 사람 ${over30s}명`,
};

/** 끝난 원인(rules/listening의 EndKind와 기동이 닫은 unknown) */
const endReasons = {
  finished: "끝까지 재생",
  skipped: "건너뜀",
  jumped: "다른 곡으로 이동",
  previous: "이전 곡으로",
  stopped: "정지",
  left: "봇이 나감",
  shutdown: "봇 종료",
  sponsorblock: "SponsorBlock 끝 구간",
  overflow: "길이 초과",
  stalled: "멈춰서 넘김",
  error: "오류",
  switched: "다른 곡으로 바뀜",
  other: "기타",
  unknown: "봇이 꺼져 끝을 모름",
};

export { backToPlayer, back, recent, endReasons };
