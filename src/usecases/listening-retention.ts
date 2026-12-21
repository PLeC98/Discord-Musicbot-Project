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
import { dropBefore, oldestBefore, type RecapScope } from "../store/listening-recaps.ts";
import { clockOf } from "../rules/local-clock.ts";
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
  if (changed) log.info(L.player.retentionChanged({ guild: guild.name, months, by: member.id }));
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

// 서버 하나(또는 사람 한 명)의 기록에서 보관 기간이 지난 원본을 지운다. 보관 기간은 이번 달 1일에서 거슬러 센다(13개월이면 해가 바뀐 뒤에도 지난해가 통째로 남는다).
// 지운 기간의 리캡은 남기지 않는다. 지운 재생 수를 반환한다
async function expireOne(scope: RecapScope, owner: string, months: number, timeZone: string, now: number): Promise<number> {
  const clock = clockOf(timeZone);
  const local = clock.local(now);
  const cutoff = clock.startOf(local.y, local.m - months, 1);
  if (oldestBefore(scope, owner, cutoff) === null) return 0;
  // 그 앞에 기록이 있었으니 경계부터는 온전하다. 지우기 전에 적는다(지우는 도중에 리캡을 열어도 비교가 빠지지 않게)
  if (scope === "guild") listeningGuilds.raiseKeptSince(owner, cutoff);
  // 앞선 서버와 사람을 정리하는 사이 해당 사용자가 기록 설정을 지웠으면(계정 삭제 등) 경계를 적지 않는다(적으면 설정 행이 다시 생긴다)
  else if (!userSettings.listeningOf(owner)) return 0;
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

/** 보관 기간을 정한 서버와 사람의 지난 원본을 지운다. 실행 중에 다시 호출하면 그 작업을 반환한다. 지운 재생 수 */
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

export { setGuildRetention, setMyRetention, guildRetention, expireOld, DROP_LIMIT };
export type { RetentionResult };
