// 기록 보관 기간. 서버 기록은 서버 관리자가(대시보드 서버 설정, /setting), 내 기록은 본인이(대시보드 설정 창, /privacy) 정하고, 정하지 않으면 무기한이다.
// 줄이면 다음 정리 때 보관 기간이 지난 기록이 지워진다

import type { Guild, GuildMember } from "discord.js";
import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "player", sub: "listening" });
import * as listeningGuilds from "../store/listening-guilds.ts";
import * as userSettings from "../store/user-settings.ts";
import { isRetention, type Retention } from "../rules/listening.ts";
import { messageOf } from "../rules/error-kind.ts";
import type { Code } from "../rules/problems.ts";
import { isServerManager } from "./permissions.ts";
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

export { setGuildRetention, setMyRetention, guildRetention };
export type { RetentionResult };
