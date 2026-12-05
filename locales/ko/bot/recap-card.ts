// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 리캡 카드 이미지(디스코드 /recap, 채널에 올린 리캡, 대시보드 공유)의 문구. 값은 rules/listening-recap이 낸다.
// 이미지는 등록한 글꼴과 CJK 대체 글꼴(ui/card-render/fonts)로 그리므로 그 글꼴에 있는 글자만 쓴다

import type { GenreGroup } from "../../../src/rules/genre-groups.ts";

/** 카드 위 띠의 이름(누구의 리캡인가). name은 서버 이름, owner는 채널에 올린 개인 리캡의 주인 이름. 리캡이라는 말은 아래 서명이 맡는다 */
const title = (scope: "guild" | "me", name: string | null, owner: string | null) => (owner ? `${owner}님` : scope === "guild" ? (name ?? "서버") : "내 기록");
/** 아래 서명(봇 이름) */
const signature = (brand: string) => `${brand} 리캡`;
/** 기간 한 줄 */
const month = (y: number, m: number) => `${y}년 ${m}월`;
const quarter = (y: number, q: number) => `${y}년 ${q}분기`;
const year = (y: number) => `${y}년`;
/** 아직 끝나지 않은 기간의 표시 */
const ongoing = "중간 집계";

/** 총 청취 시간 칸: 라벨(값은 분), 값 아래의 일, 시간, 분(앞에서부터 0인 것은 뺀다) */
const heard = "총 청취 시간(분)";
const duration = (days: number, hours: number, minutes: number) => [days ? `${days}일` : "", days || hours ? `${hours}시간` : "", `${minutes}분`].filter(Boolean).join(" ");
/** 큰 칸 위 라벨: 그 기간의 곡(곡이 없으면 방송, 가수). kind는 기간 종류 */
const thisPeriod = { month: "이번 달", quarter: "이번 분기", year: "올해" } as const;
const lead = (kind: "month" | "quarter" | "year", what: "song" | "broadcast" | "artist") => `${thisPeriod[kind]}의 ${{ song: "곡", broadcast: "방송", artist: "가수" }[what]}`;
const personality = "듣는 성향";
const topSongs = "많이 들은 곡";
const topArtists = "많이 들은 가수";
/** 장르 칸 라벨과 값 아래의 그 장르 재생 수, 장르가 없을 때의 재생 칸 라벨과 값 아래의 들은 날 */
const topGenre = "가장 많이 들은 장르";
const plays = "재생";
const times = (n: string) => `${n}회`;
const days = (n: number) => `들은 날 ${n}일`;
/** 장르 그룹의 이름(국내 음원 앱 표기). 통계 화면도 쓴다 */
const genres = { kpop: "K-POP", jpop: "J-POP", pop: "POP", ballad: "발라드", dance: "댄스", electronic: "일렉트로니카", hiphop: "랩/힙합", rnb: "R&B/Soul", rock: "록/메탈", indie: "인디음악", folk: "포크/블루스", ost: "OST", anime: "애니메이션", classical: "클래식", jazz: "재즈", latin: "라틴", world: "월드뮤직", trot: "트로트", other: "기타" } satisfies Record<GenreGroup, string> as Record<string, string>;
const personalities: Record<string, string> = { night: "밤에 듣는 편", repeat: "한 곡을 오래 듣는 편", discover: "새 곡을 찾아 듣는 편", together: "함께 듣는 편", dj: "선곡을 맡는 편", even: "고르게 듣는 편" };

export { title, signature, month, quarter, year, ongoing, heard, duration, plays, times, days, lead, topSongs, topArtists, topGenre, genres, personality, personalities };
