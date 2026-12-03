// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 청취 통계 보드(서버 통계, 내 통계 화면이 같이 쓴다)

/** 기간(rules/local-clock의 Period) */
const periods = { week: "이번 주", weeks4: "최근 4주", month: "이번 달", year: "올해", all: "전체" };

/** 헤더 카드. server, mine: 제목, timeZone: 날짜와 요일을 나눈 시간대, allServers: 내 통계의 서버 필터에서 전체 */
const head = {
  server: "서버 통계",
  mine: "내 통계",
  timeZone: (zone: string) => `시간대 ${zone}`,
  since: (period: string, date: string) => `${period} (${date}부터)`,
  soFar: (period: string) => `${period} (지금까지)`,
  pickPeriod: "기간 고르기",
  allServers: "모든 서버",
  serverFilter: "서버",
  unknownServer: "봇이 없는 서버",
  visibleOnly: "볼 수 있는 음성 채널에서 들은 것만 집계해요.",
  refresh: "새로고침",
};

/** 큰 숫자 카드. perDay: 하루 평균 청취 시간, togetherShare: 청취 시간 중 함께 들은 비율 */
const tiles = {
  heard: "청취 시간",
  plays: "재생 횟수",
  playsNote: "30초 넘게 들었거나 끝까지 들은 재생만 집계해요.",
  together: "같이 들은 시간",
  listeners: "평균 동시 청취자",
  days: "들은 날",
  perDay: (time: string) => `하루 평균 ${time}`,
  playsPerDay: (n: string) => `하루 평균 ${n}번`,
  togetherShare: (percent: string) => `청취 시간의 ${percent}`,
  streak: (n: string) => `최장 연속 ${n}일`,
  listenersSub: "한 명 이상 듣던 시간 기준",
};

/** 숫자 뒤의 단위 */
const units = { hours: "시간", minutes: "분", times: "번", days: "일", people: "명" };

/** 청취 시간 표기. h: 시간, m: 분 */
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
  tabs: { songs: "곡", artists: "가수", channels: "채널", broadcasts: "방송" },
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

/** 출처와 종류. sources: 출처 키(rules/listening-stats의 sourceOf), kinds: 곡 정보의 종류(rules/listening-stats의 contentKindOf) */
const shares = {
  title: "출처와 종류",
  sourcesTitle: "출처",
  kindsTitle: "종류",
  sources: { radio: "인터넷 라디오", unknown: "알 수 없음" } as Record<string, string>,
  kinds: { song: "곡", cover: "커버", derivative: "파생", soundtrack: "사운드트랙", mix: "믹스", broadcast: "방송", "not-music": "영상", unknown: "알 수 없음" } as Record<string, string>,
  autoplay: "자동재생 청취 시간",
  share: (percent: string, time: string) => `${percent} · ${time}`,
};

/** 장르와 연대 분포. 장르 그룹의 이름은 리캡 카드와 같이 쓰는 봇 문구(text.bot.recapCard.genres), decade: 연대의 첫해를 받는다, unknown: 확인된 곡 중 값이 없는 곡의 줄 이름 */
const facets = {
  genresTitle: "장르",
  decadesTitle: "연대",
  decade: (year: string) => `${year}년대`,
  unknown: "알 수 없음",
};

/** 재미 목록과 내가 넣은 곡 */
const extras = {
  completed: "끝까지 들은 곡",
  completedNote: "6번 이상 들은 곡 중 끝까지 들은 비율이 높은 곡",
  completedValue: (percent: string, n: number) => `${percent} (${n}번)`,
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
