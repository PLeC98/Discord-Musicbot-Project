// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 서버 리캡과 내 리캡을 조회한다. 기간의 경계는 서버 리캡은 서버의 시간대, 내 리캡은 본인의 시간대로 정한다.
// 서버 리캡은 보는 사람이 볼 수 있는 채널의 재생만(채널에 올리는 리캡은 그 채널을 보는 사람이 모두 볼 수 있는 음성 채널의 재생만) 집계한다

import { PermissionFlagsBits, type Guild, type GuildBasedChannel, type GuildMember } from "discord.js";
import { guildState, keptSince } from "../store/listening-guilds.ts";
import { heardIn, oldestBefore, savedRecap, savedYears } from "../store/listening-recaps.ts";
import { savedMonths, savedTotals } from "./listening-retention.ts";
import * as userSettings from "../store/user-settings.ts";
import { queryRecap } from "../store/listening-query.ts";
import { recapOf, type Recap } from "../rules/listening-recap.ts";
import { audienceVoiceChannels } from "./permissions.ts";
import { clockOf, recapAt, recapBefore, recapDefault, recapKey, recapKeysOfMonths, recapRange, type RecapPeriod } from "../rules/local-clock.ts";
import { codeOf } from "../rules/error-kind.ts";
import type { Code } from "../rules/problems.ts";
import { guildTimeZone, userTimeZone } from "./listening-time-zone.ts";
import { personalState } from "./listening-settings.ts";
import { messageWithCode } from "../infra/error-text.ts";
import logger from "../infra/log/logger.ts";
import { L } from "../infra/log/text.ts";
const log = logger.child({ category: "player", sub: "listening" });

/**
 * 조회 결과. from, to: 기간의 [시작, 끝), ongoing: 기간이 아직 끝나지 않았다(지금까지의 리캡), recording: 기록이 켜져 있다.
 * available: 기록이 있는 기간의 키(월, 분기, 연. 기간 메뉴와 고르기 칸)
 */
type RecapResult = { ok: true; period: RecapPeriod; timeZone: string; from: number; to: number; ongoing: boolean; recording: boolean; recap: Recap; available: string[] } | { ok: false; code: Extract<Code, "stats-busy" | "stats-failed" | "recap-audience-failed"> };

type Viewer = Pick<GuildMember, "permissionsIn">;

/** 기록이 있는 달을 세는 가장 긴 기간(달). 보관 기간이 무기한이어도 메뉴가 끝없이 길어지지 않게 */
const AVAILABLE_MONTHS = 120;

/**
 * 기록이 있는 기간의 키: 가장 이른 기록(마지막 삭제 뒤)의 달부터 이번 달까지 달마다 들은 재생이 있는지 보고, 분기와 해는 그 달로 정한다.
 * 원본을 지운 해는 저장된 연간 리캡이 있으면 넣는다
 */
function availableOf(scope: "guild" | "user", owner: string, { timeZone, now, since }: { timeZone: string; now: number; since: number | null }): Set<string> {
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
  for (const y of savedYears(scope, owner)) out.add(recapKey({ kind: "year", y }));
  return out;
}

// 기간을 정하지 않았으면 처음 열 월(가장 최근에 끝난 월, 기록이 없으면 기록이 있는 가장 최근 월). 지난 같은 기간(지난달, 지난 분기, 작년)의 범위도 구한다.
// 끝나지 않은 기간은 지난 기간도 같은 길이(이맘때)까지만 비교한다. 다 끝난 기간과 비교하면 늘 줄어 보인다
// 작년 원본이 지워졌을 때 쓰는 것: 끝난 해는 저장본의 합계, 진행 중인 해는 저장본의 달별 합계, 그리고 보관 기간 정리가 그 앞을 지운 경계
function lastYearOf(scope: "guild" | "user", owner: string, r: { period: RecapPeriod; ongoing: boolean }) {
  const last = r.period.kind === "year" ? r.period.y - 1 : null;
  return {
    previousSaved: last !== null && !r.ongoing ? savedTotals(scope, owner, last) : null,
    previousMonths: last !== null && r.ongoing ? savedMonths(scope, owner, last) : null,
    keptSince: scope === "guild" ? keptSince(owner) : userSettings.keptSinceOf(owner),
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

const empty = (r: ReturnType<typeof rangeOf>, personal: boolean): Recap => recapOf({ plays: [], hours: [], items: new Map(), from: r.from, to: r.to, clock: clockOf("UTC"), personal, period: r.period, heardBefore: null, artistsBefore: null, previous: null });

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

/** 서버 리캡. postTo: 이 채널에 올리는 리캡(보는 사람의 권한이 아니라 그 채널을 보는 사람이 모두 볼 수 있는 음성 채널로 거른다) */
async function guildRecap(guild: Guild, viewer: Viewer, period: RecapPeriod | null, { postTo = null, now = Date.now() }: { postTo?: GuildBasedChannel | null; now?: number } = {}): Promise<RecapResult> {
  const timeZone = guildTimeZone(guild.id);
  const state = guildState(guild.id);
  const available = state.enabled ? availableOf("guild", guild.id, { timeZone, now, since: state.deletedAt }) : new Set<string>();
  const r = rangeOf(period, timeZone, now, available);
  const base = { period: r.period, timeZone, from: r.from, to: r.to, ongoing: r.ongoing, available: [...available] };
  if (!state.enabled) return { ok: true, ...base, recording: false, recap: empty(r, false) };
  // 원본을 지우기 전에 저장해 둔 연간 리캡이 있으면 그것(기록 당시 공개 채널만으로 계산한 것이다)
  const saved = r.period.kind === "year" ? savedRecap("guild", guild.id, r.period.y) : null;
  if (saved) return { ok: true, ...base, recording: true, recap: saved };
  const existing = [...guild.channels.cache.values()].filter((channel) => channel.isVoiceBased());
  try {
    const visible = postTo ? await audienceOf(guild, postTo) : existing.filter((channel) => viewer.permissionsIn(channel).has(PermissionFlagsBits.ViewChannel)).map((c) => c.id);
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
      ...lastYearOf("guild", guild.id, r),
    });
    return { ok: true, ...base, recording: true, recap: reply.recap };
  } catch (error) {
    return refusal(error);
  }
}

/** 내 리캡(모든 서버에서 들은 것). 기록이 꺼져 있으면 빈 리캡이고 recording이 false다 */
async function userRecap(userId: string, period: RecapPeriod | null, now = Date.now()): Promise<RecapResult> {
  const timeZone = userTimeZone(userId);
  const setting = personalState(userId).kind === "off" ? null : userSettings.listeningOf(userId);
  const available = setting ? availableOf("user", userId, { timeZone, now, since: setting.deletedAt }) : new Set<string>();
  const r = rangeOf(period, timeZone, now, available);
  const base = { period: r.period, timeZone, from: r.from, to: r.to, ongoing: r.ongoing, available: [...available] };
  if (!setting) return { ok: true, ...base, recording: false, recap: empty(r, true) };
  const saved = r.period.kind === "year" ? savedRecap("user", userId, r.period.y) : null;
  if (saved) return { ok: true, ...base, recording: true, recap: saved };
  try {
    const reply = await queryRecap({ kind: "user", userId, deletedAt: setting.deletedAt, guildId: null, timeZone, from: r.from, to: r.to, period: r.period, channels: "viewer", previous: r.previous, ...lastYearOf("user", userId, r) });
    return { ok: true, ...base, recording: true, recap: reply.recap };
  } catch (error) {
    return refusal(error);
  }
}

export { guildRecap, userRecap, availableOf };
export type { RecapResult };
