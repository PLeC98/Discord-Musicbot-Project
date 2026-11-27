// 청취 통계 보드(서버 통계, 내 통계 화면이 같이 쓴다)

import type { GenreGroup } from "../../../src/rules/genre-groups.ts";

/** 기간(rules/local-clock의 Period) */
const periods = { week: "이번 주", weeks4: "최근 4주", month: "이번 달", year: "올해", all: "전체" };

/** 헤더 카드. server, mine: 제목, timeZone: 날짜와 요일을 나눈 시간대, allServers: 내 통계의 서버 필터에서 전체, credits: 화면 아래 데이터 출처 표기의 머리말 */
const head = {
  server: "서버 통계",
  mine: "내 통계",
  timeZone: (zone: string) => `시간대 ${zone}`,
  since: (period: string, date: string) => `${period} (${date}부터)`,
  allServers: "모든 서버",
  serverFilter: "서버",
  unknownServer: "봇이 없는 서버",
  visibleOnly: "볼 수 있는 음성 채널에서 들은 것만 세어요.",
  credits: "곡 정보 출처",
  refresh: "새로고침",
};

/** 큰 숫자 카드. perDay: 하루 평균 들은 시간, togetherShare: 들은 시간 중 함께 들은 비율 */
const tiles = {
  heard: "들은 시간",
  plays: "재생 횟수",
  playsNote: "30초 넘게 들었거나 끝까지 들은 재생만 세어요.",
  together: "같이 들은 시간",
  listeners: "평균 동시 청취자",
  days: "들은 날",
  perDay: (time: string) => `하루 평균 ${time}`,
  playsPerDay: (n: string) => `하루 평균 ${n}번`,
  togetherShare: (percent: string) => `들은 시간의 ${percent}`,
  streak: (n: string) => `최장 연속 ${n}일`,
  listenersSub: "한 명 이상 듣던 시간 기준",
};

/** 숫자 뒤의 단위 */
const units = { hours: "시간", minutes: "분", times: "번", days: "일", people: "명" };

/** 들은 시간 표기. h: 시간, m: 분 */
const duration = {
  hm: (h: string, m: number) => (m ? `${h}시간 ${m}분` : `${h}시간`),
  m: (m: number) => `${m}분`,
  underMinute: "1분 미만",
};

/** 요약 줄: 가장 많이 들은 곡, 가수, 가장 많이 듣는 때 */
const highlights = {
  topSong: "가장 많이 들은 곡",
  topArtist: "가장 많이 들은 가수",
  topChannel: "가장 많이 들은 채널",
  peak: "가장 많이 듣는 시간",
  peakValue: (weekday: string, hour: number) => `${weekday}요일 ${hour}시`,
};

/** 순위 카드. tabs: 목록(작품은 있을 때만), sort: 정렬, plays: 횟수, days: 들은 날 수, songsIn: 방송 줄을 펼치는 버튼(방송 안에서 들은 곡 수) */
const ranking = {
  title: "많이 들은 순위",
  tabs: { songs: "곡", artists: "가수", channels: "채널", broadcasts: "방송", works: "작품" },
  sort: { plays: "횟수", time: "시간" },
  plays: (n: string) => `${n}번`,
  days: (n: string) => `${n}일 들음`,
  more: "더 보기",
  less: "접기",
  empty: "이 기간에 들은 기록이 없어요.",
  unknownUploader: "올린 사람 모름",
  unconfirmed: "가수 미확인",
  rank: (n: number) => `${n}위`,
  songsIn: (n: string) => `들은 곡 ${n}`,
};

/** 요일과 시간 히트맵. weekdays: 월요일부터 */
const clock = {
  title: "요일과 시간",
  weekdays: ["월", "화", "수", "목", "금", "토", "일"],
  cell: (weekday: string, hour: number, time: string) => `${weekday}요일 ${hour}시 · ${time}`,
  hourTotal: (hour: number, time: string) => `${hour}시 · ${time}`,
  less: "적게",
  more: "많이",
};

/** 출처와 종류. sources: 출처 키(rules/listening-stats의 sourceOf), kinds: 재생 종류 */
const shares = {
  title: "출처와 종류",
  sourcesTitle: "출처",
  kindsTitle: "종류",
  sources: { "spotify-link": "Spotify 링크", radio: "인터넷 라디오", unknown: "알 수 없음" } as Record<string, string>,
  kinds: { track: "곡", live: "라이브", radio: "라디오", file: "파일" } as Record<string, string>,
  autoplay: "자동재생으로 들은 시간",
  share: (percent: string, time: string) => `${percent} · ${time}`,
};

/** 장르와 연대 분포. genres: 장르 그룹의 화면 이름(국내 음원 앱 표기), decade: 연대의 첫해를 받는다, genresCoverage, decadesCoverage: 확인된 곡을 들은 시간 중 값이 있는 비율을 받는다 */
const facets = {
  genresTitle: "장르",
  decadesTitle: "연대",
  genres: { kpop: "K-POP", jpop: "J-POP", pop: "POP", ballad: "발라드", dance: "댄스", electronic: "일렉트로니카", hiphop: "랩/힙합", rnb: "R&B/Soul", rock: "록/메탈", indie: "인디음악", folk: "포크/블루스", ost: "OST", anime: "애니메이션", classical: "클래식", jazz: "재즈", latin: "라틴", world: "월드뮤직", trot: "트로트", other: "기타" } satisfies Record<GenreGroup, string> as Record<string, string>,
  decade: (year: string) => `${year}년대`,
  genresCoverage: (percent: string) => `확인된 곡을 들은 시간 중 장르 정보가 있는 ${percent}만으로 계산했어요.`,
  decadesCoverage: (percent: string) => `확인된 곡을 들은 시간 중 발매 연도 정보가 있는 ${percent}만으로 계산했어요.`,
};

/** 재미 목록과 내가 넣은 곡 */
const extras = {
  completed: "끝까지 들은 곡",
  completedNote: "6번 이상 들은 곡 중 끝까지 들은 비율이 높은 곡",
  completedValue: (percent: string, n: number) => `${percent} (${n}번)`,
  skipped: "중간에 건너뛴 곡",
  skippedMine: "내가 넣었다가 건너뛴 곡",
  skippedValue: (n: number) => `${n}번 건너뜀`,
  mine: "내가 넣은 곡",
  empty: "아직 없어요.",
};

const states = {
  guildOff: "이 서버는 청취 기록이 꺼져 있어요.",
  guildOffSub: "서버 관리자가 서버 설정에서 켤 수 있어요.",
  meOff: "청취 기록이 꺼져 있어요.",
  meOffSub: "설정에서 청취 기록을 켜면 그때부터 기록해요.",
  empty: "이 기간에 들은 기록이 없어요.",
  loadFailed: "통계를 불러오지 못했어요.",
};

export { periods, head, tiles, units, duration, highlights, ranking, clock, shares, facets, extras, states };
