// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 볼륨 정규화 켜기, 끄기의 판정과 처리(디스코드 /normalize, 대시보드 서버 설정).
// 볼륨처럼 듣는 소리를 바꾸는 DJ 조작이지만 봇이 음성 채널에 없어도 바꿀 수 있다. 재생이 프레임마다 설정을 읽어 바꾸면 지금 곡부터 따라간다.

import type { Guild, GuildMember } from "discord.js";
import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "control", sub: "normalize" });
import * as guildSettings from "../store/guild-settings.ts";
import { messageOf } from "../rules/error-kind.ts";
import type { Code } from "../rules/problems.ts";
import { checkControl, type PermissionDenied } from "./permissions.ts";
import { L } from "../infra/log/text.ts";

type NormalizeRefusal = PermissionDenied | Extract<Code, "settings-save-failed">;
/** on: 바꾼 뒤의 상태, already: 이미 그 상태였다 */
type NormalizeResult = { ok: true; on: boolean; already: boolean } | { ok: false; code: NormalizeRefusal };

const normalizeOn = (guildId: string) => guildSettings.resolveNormalize(guildId);

/** 멤버가 지금 볼륨 정규화를 바꿀 수 없는 이유. 바꿀 수 있으면 null(대시보드가 바꾸기 전에 표시한다) */
const normalizeRefusal = (member: GuildMember): Promise<PermissionDenied | null> => checkControl(member);

async function setNormalize({ guild, member }: { guild: Guild; member: GuildMember }, on: boolean): Promise<NormalizeResult> {
  const denied = await normalizeRefusal(member);
  if (denied) return { ok: false, code: denied };
  // 이미 그 상태인지는 캐시가 아니라 저장소가 행을 보고 정한다(읽기 실패로 캐시에 남은 꺼짐이 끄기 요청을 막지 않게)
  let changed: string[];
  try {
    changed = await guildSettings.setNormalize(guild.id, on);
  } catch (error) {
    log.error(L.control.normalizeSaveFailed({ name: guild.name, id: guild.id, error: messageOf(error) }));
    return { ok: false, code: "settings-save-failed" };
  }
  if (!changed.includes("normalize")) return { ok: true, on, already: true };
  log.info(L.control.normalizeChanged({ on, guild: guild.name, tag: member.user.tag }));
  return { ok: true, on, already: false };
}

export { normalizeOn, normalizeRefusal, setNormalize };
export type { NormalizeResult, NormalizeRefusal };
