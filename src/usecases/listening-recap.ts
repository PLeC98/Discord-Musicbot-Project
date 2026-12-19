// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 서버 리캡과 내 리캡을 조회한다. 기간의 경계는 서버 리캡은 서버의 시간대, 내 리캡은 본인의 시간대로 정한다.
// 서버 리캡은 보는 사람이 볼 수 있는 채널의 재생만(채널에 올리는 리캡은 그 채널을 보는 사람이 모두 볼 수 있는 음성 채널의 재생만) 집계한다

import { PermissionFlagsBits, type Client, type Guild, type GuildBasedChannel, type GuildMember } from "discord.js";
import { guildState, keptSince } from "../store/listening-guilds.ts";
import { heardGuilds, heardIn, oldestBefore, savedRecap, savedYears } from "../store/listening-recaps.ts";
import { savedMonths, savedTotals } from "./listening-retention.ts";
import * as userSettings from "../store/user-settings.ts";
import { queryRecap, queryStats, type RecapReply, type RecapServer } from "../store/listening-query.ts";
import { isOpened, recapOf, type Recap } from "../rules/listening-recap.ts";
import type { RecapExtras } from "../rules/recap-extras.ts";
import { audienceVoiceChannels } from "./permissions.ts";
import { clockOf, parseRecap, recapAt, recapBefore, recapDefault, recapKey, recapKeysOfMonths, recapRange, type Clock, type RecapPeriod } from "../rules/local-clock.ts";
import { codeOf } from "../rules/error-kind.ts";
import type { Code } from "../rules/problems.ts";
import { guildTimeZone, userTimeZone } from "./listening-time-zone.ts";
import { personalState } from "./listening-settings.ts";
import { messageWithCode } from "../infra/error-text.ts";
import { tracksMembers } from "../infra/gateway-intents.ts";
import logger from "../infra/log/logger.ts";
import { L } from "../infra/log/text.ts";
const log = logger.child({ category: "player", sub: "listening" });

/**
 * 조회 결과. from, to: 기간의 [시작, 끝), ongoing: 기간이 아직 끝나지 않았다(지금까지의 리캡), recording: 기록이 켜져 있다.
 * available: 기록이 있는 기간의 키(월, 분기, 연. 기간 메뉴와 고르기 칸), extras: 이야기 화면의 더한 집계(묻지 않았거나 저장된 연간 리캡이면 null),
 * songKeys: 더한 집계가 가리키는 곡 줄마다 그 재생 항목 키(소리 구간 표를 붙인다. 화면에 보내지 않는다)
 */
type RecapResult = { ok: true; period: RecapPeriod; timeZone: string; from: number; to: number; ongoing: boolean; recording: boolean; recap: Recap; available: string[]; extras: RecapExtras | null; songKeys: Record<string, string[]> } | { ok: false; code: Extract<Code, "stats-busy" | "stats-failed" | "recap-audience-failed"> };

type Viewer = Pick<GuildMember, "permissionsIn">;

/** 리캡이 열렸는지만 본 결과. recording, opened는 같은 기간을 조회한 RecapResult의 recording, recap.opened와 같다 */
type OpenedResult = { ok: true; recording: boolean; opened: boolean } | Extract<RecapResult, { ok: false }>;

/** 서버 안의 나에서 비교하는 서버 수의 상한(기간에 많이 들은 서버부터) */
const ABSENT_SERVERS = 5;

/** 기록이 있는 달을 세는 가장 긴 기간(달). 보관 기간이 무기한이어도 메뉴가 끝없이 길어지지 않게 */
const AVAILABLE_MONTHS = 120;

// 보관 기간 정리로 앞부분이 지워진 기간(시작이 정리 경계보다 앞). 남은 달만으로는 그 기간의 리캡이 되지 않아 고를 수 없게 하고 직접 열어도 계산하지 않는다.
// 마지막 삭제가 경계보다 늦으면 삭제 이후가 기록의 시작이라 경계를 따지지 않는다
function cutOff(p: RecapPeriod, clock: Clock, kept: number | null, since: number | null): boolean {
  return kept !== null && kept >= (since ?? 0) && recapRange(p, clock)[0] < kept;
}

function dropCut(keys: Set<string>, clock: Clock, kept: number | null, since: number | null) {
  for (const key of keys) {
    const p = parseRecap(key);
    if (p && cutOff(p, clock, kept, since)) keys.delete(key);
  }
}

/** 보관 기간 정리로 이보다 앞의 기록이 지워진 경계 시각. 지운 적 없으면 null */
const keptOf = (scope: "guild" | "user", owner: string): number | null => (scope === "guild" ? keptSince(owner) : userSettings.keptSinceOf(owner));

/**
 * 기록이 있는 기간의 키: 가장 이른 기록(마지막 삭제 뒤)의 달부터 이번 달까지 달마다 들은 재생이 있는지 보고, 분기와 해는 그 달로 정한다.
 * 서버는 원본을 지운 해라도 저장된 연간 리캡이 있으면 넣는다. whole: 리캡의 기간 메뉴. 보관 기간 정리로 앞부분이 지워진 분기와 해를 빼고,
 * 저장된 연간 리캡은 읽을 수 있는 것만 넣는다(통계는 남은 기록을 그대로 보여 준다)
 */
function availableOf(scope: "guild" | "user", owner: string, { timeZone, now, since, whole = false }: { timeZone: string; now: number; since: number | null; whole?: boolean }): Set<string> {
  const clock = clockOf(timeZone);
  const oldest = oldestBefore(scope, owner, now + 1);
  const months: RecapPeriod[] = [];
  if (oldest !== null) {
    const start = clock.local(Math.max(oldest, since ?? 0));
    let p: RecapPeriod & { kind: "month" } = { kind: "month", y: start.y, m: start.m };
    const last = recapKey(recapAt("month", now, clock));
    for (let n = 0; n < AVAILABLE_MONTHS && recapKey(p) <= last; n++) {
      const [from, to] = recapRange(p, clock);
      if (heardIn(scope, owner, Math.max(from, since ?? 0), to)) months.push(p);
      p = p.m === 12 ? { kind: "month", y: p.y + 1, m: 1 } : { kind: "month", y: p.y, m: p.m + 1 };
    }
  }
  const out = recapKeysOfMonths(months);
  if (whole) dropCut(out, clock, keptOf(scope, owner), since);
  if (scope === "guild") for (const y of savedYears(owner)) if (!whole || savedRecap(owner, y)) out.add(recapKey({ kind: "year", y }));
  return out;
}

// 기간을 정하지 않았으면 처음 열 월(가장 최근에 끝난 월, 기록이 없으면 기록이 있는 가장 최근 월). 이전 같은 기간(지난달, 지난 분기, 작년)의 범위도 구한다.
// 끝나지 않은 기간은 지난 기간도 같은 길이(이맘때)까지만 비교한다. 다 끝난 기간과 비교하면 늘 줄어 보인다
// 서버의 작년 원본이 지워졌을 때 쓰는 것: 끝난 해는 저장본의 합계, 진행 중인 해는 저장본의 달별 합계, 그리고 보관 기간 정리로 그 앞의 기록이 지워진 경계
function lastYearOf(guildId: string, r: { period: RecapPeriod; ongoing: boolean }) {
  const last = r.period.kind === "year" ? r.period.y - 1 : null;
  return {
    previousSaved: last !== null && !r.ongoing ? savedTotals(guildId, last) : null,
    previousMonths: last !== null && r.ongoing ? savedMonths(guildId, last) : null,
    keptSince: keptOf("guild", guildId),
  };
}

function rangeOf(period: RecapPeriod | null, timeZone: string, now: number, available: ReadonlySet<string> = new Set()) {
  const clock = clockOf(timeZone);
  const p = period ?? recapDefault("month", available, now, clock);
  const [from, to] = recapRange(p, clock);
  const ongoing = to > now;
  const [pf, pt] = recapRange(recapBefore(p), clock);
  const previous: [number, number] = ongoing ? [pf, Math.min(pt, pf + Math.max(0, now - from))] : [pf, pt];
  return { period: p, from, to, ongoing, previous };
}

const empty = (r: ReturnType<typeof rangeOf>, personal: boolean): Recap => recapOf({ plays: [], hours: [], items: new Map(), from: r.from, to: r.to, clock: clockOf("UTC"), personal, period: r.period, songsBefore: null, artistsBefore: null, previous: null, charts: null });

// 기록에 남는 음성 채널. 다른 채널까지 권한을 계산하지 않는다
const voiceOf = (guild: Guild) => [...guild.channels.cache.values()].filter((channel) => channel.isVoiceBased());
const seenBy = (viewer: Viewer, channels: ReturnType<typeof voiceOf>) => channels.filter((channel) => viewer.permissionsIn(channel).has(PermissionFlagsBits.ViewChannel)).map((c) => c.id);

const refusal = (error: unknown): Extract<RecapResult, { ok: false }> => ({ ok: false, code: codeOf(error) === "STATS_BUSY" ? "stats-busy" : "stats-failed" });

// 올릴 채널을 보는 사람이 모두 볼 수 있는 음성 채널. 멤버 목록을 가져오지 못하면 까닭을 로그에 남기고 null
async function audienceOf(guild: Guild, postTo: GuildBasedChannel): Promise<string[] | null> {
  try {
    return await audienceVoiceChannels(guild, postTo);
  } catch (error) {
    log.warn(L.player.recapAudienceFailed({ guildId: guild.id, error: messageWithCode(error) }));
    return null;
  }
}

/** 서버 리캡. postTo: 이 채널에 올리는 리캡(보는 사람의 권한이 아니라 그 채널을 보는 사람이 모두 볼 수 있는 음성 채널로 거른다), extras: 이야기 화면의 더한 집계도 낸다 */
async function guildRecap(guild: Guild, viewer: Viewer, period: RecapPeriod | null, { postTo = null, now = Date.now(), extras = false }: { postTo?: GuildBasedChannel | null; now?: number; extras?: boolean } = {}): Promise<RecapResult> {
  const timeZone = guildTimeZone(guild.id);
  const state = guildState(guild.id);
  const available = state.enabled ? availableOf("guild", guild.id, { timeZone, now, since: state.deletedAt, whole: true }) : new Set<string>();
  const r = rangeOf(period, timeZone, now, available);
  const base = { period: r.period, timeZone, from: r.from, to: r.to, ongoing: r.ongoing, available: [...available], extras: null, songKeys: {} };
  if (!state.enabled) return { ok: true, ...base, recording: false, recap: empty(r, false) };
  // 원본을 지우기 전에 저장해 둔 연간 리캡이 있으면 그것(기록 당시 공개 채널만으로 계산한 것이다)
  const saved = r.period.kind === "year" ? savedRecap(guild.id, r.period.y) : null;
  if (saved) return { ok: true, ...base, recording: true, recap: saved };
  if (cutOff(r.period, clockOf(timeZone), keptOf("guild", guild.id), state.deletedAt)) return { ok: true, ...base, recording: true, recap: empty(r, false) };
  const existing = voiceOf(guild);
  try {
    const visible = postTo ? await audienceOf(guild, postTo) : seenBy(viewer, existing);
    if (!visible) return { ok: false, code: "recap-audience-failed" };
    const reply = await queryRecap({
      kind: "guild",
      guildId: guild.id,
      deletedAt: state.deletedAt,
      visibleChannels: visible,
      existingChannels: existing.map((c) => c.id),
      timeZone,
      from: r.from,
      to: r.to,
      period: r.period,
      channels: postTo ? "audience" : "viewer",
      previous: r.previous,
      extras,
      ...lastYearOf(guild.id, r),
    });
    return { ok: true, ...base, recording: true, ...withExtras(reply, () => null) };
  } catch (error) {
    return refusal(error);
  }
}

/**
 * 그 기간의 서버 리캡이 열렸는지만 본다(guildRecap과 같은 기록, 같은 채널 조건). 기간의 청취 시간만 세고 순위표, 지난 기간 비교,
 * 새로 들은 곡은 계산하지 않는다
 */
async function guildRecapOpened(guild: Guild, viewer: Viewer, period: RecapPeriod, now = Date.now()): Promise<OpenedResult> {
  const state = guildState(guild.id);
  if (!state.enabled) return { ok: true, recording: false, opened: false };
  const saved = period.kind === "year" ? savedRecap(guild.id, period.y) : null;
  if (saved) return { ok: true, recording: true, opened: saved.opened };
  const timeZone = guildTimeZone(guild.id);
  if (cutOff(period, clockOf(timeZone), keptOf("guild", guild.id), state.deletedAt)) return { ok: true, recording: true, opened: false };
  const r = rangeOf(period, timeZone, now);
  const existing = voiceOf(guild);
  try {
    const reply = await queryStats({ kind: "guild", guildId: guild.id, deletedAt: state.deletedAt, visibleChannels: seenBy(viewer, existing), existingChannels: existing.map((c) => c.id), from: r.from, to: r.to, timeZone });
    return { ok: true, recording: true, opened: isOpened(reply.stats.summary.heardMs, period.kind) };
  } catch (error) {
    return refusal(error);
  }
}

/** 내 리캡(모든 서버에서 들은 것). 기록이 꺼져 있으면 빈 리캡이고 recording이 false다. client: 주면 이야기 화면의 더한 집계(서버 안의 나 포함)도 낸다 */
async function userRecap(userId: string, period: RecapPeriod | null, now = Date.now(), client: Client | null = null): Promise<RecapResult> {
  const timeZone = userTimeZone(userId);
  const setting = personalState(userId).kind === "off" ? null : userSettings.listeningOf(userId);
  const available = setting ? availableOf("user", userId, { timeZone, now, since: setting.deletedAt, whole: true }) : new Set<string>();
  const r = rangeOf(period, timeZone, now, available);
  const base = { period: r.period, timeZone, from: r.from, to: r.to, ongoing: r.ongoing, available: [...available], extras: null, songKeys: {} };
  if (!setting) return { ok: true, ...base, recording: false, recap: empty(r, true) };
  if (cutOff(r.period, clockOf(timeZone), keptOf("user", userId), setting.deletedAt)) return { ok: true, ...base, recording: true, recap: empty(r, true) };
  try {
    const servers = client ? await absentServers(client, userId, r.from, r.to) : [];
    const reply = await queryRecap({ kind: "user", userId, deletedAt: setting.deletedAt, guildId: null, timeZone, from: r.from, to: r.to, period: r.period, channels: "viewer", previous: r.previous, extras: client !== null, servers, keptSince: keptOf("user", userId) });
    return { ok: true, ...base, recording: true, ...withExtras(reply, (id) => client?.guilds.cache.get(id)?.name ?? null) };
  } catch (error) {
    return refusal(error);
  }
}

/** 그 기간의 내 리캡이 열렸는지만 본다(userRecap과 같은 기록). 기간의 청취 시간만 센다 */
async function userRecapOpened(userId: string, period: RecapPeriod, now = Date.now()): Promise<OpenedResult> {
  const setting = personalState(userId).kind === "off" ? null : userSettings.listeningOf(userId);
  if (!setting) return { ok: true, recording: false, opened: false };
  const timeZone = userTimeZone(userId);
  if (cutOff(period, clockOf(timeZone), keptOf("user", userId), setting.deletedAt)) return { ok: true, recording: true, opened: false };
  const r = rangeOf(period, timeZone, now);
  try {
    const reply = await queryStats({ kind: "user", userId, deletedAt: setting.deletedAt, guildId: null, from: r.from, to: r.to, timeZone });
    return { ok: true, recording: true, opened: isOpened(reply.stats.summary.heardMs, period.kind) };
  } catch (error) {
    return refusal(error);
  }
}

// 서버 안의 나의 후보: 기간에 내가 들은 서버 가운데 기록이 켜져 있고 봇이 있으며 지금 내가 멤버인 곳. 채널은 서버 리캡처럼 내가 볼 수 있는 음성 채널.
// 멤버 판정은 서버 화면을 여는 기준과 같다: 멤버 인텐트가 꺼져 있으면 캐시가 낡아 아무 서버도 비교하지 않고, 사용 불가 서버는 캐시를 건너뛰어 REST로 묻는다.
// 멤버를 가져오지 못하면(서버를 나갔다) 그 서버는 비교하지 않는다
async function absentServers(client: Client, userId: string, from: number, to: number): Promise<RecapServer[]> {
  const out: RecapServer[] = [];
  if (!tracksMembers()) return out;
  for (const id of heardGuilds(userId, from, to, ABSENT_SERVERS)) {
    const guild = client.guilds.cache.get(id);
    const state = guild ? guildState(id) : null;
    if (!guild || !state?.enabled) continue;
    const member = await guild.members.fetch(guild.available === false ? { user: userId, force: true } : userId).catch(() => null);
    if (!member) continue;
    const voice = voiceOf(guild);
    out.push({ guildId: id, deletedAt: state.deletedAt, visibleChannels: seenBy(member, voice), existingChannels: voice.map((c) => c.id) });
  }
  return out;
}

// 워커의 답을 결과로: 서버 안의 나의 서버 id를 이름으로 바꾸고, 이름을 모르면(그사이 봇이 나갔다) 장면을 뺀다
function withExtras(reply: RecapReply, nameOf: (guildId: string) => string | null): { recap: Recap; extras: RecapExtras | null; songKeys: Record<string, string[]> } {
  if (!reply.extras) return { recap: reply.recap, extras: null, songKeys: {} };
  const { server, ...rest } = reply.extras;
  const name = server ? nameOf(server.guildId) : null;
  const facts = server && name ? { name, of: server.of, overlap: server.overlap, onlyMine: server.onlyMine, missed: server.missed } : null;
  return { recap: reply.recap, extras: { ...rest, server: facts }, songKeys: reply.songKeys ?? {} };
}

export { guildRecap, userRecap, guildRecapOpened, userRecapOpened, availableOf };
export type { RecapResult };
