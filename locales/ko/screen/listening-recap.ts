// 리캡 화면(서버 리캡, 내 리캡). 장과 카드의 값은 rules/listening-recap이 내고 문장은 여기서 붙인다

import { josa } from "../../../src/infra/josa.ts";

/** 머리. open: 통계 화면에서 리캡으로 가는 버튼, ongoing: 끝나지 않은 기간, story: 이야기 모드를 여는 버튼, details: 같은 기간의 통계로 가는 버튼 */
const head = {
  server: "서버 리캡",
  mine: "내 리캡",
  open: "리캡",
  ongoing: "지금까지",
  kinds: { month: "월간", quarter: "분기", year: "연간" },
  period: "기간",
  story: "이야기로 보기",
  details: "자세히 보기",
  back: "돌아가기",
};

/**
 * 이야기 모드. page: 지금 쪽과 전체 쪽 수(장은 장 번호에 쓰여 숫자만), chapter: 장 제목 쪽의 머리, pages: 표지의 길이 안내,
 * auto: 자동 넘김 버튼, jump: 진행 막대의 장 칸. period는 짧은 기간 이름(10월, 4분기, 2026년), name은 서버 이름
 */
const story = {
  close: "닫기",
  prev: "이전",
  next: "다음",
  page: (n: number, total: number) => `${n} / ${total}`,
  chapter: (n: number) => `${n}장`,
  end: "끝까지 봤어요",
  start: "시작하기",
  pages: (n: number) => `${n}쪽`,
  autoOn: "자동 넘김 켜기",
  autoOff: "자동 넘김 멈추기",
  jump: (name: string) => `${name}${josa(name, "으로")} 가기`,
  replay: "처음부터 다시",
  details: "자세히 보기",
  cover: { guild: (name: string) => `${name} 리캡`, me: "내 리캡" },
  /** 큰 숫자의 앞뒤 문장 */
  total: {
    guild: (period: string, name: string) => `${period}, ${name}에서는`,
    guildAfter: "동안 음악이 흘렀어요",
    me: (period: string) => `${period} 동안`,
    meAfter: "음악을 들었어요",
  },
  quiz: {
    guild: (period: string, name: string) => `${period}에 ${name}에서 가장 많이 들은 곡은?`,
    me: (period: string) => `${period}에 내가 가장 많이 들은 곡은?`,
    skip: "모르겠어요",
    right: "정답이에요!",
    wrong: "아쉬워요!",
  },
  reveal: {
    title: (period: string) => `${period}의 1위 곡`,
    plays: (n: string) => `${n}번 들었어요`,
    bestDay: (date: string, n: string) => `${date} 하루에만 ${n}번`,
  },
};

/** 기간의 이름. short 는 이야기 문장 안에 넣는 짧은 이름 */
const periods = {
  month: (y: number, m: number) => `${y}년 ${m}월`,
  quarter: (y: number, q: number) => `${y}년 ${q}분기`,
  year: (y: number) => `${y}년`,
  short: { month: (m: number) => `${m}월`, quarter: (q: number) => `${q}분기`, year: (y: number) => `${y}년` },
};

/** 열리지 않은 리캡. need: 더 들어야 하는 시간, progress: 진행 막대의 이름 */
const states = {
  closed: "아직 리캡을 만들 만큼 듣지 않았어요.",
  need: (time: string) => `${time} 더 들으면 열려요.`,
  progress: "리캡이 열리기까지",
  off: "청취 기록이 꺼져 있어요.",
  loadFailed: "리캡을 불러오지 못했어요.",
};

/** 장의 제목 */
const chapters = { intro: "한눈에", songs: "곡", artists: "가수", facets: "장르와 연대", broadcasts: "방송과 채널", habits: "듣는 모습", together: "함께", outro: "요약" } as Record<string, string>;

/** 지난 같은 기간의 이름(기간 종류마다). soFar: 끝나지 않은 기간이 견주는 지난 기간의 같은 날까지 */
const before = { month: "지난달", quarter: "지난 분기", year: "작년" } as Record<string, string>;
const beforeSoFar = { month: "지난달 이맘때", quarter: "지난 분기 이맘때", year: "작년 이맘때" } as Record<string, string>;

/** 순위 오르내림 */
const move = {
  up: (n: number) => `${n}칸 올랐어요`,
  down: (n: number) => `${n}칸 내려갔어요`,
  same: "그대로예요",
  new: "새로 들어왔어요",
};

/** 카드 제목과 문장 */
const cards = {
  total: {
    title: "들은 시간",
    days: (n: string) => `${n}일 들었어요`,
    streak: (n: string) => `최장 ${n}일 연속`,
    plays: (n: string) => `${n}번 재생`,
    more: (when: string, percent: string) => `${when}보다 ${percent} 늘었어요`,
    less: (when: string, percent: string) => `${when}보다 ${percent} 줄었어요`,
    same: (when: string) => `${when}${josa(when, "과")} 비슷하게 들었어요`,
    first: "이 기간의 첫 곡",
    firstOf: (title: string, date: string) => `첫 곡: ${title} (${date})`,
  },
  topSong: { title: "가장 많이 들은 곡", share: (percent: string) => `들은 시간의 ${percent}`, bestDay: (date: string, n: string) => `${date}에 ${n}번 들었어요` },
  topArtist: { title: "가장 많이 들은 가수", share: (percent: string) => `들은 시간의 ${percent}`, months: (n: string) => `12개월 중 ${n}개월 1위`, calendar: "이 가수를 들은 날" },
  songs: "많이 들은 곡",
  artists: "많이 들은 가수",
  channels: "많이 들은 채널",
  broadcasts: "많이 들은 방송",
  works: "많이 들은 작품",
  mine: "내가 넣은 곡",
  autoplayFound: { title: "자동재생으로 만난 곡", note: "자동재생으로 처음 나온 뒤 직접 다시 넣은 곡" },
  newSongs: { title: "새로 들은 곡", note: "이전 기록에 없던 곡" },
  newArtists: { title: "새로 만난 가수", note: "이전 기록에 없던 가수" },
  faded: { title: "멀어진 가수", rank: (when: string, n: number) => `${when} ${n}위` },
  genres: "장르",
  decades: "발매 연대",
  personality: {
    title: "듣는 성향",
    names: { night: "밤에 듣는 편", repeat: "한 곡을 오래 듣는 편", discover: "새 곡을 찾아 듣는 편", together: "함께 듣는 편", dj: "직접 고르는 편", even: "고르게 듣는 편" } as Record<string, string>,
    about: { night: "늦은 밤과 새벽에 듣는 시간이 많아요.", repeat: "마음에 든 곡을 오래 반복해서 들어요.", discover: "처음 듣는 곡을 많이 찾아 들어요.", together: "여럿이 함께 듣는 시간이 많아요.", dj: "곡을 직접 골라 넣는 편이에요.", even: "여러 곡을 고르게 들어요." } as Record<string, string>,
    evidence: { night: (p: string) => `밤 11시 ~ 새벽 4시에 들은 시간 ${p}`, repeat: (p: string) => `상위 5곡이 전체 재생의 ${p}`, discover: (p: string) => `새로 들은 곡이 재생의 ${p}`, together: (p: string) => `함께 들은 시간 ${p}`, dj: (p: string) => `내가 넣은 곡이 재생의 ${p}` } as Record<string, (p: string) => string>,
  },
  milestones: {
    title: "이정표",
    what: { plays: (n: string) => `재생 ${n}번`, hours: (n: string) => `${n}시간`, songs: (n: string) => `들은 곡 ${n}곡` } as Record<string, (n: string) => string>,
    when: (date: string) => `${date}에 넘었어요`,
  },
  together: { title: "함께 들은 시간", share: (percent: string) => `들은 시간의 ${percent}` },
  awards: {
    title: "상",
    titles: { month: "이달의 상", quarter: "이번 분기의 상", year: "올해의 상" } as Record<string, string>,
    names: { crowd: "가장 많은 사람이 함께 들은 곡", dawn: "새벽의 곡", finished: "매번 끝까지 들은 곡" } as Record<string, string>,
    value: { crowd: (n: string) => `${n}명이 함께`, dawn: (n: string) => `새벽에 ${n}번`, finished: (n: string) => `${n}번 모두 끝까지` } as Record<string, (n: string) => string>,
  },
  busiest: { title: "가장 붐빈 날", hour: (hour: number) => `가장 붐빈 시간 ${hour}시`, song: "그날 가장 많은 사람이 들은 곡" },
  onlyOnce: { title: "딱 한 번 나온 곡", count: (n: string) => `${n}곡` },
  artistMonths: { title: "월별 1위 가수", month: (m: number) => `${m}월`, none: "기록 없음" },
  summary: { title: "요약", heard: "들은 시간", topSong: "1위 곡", topArtist: "1위 가수", topBroadcast: "1위 방송", personality: "성향" },
};

/** 리캡에서 뺀 것. note: 평소 통계에는 그대로 나온다는 안내 */
const excluded = {
  title: "리캡에서 뺀 항목",
  note: "뺀 항목은 이 리캡의 모든 카드와 들은 시간에서 빠져요. 통계에는 그대로 나와요.",
  exclude: (name: string) => `${name} 리캡에서 빼기`,
  excludeTip: "리캡에서 빼기",
  restore: "다시 넣기",
  unknown: "이름 모름",
  saveFailed: "리캡에서 뺄 항목을 저장하지 못했어요.",
};

export { head, story, periods, states, chapters, before, beforeSoFar, move, cards, excluded };
