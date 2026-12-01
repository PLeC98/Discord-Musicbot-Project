// 서버 리캡과 내 리캡을 조회한다. 기간의 경계는 서버 리캡은 서버의 시간대, 내 리캡은 본인의 시간대로 정한다.
// 서버 리캡은 보는 사람이 볼 수 있는 채널의 재생만(채널에 올리는 리캡은 그 채널을 보는 사람이 모두 볼 수 있는 음성 채널의 재생만) 집계한다

import { PermissionFlagsBits, type Guild, type GuildBasedChannel, type GuildMember } from "discord.js";
import { guildState, setRecapExcluded } from "../store/listening-guilds.ts";
import { excludedNames } from "../store/listening.ts";
import { heardIn, oldestBefore, savedRecap, savedYears } from "../store/listening-recaps.ts";
import { savedTotals } from "./listening-retention.ts";
import * as userSettings from "../store/user-settings.ts";
import { queryRecap } from "../store/listening-query.ts";
import { recapOf, RECAP_EXCLUDED_MAX, RECAP_KEY_MAX, type Recap } from "../rules/listening-recap.ts";
import { audienceVoiceChannels, isServerManager } from "./permissions.ts";
import logger from "../infra/log/logger.ts";
import { L } from "../infra/log/text.ts";
const log = logger.child({ category: "player", sub: "listening" });
import { clockOf, recapAt, recapBefore, recapDefault, recapKey, recapKeysOfMonths, recapRange, type RecapPeriod } from "../rules/local-clock.ts";
import { codeOf, messageOf } from "../rules/error-kind.ts";
import type { Code } from "../rules/problems.ts";
import { guildTimeZone, userTimeZone } from "./listening-time-zone.ts";
import { personalState } from "./listening-settings.ts";

/**
 * 조회 결과. from, to: 기간의 [시작, 끝), ongoing: 기간이 아직 끝나지 않았다(지금까지의 리캡), recording: 기록이 켜져 있다.
 * guilds: 내 리캡에서 들은 기록이 있는 서버(서버 리캡은 빈 목록), available: 기록이 있는 기간의 키(월, 분기, 연. 기간 메뉴와 고르기 칸)
 */
type RecapResult = { ok: true; period: RecapPeriod; timeZone: string; from: number; to: number; ongoing: boolean; recording: boolean; recap: Recap; guilds: string[]; available: string[] } | { ok: false; code: Extract<Code, "stats-busy" | "stats-failed"> };

type Viewer = Pick<GuildMember, "permissionsIn">;

/** 기록이 있는 달을 세는 가장 긴 기간(달). 보관 기간이 무기한이어도 메뉴가 끝없이 길어지지 않게 */
const AVAILABLE_MONTHS = 120;

/**
 * 기록이 있는 기간의 키: 가장 이른 기록(마지막 삭제 뒤)의 달부터 이번 달까지 달마다 들은 재생이 있는지 보고, 분기와 해는 그 달로 정한다.
 * 원본을 지운 해는 저장된 연간 리캡이 있으면 넣는다(내 리캡을 한 서버로 거를 때는 빼는데, 저장본은 모든 서버를 합친 것이다)
 */
function availableOf(scope: "guild" | "user", owner: string, { timeZone, now, since, guildId = null }: { timeZone: string; now: number; since: number | null; guildId?: string | null }): Set<string> {
  const clock = clockOf(timeZone);
  const oldest = oldestBefore(scope, owner, now + 1);
  const months: RecapPeriod[] = [];
  if (oldest !== null) {
    const start = clock.local(Math.max(oldest, since ?? 0));
    let p: RecapPeriod & { kind: "month" } = { kind: "month", y: start.y, m: start.m };
    const last = recapKey(recapAt("month", now, clock));
    for (let n = 0; n < AVAILABLE_MONTHS && recapKey(p) <= last; n++) {
      const [from, to] = recapRange(p, clock);
      if (heardIn(scope, owner, Math.max(from, since ?? 0), to, guildId)) months.push(p);
      p = p.m === 12 ? { kind: "month", y: p.y + 1, m: 1 } : { kind: "month", y: p.y, m: p.m + 1 };
    }
  }
  const out = recapKeysOfMonths(months);
  if (guildId === null) for (const y of savedYears(scope, owner)) out.add(recapKey({ kind: "year", y }));
  return out;
}

// 기간을 정하지 않았으면 처음 열 월(가장 최근에 끝난 월, 기록이 없으면 기록이 있는 가장 최근 월). 지난 같은 기간(지난달, 지난 분기, 작년)의 범위도 구한다.
// 끝나지 않은 기간은 지난 기간도 같은 길이(이맘때)까지만 비교한다. 다 끝난 기간과 비교하면 늘 줄어 보인다
function rangeOf(period: RecapPeriod | null, timeZone: string, now: number, available: ReadonlySet<string> = new Set()) {
  const clock = clockOf(timeZone);
  const p = period ?? recapDefault("month", available, now, clock);
  const [from, to] = recapRange(p, clock);
  const ongoing = to > now;
  const [pf, pt] = recapRange(recapBefore(p), clock);
  const previous: [number, number] = ongoing ? [pf, Math.min(pt, pf + Math.max(0, now - from))] : [pf, pt];
  return { period: p, from, to, ongoing, previous };
}

const empty = (r: ReturnType<typeof rangeOf>, personal: boolean): Recap => recapOf({ plays: [], hours: [], items: new Map(), from: r.from, to: r.to, clock: clockOf("UTC"), personal, period: r.period, excluded: new Set(), heardBefore: null, artistsBefore: null, previous: null });

const refusal = (error: unknown): Extract<RecapResult, { ok: false }> => ({ ok: false, code: codeOf(error) === "STATS_BUSY" ? "stats-busy" : "stats-failed" });

/** 서버 리캡. postTo: 이 채널에 올리는 리캡(보는 사람의 권한이 아니라 그 채널을 보는 사람이 모두 볼 수 있는 음성 채널로 거른다) */
async function guildRecap(guild: Guild, viewer: Viewer, period: RecapPeriod | null, { postTo = null, now = Date.now() }: { postTo?: GuildBasedChannel | null; now?: number } = {}): Promise<RecapResult> {
  const timeZone = guildTimeZone(guild.id);
  const state = guildState(guild.id);
  const available = state.enabled ? availableOf("guild", guild.id, { timeZone, now, since: state.deletedAt }) : new Set<string>();
  const r = rangeOf(period, timeZone, now, available);
  const base = { period: r.period, timeZone, from: r.from, to: r.to, ongoing: r.ongoing, guilds: [], available: [...available] };
  if (!state.enabled) return { ok: true, ...base, recording: false, recap: empty(r, false) };
  // 원본을 지우기 전에 저장해 둔 연간 리캡이 있으면 그것(기록 당시 공개 채널만으로 계산한 것이다)
  const saved = r.period.kind === "year" ? savedRecap("guild", guild.id, r.period.y) : null;
  if (saved) return { ok: true, ...base, recording: true, recap: saved };
  const existing = [...guild.channels.cache.values()].filter((channel) => channel.isVoiceBased());
  try {
    const visible = postTo ? await audienceVoiceChannels(guild, postTo) : existing.filter((channel) => viewer.permissionsIn(channel).has(PermissionFlagsBits.ViewChannel)).map((c) => c.id);
    const reply = await queryRecap({ kind: "guild", guildId: guild.id, deletedAt: state.deletedAt, visibleChannels: visible, existingChannels: existing.map((c) => c.id), timeZone, from: r.from, to: r.to, period: r.period, excluded: state.recapExcluded, channels: postTo ? "audience" : "viewer", previous: r.previous, previousSaved: r.period.kind === "year" && !r.ongoing ? savedTotals("guild", guild.id, r.period.y - 1) : null });
    return { ok: true, ...base, recording: true, recap: reply.recap };
  } catch (error) {
    return refusal(error);
  }
}

/** 내 리캡. guildId가 있으면 그 서버에서 들은 것만. 기록이 꺼져 있으면 빈 리캡이고 recording이 false다 */
async function userRecap(userId: string, period: RecapPeriod | null, guildId: string | null = null, now = Date.now()): Promise<RecapResult> {
  const timeZone = userTimeZone(userId);
  const setting = personalState(userId).kind === "off" ? null : userSettings.listeningOf(userId);
  const available = setting ? availableOf("user", userId, { timeZone, now, since: setting.deletedAt, guildId }) : new Set<string>();
  const r = rangeOf(period, timeZone, now, available);
  const base = { period: r.period, timeZone, from: r.from, to: r.to, ongoing: r.ongoing, available: [...available] };
  if (!setting) return { ok: true, ...base, recording: false, recap: empty(r, true), guilds: [] };
  // 저장된 연간 리캡은 모든 서버를 합친 것이라 서버를 거르지 않을 때만
  const saved = r.period.kind === "year" && guildId === null ? savedRecap("user", userId, r.period.y) : null;
  if (saved) return { ok: true, ...base, recording: true, recap: saved, guilds: [] };
  try {
    const reply = await queryRecap({ kind: "user", userId, deletedAt: setting.deletedAt, guildId, timeZone, from: r.from, to: r.to, period: r.period, excluded: userSettings.recapExcludedOf(userId), channels: "viewer", previous: r.previous, previousSaved: r.period.kind === "year" && !r.ongoing && guildId === null ? savedTotals("user", userId, r.period.y - 1) : null });
    return { ok: true, ...base, recording: true, recap: reply.recap, guilds: reply.guilds };
  } catch (error) {
    return refusal(error);
  }
}

/** 리캡에서 제외할 키 바꾸기. add는 추가하고 remove는 지운다 */
type ExcludeChange = { add: string[]; remove: string[] };
type ExcludeResult = { ok: true; excluded: Array<{ key: string; title: string | null }> } | { ok: false; code: Extract<Code, "must-server-manager" | "bad-request" | "settings-save-failed"> };

// 재생 항목 키(플랫폼 접두사:값)나 올린 사람 키(channel:플랫폼:id)
const KEY = /^[a-z][a-z0-9]*:\S/;

// 바꾼 뒤의 키. 형식이 잘못됐거나 상한을 넘으면 null
function nextKeys(now: string[], { add, remove }: ExcludeChange): string[] | null {
  if ([...add, ...remove].some((key) => !KEY.test(key) || key.length > RECAP_KEY_MAX)) return null;
  const gone = new Set(remove);
  const keys = [...new Set([...now, ...add])].filter((key) => !gone.has(key));
  return keys.length > RECAP_EXCLUDED_MAX ? null : keys;
}

/** 제외할 키의 목록(화면에 이름과 함께 보여 준다) */
const excludedOf = (keys: string[]) => excludedNames(keys);

/** 서버 리캡에서 제외할 키. 서버 관리자만 바꾼다 */
function setGuildRecapExcluded({ guild, member }: { guild: Pick<Guild, "id" | "name">; member: GuildMember }, change: ExcludeChange): ExcludeResult {
  if (!isServerManager(member)) return { ok: false, code: "must-server-manager" };
  const keys = nextKeys(guildState(guild.id).recapExcluded, change);
  if (!keys) return { ok: false, code: "bad-request" };
  try {
    setRecapExcluded(guild.id, keys);
  } catch (error) {
    log.error(L.player.listeningSaveFailed({ name: guild.name, id: guild.id, error: messageOf(error) }));
    return { ok: false, code: "settings-save-failed" };
  }
  return { ok: true, excluded: excludedOf(keys) };
}

/** 내 리캡에서 제외할 키. 청취 기록 설정이 있는 사람만 바꿀 수 있다(꺼짐이면 들은 것이 없다) */
function setMyRecapExcluded(userId: string, change: ExcludeChange): ExcludeResult {
  if (!userSettings.listeningOf(userId)) return { ok: false, code: "bad-request" };
  const keys = nextKeys(userSettings.recapExcludedOf(userId), change);
  if (!keys) return { ok: false, code: "bad-request" };
  try {
    userSettings.update(userId, { recapExcluded: keys.length ? keys : null });
  } catch (error) {
    log.error(L.player.personalListeningSaveFailed({ userId, error: messageOf(error) }));
    return { ok: false, code: "settings-save-failed" };
  }
  return { ok: true, excluded: excludedOf(keys) };
}

export { guildRecap, userRecap, setGuildRecapExcluded, setMyRecapExcluded, excludedOf, availableOf };
export type { RecapResult, ExcludeChange };
