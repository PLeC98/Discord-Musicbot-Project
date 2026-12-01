// 리캡 카드 이미지(디스코드 /recap, 채널에 올린 리캡, 대시보드 공유)의 문구. 값은 rules/listening-recap이 낸다.
// 이미지는 등록한 글꼴과 CJK 대체 글꼴(ui/card-render/fonts)로 그리므로 그 글꼴에 있는 글자만 쓴다

import type { GenreGroup } from "../../../src/rules/genre-groups.ts";

/** 카드 위의 이름. name은 서버 이름, owner는 채널에 올린 개인 리캡의 주인 이름 */
const title = (scope: "guild" | "me", name: string | null, owner: string | null) => (owner ? `${owner}님의 리캡` : scope === "guild" ? `${name ?? "서버"} 리캡` : "내 리캡");
/** 기간. long은 한 줄(화면 낭독기가 읽는 글), short는 거대한 글자, kicker는 그 위의 작은 연도(연간 리캡에는 없음) */
const month = (y: number, m: number) => ({ long: `${y}년 ${m}월`, short: `${m}월`, kicker: `${y}년` });
const quarter = (y: number, q: number) => ({ long: `${y}년 ${q}분기`, short: `${q}분기`, kicker: `${y}년` });
const year = (y: number) => ({ long: `${y}년`, short: String(y), kicker: null });
const ongoing = "지금까지";

const heard = "들은 시간";
const hours = "시간";
const minutes = "분";
const topSong = "1위 곡";
const topArtist = "1위 가수";
const personality = "듣는 성향";
const topBroadcast = "1위 방송";
const topSongs = "많이 들은 곡";
const topArtists = "많이 들은 가수";
const topGenre = "1위 장르";
const plays = "재생";
const times = "회";
const days = "들은 날";
const dayUnit = "일";
/** 장르 그룹의 이름(국내 음원 앱 표기). 통계 화면도 쓴다 */
const genres = { kpop: "K-POP", jpop: "J-POP", pop: "POP", ballad: "발라드", dance: "댄스", electronic: "일렉트로니카", hiphop: "랩/힙합", rnb: "R&B/Soul", rock: "록/메탈", indie: "인디음악", folk: "포크/블루스", ost: "OST", anime: "애니메이션", classical: "클래식", jazz: "재즈", latin: "라틴", world: "월드뮤직", trot: "트로트", other: "기타" } satisfies Record<GenreGroup, string> as Record<string, string>;
const personalities: Record<string, string> = { night: "밤에 듣는 편", repeat: "한 곡을 오래 듣는 편", discover: "새 곡을 찾아 듣는 편", together: "함께 듣는 편", dj: "직접 고르는 편", even: "고르게 듣는 편" };

export { title, month, quarter, year, ongoing, heard, hours, minutes, plays, times, days, dayUnit, topSong, topArtist, topSongs, topArtists, topGenre, genres, personality, topBroadcast, personalities };
