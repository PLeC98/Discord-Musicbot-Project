// /recap 패널의 문구(서버 리캡, 내 리캡). 카드의 값은 rules/listening-recap이 낸다

import { span } from "./labels.ts";

const PERSONALITY = { night: "밤에 듣는 편", repeat: "한 곡을 오래 듣는 편", discover: "새 곡을 찾아 듣는 편", together: "함께 듣는 편", dj: "직접 고르는 편", even: "고르게 듣는 편" } as const;

const panel = () => ({
  title: (scope: "guild" | "me") => (scope === "guild" ? "서버 리캡" : "내 리캡"),
  /** 채널에 올린 내 리캡의 제목. 이름은 서버의 표시 이름 */
  ownerTitle: (name: string) => `${name}님의 리캡`,
  month: (y: number, m: number) => `${y}년 ${m}월`,
  quarter: (y: number, q: number) => `${y}년 ${q}분기`,
  year: (y: number) => `${y}년`,
  ongoing: "지금까지",
  timeZone: (zone: string) => `시간대 ${zone}`,
  total: (ms: number, plays: number, days: number) => `청취 시간 **${span(ms / 1000)}**, 재생 **${plays}번**, 들은 날 **${days}일**`,
  songs: "많이 들은 곡",
  artists: "많이 들은 가수",
  /** 순위 줄 */
  row: (n: number, name: string, plays: number) => `${n}. ${name} (${plays}번)`,
  song: (title: string, artists: string) => `${title} - ${artists}`,
  personality: (kind: keyof typeof PERSONALITY) => `듣는 성향 **${PERSONALITY[kind]}**`,
  share: (name: string, percent: number) => `가장 큰 비중 **${name}** (전체 청취 시간의 ${percent}%)`,
  together: (ms: number) => `함께 들은 시간 **${span(ms / 1000)}**`,
  first: (name: string) => `첫 곡 ${name}`,
  closed: "아직 리캡을 만들 만큼 듣지 않았어요.",
  need: (ms: number) => `${span(ms / 1000)} 더 들으면 열려요.`,
  guildOff: "이 서버는 청취 기록이 꺼져 있어요. 서버 관리자가 `/setting`에서 켤 수 있어요.",
  meOff: "내 청취 기록이 꺼져 있어요. `/privacy`에서 켜면 그때부터 기록돼요.",
  visibleOnly: "볼 수 있는 음성 채널에서 들은 것만 집계해요.",
  sharedOnly: "이 채널을 보는 사람 모두가 볼 수 있는 음성 채널의 기록만 담았어요.",
  periodPlaceholder: "기간",
  toMine: "내 리캡",
  toGuild: "서버 리캡",
  shareButton: "채널에 올리기",
  postedRecently: "방금 올린 리캡이에요. 잠시 뒤에 다시 올릴 수 있어요.",
  /** 재생 중 패널 맨 아래의 새 리캡 알림. name은 기간 이름, command는 /recap 명령 멘션 */
  ready: (name: string, command: string) => `${name} 서버 리캡이 준비됐어요! ${command}을 입력해 보세요`,
  teaser: (year: number) => `${year}년 리캡이 1월 1일에 열려요`,
  more: "자세히 보기",
  cardAlt: "리캡 카드: 기간, 많이 들은 곡의 앨범아트, 청취 시간, 1위 곡과 가수, 듣는 성향",
});

export { panel };
