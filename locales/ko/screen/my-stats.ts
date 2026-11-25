// 내 통계 화면(계정 메뉴): 내 청취 기록(개인 기록)으로 만든 것. 나에게만 보인다

/** 최근 들은 기록. heard: 내가 들은 시간과 곡 길이(모르면 길이를 뺀다), together: 다른 사람과 함께 들은 시간 */
const recent = {
  title: "최근 들은 기록",
  empty: "아직 기록된 곡이 없어요.",
  off: "청취 기록이 꺼져 있어요. 설정에서 켜면 그때부터 기록해요.",
  loadFailed: "최근 들은 기록을 불러오지 못했어요.",
  more: "더 보기",
  playing: "재생 중",
  paused: "기록 사용 중지",
  heard: (heard: string, length: string | null) => (length ? `${heard} / ${length} 들음` : `${heard} 들음`),
  together: (together: string) => `함께 들음 ${together}`,
  mine: "내가 넣은 곡",
  unknownServer: "봇이 없는 서버",
};

export { recent };
