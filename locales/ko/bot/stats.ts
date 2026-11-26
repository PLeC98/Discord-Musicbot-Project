// /stats 패널의 문구(서버 통계, 내 통계)

import { span } from "./labels.ts";

const PERIODS = { week: "이번 주", weeks4: "최근 4주", month: "이번 달", year: "올해", all: "전체" } as const;
const LISTS = { songs: "많이 들은 곡", artists: "많이 들은 가수", channels: "많이 들은 채널", broadcasts: "방송, 라디오, 믹스" } as const;

/** 패널의 제목, 요약, 목록 줄, 빈 상태, 메뉴와 버튼 */
const panel = () => ({
  title: (scope: "guild" | "me") => (scope === "guild" ? "서버 통계" : "내 통계"),
  period: (period: keyof typeof PERIODS) => PERIODS[period],
  list: (list: keyof typeof LISTS) => LISTS[list],
  timeZone: (zone: string) => `시간대 ${zone}`,
  heard: (ms: number, plays: number) => `들은 시간 **${span(ms / 1000)}**, 재생 **${plays}번**`,
  together: (ms: number) => `같이 들은 시간 **${span(ms / 1000)}**`,
  avgListeners: (avg: number) => `평균 **${avg.toFixed(1)}명**이 함께 들었어요`,
  days: (days: number, streak: number) => `들은 날 **${days}일**, 가장 길게 연속으로 들은 날 **${streak}일**`,
  /** 곡과 가수 목록의 줄(횟수가 먼저) */
  byPlays: (n: number, name: string, plays: number, ms: number) => `${n}. ${name} (${plays}번, ${span(ms / 1000)})`,
  /** 채널과 방송 목록의 줄(시간이 먼저) */
  byTime: (n: number, name: string, ms: number, days: number) => `${n}. ${name} (${span(ms / 1000)}, ${days}일)`,
  /** 가수가 확인된 곡 */
  song: (title: string, artists: string) => `${title} - ${artists}`,
  /** 가수가 확인되지 않은 영상: 제목과 올린 사람 */
  video: (title: string, uploader: string | null) => (uploader ? `${title} (${uploader})` : title),
  unknownUploader: "올린 사람 모름",
  empty: "이 기간에 들은 기록이 없어요.",
  guildOff: "이 서버는 청취 기록이 꺼져 있어요. 서버 관리자가 `/setting`에서 켤 수 있어요.",
  meOff: "내 청취 기록이 꺼져 있어요. `/privacy`에서 켜면 그때부터 기록돼요.",
  visibleOnly: "볼 수 있는 음성 채널에서 들은 것만 세어요.",
  periodPlaceholder: "기간",
  listPlaceholder: "목록",
  toMine: "내 통계",
  toGuild: "서버 통계",
  more: "자세히 보기",
});

export { panel, PERIODS, LISTS };
