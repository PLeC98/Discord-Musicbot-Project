// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 통계의 시간대. 서버 통계는 서버 관리자가(대시보드 서버 설정), 내 통계는 본인이(대시보드 설정 페이지) 정하고, 정하지 않으면 봇이 도는 시스템의 시간대다.
// 디스코드는 봇에게 사용자의 시간대를 주지 않아 디스코드에서는 정하지 않는다

import type { Guild, GuildMember } from "discord.js";
import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "player", sub: "listening" });
import * as listeningGuilds from "../store/listening-guilds.ts";
import * as userSettings from "../store/user-settings.ts";
import { timeZoneOf } from "../rules/time-zone.ts";
import { messageOf } from "../rules/error-kind.ts";
import type { Code } from "../rules/problems.ts";
import { isServerManager } from "./permissions.ts";
import { L } from "../infra/log/text.ts";

/** timeZone: 저장한 시간대(정하지 않았으면 null), already: 이미 그 값이었다 */
type TimeZoneResult = { ok: true; timeZone: string | null; already: boolean } | { ok: false; code: Extract<Code, "must-server-manager" | "settings-save-failed" | "bad-request"> };

/** 봇이 도는 시스템의 시간대. 통계의 시간대를 정하지 않은 서버와 사람이 쓴다. 런타임이 알려 주지 않으면 UTC */
const hostTimeZone = () => timeZoneOf(Intl.DateTimeFormat().resolvedOptions().timeZone) ?? "UTC";

const guildTimeZone = (guildId: string) => timeZoneOf(listeningGuilds.guildState(guildId).timeZone) ?? hostTimeZone();

const userTimeZone = (userId: string) => timeZoneOf(userSettings.timeZoneSetOf(userId)) ?? hostTimeZone();

// 받은 값. null은 정하지 않은 것으로 되돌리기, 모르는 이름이면 undefined
const wanted = (value: string | null) => (value === null ? null : (timeZoneOf(value) ?? undefined));

/** 서버 통계의 시간대를 정한다(서버 관리자만). value: IANA 이름, null이면 시스템의 시간대로 되돌린다 */
function setGuildTimeZone({ guild, member }: { guild: Pick<Guild, "id" | "name">; member: GuildMember }, value: string | null): TimeZoneResult {
  if (!isServerManager(member)) return { ok: false, code: "must-server-manager" };
  const timeZone = wanted(value);
  if (timeZone === undefined) return { ok: false, code: "bad-request" };
  let changed: boolean;
  try {
    changed = listeningGuilds.setTimeZone(guild.id, timeZone);
  } catch (error) {
    log.error(L.player.listeningSaveFailed({ name: guild.name, id: guild.id, error: messageOf(error) }));
    return { ok: false, code: "settings-save-failed" };
  }
  if (changed) log.info(L.player.statsTimeZoneChanged({ guild: guild.name, timeZone, tag: member.user.tag }));
  return { ok: true, timeZone, already: !changed };
}

/** 내 통계의 시간대를 정한다. value: IANA 이름, null이면 시스템의 시간대로 되돌린다 */
function setMyTimeZone(userId: string, value: string | null): TimeZoneResult {
  const timeZone = wanted(value);
  if (timeZone === undefined) return { ok: false, code: "bad-request" };
  let changed: boolean;
  try {
    changed = userSettings.setTimeZone(userId, timeZone).length > 0;
  } catch (error) {
    log.error(L.player.personalListeningSaveFailed({ userId, error: messageOf(error) }));
    return { ok: false, code: "settings-save-failed" };
  }
  return { ok: true, timeZone, already: !changed };
}

export { hostTimeZone, guildTimeZone, userTimeZone, setGuildTimeZone, setMyTimeZone };
export type { TimeZoneResult };
