// 리캡 카드 이미지(디스코드 /recap, 채널에 올린 리캡, 대시보드 공유)의 문구. 값은 rules/listening-recap이 낸다.
// 이미지는 등록한 글꼴과 CJK 대체 글꼴(ui/card-render/fonts)로 그리므로 그 글꼴에 있는 글자만 쓴다

/** 카드 위의 이름. name은 서버 이름, owner는 채널에 올린 개인 리캡의 주인 이름 */
const title = (scope: "guild" | "me", name: string | null, owner: string | null) => (owner ? `${owner}님의 리캡` : scope === "guild" ? `${name ?? "서버"} 리캡` : "내 리캡");
/** 기간. 큰 글자(big)와 그 위의 작은 글자(small) */
const month = (y: number, m: number) => ({ small: `${y}년`, big: `${m}월` });
const quarter = (y: number, q: number) => ({ small: `${y}년`, big: `${q}분기` });
const year = (y: number) => ({ small: "올해의 리캡", big: `${y}년` });
const ongoing = "지금까지";

const heard = "들은 시간";
const hours = "시간";
const minutes = "분";
const topSong = "1위 곡";
const topArtist = "1위 가수";
const personality = "듣는 성향";
const topBroadcast = "1위 방송";
const personalities: Record<string, string> = { night: "밤에 듣는 편", repeat: "한 곡을 오래 듣는 편", discover: "새 곡을 찾아 듣는 편", together: "함께 듣는 편", dj: "직접 고르는 편", even: "고르게 듣는 편" };

export { title, month, quarter, year, ongoing, heard, hours, minutes, topSong, topArtist, personality, topBroadcast, personalities };
