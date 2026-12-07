// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 청취 기록 칸(서버 통계의 재생 기록, 내 통계의 들은 기록): 찾기, 기간과 서버로 거르기, 삭제

/** 칸 제목. guild: 서버 통계, me: 내 통계 */
const title = { guild: "재생 기록", me: "들은 기록" };

/** 찾기와 거르기. ranges는 rules/local-clock의 HISTORY_RANGES와 전체(all) */
const search = "제목이나 채널로 찾기";
const ranges = { all: "전체 기간", hour: "지난 1시간", today: "오늘", week: "지난 7일", month: "지난 30일" };
const rangeLabel = "기간";
const serverLabel = "서버";
const allServers = "모든 서버";

/** 빈 목록. off: 내 청취 기록이 꺼져 있다, noMatch: 찾기, 거르기에 맞는 것이 없다 */
const empty = { guild: "아직 기록된 재생이 없어요.", me: "아직 기록된 곡이 없어요." };
const off = "청취 기록이 꺼져 있어요. 설정에서 켜면 그때부터 기록해요.";
const noMatch = "일치하는 기록이 없어요.";
const loadFailed = "기록을 불러오지 못했어요.";
const more = "더 보기";

/** 날짜 머리 */
const today = "오늘";
const yesterday = "어제";

/**
 * 줄. heard: 들은 시간과 곡 길이(모르면 길이를 뺀다, 서버는 한 명 이상 듣던 시간), together: 다른 사람과 함께 들은 시간, mine: 내가 넣은 곡,
 * listeners: 가장 많을 때의 인원, paused: 재생 도중에 내 기록을 사용 중지했다
 */
const row = {
  playing: "재생 중",
  paused: "기록 사용 중지",
  heard: (heard: string, length: string | null) => (length ? `${heard} / ${length} 들음` : `${heard} 들음`),
  together: (together: string) => `함께 들음 ${together}`,
  mine: "내가 넣은 곡",
  unknownServer: "봇이 없는 서버",
  nobody: "듣는 사람 없음",
  listeners: (max: number) => `최대 ${max}명`,
};

/** 삭제. confirmBody: 확인 창의 본문(무엇에서 빠지고 무엇은 그대로인지) */
const remove = {
  one: "이 기록 삭제",
  playing: "재생이 끝나면 삭제할 수 있어요",
  matches: "검색 결과 삭제",
  all: "모두 삭제",
  confirmTitle: (count: number) => `기록 ${count}개를 삭제할까요?`,
  confirmBody: { guild: "서버 통계와 서버 리캡에서도 빠져요. 멤버 각자의 기록은 그대로예요. 되돌릴 수 없어요.", me: "내 통계와 내 리캡에서도 빠져요. 되돌릴 수 없어요." },
  confirmOk: "삭제",
  nothing: "삭제할 기록이 없어요.",
  done: (count: number) => `기록 ${count}개를 삭제했어요.`,
  failed: "기록을 삭제하지 못했어요.",
};

export { title, search, ranges, rangeLabel, serverLabel, allServers, empty, off, noMatch, loadFailed, more, today, yesterday, row, remove };
