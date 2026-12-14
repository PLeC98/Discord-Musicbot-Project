// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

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
 * 이야기 모드. page: 현재 페이지와 전체 페이지 수, pause, resume: 멈춤 버튼(자동 넘김만 멈춘다), sound: 소리 버튼, hint: 첫 페이지의 넘기는 법 안내(터치, 마우스),
 * pages: 진행 바와 페이지 목록의 페이지 이름(1위 곡을 미리 말하지 않는 일반 이름), nowPlaying: 지금 나오는 곡 판, share: 공유 창.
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
  soundOn: "소리 켜기",
  soundOff: "소리 끄기",
  replay: "다시 보기",
  share: "공유",
  shareFailed: "리캡 카드를 만들지 못했어요",
  hint: { touch: "위로 밀어서 넘겨요", mouse: "휠이나 화살표 키로 넘겨요" },
  progress: "목차",
  pages: {
    total: "청취 시간",
    top: "1위 곡",
    songs: "많이 들은 곡",
    artists: "많이 들은 가수",
    channels: "자주 찾은 채널",
    broadcasts: "오래 틀어 둔 방송",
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
    day: "가장 많이 모여서 들은 날",
    milestones: "세운 기록",
    together: "함께 들은 시간",
    awards: "상",
    summary: "한 장에 담으면",
    end: "끝",
  } as Record<string, string>,
  nowPlaying: { title: "지금 나오는 곡", none: "나오는 곡이 없어요" },
  /** 공유 창. styles: 카드 배경 선택, other: 기기의 공유(파일 공유가 되는 기기만) */
  shareSheet: {
    title: "리캡 카드",
    styles: { art: "대표 색", dark: "어둡게", light: "밝게" } as Record<string, string>,
    style: "배경",
    save: "저장",
    copy: "이미지 복사",
    other: "다른 앱으로",
    making: "카드를 만들고 있어요",
    saved: "리캡 카드를 저장했어요",
    copied: "이미지를 복사했어요",
    copyFailed: "이 브라우저에서는 이미지를 복사할 수 없어요. 저장해서 올려 주세요",
  },
  details: "자세히 보기",
  end: "끝까지 봤어요",
  endNote: (period: string) => `${period} 이야기는 여기까지예요`,
  older: "이전 기간",
  newer: "다음 기간",
  cover: { guild: (name: string) => `${name} 리캡`, me: "내 리캡", pickPeriod: "기간 고르기", prevYear: "이전 해", nextYear: "다음 해" },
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
    timeLeft: "남은 시간",
    right: "정답이에요!",
    wrong: "아쉬워요!",
  },
  reveal: {
    title: (period: string) => `${period}의 1위 곡`,
    plays: (n: string) => `${n}번 들었어요`,
    bestDay: (date: string, n: string) => `${date} 하루에만 ${n}번`,
  },
  /** 순위 목록 페이지의 뜸(그대로 그 페이지의 머리 문장이 된다). channelsTitle은 방송 페이지 아래 채널 목록의 소제목 */
  ranks: { songs: (period: string) => `${period}에 많이 들은 곡은`, artists: (period: string) => `${period}에 많이 들은 가수는`, channels: "자주 찾은 채널은", channelsTitle: "자주 찾은 채널", broadcasts: "가장 오래 틀어 둔 방송은" },
  artist: { pre: (period: string) => `${period}의 가수는` },
  /** 모음 페이지의 뜸(그대로 그 페이지의 머리 문장이 된다) */
  collection: { newSongs: (period: string) => `${period}에 처음 만난 곡은`, newArtists: (period: string) => `${period}에 새로 만난 가수는`, autoplayFound: () => "자동재생이 찾아 준 곡은", mine: () => "내가 직접 넣은 곡은", onlyOnce: () => "딱 한 번만 들은 곡은", faded: () => "이번엔 뜸해진 가수는" },
  /** 장르, 연대 페이지의 뜸 문장(답은 공개 때 뒤에 붙는다)과 장르 페이지 아래 연대 막대의 한 줄 */
  bars: { genres: "가장 많이 들은 장르는", decades: "가장 많이 들은 연대는", decadesAlso: (top: string) => `발매 연대는 ${top}가 가장 많았어요` },
  months: "열두 달의 가수는",
  personality: { guild: (name: string) => `${name}${josa(name, "은")}`, me: "나는" },
  day: { pre: "가장 많이 모여서 들은 날은", hour: (hour: number, people: string) => `${hour}시에 ${people}명이 함께 들었어요` },
  milestones: (period: string) => `${period}에 세운 기록은`,
  /** 상 페이지의 뜸(기간 종류마다) */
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
  /** 함께 알리는 기간들. names는 짧은 것부터(지난달, 지난 분기, 2026년): 지난달과 지난 분기, 지난달, 지난 분기와 2026년. 해 뒤에 "12월"을 붙이면 새해의 12월로 읽힌다 */
  together: {
    month: "지난달",
    quarter: "지난 분기",
    list: (names: string[]) => {
      const rest = names
        .slice(0, -2)
        .map((name) => `${name}, `)
        .join("");
      const before = names.at(-2) ?? "";
      return `${rest}${before}${josa(before, "과")} ${names.at(-1) ?? ""}`;
    },
  },
};

/** 열리지 않은 리캡. need: 더 들어야 하는 시간, progress: 진행 바의 이름 */
const states = {
  closed: "아직 리캡을 만들 만큼 듣지 않았어요.",
  need: (time: string) => `${time} 더 들으면 열려요.`,
  progress: "리캡이 열리기까지",
  off: "청취 기록이 꺼져 있어요.",
  loadFailed: "리캡을 불러오지 못했어요.",
};

// 이전 같은 기간의 이름, 순위 오르내림, 카드 제목과 문장은 디스코드 /recap의 상세 보기에서도 쓰는 봇 공용 문구(bot/recap-cards, 화면에서는 text.bot.recapCards)다

/**
 * 새 리캡 알림. dot은 리캡 버튼의 점(화면 읽기). 서버 목록 위 배너: title은 제목(name은 기간 이름), me는 내 리캡 버튼, guild는 서버 버튼의 이름(화면 읽기),
 * more는 들어가지 못한 서버를 모은 버튼(n은 서버 수), moreLabel은 그 버튼의 이름(화면 읽기)
 */
const announce = {
  dot: "새 리캡",
  title: (name: string) => `${name} 리캡이 준비됐어요`,
  me: "내 리캡",
  guild: (name: string) => `${name} 서버 리캡`,
  more: (n: number) => `외 ${n}곳`,
  moreLabel: (n: number) => `다른 서버 리캡 ${n}곳`,
};

export { head, story, periods, states, announce };
