// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 리캡 카드의 제목과 문장, 지난 같은 기간의 이름, 순위 오르내림. 대시보드 리캡과 디스코드 /recap 의 상세 보기가 같이 쓴다(bot/shared)

import { josa } from "../../../src/infra/josa.ts";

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
    title: "청취 시간",
    days: (n: string) => `${n}일 들었어요`,
    streak: (n: string) => `최장 ${n}일 연속`,
    plays: (n: string) => `${n}번 재생`,
    more: (when: string, percent: string) => `${when}보다 ${percent} 늘었어요`,
    less: (when: string, percent: string) => `${when}보다 ${percent} 줄었어요`,
    same: (when: string) => `${when}${josa(when, "과")} 비슷하게 들었어요`,
    first: "이 기간의 첫 곡",
    firstOf: (title: string, date: string) => `첫 곡: ${title} (${date})`,
  },
  topSong: { title: "가장 많이 들은 곡", share: (percent: string) => `청취 시간의 ${percent}`, bestDay: (date: string, n: string) => `${date}에 ${n}번 들었어요` },
  topArtist: { title: "가장 많이 들은 가수", share: (percent: string) => `청취 시간의 ${percent}`, months: (n: string) => `12개월 중 ${n}개월 1위`, calendar: "이 가수를 들은 날" },
  songs: "많이 들은 곡",
  artists: "많이 들은 가수",
  channels: "많이 들은 채널",
  broadcasts: "많이 들은 방송",
  mine: "내가 넣은 곡",
  autoplayFound: { title: "자동재생으로 만난 곡", note: "자동재생으로 처음 나온 뒤 직접 다시 넣은 곡" },
  newSongs: { title: "새로 들은 곡", note: "이전 기록에 없던 곡" },
  newArtists: { title: "새로 만난 가수", note: "이전 기록에 없던 가수" },
  faded: { title: "멀어진 가수", rank: (when: string, n: number) => `${when} ${n}위` },
  genres: "장르",
  decades: "발매 연대",
  personality: {
    title: "듣는 성향",
    names: { night: "밤에 듣는 편", repeat: "한 곡을 오래 듣는 편", discover: "새 곡을 찾아 듣는 편", together: "함께 듣는 편", dj: "선곡을 맡는 편", even: "고르게 듣는 편" } as Record<string, string>,
    about: { night: "늦은 밤과 새벽에 듣는 시간이 많아요.", repeat: "마음에 든 곡을 오래 반복해서 들어요.", discover: "처음 듣는 곡을 많이 찾아 들어요.", together: "여럿이 함께 듣는 시간이 많아요.", dj: "함께 들을 때 곡을 주로 골라 넣어요.", even: "여러 곡을 고르게 들어요." } as Record<string, string>,
    evidence: { night: (p: string) => `밤 11시 ~ 새벽 4시 청취 시간 ${p}`, repeat: (p: string) => `상위 5곡이 전체 재생의 ${p}`, discover: (p: string) => `새로 들은 곡이 재생의 ${p}`, together: (p: string) => `함께 들은 시간 ${p}`, dj: (p: string) => `함께 들은 시간 중 내 선곡 비중 ${p}` } as Record<string, (p: string) => string>,
  },
  milestones: {
    title: "마일스톤",
    what: { plays: (n: string) => `재생 ${n}번`, hours: (n: string) => `${n}시간`, songs: (n: string) => `들은 곡 ${n}곡` } as Record<string, (n: string) => string>,
    when: (date: string) => `${date}에 넘었어요`,
  },
  together: { title: "함께 들은 시간", share: (percent: string) => `청취 시간의 ${percent}` },
  awards: {
    title: "상",
    titles: { month: "이달의 상", quarter: "이번 분기의 상", year: "올해의 상" } as Record<string, string>,
    names: { crowd: "가장 많은 사람이 함께 들은 곡", dawn: "새벽의 곡", finished: "매번 끝까지 들은 곡" } as Record<string, string>,
    value: { crowd: (n: string) => `${n}명이 함께`, dawn: (n: string) => `새벽에 ${n}번`, finished: (n: string) => `${n}번 모두 끝까지` } as Record<string, (n: string) => string>,
  },
  busiest: { title: "가장 붐빈 날", hour: (hour: number) => `가장 붐빈 시간 ${hour}시`, song: "그날 가장 많은 사람이 들은 곡" },
  onlyOnce: { title: "딱 한 번 나온 곡", count: (n: string) => `${n}곡` },
  artistMonths: { title: "월별 1위 가수", month: (m: number) => `${m}월`, none: "기록 없음" },
};

export { before, beforeSoFar, move, cards };
