// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 리캡 이야기 화면의 글. 장면과 박자마다 이름표(tab), 큰 글(head, 카운트업하는 숫자면 count), 사실 줄(lines), 장난 한마디(joke).
// 장난은 수가 실제로 가리키는 것에서 친다(제목의 뜻은 모른다). 맞는 조건의 갈래 가운데 기간 번호로 돌려 같은 사람의 이웃한 기간이 같은 줄을 되풀이하지 않는다.
// 서버 리캡은 듣는 사람 하나가 아니라 서버를 부른다

import type { RecapEntry } from "../../../src/rules/listening-recap.ts";
import { clockOf as zoneClock, type RecapPeriod } from "../../../src/rules/local-clock.ts";
import { finalOf, josa as particleOf, type Particle } from "../../../src/infra/josa.ts";
import type { Copy, CopyContext, Corner, Leaning, PackCard, StoryScene } from "../../../dashboard/src/utils/story-plan.ts";
import { formatNumber } from "../../../dashboard/src/utils/locale.ts";

const DAY = 86_400_000;
const num = (n: number) => formatNumber(Math.round(n));
const pct = (share: number) => `${Math.round(share * 100)}%`;
/** 날 수의 고유어(1 ~ 10) */
const KO_DAYS = ["", "하루", "이틀", "사흘", "나흘", "닷새", "엿새", "이레", "여드레", "아흐레", "열흘"];
/** 횟수의 고유어(1 ~ 10, "번" 앞) */
const KO_TIMES = ["", "한", "두", "세", "네", "다섯", "여섯", "일곱", "여덟", "아홉", "열"];
const times = (n: number) => (n >= 1 && n <= 10 ? `${KO_TIMES[n]} 번` : `${num(n)}번`);
const daysWord = (n: number) => (n >= 1 && n <= 10 ? (KO_DAYS[n] as string) : `${num(n)}일`);

/** 조사를 붙인다. pair: "은/는", "이/가", "을/를", "과/와", "이에요/예요" */
const josa = (word: string, pair: string) => {
  if (pair === "이에요/예요") return `${word}${finalOf(word) === "none" ? "예요" : "이에요"}`;
  return `${word}${particleOf(word, pair.split("/")[0] as Particle)}`;
};

const hm = (mins: number) => {
  const m = Math.round(mins);
  return m >= 60 ? `${Math.floor(m / 60)}시간${m % 60 ? ` ${m % 60}분` : ""}` : `${m}분`;
};
// 현지 시각의 조각. 분은 현지 자정부터 센다(30분 단위 시간대도 맞게)
function parts(at: number, timeZone: string) {
  const clock = zoneClock(timeZone);
  const { y, m, d, hour } = clock.local(at);
  return { m, d, hour, minute: Math.floor((at - clock.startOf(y, m, d)) / 60_000) % 60 };
}
const dateOf = (at: number, timeZone: string) => {
  const p = parts(at, timeZone);
  return `${p.m}월 ${p.d}일`;
};
const clockOf = (at: number, timeZone: string) => {
  const p = parts(at, timeZone);
  return `${p.hour}시 ${p.minute}분`;
};
/** 일 번호(1970-01-01이 0)의 날짜 */
const dayDate = (day: number) => {
  const t = new Date(day * DAY);
  return `${t.getUTCMonth() + 1}월 ${t.getUTCDate()}일`;
};
const before = (p: RecapPeriod) => (p.kind === "month" ? "지난달" : p.kind === "quarter" ? "지난 분기" : "작년");
const after = (p: RecapPeriod) => (p.kind === "month" ? `${(p.m % 12) + 1}월` : p.kind === "quarter" ? "다음 분기" : "내년");
const unit = (p: RecapPeriod) => (p.kind === "month" ? "달" : p.kind === "quarter" ? "분기" : "해");
const title = (e: { title: string | null }) => e.title ?? "제목 없는 곡";
const artist = (e: RecapEntry) => e.artists[0] ?? e.uploader ?? "";
/** 곡이 아닌 줄(곡 정보가 확인되지 않은 영상) */
const isVideo = (e: RecapEntry) => !e.confirmed;

/** 맞는 갈래들(조건 차례) 가운데 첫 갈래를 고르고, 그 안의 줄을 기간 번호로 돌린다. salt: 장면마다 출발점 */
function pick(ctx: CopyContext, salt: number, groups: Array<[boolean, string[]]>): string | undefined {
  const lines = groups.find(([ok, list]) => ok && list.length)?.[1];
  return lines ? lines[(ctx.index + salt) % lines.length] : undefined;
}

type At = { step: number; ctx: CopyContext; timeZone: string; N: string; g: boolean };
type Scene<K extends StoryScene["kind"]> = Extract<StoryScene, { kind: K }>;

/** 장면 하나의 박자 하나의 글. timeZone: 리캡의 시간대 */
export function copyOf(s: StoryScene, step: number, ctx: CopyContext, timeZone: string): Copy {
  if (s.tease && step === 0) return teaseCopy(s, ctx, timeZone);
  return (COPIES[s.kind] as (s: StoryScene, env: At) => Copy)(s, { step, ctx, timeZone, N: ctx.name, g: ctx.guild });
}

const blank = (): Copy => ({ head: "", lines: [] });

function firstCopy(s: Scene<"first">, env: At): Copy {
  const { ctx, timeZone, N, g } = env;
  const p = parts(s.at, timeZone);
  const since = Math.floor((s.at - ctx.start) / 60_000);
  // 기간 첫날부터 며칠째(월 리캡이 아니면 그달의 날짜와 다르다)
  const clock = zoneClock(timeZone);
  const nth = clock.local(s.at).day - clock.local(ctx.start).day + 1;
  const when = ctx.period.kind === "month" ? `${p.d}일` : dateOf(s.at, timeZone);
  // 기간 전 기록이 없으면 첫날을 건너뛴 것이 듣지 않아서인지 기록을 켜기 전이라서인지 모르므로 늦은 시작을 말하지 않는다
  const late = nth >= 2 && ctx.recordedBefore !== false;
  const joke = pick(ctx, 1, [
    [s.late, ["처음 튼 곡이 끝까지 1위였어요. 첫인상이 전부였네요.", "첫 곡이 1위까지 갔어요. 시작부터 정해져 있었네요."]],
    [since < 1 && !g, [`${josa(N, "이/가")} 되자마자 첫 곡이에요. 자정만 기다리셨어요?`, `${N} 첫날 0시 0분, 달력이 넘어가기 무섭게 첫 곡이에요.`]],
    [since < 1 && g, [`${josa(N, "이/가")} 되자마자 첫 곡이 나왔어요. 이 서버엔 자정 당번이 있나 봐요.`]],
    [since < 60 && !g, [`${josa(N, "이/가")} 시작되고 ${since}분. 자정만 기다리셨어요?`, `${N} 시작 ${since}분 만에 첫 곡. 손이 빠르시네요.`]],
    [since < 60 && g, [`${josa(N, "이/가")} 시작되고 ${since}분 만에 첫 곡이 나왔어요. 이 서버엔 자정 당번이 있나 봐요.`]],
    [late && nth >= 3 && !g, [`${N}의 음악은 ${when}에야 시작됐어요. 예열이 길었네요.`]],
    [late && nth >= 3 && g, [`${when}에야 첫 곡이 나왔어요. 서버가 늦잠을 잤나 봐요.`]],
    [late && nth === 2, ["첫날은 쉬고 이튿날부터 달렸어요."]],
    [nth === 1 && !g, [`${N} 첫날 ${p.hour}시, 시작부터 음악과 함께였어요.`]],
    [nth === 1 && g, [`첫날 ${p.hour}시, 이 서버의 ${josa(N, "은/는")} 이 곡으로 열렸어요.`]],
  ]);
  // 예고가 날짜를 굴려 보였으면 결과에서는 날짜를 다시 쓰지 않는다
  return { tab: `${N}의 첫 곡`, head: title(s.entry), lines: [s.tease ? artist(s.entry) : `${artist(s.entry)}, ${dateOf(s.at, timeZone)} ${clockOf(s.at, timeZone)}`], joke };
}

function minutesCopy(s: Scene<"minutes">, env: At): Copy {
  const { ctx, N } = env;
  const c = s.card;
  const mins = c.heardMs / 60_000;
  const was = (c.before?.heardMs ?? 0) / 60_000;
  const trend: Trend = !was ? "none" : mins / was >= 1.05 ? "more" : mins / was <= 0.95 ? "less" : "same";
  const versus = versusOf(mins, was, trend, ctx);
  const avg = mins / Math.max(1, c.days);
  // 빠짐없이 들은 기간은 개근 여부를 장난 한 줄이 말하므로 여기서는 하루 평균만
  const days = c.days >= s.elapsed ? `하루 ${hm(avg)}꼴` : `${s.elapsed}일 중 ${c.days}일, 들은 날마다 ${hm(avg)}꼴`;
  return { tab: `${N}에 들은 시간`, head: "", count: { to: mins, unit: "분" }, lines: versus ? [versus, days] : [days], joke: minutesJoke(s, env, mins, trend) };
}

/** 지난 같은 기간과 비교: none은 지난 기간 기록 없음 */
type Trend = "none" | "more" | "less" | "same";

// 비교는 늘 두 수를 함께 보여 준다. 말로만 "비슷해요"면 얼마와 비슷한지 알 수 없다.
// 진행 중이면 봇이 지난 기간도 같은 날수까지만 센다(그래서 "이맘때")
function versusOf(mins: number, was: number, trend: Trend, ctx: CopyContext): string | null {
  const B = before(ctx.period);
  const then = ctx.ongoing ? `${B} 이맘때` : B;
  if (trend === "none") return null;
  if (trend === "more") return `${then} ${num(was)}분보다 ${num(mins - was)}분 더 들었어요`;
  if (trend === "less") return `${then} ${num(was)}분보다 ${num(was - mins)}분 덜 들었어요`;
  return `${then} ${num(was)}분과 거의 같아요`;
}

function minutesJoke(s: Scene<"minutes">, { ctx, N, g }: At, mins: number, trend: Trend): string | undefined {
  const c = s.card;
  const every = c.days >= s.elapsed;
  const full = every && s.elapsed >= 28;
  const live = ctx.ongoing ? trend : "none";
  const done = ctx.ongoing ? "none" : trend;
  const nonstop = mins / 1440;
  return pick(ctx, 3, [
    [c.days <= 3, [`${daysWord(c.days)} 모아 ${num(mins)}분. ${josa(N, "은/는")} 미니 앨범이었네요.`, `음악이 ${N}에 ${daysWord(c.days)} 출근했어요.`]],
    [live === "more", [`이 속도면 ${josa(before(ctx.period), "은/는")} 금방 넘겨요.`]],
    [live === "less", ["아직 남은 날이 있어요. 따라잡을 시간은 충분해요."]],
    [every && ctx.ongoing, [`${josa(N, "은/는")} 아직 안 끝났는데, 지금까지 결석이 없어요.`]],
    [full && !g, [`${N} 개근이에요. 상장은 어디로 보내 드릴까요?`, `${N} 내내 하루도 안 쉬셨어요. 성실함은 인정이에요.`]],
    [full && g, [`이 서버, ${N} 개근이에요. 상장은 서버 아이콘 옆에 걸어 둘까요?`]],
    [done === "more", [`${josa(N, "은/는")} 귀가 바빴어요.`]],
    [done === "less", ["대신 다른 일로 바빴던 걸로 해 둘게요.", "그래도 적은 시간은 아니에요."]],
    [done === "same", ["한결같은 것도 재능이에요.", "자로 잰 듯 거의 똑같이 들었어요."]],
    [nonstop >= 2, [`쉬지 않고 이어 틀어도 꼬박 ${nonstop.toFixed(1)}일이 걸려요.`]],
    [c.longestStreak >= 7, [`${c.longestStreak}일 연속으로 들은 적도 있어요. 끊기 아까우셨죠?`]],
    [true, [`${N}의 배경음악은 넉넉했어요.`]],
  ]);
}

function milestonesCopy(s: Scene<"milestones">, env: At): Copy {
  const { step, ctx, timeZone, g } = env;
  const m = s.items[s.tease ? step - 1 : step] ?? s.items[0]!;
  const head = m.what === "plays" ? `${num(m.value)}번째 재생` : m.what === "hours" ? `${num(m.value)}시간째` : `${num(m.value)}번째 곡`;
  const song = m.song ? [`그 순간의 곡, ${title(m.song)}`] : [];
  // 변주는 박자 번호가 아니라 기록 종류로 고른다. 기록 종류가 놓이는 박자는 기간마다 달라진다
  const joke = pick(ctx, 4 + ["plays", "hours", "songs"].indexOf(m.what), [
    [s.late, ["기록을 넘긴 순간에도 1위 곡이 흐르고 있었어요. 될 곡은 되네요.", "기념할 순간까지 1위 곡이 알뜰하게 챙겨 갔네요.", "기록의 순간에도 또 그 곡이에요. 이쯤 되면 인정이죠."]],
    [m.what === "hours", [`영화로 치면 ${Math.round((m.value * 60) / 120)}편 볼 시간이에요.`, "이쯤이면 귀에도 연차를 줘야 해요.", "이 정도면 귀도 근속 수당을 받아야 해요."]],
    [m.what === "plays" && !g, [`${num(m.value)}번째로 재생한 곡이 이 곡이었어요. 기념사진이라도 찍을 걸 그랬네요.`]],
    [m.what === "plays" && g, [`이 서버의 ${num(m.value)}번째 재생이에요. 박수 한 번 칠게요.`]],
    [m.what === "songs", [g ? "이 서버엔 새 곡이 끊이지 않았네요." : "새 곡을 고르는 손이 바빴네요."]],
  ]);
  return { tab: `${dateOf(m.at, timeZone)} ${clockOf(m.at, timeZone)}`, head, lines: song, joke };
}

function togetherCopy(s: Scene<"together">, env: At): Copy {
  const { ctx, g } = env;
  const c = s.card;
  const joke = pick(ctx, 5, [
    [g && c.share >= 0.5, ["절반 넘게 둘 이상 모여서 들었어요. 이 서버엔 늘 누군가 있었네요.", "혼자 틀고 혼자 듣는 날이 드문 서버네요."]],
    [g, ["모여서 들은 시간이에요. 혼자 들은 시간도 나쁘진 않았고요."]],
    [c.share >= 0.6, ["혼자보다 같이가 더 많았어요. 음악은 역시 같이 들어야 제맛이죠."]],
    [c.share >= 0.3, ["반쯤은 누군가와 함께, 반쯤은 혼자만의 시간이었어요.", "심심할 틈도, 기 빨릴 틈도 없는 줄타기였어요.", "어울릴 땐 어울리고 빠질 땐 빠지셨네요. 체력 분배가 수준급이에요."]],
    [true, ["대부분 혼자 들으셨어요. 이어폰 속은 나만의 무대죠."]],
  ]);
  return { tab: "같이 들은 시간", head: "", count: { to: c.togetherMs / 3_600_000, unit: "시간" }, lines: [], joke };
}

function mineCopy(s: Scene<"mine">, env: At): Copy {
  const { ctx } = env;
  const dj = s.dj;
  const joke = pick(ctx, 6, [
    [dj !== null && dj >= 0.5, ["같이 들을 때 절반 넘게 직접 고르셨어요. 서버 DJ 자리는 정해졌네요."]],
    [dj !== null && dj >= 0.2, [`같이 들을 때 ${Math.max(2, Math.round(1 / (dj ?? 1)))}곡 중 하나는 직접 고르신 셈이에요.`]],
    [true, ["고르는 것보다 듣는 쪽이 편하셨군요. 그래도 고른 곡은 확실했어요."]],
  ]);
  // 곡마다의 가수와 횟수는 목록이 보여 준다
  return { tab: "직접 고른 곡", head: title(s.entries[0]!), lines: [], joke };
}

function serverCopy(s: Scene<"server">, env: At): Copy {
  const { step, ctx } = env;
  const v = s.server;
  if (step === 0) {
    const share = v.of ? v.overlap / v.of : 0;
    const joke = pick(ctx, 7, [
      [share >= 0.7, ["서버 취향과 거의 한 몸이에요.", "이 서버 사람들과 귀를 같이 쓰시나 봐요.", "유행을 퍼뜨린 건지 유행에 스며든 건지, 이제는 알 길이 없네요."]],
      [share <= 0.3, ["서버와는 따로 노는 편이에요. 그것도 개성이죠."]],
      [true, ["반은 서버와 같이, 반은 내 길로 가셨어요."]],
    ]);
    // 곡 수는 막대가 보여 준다. 머리에는 몫을 적는다
    return { tab: `${v.name}에서 많이 나온 곡`, head: `${pct(share)}는 나도 들었어요`, lines: [], joke };
  }
  const m = v.missed[0]!;
  return { tab: "아직 안 들은 곡", head: m.title ?? "제목 없는 곡", lines: [`${m.artist ?? ""}, 서버에서 ${times(m.plays)}`].filter((l) => !l.startsWith(", ")), joke: `서버에서 ${times(m.plays)} 나오는 동안 한 번도 못 들으셨어요. 타이밍이 참 엇갈렸네요.` };
}

function foundCopy(s: Scene<"found">, env: At): Copy {
  const { ctx, timeZone } = env;
  const f = s.found;
  const joke = pick(ctx, 8, [[true, [`첫 재생은 제가, 앙코르 ${times(f.mine)}은 직접 하셨어요.`, `제가 한 번 틀었을 뿐인데, 그 뒤로 ${times(f.mine)} 더 찾으셨어요. 뿌듯하네요.`]]]);
  return { tab: "봇이 찾아 준 곡", head: f.title ?? "제목 없는 곡", lines: [`${dateOf(f.at, timeZone)}, 자동재생이 처음 틀어 드렸어요`], joke };
}

function freshCopy(s: Scene<"fresh">, env: At): Copy {
  const { ctx, N } = env;
  const e = s.entries[0]!;
  const joke = pick(ctx, 9, [
    [e.plays >= 7, ["초면 맞아요? 단골인 줄 알았어요.", "처음 만났는데 벌써 단골이에요."]],
    [true, [`처음 만난 곡이 ${s.entries.length}곡 넘게 있었어요. 그중 이 곡이 제일 자주 나왔어요.`]],
  ]);
  return { tab: `${N}에 처음 만난 곡`, head: title(e), lines: [`${artist(e)}, ${e.days}일에 걸쳐 ${times(e.plays)}`], joke };
}

function tunerCopy(s: Scene<"tuner">, env: At): Copy {
  const { ctx, N } = env;
  const total = s.shares.reduce((a, x) => a + x.heardMs, 0);
  const lead = s.shares[0]!;
  const share = lead.heardMs / Math.max(1, total);
  const name = ctx.genre(lead.key);
  const joke = pick(ctx, 10, [
    [share >= 0.5, ["한 장르가 절반을 넘었어요. 편식 인정이에요?"]],
    [s.shares.length >= 5 && share < 0.35, [`${s.shares.length}개 장르를 고루 오갔어요. 귀가 잡식성이시네요.`]],
    [true, ["1위와 2위 사이를 부지런히 오갔어요.", "늘 먹던 메뉴 두 개를 번갈아 시키는 입맛이에요.", "나머지 장르는 겨우 발만 담그고 갔네요."]],
  ]);
  return { tab: `${N}의 장르`, head: name, lines: [], joke };
}

function eraCopy(s: Scene<"era">, env: At): Copy {
  const { ctx, g } = env;
  const head = s.median ? `${s.median}년생` : `${s.shares.at(-1)?.key ?? ""}년대`;
  const oldest = s.shares[0]?.key;
  const joke = pick(ctx, 11, [
    [s.median !== null && s.before !== null && s.median > s.before, [`${before(ctx.period)}보다 ${s.median! - s.before!}살 젊어졌어요. 음악 취향 얘기예요.`]],
    [s.median !== null && s.before !== null && s.median < s.before, [`${before(ctx.period)}보다 ${s.before! - s.median!}살 더 나이 들었어요. 물론 음악 취향 얘기예요.`]],
    [s.median !== null && s.before !== null, [g ? "나이가 그대로예요. 이 서버 취향은 한결같네요." : "나이가 그대로예요. 취향이 한결같으시네요.", "달력은 넘어갔는데 귀의 시계는 그대로예요.", g ? "곡은 바뀌어도 이 서버 취향의 연식은 그대로예요." : "곡은 바뀌어도 취향의 연식은 그대로예요."]],
    [Boolean(oldest), [`${oldest}년대 곡도 섞여 있어요. ${g ? "시대를 가리지 않는 서버네요." : "시대를 가리지 않으시네요."}`]],
  ]);
  return { tab: "들은 곡의 나이", head, lines: [], joke };
}

function airwavesCopy(s: Scene<"airwaves">, env: At): Copy {
  const { ctx, g } = env;
  const ms = s.entries.reduce((a, e) => a + e.heardMs, 0);
  const joke = pick(ctx, 12, [
    [g, ["이 서버는 방송국을 하나 차려도 되겠어요.", "언제 들어가도 방송이 흐르고 있었어요. 끄는 법을 다들 잊었나 봐요.", "선곡 고민은 라디오에 시원하게 맡겼네요."]],
    [true, ["라디오처럼 켜 두고 다른 일 하셨죠? 다 알아요.", "틀어 두기만 해도 마음이 놓이는 소리가 있죠.", "음악이 없으면 허전한 날이 많았나 봐요."]],
  ]);
  return { tab: "켜 둔 방송", head: "", count: { to: ms / 3_600_000, unit: "시간" }, lines: [], joke };
}

function channelsCopy(s: Scene<"channels">, env: At): Copy {
  const { ctx } = env;
  const e = s.entries[0]!;
  return { tab: "자주 찾은 채널", head: title(e), lines: [], joke: pick(ctx, 13, [[true, ["곡 정보는 없어도 믿고 듣는 채널이 있었네요.", "제목은 몰라도 채널 이름은 외우셨겠어요.", "이 정도면 채널 쪽에서 감사 인사라도 해야겠어요."]]]) };
}

function onceCopy(s: Scene<"once">, env: At): Copy {
  const { ctx } = env;
  return {
    tab: "한 번만 들은 곡",
    head: "",
    count: { to: s.count, unit: "곡" },
    lines: [],
    joke: pick(ctx, 14, [
      [s.count >= 20, ["한 번 듣고 보내 준 곡이 많아요. 다음 곡이 기다리니까요."]],
      [true, ["한 번이면 충분한 곡도 있죠."]],
    ]),
  };
}

function metCopy(s: Scene<"met">, env: At): Copy {
  const { ctx, N } = env;
  // 이름은 얼굴 아래에 있다. 글은 이름, 사람 수를 되풀이하지 않고 얼마나 들었는지를 말한다
  return {
    tab: `${N}에 처음 만난 가수`,
    head: `${s.entries.length}명`,
    lines: [],
    joke: pick(ctx, 15, [
      [s.entries.length >= 3, ["인맥이 넓어지셨네요."]],
      [true, ["첫 만남치고 자주 보셨네요."]],
    ]),
  };
}

function placeScene(s: Scene<"place">, env: At): Copy {
  const { ctx } = env;
  return placeCopy(s.type, ctx);
}

function fadedCopy(s: Scene<"faded">, env: At): Copy {
  const { ctx } = env;
  const e = s.entries[0]!;
  return {
    tab: "조금 멀어진 가수",
    head: e.title,
    lines: [`${before(ctx.period)} ${e.rank}위`],
    joke: pick(ctx, 16, [
      [e.rank === 1, [`${before(ctx.period)} 1위였는데 이번엔 순위에 없어요. 잠깐 쉬어 가는 걸로 해요.`]],
      [true, ["요즘은 뜸하셨어요. 다시 만날 날이 오겠죠."]],
    ]),
  };
}

function cornerScene(s: Scene<"corner">, env: At): Copy {
  const { ctx } = env;
  return cornerCopy(s.corner, ctx);
}

function packCopy(s: Scene<"pack">, env: At): Copy {
  const { step, ctx, N } = env;
  // 닫힌 팩의 한 줄(joke)은 봉투에 찍힌다. 이름표는 스크린 리더만 읽는다
  if (step === 0) return { tab: `${N}에 가장 많이 들은 가수`, head: "", lines: [], joke: pick(ctx, 21, [[true, ["다 아는 얼굴이어도 놀란 척해 주세요", "누가 들었는지는 이미 아시겠지만요", "순서는 장담 못 해요"]]]) };
  const card = s.cards[step - 1];
  return card ? packCardCopy(card, s, ctx) : { head: "", lines: [] };
}

function monthsCopy(s: Scene<"months">, _env: At): Copy {
  const filled = s.months.filter((m) => m.artist).length;
  if (s.wins < 2) return { tab: "매달 1위 가수", head: "매달 새 얼굴", lines: [], joke: "달마다 주인공이 바뀌었어요. 한 가수에 머무르지 않으시네요." };
  const all = s.wins === filled;
  const lines = [all ? `${filled}달 모두 1위예요.` : `${filled}달 중 ${s.wins}달 1위예요.`];
  const joke = s.overall && s.overall !== s.top ? `월별 1위는 이 가수가 가장 많이 차지했는데, 한 해 전체로 보면 ${josa(s.overall, "이/가")} 1위예요. 꾸준함과 몰아 듣기의 승부였네요.` : all ? "다른 가수가 끼어들 틈이 없었네요." : "자리를 비운 달에도 금방 돌아왔어요.";
  return { tab: "매달 1위 가수", head: s.top ?? "", lines, joke };
}

function lineupCopy(s: Scene<"lineup">, env: At): Copy {
  const { ctx, N, g } = env;
  // 순위로 들어가는 문턱. 곡 수를 세고, 시상대에 오를 세 곡으로 다음 장을 예고한다
  const joke = pick(ctx, 46, [
    [s.share !== null && s.share >= 0.5, ["그중 단 세 곡이 재생의 절반 넘게 차지했어요."]],
    [s.share !== null && s.share >= 0.2, [`그중 세 곡이 재생의 ${pct(s.share ?? 0)}를 차지했어요.`]],
    [s.count >= 100, [`${num(s.count)}곡 중에 시상대는 세 자리뿐이에요.`]],
    [true, ["이 가운데 세 곡만 시상대에 올라요."]],
  ]);
  return { tab: g ? "이 서버에서 나온 곡" : `${N}에 들은 곡`, head: "", count: { to: s.count, unit: "곡" }, lines: [], joke };
}

function rankCopy(s: Scene<"rank">, env: At): Copy {
  const { ctx } = env;
  if (s.entries.length > 1) return { tab: "3위와 2위", head: title(s.entries[1]!), lines: s.entries.map((e, i) => `${s.places[i]}위 ${title(e)}, ${times(e.plays)}`), joke: "1위 바로 아래, 두 곡이에요." };
  const e = s.entries[0]!;
  const place = s.places[0]!;
  const gap = s.above ? s.above.plays - e.plays : 0;
  const longest = ctx.byTime[0]?.key === e.key;
  const joke = pick(ctx, 17 + place, [
    [longest, [`횟수는 ${place}위지만 들은 시간은 가장 길어요. ${ctx.guild ? "틀면 다들 끝까지 들었네요." : "틀면 끝까지 들으셨네요."}`]],
    // 1위와 2위의 차이는 1위 예고에서 말한다
    [place > 2 && gap > 0 && gap <= 2, [`${place - 1}위와 ${times(gap)} 차이예요. ${times(gap)}만 더 틀었으면 따라잡았어요.`]],
    [place > 2 && gap === 0, [`${place - 1}위와 횟수가 같아요. 들은 시간에서 밀렸어요.`]],
    [ctx.fresh.has(e.key), ["처음 만난 기간에 바로 시상대예요."]],
    [place === 2, ["이 곡보다 많이 들은 곡은 딱 하나예요.", "은메달도 메달이에요."]],
    [true, ["세 손가락 안에 들었어요.", "이 곡보다 많이 들은 곡은 딱 둘이에요."]],
  ]);
  // 순위 숫자는 판의 순위 표가 보여 준다. 이름표는 무엇의 순위인지를 말한다
  return { tab: `${place === 2 ? "두" : "세"} 번째로 많이 들은 ${isVideo(e) ? "영상" : "곡"}`, head: title(e), lines: [`${artist(e)}, ${times(e.plays)}`].filter((l) => !l.startsWith(", ")), joke };
}

function top1Scene(s: Scene<"top1">, env: At): Copy {
  const { step, ctx } = env;
  return top1Copy(s, step, ctx);
}

function busiestCopy(s: Scene<"busiest">, env: At): Copy {
  const { ctx } = env;
  const c = s.card;
  return { tab: "가장 붐빈 날", head: dayDate(c.day), lines: [`${c.people}명이 모였어요, ${c.hour}시쯤`], joke: pick(ctx, 40, [[true, ["그날 무슨 일이 있었는지는 서버만 알죠.", "무슨 핑계로 모였는지 다들 기억은 하시죠?", "무슨 잔치라도 열린 줄 알았어요."]]]) };
}

function awardCopy(s: Scene<"award">, env: At): Copy {
  const { ctx } = env;
  const a = s.award;
  const e = a.entry;
  if (a.kind === "crowd") return { tab: "다 같이 가장 많이 들은 곡", head: title(e), lines: [`동시에 ${a.value}명`], joke: pick(ctx, 41, [[true, ["다 같이 들은 곡은 따로 있었네요.", "평소 1등은 따로 있어도, 다 모인 자리의 주인공은 이 곡이었어요.", "가장 자주 나온 곡은 아니어도 관객 동원력은 최고였어요."]]]) };
  if (a.kind === "dawn") return { tab: "새벽의 곡", head: title(e), lines: [`새벽에 ${times(a.value)}`], joke: pick(ctx, 43, [[true, ["새벽 감성 담당이에요. 다들 잠은 주무셨죠?", "해 뜨기 전에 가장 많이 나온 곡이에요. 누가 틀었는지는 묻지 않을게요.", "이 곡이 들렸다면 다들 아직 안 자고 있었다는 뜻이에요."]]]) };
  return { tab: "끝까지 들은 곡", head: title(e), lines: [`${times(a.value)} 모두 끝까지`], joke: pick(ctx, 42, [[true, ["건너뛰는 사람이 한 명도 없었어요.", "이 곡 앞에서는 다들 만장일치였네요.", "중간에 끊으면 반칙이라는 약속이라도 있었나 봐요."]]]) };
}

function rosterCopy(s: Scene<"roster">, env: At): Copy {
  const { ctx, N } = env;
  const joke = pick(ctx, 47, [
    [s.share >= 0.3, [`1위 가수 한 명이 들은 시간의 ${pct(s.share)}를 차지했어요.`]],
    [true, [`${josa(N, "을/를")} 채운 다섯 명이에요.`, "한데 모아 보니 취향이 보이네요."]],
  ]);
  return { tab: `${N}의 상위 가수`, head: `Top ${s.cards.length}`, lines: [], joke };
}

function trophiesCopy(s: Scene<"trophies">, env: At): Copy {
  const { ctx, N } = env;
  return { tab: `${N}의 숨은 주인공`, head: `${KO_TIMES[s.awards.length] ?? s.awards.length} 곡`, lines: [], joke: pick(ctx, 48, [[true, ["순위표 밖에도 주인공은 있었어요.", "1위는 아니어도 저마다 빛난 순간이 있었어요."]]]) };
}

function mixtapeCopy(s: Scene<"mixtape">, env: At): Copy {
  const { ctx, N } = env;
  // 지난 순위표 밖에서 올라온 곡: 칸 수 표기가 없는 줄(RE, NEW, 모름)
  const outside = s.entries.filter((e) => typeof e.move !== "number").length;
  const moved = s.entries.some((e) => typeof e.move === "number" && e.move !== 0);
  // charted가 null이면(보관 기간 정리) 지난 순위표를 몰라 말하지 않는다
  const joke =
    s.charted === null
      ? undefined
      : !s.charted
        ? `${before(ctx.period)}엔 순위표가 없었어요. 다음 리캡부터 오르내림이 보여요.`
        : outside === s.entries.length
          ? `${s.entries.length}곡 모두 지난 순위표에 없던 곡이에요. ${josa(before(ctx.period), "과/와")}는 딴판이네요.`
          : outside >= 2
            ? `${KO_TIMES[s.entries.length]} 곡 중 ${KO_TIMES[outside]} 곡이 지난 순위표 밖에서 올라왔어요. 순위표가 꽤 들썩였어요.`
            : outside === 1
              ? "지난 순위표에 없던 곡은 하나, 나머지는 낯익은 곡이에요."
              : moved
                ? `지난번과 같은 ${KO_TIMES[s.entries.length]} 곡인데 자리만 바꿔 앉았네요.`
                : `순서까지 지난번 그대로예요. ${ctx.guild ? "한결같은 서버네요." : "한결같으시네요."}`;
  return { tab: `${N}의 상위 곡`, head: `Top ${s.entries.length}`, lines: [], joke };
}

const COPIES: { [K in StoryScene["kind"]]: (s: Scene<K>, env: At) => Copy } = {
  cover: blank,
  summary: blank,
  first: firstCopy,
  minutes: minutesCopy,
  milestones: milestonesCopy,
  together: togetherCopy,
  mine: mineCopy,
  server: serverCopy,
  found: foundCopy,
  fresh: freshCopy,
  tuner: tunerCopy,
  era: eraCopy,
  airwaves: airwavesCopy,
  channels: channelsCopy,
  once: onceCopy,
  met: metCopy,
  place: placeScene,
  faded: fadedCopy,
  corner: cornerScene,
  pack: packCopy,
  months: monthsCopy,
  lineup: lineupCopy,
  rank: rankCopy,
  top1: top1Scene,
  busiest: busiestCopy,
  award: awardCopy,
  roster: rosterCopy,
  trophies: trophiesCopy,
  mixtape: mixtapeCopy,
};

// 청취 성향은 그달의 세계 하나에 빗댄 전표로 보인다(편의점 영수증, 라디오 편성표, 헬스장 운동 일지). 세계는 기간마다 돌아간다.
// 이름표와 장난은 그 세계의 말로, 수가 무엇을 센 것인지는 전표 줄의 작은 글이 말한다(글 판에 같은 수를 또 쓰지 않는다)
type World = "store" | "radio" | "gym";
const WORLDS: World[] = ["store", "radio", "gym"];
type WorldText = {
  icon: "local_convenience_store" | "sensors" | "local_fire_department";
  /** 예고: 무엇에 빗대 뽑았는지(paper), 어떤 사람이었을지 묻는 한 줄(ask, 서버는 askGuild) */
  paper: string;
  ask: string;
  askGuild: string;
  tab: (n: string) => string;
  title: (n: string) => string;
  stamp: string;
  rows: Record<Leaning, string>;
  head: Record<Leaning | "even", string>;
  me: Record<Leaning | "even", string>;
  guild: Record<Leaning | "even", string>;
};
const WORLD: Record<World, WorldText> = {
  store: {
    icon: "local_convenience_store",
    paper: "편의점 영수증으로",
    ask: "어떤 손님이셨을까요?",
    askGuild: "이 서버는 어떤 단골이었을까요?",
    tab: (n) => `${josa(n, "을/를")} 편의점 영수증으로 뽑으면`,
    title: (n) => `${n} 편의점`,
    stamp: "결제 완료",
    rows: { repeat: "늘 사던 것", discover: "신상", night: "야간 계산", together: "1+1", dj: "내가 담은 것" },
    head: { repeat: "늘 사던 걸로", discover: "신상 털이범", night: "새벽 편의점 단골", together: "1+1 체질", dj: "장바구니 담당", even: "골고루 담는 손님" },
    me: {
      even: "장바구니에 진열대를 그대로 옮겨 담으셨어요.",
      repeat: "점원이 바코드를 찍기 전에 뭘 사실지 알았대요.",
      discover: "신상 매대가 채워지기 무섭게 비었어요.",
      night: "야간 알바생이 얼굴을 외웠대요.",
      together: "혼자 오신 날이 거의 없었어요.",
      dj: "다 같이 들을 곡은 늘 직접 담으셨어요.",
    },
    guild: {
      even: "이 서버 장바구니엔 없는 게 없었어요.",
      repeat: "이 서버 장바구니는 매번 거의 같았어요.",
      discover: "신상이 들어오면 이 서버가 제일 먼저 집어 갔어요.",
      night: "이 서버는 새벽에 손님이 제일 많았어요.",
      together: "이 서버엔 혼자 온 손님이 거의 없었어요.",
      dj: "장바구니 담당이 확실한 서버예요.",
    },
  },
  radio: {
    icon: "sensors",
    paper: "라디오 편성표로",
    ask: "어떤 채널이었을까요?",
    askGuild: "이 서버는 어떤 채널이었을까요?",
    tab: (n) => `${josa(n, "을/를")} 라디오 편성표로 짜면`,
    title: (n) => `${n} 편성표`,
    stamp: "ON AIR",
    rows: { repeat: "다시 듣기", discover: "신곡 소개", night: "심야 방송", together: "공개 방송", dj: "직접 선곡" },
    head: { repeat: "앙코르 전문 채널", discover: "신곡 발굴 채널", night: "심야 라디오 진행자", together: "공개 방송 체질", dj: "선곡표 짜는 DJ", even: "종합 편성 채널" },
    me: {
      even: "아침 방송부터 심야 방송까지 빈 시간이 없었어요.",
      repeat: "신청곡 1위도 '그 곡 또 틀어 주세요'였어요.",
      discover: "PD가 이 곡은 어디서 구했냐고 물어봤대요.",
      night: "이 시간까지 깨어 계신 청취자 여러분, 반가워요.",
      together: "혼자 진행한 날보다 게스트와 함께한 날이 많았어요.",
      dj: "PD 없이도 방송이 잘 굴러갔어요.",
    },
    guild: {
      even: "이 채널은 장르도 시간대도 가리지 않았어요.",
      repeat: "이 채널 청취자들은 같은 곡 신청을 멈추지 않았어요.",
      discover: "이 채널에선 처음 듣는 곡이 끊이지 않았어요.",
      night: "이 채널은 다들 잘 시간에 청취율이 제일 높았어요.",
      together: "이 채널은 매일이 공개 방송이었어요.",
      dj: "선곡하는 사람과 듣는 사람의 호흡이 좋은 채널이에요.",
    },
  },
  gym: {
    icon: "local_fire_department",
    paper: "헬스장 운동 일지로",
    ask: "어떤 회원이셨을까요?",
    askGuild: "이 서버는 어떤 회원이었을까요?",
    tab: (n) => `${josa(n, "을/를")} 헬스장 운동 일지로 쓰면`,
    title: (n) => `${n} 운동 일지`,
    stamp: "출석 완료",
    rows: { repeat: "같은 루틴", discover: "새 기구", night: "야간 운동", together: "파트너 운동", dj: "루틴 짜 주기" },
    head: { repeat: "오늘도 같은 루틴", discover: "기구 도장 깨기", night: "헬스장 불 끄는 회원", together: "운동 메이트", dj: "루틴 짜 주는 사람", even: "전신 운동파" },
    me: {
      even: "상체, 하체 가리지 않고 고루 하셨어요.",
      repeat: "다른 기구는 쳐다도 안 보셨어요. 그게 꾸준함이죠.",
      discover: "헬스장 기구는 다 한 번씩 써 보셨어요.",
      night: "불 끄러 온 관장님과 눈이 마주쳤어요.",
      together: "운동은 역시 같이 해야 덜 힘들죠.",
      dj: "남의 루틴까지 챙겨 주셨어요.",
    },
    guild: {
      even: "이 서버는 빠지는 부위 없이 고루 단련했어요.",
      repeat: "이 서버 회원들은 루틴을 절대 안 바꿔요.",
      discover: "이 서버는 새 기구가 들어오면 줄부터 섰어요.",
      night: "이 서버는 밤에 운동하는 회원이 제일 많았어요.",
      together: "이 서버에선 혼자 운동하는 사람을 찾기 어려웠어요.",
      dj: "루틴 짜 주는 트레이너가 있는 서버예요.",
    },
  },
};
/** 전표 줄의 작은 글: 그 수가 센 것 */
const MEANS: Record<Leaning, string> = { repeat: "상위 다섯 곡 재생", discover: "처음 듣는 곡 재생", night: "밤 11시 넘어 들은 시간", together: "누군가와 같이 들은 시간", dj: "같이 들을 때 내 선곡" };
const worldOf = (ctx: CopyContext) => WORLD[WORLDS[ctx.index % WORLDS.length]!];

/** 청취 성향 장면의 전표. 줄은 값이 큰 차례로 넷까지(0%는 뺀다), lead는 고른 성향(even이면 없다) */
export function slipOf(type: Leaning | "even", metrics: Partial<Record<Leaning, number>>, ctx: CopyContext) {
  const w = worldOf(ctx);
  const rows = (Object.entries(metrics) as Array<[Leaning, number]>)
    .filter(([, v]) => Math.round(v * 100) > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([k, v]) => ({ label: w.rows[k], sub: MEANS[k], value: pct(v), lead: k === type }));
  return { icon: w.icon, title: w.title(ctx.name), rows, stamp: w.stamp };
}

function placeCopy(type: Leaning | "even", ctx: CopyContext): Copy {
  const w = worldOf(ctx);
  return { tab: w.tab(ctx.name), head: w.head[type], lines: [], joke: (ctx.guild ? w.guild : w.me)[type] };
}

function cornerCopy(c: Corner, ctx: CopyContext): Copy {
  if (c.kind === "longest") {
    return { tab: "가장 오래 들은 곡", head: "", count: { to: c.entry.heardMs / 60_000, unit: "분" }, lines: [`${title(c.entry)}, 횟수로는 ${c.place}위`], joke: pick(ctx, 19, [[true, ["자주 튼 곡은 따로 있어요. 이 곡은 틀면 안 놓으시던데요?", "횟수로는 밀려도 시간으로는 1등이에요."]]]) };
  }
  const months = Math.max(3, Math.round((Date.now() - c.firstEver) / (30 * DAY)));
  return { tab: "다시 돌아온 곡", head: title(c.entry), lines: [`처음 들은 지 ${months}개월`], joke: "오래 알고 지낸 곡이 다시 상위로 올라왔어요. 돌고 돌아 이 곡이네요." };
}

function packCardCopy(card: PackCard, s: Extract<StoryScene, { kind: "pack" }>, ctx: CopyContext): Copy {
  const e = card.entry;
  const songs = card.facts?.songs ?? 0;
  const above = s.cards.find((c) => c.place === card.place - 1);
  const gap = above ? above.entry.plays - e.plays : -1;
  const first = card.place === 1;
  const silver = card.place === 2;
  // 한 곡뿐인 가수가 여럿이면 첫 카드에서만 말한다
  const onlyOne = songs === 1 && s.cards.find((c) => c.facts?.songs === 1) === card;
  const joke = pick(ctx, 20 + card.place, [
    [first && s.share >= 0.3, [`들은 시간의 ${pct(s.share)}가 이 가수의 곡이에요. ${ctx.name}의 주인공이에요.`]],
    [first && songs > 0 && songs <= 2, [`${KO_TIMES[songs]} 곡으로 1위라니, 효율이 좋네요.`, "넓게 듣는 대신 깊게 파셨네요.", "이 가수의 다른 곡들은 덩달아 1위 대접을 받게 생겼어요."]],
    [first, ["1위 가수예요. 이견 없으시죠?"]],
    [card.fresh, [`처음 만난 ${ctx.name}에 바로 ${card.place}위예요. 첫눈에 반하셨네요.`]],
    [silver && gap === 0, ["횟수는 1위와 같은데 들은 시간에서 밀렸어요. 사진 판정이에요."]],
    [silver && gap > 0 && gap <= Math.max(3, e.plays * 0.1), [`${times(gap)} 차이로 은메달이에요. 아깝네요.`]],
    [onlyOne, [ctx.guild ? "다들 다른 곡도 있는 건 아시죠?" : "다른 곡도 있는 건 아시죠?", "이 가수 노래가 이 곡 하나뿐인 줄 알겠어요."]],
    [songs >= 6, ["전곡 감상 중이시네요."]],
    [card.place === 5, ["턱걸이도 순위는 순위예요.", "막차를 아슬아슬하게 잡아탔네요.", "바로 밑 6위가 부러워할 자리예요."]],
    [card.place === 4, ["시상대 바로 아래예요.", "조금만 더 들었으면 시상대였어요. 이 가수가 제일 아쉽겠어요.", "시상대 문턱에서 숨 고르는 중이에요."]],
    [card.place === 3, ["가수 부문 동메달이에요.", "동메달은 목에 걸고 가세요."]],
    [true, ["가수 부문 은메달이에요.", "1위 가수만 없었으면 이 가수가 주인공이었어요."]],
  ]);
  return { head: e.title ?? "", lines: packFacts(card), joke };
}

// 가수 카드의 사실 칩: 횟수, 곡 수, 처음 만난 가수면 그 표시(마지막 칩)
function packFacts(card: PackCard): string[] {
  const songs = card.facts?.songs ?? null;
  return [times(card.entry.plays), songs === 1 ? "한 곡만" : songs ? `${songs}곡` : null, card.fresh ? "처음 만남" : null].filter((f): f is string => f !== null);
}

function top1Copy(s: Extract<StoryScene, { kind: "top1" }>, step: number, ctx: CopyContext): Copy {
  const N = ctx.name;
  const top = s.card.entry;
  const what = isVideo(top) ? "영상" : "곡";
  const eyebrow = `${N}에 가장 많이 들은 ${what}`;
  const a = top.plays;
  if (step === 0) return { tab: eyebrow, lines: [], ...raceCopy(s, ctx, what) };
  const heard = s.days.filter((d) => d > 0).length;
  const off = s.elapsed - heard;
  const line = `${times(a)}, ${s.elapsed}일 중 ${heard}일`;
  const best = s.card.bestDay;
  const joke = pick(ctx, 30, [
    [isVideo(top), [`1위가 노래가 아니라니, ${N}의 반전이에요.`]],
    [a <= 5, [`${times(a)}으로 1위. 이번 ${josa(unit(ctx.period), "은/는")} 경쟁이 약했어요.`]],
    [off === 0 && s.elapsed >= 14, [`${N}엔 이 ${josa(what, "을/를")} 안 들은 날이 없어요.`]],
    [off > 0 && off <= 10 && s.elapsed >= 20, [`안 들은 날을 세는 게 빨라요. 딱 ${josa(daysWord(off), "이에요/예요")}.`]],
    [best !== null && best.plays >= 5, [`${dayDate(best?.day ?? 0)}에는 하루에 ${times(best?.plays ?? 0)} 들으셨어요. 그날 무슨 일 있으셨어요?`]],
    [heard <= 3, [`${daysWord(heard)}만 들은 ${N}에 ${times(a)}. 짧고 굵었네요.`]],
    [ctx.guild, [`이 서버의 ${N} 주제가예요.`]],
    [true, [`이쯤 되면 ${N} 주제가예요.`]],
  ]);
  return { tab: eyebrow, head: title(top), lines: [line], joke };
}

// 공개 전 박자(경쟁 막대, 곡이 하나면 예고)는 이름을 숨기고 갈래마다 사실 한 줄을 보여 준다(접전은 차이, 독주는 몇 배, 동점은 시간으로 갈림)
function raceCopy(s: Scene<"top1">, ctx: CopyContext, what: string): { head: string; joke: string | undefined } {
  const [a, b] = [s.card.entry.plays, s.race[1]?.plays ?? 0];
  if (!b) return { head: `${s.days.filter((d) => d > 0).length}일 동안 들은 ${what}`, joke: `무슨 ${what}인지 곧 나와요.` };
  const gap = a - b;
  if (gap === 0) return { head: "횟수는 똑같아요", joke: "승부는 들은 시간에서 갈렸어요." };
  if (a >= b * 2) return { head: `2위의 ${KO_TIMES[Math.min(10, Math.floor(a / b))]} 배`, joke: `2위가 따라잡으려면 ${after(ctx.period)}도 바쁘겠어요.` };
  if (gap <= Math.max(2, a * 0.1)) return { head: `단 ${times(gap)} 차이`, joke: `2위가 ${times(gap)}만 더 나왔으면 공동 1위였어요.` };
  return { head: `2위와 ${times(gap)} 차이`, joke: pick(ctx, 44, [[true, ["넉넉하진 않아도 1위는 1위예요.", "앞서긴 했는데 마음을 놓을 정도는 아니었어요."]]]) };
}

/** 예고 박자: 무엇을 보여 줄지 먼저 말한다. 결과의 수는 말하지 않는다(큰 글이 기대, 아래 한 줄이 무엇을 셌는지) */
function teaseCopy(s: StoryScene, ctx: CopyContext, timeZone: string): Copy {
  const N = ctx.name;
  const g = ctx.guild;
  switch (s.kind) {
    case "first":
      return { tab: g ? `이 서버의 ${N} 첫 곡` : `${N}의 첫 곡`, head: "맨 처음부터 볼게요", lines: [], roll: `${dateOf(s.at, timeZone)} ${clockOf(s.at, timeZone)}` };
    // 예고는 결과의 사실(개근, 늘었는지)을 먼저 말하지 않는다. 결과 박자에서 같은 말을 두 번 듣게 된다
    case "minutes":
      return { tab: `${N}에 들은 시간`, head: g ? `이 서버는 ${N}에 얼마나 들었을까요?` : `${N}엔 얼마나 들으셨을까요?`, lines: [], joke: "들은 시간을 1분도 빠짐없이 세어 뒀어요." };
    case "milestones":
      return { tab: `${N}에 넘은 기록`, lines: [], ...milestoneTease(s.late, g) };
    case "together":
      return { tab: "같이 들은 시간", head: g ? "둘 이상 모여서 들은 시간은 얼마나 될까요?" : "혼자였을까요, 함께였을까요?", lines: [], joke: "누군가와 같이 들은 시간만 따로 모아 봤어요." };
    case "tuner":
      return { tab: `${N}의 장르`, head: g ? "이 서버는 어떤 장르에 가장 오래 머물렀을까요?" : "어떤 장르에 가장 오래 머무셨을까요?", lines: [], joke: "장르마다 들은 시간을 재 봤어요." };
    case "era":
      return { tab: "들은 곡의 나이", head: "들은 곡들은 몇 살일까요?", lines: [], joke: "곡마다 나온 해를 모아 나이를 세어 봤어요." };
    case "place": {
      const w = worldOf(ctx);
      return { tab: g ? "이 서버의 듣는 습관" : `${N}의 듣는 습관`, head: `${w.paper} 뽑아 봤어요`, lines: [], joke: g ? w.askGuild : w.ask };
    }
    default:
      return { head: "", lines: [] };
  }
}

function milestoneTease(late: boolean, g: boolean): { head: string; joke: string } {
  if (late) return { head: "아껴 둔 순간이 더 있어요", joke: "앞에서는 보여 드릴 수 없던 곡이에요." };
  return { head: g ? "숫자가 딱 떨어진 순간, 이 서버엔 무슨 곡이 흘렀을까요?" : "숫자가 딱 떨어진 순간, 뭘 듣고 계셨을까요?", joke: "그 순간마다 흐르던 곡을 담아 뒀어요." };
}

/** 서수(화면 낭독기가 2번째를 이번째로 읽지 않게 글자로 쓴다) */
const ORDINAL = ["첫", "두", "세", "네", "다섯"];
const thisPeriod = { month: "이번 달", quarter: "이번 분기", year: "올해" } as const;

/** 요약 카드 묶음의 1위 셋, 정체성 카드 문구(결산 카드의 문구는 봇 문구 recap-card를 쓴다) */
export const summary = {
  /** 1위 셋 카드 줄의 라벨 */
  top: (kind: "month" | "quarter" | "year", what: "song" | "artist" | "genre") => `${thisPeriod[kind]}의 ${{ song: "곡", artist: "가수", genre: "장르" }[what]}`,
  /** 가수, 장르 줄의 사실: 들은 시간에서 차지한 비율 */
  shareOf: (pct: string) => `들은 시간의 ${pct}`,
  /** 장르 줄의 이름 아래: 그 장르에서 가장 오래 들은 곡 */
  genreSong: (title: string) => `대표곡 ${title}`,
  /** 정체성 카드의 큰 글 위 띠(듣는 습관 장면이 없을 때) */
  leaning: "청취 성향",
  /** 정체성 카드 숫자 칸의 라벨, 단위 */
  stats: {
    era: { label: "음악 나이", unit: "년생" },
    together: { label: "같이 들은 시간", unit: "%" },
    busiest: { label: "가장 붐빈 날", unit: "명" },
    streak: { label: "연속으로 들은 날", unit: "일" },
    songs: { label: "들은 곡", unit: "곡" },
  },
  /** 숫자 칸 값 아래: 붐빈 날의 날짜, 들은 가수 수 */
  dayOf: (month: number, day: number) => `${month}월 ${day}일`,
  artists: (n: string) => `가수 ${n}명`,
  /** 카드 묶음의 이름(화면 낭독기), 슬라이드 점 */
  deck: "요약 카드",
  cardAt: (n: number, of: number) => `${of}장 중 ${ORDINAL[n - 1] ?? n} 번째 카드`,
};

/** 장면의 목록, 막대, 도장에 쓰는 짧은 글. n은 화면이 자릿수를 맞춘 수 */
export const view = {
  untitled: "제목 없는 곡",
  times: (n: string) => `${n}번`,
  hours: (n: number) => `${n}시간`,
  minutes: (n: number) => `${n}분`,
  songs: (n: number) => `${n}곡`,
  rank: (n: number) => `${n}위`,
  rankWas: (n: number) => `${n}위였어요`,
  rankTimes: (place: number, times: string) => `${place}위, ${times}`,
  /** 연대 막대의 이름. short는 연도의 뒤 두 자리(1990이면 90) */
  decade: (short: string) => `${short}년대`,
  together: "같이",
  alone: "혼자",
  heardToo: "나도 들은 곡",
  serverHits: "서버 인기곡",
  /** 더 보기 버튼과 목록 제목 */
  moreButton: (n: number) => `Top ${n}`,
  more: { songs: (n: number) => `많이 들은 곡 Top ${n}`, artists: (n: number) => `많이 들은 가수 Top ${n}`, channels: (n: number) => `많이 본 채널 Top ${n}`, broadcasts: (n: number) => `많이 켠 방송 Top ${n}` },
  genresButton: "장르 전체",
  genresTitle: "들은 장르",
  /** 순위표의 그대로 표시(화면 읽기), 매달 1위 칸의 달과 아무도 없는 달 */
  sameRank: "순위 그대로",
  month: (m: number) => `${m}월`,
  restMonth: "쉼",
  /** 가수 팩 겉면의 글 */
  packArtists: (n: number) => `아티스트 ${n}`,
  /** 팩 카드의 순위 꼬리(숫자 뒤) */
  rankTail: "위",
};

/**
 * 이야기 화면의 틀. idle: 곡이 나오지 않을 때 곡 칩의 글, cramped: 스테이지가 작을 때 안내(휴대폰 가로, 작은 창), veiled: 1위 공개 전 곡 칩,
 * soundOff: 기기가 소리를 막았을 때, listen: 곡 듣기 버튼(화면 읽기), packHint: 가수 팩을 뜯고 넘기는 법(터치, 마우스),
 * pages: 진행 막대와 목차의 장면 이름(1위 곡을 미리 말하지 않는다. lateMilestones: 1위 공개 뒤의 넘은 기록, corner: 코너 종류마다), awards: 상 장면의 이름
 */
export const frame = {
  idle: "조용히",
  cramped: { rotate: "휴대폰을 세로로 돌리면 리캡이 더 크게 보여요", grow: "창을 키우면 리캡이 더 크게 보여요" },
  veiled: "어떤 곡일까요?",
  soundOff: "소리가 꺼져 있어요",
  listen: (title: string, on: boolean) => (on ? `${title} 듣는 중` : `${title} 듣기`),
  packHint: { touch: { tear: "스와이프해서 카드팩을 뜯어보세요", swipe: "스와이프해서 카드를 넘겨보세요" }, mouse: { tear: "드래그해서 카드팩을 뜯어보세요", swipe: "드래그해서 카드를 넘겨보세요" } },
  pages: {
    cover: "",
    first: "첫 곡",
    minutes: "들은 시간",
    milestones: "넘은 기록",
    lateMilestones: "1위 곡의 기록",
    together: "같이 들은 시간",
    mine: "직접 고른 곡",
    server: "서버와 나",
    found: "봇이 찾은 곡",
    fresh: "처음 만난 곡",
    tuner: "장르",
    era: "들은 곡의 나이",
    airwaves: "방송",
    channels: "채널",
    once: "한 번만 들은 곡",
    met: "새로 만난 가수",
    place: "청취 성향",
    faded: "멀어진 가수",
    corner: { longest: "가장 오래 들은 곡", returned: "다시 돌아온 곡" },
    pack: "가수",
    roster: "상위 가수",
    months: "매달 1위",
    lineup: "들은 곡",
    rank: "",
    top1: "1위 곡",
    busiest: "붐빈 날",
    award: "",
    trophies: "",
    mixtape: "상위 곡",
    summary: "요약",
  },
  rankPage: (places: string) => `${places} 곡`,
  /** 공유 메뉴. open: 장면의 공유 버튼, making: 이미지를 만드는 동안 장 자리(읽어 주는 이름), failed, retry: 못 만든 장 자리의 안내와 버튼 */
  share: { open: "공유하기", title: "공유하기", save: "이미지 저장", copy: "이미지 복사", other: "다른 앱으로", making: "이미지를 만들고 있어요", failed: "이미지를 만들지 못했어요", retry: "다시 만들기" },
  /** 목차와 진행 막대에서 이어진 장면을 한 칸으로 묶는 챕터의 이름 */
  chapters: { artists: "가수", songs: "상위 곡", moments: "숨은 주인공" },
  awards: { crowd: "함께 들은 곡", dawn: "새벽의 곡", finished: "끝까지 들은 곡" },
};
