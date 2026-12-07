// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 기록 보관 기간. 서버 기록은 서버 관리자가(대시보드 서버 설정, /setting), 내 기록은 본인이(대시보드 설정 페이지, /privacy) 정하고, 정하지 않으면 무기한이다.
// 줄이면 다음 정리 때 보관 기간이 지난 기록이 지워진다

import type { Guild, GuildMember } from "discord.js";
import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "player", sub: "listening" });
import * as listeningGuilds from "../store/listening-guilds.ts";
import * as snapshots from "../store/snapshots.ts";
import * as userSettings from "../store/user-settings.ts";
import { isRetention, type Retention } from "../rules/listening.ts";
import { messageOf } from "../rules/error-kind.ts";
import type { Code } from "../rules/problems.ts";
import { isServerManager } from "./permissions.ts";
import { guildTimeZone, userTimeZone } from "./listening-time-zone.ts";
import { dropBefore, oldestBefore, saveRecap, savedRecap, savedYears, type RecapScope } from "../store/listening-recaps.ts";
import { queryRecap } from "../store/listening-query.ts";
import { clockOf, recapRange, type RecapPeriod } from "../rules/local-clock.ts";
import { cardOf, type Recap, type Totals } from "../rules/listening-recap.ts";
import { L } from "../infra/log/text.ts";

/** months: 저장한 보관 기간(개월, 무기한이면 null), already: 이미 그 값이었다 */
type RetentionResult = { ok: true; months: Retention | null; already: boolean } | { ok: false; code: Extract<Code, "must-server-manager" | "settings-save-failed" | "bad-request"> };

// 받은 값. null은 무기한, 고를 수 없는 값이면 undefined
const wanted = (value: unknown): Retention | null | undefined => (value === null ? null : isRetention(value) ? value : undefined);

/** 서버 기록의 보관 기간을 정한다(서버 관리자만) */
function setGuildRetention({ guild, member }: { guild: Pick<Guild, "id" | "name">; member: GuildMember }, value: unknown): RetentionResult {
  if (!isServerManager(member)) return { ok: false, code: "must-server-manager" };
  const months = wanted(value);
  if (months === undefined) return { ok: false, code: "bad-request" };
  let changed: boolean;
  try {
    changed = listeningGuilds.setRetention(guild.id, months);
  } catch (error) {
    log.error(L.player.listeningSaveFailed({ name: guild.name, id: guild.id, error: messageOf(error) }));
    return { ok: false, code: "settings-save-failed" };
  }
  if (changed) log.info(L.player.retentionChanged({ guild: guild.name, months, tag: member.user.tag }));
  return { ok: true, months, already: !changed };
}

/** 내 기록의 보관 기간을 정한다 */
function setMyRetention(userId: string, value: unknown): RetentionResult {
  const months = wanted(value);
  if (months === undefined) return { ok: false, code: "bad-request" };
  let changed: boolean;
  try {
    changed = userSettings.update(userId, { listeningRetention: months }).length > 0;
  } catch (error) {
    log.error(L.player.personalListeningSaveFailed({ userId, error: messageOf(error) }));
    return { ok: false, code: "settings-save-failed" };
  }
  return { ok: true, months, already: !changed };
}

/** 서버 기록의 보관 기간(개월, 무기한이면 null) */
const guildRetention = (guildId: string): Retention | null => {
  const months = listeningGuilds.guildState(guildId).retentionMonths;
  return isRetention(months) ? months : null;
};

/** 한 번에 지우는 재생 수(봇 스레드를 오래 막지 않게 나눠 지운다) */
const DROP_LIMIT = 500;

/** 저장된 연간 리캡의 달별 합계(진행 중인 올해의 작년 비교). 달별 합계가 없는 저장본이면 null */
function savedMonths(scope: RecapScope, owner: string, year: number): Totals[] | null {
  const saved = savedRecap(scope, owner, year);
  return (saved ? cardOf(saved, "total")?.months : undefined) ?? null;
}

/** 저장된 연간 리캡의 합계(작년 비교). 없으면 null */
function savedTotals(scope: RecapScope, owner: string, year: number): Totals | null {
  const saved = savedRecap(scope, owner, year);
  const total = saved ? cardOf(saved, "total") : undefined;
  return total ? { heardMs: total.heardMs, plays: total.plays, days: total.days } : null;
}

// 저장할 그 해의 연간 리캡. 서버는 기록 당시 공개 채널의 재생만(보는 사람과 상관없이 같아야 한다), 사람은 모든 서버. 청취 기록 설정이 없는 사람은 null
async function yearRecap(scope: RecapScope, owner: string, y: number, timeZone: string): Promise<Recap | null> {
  const clock = clockOf(timeZone);
  const period: RecapPeriod = { kind: "year", y };
  const [from, to] = recapRange(period, clock);
  const range = { timeZone, from, to, period, previous: recapRange({ kind: "year", y: y - 1 }, clock), previousSaved: savedTotals(scope, owner, y - 1), keptSince: scope === "guild" ? listeningGuilds.keptSince(owner) : userSettings.keptSinceOf(owner), withMonths: true };
  if (scope === "guild") {
    const state = listeningGuilds.guildState(owner);
    return (await queryRecap({ kind: "guild", guildId: owner, deletedAt: state.deletedAt, visibleChannels: [], existingChannels: [], channels: "public", ...range })).recap;
  }
  const setting = userSettings.listeningOf(owner);
  if (!setting) return null;
  return (await queryRecap({ kind: "user", userId: owner, deletedAt: setting.deletedAt, guildId: null, channels: "viewer", ...range })).recap;
}

// 서버(사람) 하나의 보관 기간이 지난 원본을 지운다. 보관 기간은 이번 달 1일에서 거슬러 센다(13개월이면 해가 바뀐 뒤에도 지난해가 통째로 남는다).
// 원본을 처음 지우게 되는 해마다 연간 리캡을 먼저 계산해 저장하고, 계산이나 저장이 실패하면 예외로 끝나 이번에는 지우지 않는다. 지운 재생 수
async function expireOne(scope: RecapScope, owner: string, months: number, timeZone: string, now: number): Promise<number> {
  const clock = clockOf(timeZone);
  const local = clock.local(now);
  const cutoff = clock.startOf(local.y, local.m - months, 1);
  const oldest = oldestBefore(scope, owner, cutoff);
  if (oldest === null) return 0;
  const saved = new Set(savedYears(scope, owner));
  for (let y = clock.local(oldest).y; y <= clock.local(cutoff - 1).y; y++) {
    if (saved.has(y)) continue;
    const recap = await yearRecap(scope, owner, y, timeZone);
    // 계산하는 사이 해당 사용자가 기록 설정을 지웠으면(계정 삭제 등) 저장하지 않는다
    if (scope === "user" && !userSettings.listeningOf(owner)) return 0;
    if (recap) saveRecap(scope, owner, y, recap);
  }
  // 그 앞에 기록이 있었으니 경계부터는 온전하다. 지우기 전에 적는다(지우는 도중에 리캡을 열어도 비교가 빠지지 않게)
  if (scope === "guild") listeningGuilds.raiseKeptSince(owner, cutoff);
  else userSettings.raiseKeptSince(owner, cutoff);
  let removed = 0;
  for (;;) {
    const n = dropBefore(scope, owner, cutoff, DROP_LIMIT);
    removed += n;
    if (n < DROP_LIMIT) return removed;
    await new Promise((done) => setImmediate(done));
  }
}

let expiring: Promise<number> | null = null;

/** 보관 기간을 정한 서버와 사람의 지난 원본을 지운다. 실행 중에 다시 호출하면 그 작업을 돌려준다. 지운 재생 수 */
function expireOld(now = Date.now()): Promise<number> {
  if (expiring) return expiring;
  expiring = (async () => {
    let removed = 0;
    const owners: Array<[RecapScope, string, number, string]> = [...listeningGuilds.retentionGuilds().map((s): [RecapScope, string, number, string] => ["guild", s.guildId, s.retentionMonths ?? 0, guildTimeZone(s.guildId)]), ...[...userSettings.retentionUsers()].map(([userId, months]): [RecapScope, string, number, string] => ["user", userId, months, userTimeZone(userId)])];
    for (const [scope, owner, months, timeZone] of owners) {
      try {
        removed += await expireOne(scope, owner, months, timeZone, now);
      } catch (error) {
        log.warn(L.player.retentionFailed({ scope, owner, error: messageOf(error) }));
      }
    }
    if (removed) {
      log.info(L.player.retentionExpired({ rows: removed }));
      snapshots.eraseSoon();
    }
    return removed;
  })().finally(() => (expiring = null));
  return expiring;
}

export { setGuildRetention, setMyRetention, guildRetention, expireOld, savedTotals, savedMonths, DROP_LIMIT };
export type { RetentionResult };
