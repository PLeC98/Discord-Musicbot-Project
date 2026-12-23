// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// /recap 패널의 문구(서버 리캡, 내 리캡). 카드의 값은 rules/listening-recap이 내고, 상세 보기의 카드 제목과 근거 문장은 recap-cards(대시보드와 같이 쓴다)

import { span } from "./labels.ts";
import type { RecapPeriod } from "../../../src/rules/local-clock.ts";

// 기간 이름(2026년 10월, 2026년 4분기, 2026년)과 공지 버튼의 짧은 이름(10월, 4분기, 2026년)
const periodName = (p: RecapPeriod) => (p.kind === "month" ? `${p.y}년 ${p.m}월` : p.kind === "quarter" ? `${p.y}년 ${p.q}분기` : `${p.y}년`);
const shortName = (p: RecapPeriod) => (p.kind === "month" ? `${p.m}월` : p.kind === "quarter" ? `${p.q}분기` : `${p.y}년`);
// 함께 끝난 기간은 2026년, 지난 분기, 지난달. 해 뒤에 "12월"을 붙이면 새해의 12월로 읽힌다
const recentName = (p: RecapPeriod) => (p.kind === "month" ? "지난달" : p.kind === "quarter" ? "지난 분기" : `${p.y}년`);
// 새 리캡을 알리는 제목(채널 공지, 재생 패널 줄, 대시보드 배너). list는 해, 분기, 달 차례: 2026년 10월 리캡이, 2026년, 지난 분기, 지난달 리캡이
const readyTitle = (list: readonly RecapPeriod[]) => `${list.length === 1 && list[0] ? periodName(list[0]) : list.map(recentName).join(", ")} 리캡이 준비됐어요`;

const panel = () => ({
  /** 리캡 메시지 맨 위의 제목. name은 서버 리캡이면 서버 이름, 내 리캡이면 그 사람의 표시 이름, when은 기간 이름, ongoing은 기간이 끝나지 않았다 */
  heading: (scope: "guild" | "me", name: string, when: string, ongoing: boolean) => `${scope === "guild" && !/서버$/u.test(name.trim()) ? `${name} 서버` : name} - ${when} 리캡${ongoing ? " (지금까지)" : ""}`,
  month: (y: number, m: number) => `${y}년 ${m}월`,
  quarter: (y: number, q: number) => `${y}년 ${q}분기`,
  year: (y: number) => `${y}년`,
  /** 새 리캡을 알리는 제목(채널 공지, 대시보드 배너). list는 함께 끝난 기간(해, 분기, 달 차례) */
  readyTitle,
  /** 기간 종류 버튼 */
  kinds: { month: "월간", quarter: "분기", year: "연간" },
  closed: "아직 리캡을 만들 만큼 듣지 않았어요.",
  need: (ms: number) => `${span(ms / 1000)} 더 들으면 열려요.`,
  /** setting은 명령 멘션 */
  guildOff: (setting: string) => `이 서버는 청취 기록이 꺼져 있어요. 서버 관리자가 ${setting}에서 켤 수 있어요.`,
  /** 아래에 무엇을 기록하는지(privacy의 about)와 켜기 버튼이 온다 */
  meOff: "내 청취 기록이 꺼져 있어요.",
  turnOn: "청취 기록 켜기",
  visibleOnly: "볼 수 있는 음성 채널에서 들은 것만 집계해요.",
  sharedOnly: "이 채널을 보는 사람 모두가 볼 수 있는 음성 채널의 기록만 담았어요.",
  periodPlaceholder: "기간",
  toMine: "내 리캡",
  toGuild: "서버 리캡",
  /** 보기 바꾸기: 이미지 보기에서 상세 보기로, 상세 보기에서 이미지 보기로 */
  toDetail: "자세히 보기",
  toImage: "이미지로 보기",
  shareButton: "채널에 공유",
  postedRecently: "방금 올린 리캡이에요. 잠시 뒤에 다시 올릴 수 있어요.",
  shareNoImage: "리캡 이미지를 만들지 못해 채널에 올리지 않았어요. 잠시 뒤에 다시 시도해 주세요.",
  /** 재생 중 패널 맨 아래의 새 리캡 알림. list는 readyTitle과 같고, command는 /recap 명령 멘션 */
  ready: (list: readonly RecapPeriod[], command: string) => `${readyTitle(list)}! ${command}을 입력해 보세요`,
  more: "대시보드에서 보기",
  imageAlt: "리캡 이미지: 기간, 1위 곡과 앨범 아트, 청취 시간, 가장 많이 들은 장르, 청취 성향",
  listAlt: "리캡 이미지: 많이 들은 곡과 가수",
});

/**
 * 상세 보기(장마다 한 페이지). chapters: 장 이름, prev, next: 장 넘기기, page: 이전과 다음 사이의 비활성 버튼에 적는 현재 장 번호와 장 수.
 * 순위 줄: rank는 재생 수가 먼저인 줄(곡, 가수), byTime은 시간이 먼저인 줄(방송, 채널), song은 가수가 확인된 곡, video는 확인되지 않은 영상
 */
const detail = () => ({
  chapters: { intro: "청취 시간", songs: "곡", artists: "가수", facets: "장르와 연대", broadcasts: "방송과 채널", habits: "듣는 모습", together: "함께 들은 시간" } as Record<string, string>,
  chapterPlaceholder: "페이지 고르기",
  prev: "이전",
  next: "다음",
  page: (n: number, total: number) => `${n}/${total}`,
  heard: (ms: number) => span(ms / 1000),
  totals: (plays: number, days: number, streak: number) => `재생 **${plays.toLocaleString("en-US")}번**, 들은 날 **${days}일**${streak > 1 ? `, 최장 ${streak}일 연속` : ""}`,
  rank: (n: number, name: string, plays: number, move: string) => `${n}. ${name} (${plays}번)${move ? ` ${move}` : ""}`,
  byTime: (n: number, name: string, ms: number) => `${n}. ${name} (${span(ms / 1000)})`,
  item: (name: string) => `- ${name}`,
  song: (title: string, artists: string) => `${title} - ${artists}`,
  video: (title: string, uploader: string | null) => (uploader ? `${title} (${uploader})` : title),
  unknownUploader: "올린 사람 모름",
  /** 순위표 표기(빌보드식, 대괄호로 감싼다): 오르내림, 변동 없음, 이전 순위표에 든 적이 있음, 처음 오름 */
  up: (n: number) => `[↑${n}]`,
  down: (n: number) => `[↓${n}]`,
  same: "[–]",
  re: "[RE]",
  fresh: "[NEW]",
  /** 재생 수, 하루 최다 재생, 시각(주인공 카드의 근거 한 줄) */
  times: (n: number) => `${n.toLocaleString("en-US")}번 들었어요`,
  bestDay: (date: string, n: number) => `${date} 하루에 ${n}번`,
  hour: (hour: number) => `${hour}시`,
  share: (percent: string) => `청취 시간의 ${percent}`,
  /** 날짜(그 리캡의 시간대). ms는 그날의 한 시각 */
  date: (ms: number, timeZone: string) => new Intl.DateTimeFormat("ko-KR", { month: "long", day: "numeric", timeZone }).format(ms),
  /** 장르, 연대의 비율 하나 */
  part: (name: string, percent: string) => `${name} ${percent}`,
  decade: (year: string) => `${year}년대`,
  monthRow: (m: number, artist: string) => `${m}월 ${artist}`,
  span: (ms: number) => span(ms / 1000),
});

/** 리캡 공지(서버의 공지 주기마다 알림 채널에 한 번, 제목은 panel().readyTitle). body는 알리는 기간 중 가장 긴 것의 종류마다, command는 /setting 명령 멘션 */
const notice = () => ({
  body: { month: "지난 한 달간 어떤 곡들과 함께했는지 돌아보세요.", quarter: "지난 분기, 어떤 곡들과 함께했는지 돌아보세요.", year: "음악과 함께한 한 해를 돌아보세요." },
  /** 버튼 묶음의 이름(내 리캡, 서버 리캡) */
  me: "개인 리캡",
  guild: "서버 리캡",
  /** 기간마다의 리캡 보기 버튼 */
  open: (p: RecapPeriod) => `${shortName(p)} 리캡`,
  footer: (command: string) => `리캡 내용은 나에게만 보여요. ${command}에서 공지 전송 주기를 바꾸거나 끌 수 있어요.`,
});

/**
 * 리캡 공지 주기(디스코드 /setting, 대시보드 서버 설정과 개인 설정이 같이 쓴다). title, about: 서버의 리캡 공지 항목의 이름과 설명,
 * name: 주기의 이름, does: 그 주기에 무엇을 알리는지(디스코드 메뉴 항목의 설명, 대시보드 버튼의 툴팁)
 */
const cadence = {
  title: "리캡 공지",
  about: "리캡이 준비되면 메시지를 전송해요. 재생 패널 하단의 알림도 이 주기를 따라요.",
  name: { month: "매달", quarter: "분기마다", year: "매년", off: "끄기" } as Record<string, string>,
  does: { month: "달이 바뀔 때마다 알려요", quarter: "분기가 바뀔 때마다 알려요", year: "해가 바뀔 때마다 알려요", off: "알리지 않아요" } as Record<string, string>,
};

export { panel, detail, notice, cadence };
