// 리캡 화면(서버 리캡, 내 리캡). 카드의 값은 rules/listening-recap이 내고 문장은 여기서 붙인다

/** 머리. title: 화면 제목, open: 통계 화면에서 리캡으로 가는 버튼, ongoing: 끝나지 않은 기간 */
const head = {
  server: "서버 리캡",
  mine: "내 리캡",
  open: "리캡",
  ongoing: "지금까지",
  kinds: { month: "월", season: "계절", year: "연" },
  period: "기간",
  prev: "이전 카드",
  next: "다음 카드",
  position: (n: number, total: number) => `${total}장 중 ${n}번째`,
};

/** 기간의 이름. seasons: 0 봄부터 */
const periods = {
  month: (y: number, m: number) => `${y}년 ${m}월`,
  season: (y: number, s: number) => `${y}년 ${["봄", "여름", "가을", "겨울"][s] ?? ""}`,
  year: (y: number) => `${y}년`,
};

/** 열리지 않은 리캡. need: 더 들어야 하는 시간 */
const states = {
  closed: "아직 리캡을 만들 만큼 듣지 않았어요.",
  need: (time: string) => `${time} 더 들으면 열려요.`,
  off: "청취 기록이 꺼져 있어요.",
  loadFailed: "리캡을 불러오지 못했어요.",
};

/** 카드 제목과 문장 */
const cards = {
  total: { title: "들은 시간", days: (n: string) => `${n}일 들었어요`, streak: (n: string) => `최장 ${n}일 연속` },
  songs: "많이 들은 곡",
  artists: "많이 들은 가수",
  channels: "많이 들은 채널",
  broadcasts: "많이 들은 방송",
  works: "많이 들은 작품",
  skipped: "중간에 건너뛴 곡",
  mine: "내가 넣은 곡",
  mineSkipped: "내가 넣었다가 건너뛴 곡",
  autoplayFound: "자동재생으로 만난 곡",
  autoplayFoundNote: "자동재생으로 처음 나온 뒤 직접 다시 넣은 곡",
  newSongs: "올해 새로 들은 곡",
  genres: "장르",
  decades: "발매 연대",
  share: { title: "가장 큰 비중", unit: "(전체 들은 시간 중)" },
  personality: {
    title: "듣는 성향",
    names: { night: "밤에 듣는 편", repeat: "한 곡을 오래 듣는 편", discover: "새 곡을 찾아 듣는 편", together: "함께 듣는 편", dj: "직접 고르는 편", even: "고르게 듣는 편" } as Record<string, string>,
    metrics: { night: "밤 11시 ~ 새벽 4시", repeat: "많이 들은 5곡", discover: "새로 들은 곡", together: "함께 들은 시간", dj: "내가 넣은 곡" } as Record<string, string>,
  },
  milestones: { title: "이정표", first: "첫 곡", hundredth: "100번째 곡" },
  together: { title: "함께 들은 시간", share: (percent: string) => `들은 시간의 ${percent}` },
  busiest: { title: "가장 붐빈 날", hour: (hour: number) => `가장 붐빈 시간 ${hour}시`, song: "그때 듣던 곡" },
  onlyOnce: { title: "딱 한 번 나온 곡", count: (n: string) => `${n}곡` },
  artistMonths: { title: "월별 1위 가수", month: (m: number) => `${m}월`, none: "기록 없음" },
  calendar: { title: "1위 가수를 들은 날", days: (artist: string, n: string) => `${artist}의 곡을 ${n}일 들었어요` },
  vsLastYear: { title: "작년과 비교", now: "올해", before: "작년", heard: "들은 시간", plays: "재생 횟수", days: "들은 날" },
};

/** 리캡에서 뺀 것. note: 평소 통계에는 그대로 나온다는 안내 */
const excluded = {
  title: "리캡에서 뺀 항목",
  note: "뺀 항목은 이 리캡의 모든 카드와 들은 시간에서 빠져요. 통계에는 그대로 나와요.",
  exclude: (name: string) => `${name} 리캡에서 빼기`,
  excludeTip: "리캡에서 빼기",
  restore: "다시 넣기",
  unknown: "이름 모름",
  saveFailed: "리캡에서 뺄 항목을 저장하지 못했어요.",
};

export { head, periods, states, cards, excluded };
