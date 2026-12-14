// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// /recap 패널의 문구(서버 리캡, 내 리캡). 카드의 값은 rules/listening-recap이 내고, 상세 보기의 카드 제목과 근거 문장은 recap-cards(대시보드와 같이 쓴다)

import { span } from "./labels.ts";
import { josa } from "../../../src/infra/josa.ts";
import type { RecapPeriod } from "../../../src/rules/local-clock.ts";
import type { RecapCadence } from "../../../src/rules/recap-announce.ts";

// 기간 이름(2026년 10월, 2026년 4분기, 2026년)과 공지 버튼의 짧은 이름(연간, 4분기, 12월)
const periodName = (p: RecapPeriod) => (p.kind === "month" ? `${p.y}년 ${p.m}월` : p.kind === "quarter" ? `${p.y}년 ${p.q}분기` : `${p.y}년`);
const shortName = (p: RecapPeriod) => (p.kind === "month" ? `${p.m}월` : p.kind === "quarter" ? `${p.q}분기` : "연간");
// 함께 끝난 기간은 짧은 것부터 지난달, 지난 분기, 2026년. 해 뒤에 "12월"을 붙이면 새해의 12월로 읽힌다
const recentName = (p: RecapPeriod) => (p.kind === "month" ? "지난달" : p.kind === "quarter" ? "지난 분기" : `${p.y}년`);
function together(list: readonly RecapPeriod[]) {
  const names = list.map(recentName).reverse();
  const last = names.pop() ?? "";
  const before = names.pop() ?? "";
  return `${names.map((name) => `${name}, `).join("")}${before}${josa(before, "과")} ${last}`;
}

const panel = () => ({
  title: (scope: "guild" | "me") => (scope === "guild" ? "서버 리캡" : "내 리캡"),
  /** 채널에 올린 내 리캡의 제목. 이름은 서버의 표시 이름 */
  ownerTitle: (name: string) => `${name}님의 리캡`,
  month: (y: number, m: number) => `${y}년 ${m}월`,
  quarter: (y: number, q: number) => `${y}년 ${q}분기`,
  year: (y: number) => `${y}년`,
  /** 함께 알리는 기간들의 이름(list는 해, 분기, 달 차례): 2026년 10월, 지난달과 지난 분기, 지난달, 지난 분기와 2026년 */
  periods: (list: readonly RecapPeriod[]) => (list.length === 1 && list[0] ? periodName(list[0]) : together(list)),
  ongoing: "지금까지",
  /** 기간 종류 버튼 */
  kinds: { month: "월간", quarter: "분기", year: "연간" },
  closed: "아직 리캡을 만들 만큼 듣지 않았어요.",
  need: (ms: number) => `${span(ms / 1000)} 더 들으면 열려요.`,
  /** setting, privacy는 명령 멘션 */
  guildOff: (setting: string) => `이 서버는 청취 기록이 꺼져 있어요. 서버 관리자가 ${setting}에서 켤 수 있어요.`,
  meOff: (privacy: string) => `내 청취 기록이 꺼져 있어요. ${privacy}에서 켜면 그때부터 기록돼요.`,
  visibleOnly: "볼 수 있는 음성 채널에서 들은 것만 집계해요.",
  sharedOnly: "이 채널을 보는 사람 모두가 볼 수 있는 음성 채널의 기록만 담았어요.",
  periodPlaceholder: "기간",
  toMine: "내 리캡",
  toGuild: "서버 리캡",
  /** 보기 바꾸기: 이미지 보기에서 상세 보기로, 상세 보기에서 이미지 보기로 */
  toDetail: "자세히 보기",
  toImage: "이미지로 보기",
  shareButton: "채널에 올리기",
  postedRecently: "방금 올린 리캡이에요. 잠시 뒤에 다시 올릴 수 있어요.",
  shareNoImage: "리캡 이미지를 만들지 못해 채널에 올리지 않았어요. 잠시 뒤에 다시 시도해 주세요.",
  /** 재생 중 패널 맨 아래의 새 리캡 알림. name은 기간 이름, command는 /recap 명령 멘션 */
  ready: (name: string, command: string) => `${name} 리캡이 준비됐어요! ${command}을 입력해 보세요`,
  more: "대시보드에서 보기",
  imageAlt: "리캡 이미지: 기간, 1위 곡과 앨범 아트, 청취 시간, 가장 많이 들은 장르, 듣는 성향",
  listAlt: "리캡 이미지: 많이 들은 곡과 가수",
});

/**
 * 상세 보기(장마다 한 페이지). chapters: 장 이름, prev, next: 장 넘기기, page: 현재 장 번호와 장 수.
 * 순위 줄: rank는 재생 수가 먼저인 줄(곡, 가수), byTime은 시간이 먼저인 줄(방송, 채널), song은 가수가 확인된 곡, video는 확인되지 않은 영상
 */
const detail = () => ({
  chapters: { intro: "청취 시간", songs: "곡", artists: "가수", facets: "장르와 연대", broadcasts: "방송과 채널", habits: "듣는 모습", together: "함께 들은 시간" } as Record<string, string>,
  chapterPlaceholder: "페이지 고르기",
  prev: "이전",
  next: "다음",
  page: (n: number, total: number) => `${n} / ${total}`,
  heard: (ms: number) => span(ms / 1000),
  totals: (plays: number, days: number, streak: number) => `재생 **${plays.toLocaleString("en-US")}번**, 들은 날 **${days}일**${streak > 1 ? `, 최장 ${streak}일 연속` : ""}`,
  rank: (n: number, name: string, plays: number, move: string) => `${n}. ${name} (${plays}번)${move ? ` ${move}` : ""}`,
  byTime: (n: number, name: string, ms: number) => `${n}. ${name} (${span(ms / 1000)})`,
  item: (name: string) => `- ${name}`,
  song: (title: string, artists: string) => `${title} - ${artists}`,
  video: (title: string, uploader: string | null) => (uploader ? `${title} (${uploader})` : title),
  unknownUploader: "올린 사람 모름",
  /** 순위 오르내림의 짧은 표시 */
  up: (n: number) => `↑${n}`,
  down: (n: number) => `↓${n}`,
  fresh: "신규",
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

/** 리캡 공지(서버의 공지 주기마다 알림 채널에 한 번). name은 panel().periods의 이름, command는 /setting 명령 멘션 */
const notice = () => ({
  title: (name: string) => `${name} 리캡이 준비됐어요`,
  body: "이 서버에서 함께 들은 곡과 가수, 장르를 돌아봐요.\n버튼을 누르면 나에게만 보여요.",
  /** 리캡 보기 버튼. 기간이 여럿이면 기간마다 하나 */
  open: (list: readonly RecapPeriod[], p: RecapPeriod) => (list.length === 1 ? "리캡 보기" : `${shortName(p)} 리캡`),
  footer: (cadence: Exclude<RecapCadence, "off">, command: string) => `${{ month: "매달", quarter: "분기마다", year: "매년" }[cadence]} 보내는 공지예요. ${command}에서 주기를 바꾸거나 끌 수 있어요.`,
});

export { panel, detail, notice };
