// 리캡 화면(서버 리캡, 내 리캡). 장과 카드의 값은 rules/listening-recap이 내고 문장은 여기서 붙인다

import { josa } from "../../../src/infra/josa.ts";

/** 머리. open: 통계 화면에서 리캡으로 가는 버튼, ongoing: 끝나지 않은 기간, details: 같은 기간의 통계로 가는 버튼 */
const head = {
  server: "서버 리캡",
  mine: "내 리캡",
  open: "리캡",
  ongoing: "지금까지",
  kinds: { month: "월간", quarter: "분기", year: "연간" },
  period: "기간",
  details: "자세히 보기",
  back: "돌아가기",
};

/**
 * 이야기 모드. page: 지금 쪽과 전체 쪽 수, pause, resume: 멈춤 버튼, paused: 멈춘 동안 진행 막대 옆의 표시, sound: 소리 버튼, hint: 첫 쪽의 넘기는 법 안내(터치, 마우스),
 * keys: 넓은 화면의 키 안내, pages: 진행 막대와 쪽 목록의 쪽 이름(1위 곡을 미리 말하지 않는 일반 이름), nowPlaying: 지금 나오는 곡 판, share: 공유 창.
 * period는 짧은 기간 이름(10월, 4분기, 2026년), name은 서버 이름
 */
const story = {
  close: "닫기",
  prev: "이전",
  next: "다음",
  page: (n: number, total: number) => `${n} / ${total}`,
  start: "시작하기",
  pause: "일시정지",
  resume: "재생",
  paused: "멈춤",
  soundOn: "소리 켜기",
  soundOff: "소리 끄기",
  replay: "처음부터 다시",
  share: "공유",
  shareFailed: "리캡 카드를 만들지 못했어요",
  hint: { touch: "위로 밀어서 넘겨요", mouse: "휠이나 화살표 키로 넘겨요" },
  keys: "화살표 키로 넘기고, Space로 멈추고, M으로 소리를 꺼요",
  progress: "쪽 목록",
  pages: {
    total: "들은 시간",
    quiz: "1위 곡 맞히기",
    reveal: "1위 곡",
    songs: "많이 들은 곡",
    artists: "많이 들은 가수",
    channels: "자주 찾은 채널",
    broadcasts: "오래 틀어 둔 방송",
    works: "많이 들은 작품",
    artist: "1위 가수",
    newSongs: "처음 만난 곡",
    newArtists: "새로 만난 가수",
    autoplayFound: "자동재생이 찾아 준 곡",
    mine: "내가 넣은 곡",
    onlyOnce: "한 번만 들은 곡",
    faded: "뜸해진 가수",
    genres: "장르",
    decades: "연대",
    months: "열두 달의 가수",
    personality: "듣는 성향",
    day: "가장 붐빈 날",
    milestones: "세운 기록",
    together: "함께 들은 시간",
    awards: "상",
    summary: "한 장에 담으면",
    end: "끝",
  } as Record<string, string>,
  nowPlaying: { title: "지금 나오는 곡", waiting: "시작하면 곡이 흘러나와요", hidden: "어떤 곡일까요?", none: "조용한 쪽이에요", from: (name: string) => `${name}의 곡` },
  /** 공유 창. styles: 카드 바탕 고르기, other: 기기의 공유(파일 공유가 되는 기기만) */
  shareSheet: {
    title: "리캡 카드",
    styles: { art: "그림 색", dark: "어둡게", light: "밝게" } as Record<string, string>,
    style: "바탕",
    save: "저장",
    copy: "이미지 복사",
    other: "다른 앱으로",
    making: "카드를 만들고 있어요",
    saved: "리캡 카드를 저장했어요",
    copied: "이미지를 복사했어요",
    copyFailed: "이 브라우저에서는 이미지를 복사할 수 없어요. 저장해서 올려 주세요",
  },
  details: "자세히 보기",
  edit: "리캡에서 뺄 항목",
  end: "끝까지 봤어요",
  endNote: (period: string) => `${period} 이야기는 여기까지예요`,
  older: "이전 기간",
  newer: "다음 기간",
  cover: { guild: (name: string) => `${name} 리캡`, me: "내 리캡", allServers: "모든 서버", server: "서버", pickServer: "서버 고르기", search: "서버 이름으로 찾기", noMatch: "찾는 서버가 없어요", pickPeriod: "기간 고르기" },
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
  /** 순위 목록 쪽의 뜸(그대로 그 쪽의 머리 문장이 된다). channelsTitle은 방송 쪽 아래 채널 목록의 소제목 */
  ranks: { songs: (period: string) => `${period}에 많이 들은 곡은`, artists: (period: string) => `${period}에 많이 들은 가수는`, channels: "자주 찾은 채널은", channelsTitle: "자주 찾은 채널", broadcasts: "가장 오래 틀어 둔 방송은", works: "가장 많이 들은 작품은" },
  artist: { pre: (period: string) => `${period}의 가수는` },
  /** 모음 쪽의 뜸(그대로 그 쪽의 머리 문장이 된다) */
  collection: { newSongs: (period: string) => `${period}에 처음 만난 곡은`, newArtists: (period: string) => `${period}에 새로 만난 가수는`, autoplayFound: () => "자동재생이 찾아 준 곡은", mine: () => "내가 직접 넣은 곡은", onlyOnce: () => "딱 한 번만 들은 곡은", faded: () => "이번엔 뜸해진 가수는" },
  /** 장르, 연대 쪽의 뜸 문장(답은 공개 때 뒤에 붙는다)과 장르 쪽 아래 연대 띠의 한 줄 */
  bars: { genres: "가장 많이 들은 장르는", decades: "가장 많이 들은 연대는", decadesAlso: (top: string) => `발매 연대는 ${top}가 가장 많았어요` },
  months: "열두 달의 가수는",
  personality: { guild: (name: string) => `${name}${josa(name, "은")}`, me: "나는" },
  day: { pre: "가장 붐빈 날은", hour: (hour: number) => `그날 ${hour}시가 가장 붐볐어요` },
  milestones: (period: string) => `${period}에 세운 기록은`,
  /** 상 쪽의 뜸(기간 종류마다) */
  awards: { month: "이달의 상은", quarter: "이번 분기의 상은", year: "올해의 상은" } as Record<string, string>,
  together: (period: string) => `${period}에 함께 들은 시간은`,
  summary: (period: string) => `${period}, 한 장에 담으면`,
};

/** 기간의 이름. short는 이야기 문장 안에 넣는 짧은 이름 */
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

/** 지난 같은 기간의 이름(기간 종류마다). soFar: 끝나지 않은 기간이 견주는 지난 기간의 같은 날까지 */
const before = { month: "지난달", quarter: "지난 분기", year: "작년" } as Record<string, string>;
const beforeSoFar = { month: "지난달 이맘때", quarter: "지난 분기 이맘때", year: "작년 이맘때" } as Record<string, string>;

/** 순위 오르내림 */
const move = {
  up: (n: number) => `${n}칸 올랐어요`,
  down: (n: number) => `${n}칸 내려갔어요`,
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

/** 새 리캡 알림. name은 기간 이름, dot은 리캡 입구의 점(화면 읽기) */
const announce = { guild: (name: string) => `${name} 서버 리캡이 준비됐어요`, me: (name: string) => `${name} 내 리캡이 준비됐어요`, open: "보기", dot: "새 리캡" };

export { head, story, periods, states, before, beforeSoFar, move, cards, excluded, announce };
