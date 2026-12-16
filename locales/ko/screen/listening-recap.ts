// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 리캡 화면(서버 리캡, 내 리캡). 장과 카드의 값은 rules/listening-recap이 내고 문장은 여기서 붙인다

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
 * 이야기 모드의 틀. page: 현재 페이지와 전체 페이지 수, sound: 소리 버튼, hint: 첫 페이지의 넘기는 법 안내(터치, 마우스), progress: 목차 버튼,
 * nowPlaying: 지금 나오는 곡 판, share: 공유 창. 장면의 글은 recap-story다. period는 짧은 기간 이름(10월, 4분기, 2026년), name은 서버 이름
 */
const story = {
  close: "닫기",
  prev: "이전",
  next: "다음",
  page: (n: number, total: number) => `${n} / ${total}`,
  start: "시작하기",
  soundOn: "소리 켜기",
  soundOff: "소리 끄기",
  replay: "다시 보기",
  share: "공유",
  shareFailed: "리캡 카드를 만들지 못했어요",
  hint: { touch: "위로 밀어서 넘겨요", mouse: "휠이나 화살표 키로 넘겨요" },
  progress: "목차",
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
  cover: { guild: (name: string) => `${name} 리캡`, me: "내 리캡", pickPeriod: "기간 고르기", prevYear: "이전 해", nextYear: "다음 해" },
  summary: (period: string) => `${period}, 한 장에 담으면`,
};

/** 기간의 이름. short는 이야기 문장 안에 넣는 짧은 이름 */
const periods = {
  month: (y: number, m: number) => `${y}년 ${m}월`,
  quarter: (y: number, q: number) => `${y}년 ${q}분기`,
  year: (y: number) => `${y}년`,
  short: { month: (m: number) => `${m}월`, quarter: (q: number) => `${q}분기`, year: (y: number) => `${y}년` },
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
 * 새 리캡 알림. dot은 리캡 버튼의 점(화면 읽기). 서버 목록 위 배너(제목은 채널 공지와 같은 text.bot.recap): me는 내 리캡 버튼, guild는 서버 버튼의 이름(화면 읽기),
 * more는 들어가지 못한 서버를 모은 버튼(n은 서버 수), moreLabel은 그 버튼의 이름(화면 읽기), settings는 알림 설정으로 가는 버튼
 */
const announce = {
  dot: "새 리캡",
  settings: "알림 설정",
  me: "내 리캡",
  guild: (name: string) => `${name} 서버 리캡`,
  more: (n: number) => `외 ${n}곳`,
  moreLabel: (n: number) => `다른 서버 리캡 ${n}곳`,
};

export { head, story, periods, states, announce };
