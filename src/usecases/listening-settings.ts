// 서버 기록 켜기, 끄기(대시보드 서버 설정, 디스코드 /setting)와 서버 기록의 정리.
// 끄면 그 서버의 재생 기록을 삭제한다. 설정을 먼저 바꾸고(이때부터 쓰기와 조회가 막힌다) 행은 나눠서 삭제한다.
// 봇이 나간 서버는 나간 지 30일이 지나면 같은 방식으로 삭제한다(그 안에 돌아오면 그대로 둔다). 봇이 꺼진 동안 나간 서버는 기동할 때 찾는다

import type { Guild, GuildMember } from "discord.js";
import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "player", sub: "listening" });
import * as listeningGuilds from "../store/listening-guilds.ts";
import { messageOf } from "../rules/error-kind.ts";
import type { Code } from "../rules/problems.ts";
import { isServerManager } from "./permissions.ts";
import { L } from "../infra/log/text.ts";

/** 봇이 나간 서버의 기록을 남겨 두는 기간 */
const LEFT_KEEP_MS = 30 * 24 * 3_600_000;
/** 나간 서버를 확인하는 주기 */
const UPKEEP_MS = 3_600_000;

type ListeningRefusal = Extract<Code, "must-server-manager" | "settings-save-failed">;
/** on: 바꾼 뒤의 상태, already: 이미 그 상태였다 */
type ListeningResult = { ok: true; on: boolean; already: boolean } | { ok: false; code: ListeningRefusal };
/** 서버마다의 플레이어 중 기록기만 */
type Recorders = { get(guildId: string): { recorder: { discard(): void; restart(): void } } | null | undefined };

/** 이 서버의 청취 기록이 켜져 있나 */
const listeningOn = (guildId: string) => listeningGuilds.guildState(guildId).enabled;

/** 멤버가 서버 기록을 바꿀 수 없는 이유. 바꿀 수 있으면 null */
const listeningRefusal = (member: GuildMember): ListeningRefusal | null => (isServerManager(member) ? null : "must-server-manager");

function setListening({ guild, member, players }: { guild: Pick<Guild, "id" | "name">; member: GuildMember; players: Recorders }, on: boolean): ListeningResult {
  const denied = listeningRefusal(member);
  if (denied) return { ok: false, code: denied };
  let changed: boolean;
  try {
    changed = listeningGuilds.setEnabled(guild.id, on);
  } catch (error) {
    log.error(L.player.listeningSaveFailed({ name: guild.name, id: guild.id, error: messageOf(error) }));
    return { ok: false, code: "settings-save-failed" };
  }
  if (!changed) return { ok: true, on, already: true };
  const recorder = players.get(guild.id)?.recorder;
  if (on) recorder?.restart();
  else {
    recorder?.discard();
    void purge();
  }
  log.info(L.player.listeningChanged({ on, guild: guild.name, tag: member.user.tag }));
  return { ok: true, on, already: false };
}

// 삭제할 행이 남아 있는 동안 나눠서 삭제한다. 하나만 돈다(돌고 있으면 그 작업이 이어서 지운다)
let purging: Promise<void> | null = null;
let again = false;
function purge(): Promise<void> {
  if (purging) {
    again = true;
    return purging;
  }
  purging = (async () => {
    let total = 0;
    do {
      again = false;
      try {
        for (let step = listeningGuilds.purgeStep(); !step.done; step = listeningGuilds.purgeStep()) {
          total += step.removed;
          await new Promise((done) => setImmediate(done));
        }
      } catch (error) {
        log.warn(L.player.listeningPurgeFailed({ error: messageOf(error) }));
        return;
      }
    } while (again);
    if (total) log.info(L.player.listeningPurged({ rows: total }));
  })().finally(() => {
    purging = null;
  });
  return purging;
}

/** 모든 서버의 청취 기록을 삭제한다(운영자의 초기화). 켜짐 설정은 그대로이고, 재생 중인 곡은 지금 위치부터 새로 기록한다. 지운 재생 수를 돌려준다 */
function resetAll(players: { values(): Iterable<{ recorder: { discard(): void; restart(): void } }> }): number {
  const plays = listeningGuilds.playCount();
  listeningGuilds.markAllDeleted();
  for (const player of players.values()) {
    player.recorder.discard();
    player.recorder.restart();
  }
  void purge();
  return plays;
}

/** 봇이 서버에서 나갔다(돌아오면 joined). 적지 못해도 다음 정리(upkeep)가 기록과 서버 목록을 대조해 다시 적는다 */
function left(guildId: string, at = Date.now()) {
  try {
    listeningGuilds.setLeftAt(guildId, at);
  } catch (error) {
    log.warn(L.player.listeningPurgeFailed({ error: messageOf(error) }));
  }
}
function joined(guildId: string) {
  try {
    listeningGuilds.setLeftAt(guildId, null);
  } catch (error) {
    log.warn(L.player.listeningPurgeFailed({ error: messageOf(error) }));
  }
}

/**
 * 나간 서버를 정리한다. 기록이 있는데 봇이 없는 서버는 나간 때를 적고(봇이 꺼진 동안 나갔다), 나간 지 30일이 지난 서버는 봇이 정말 없는지 다시 보고 기록을 삭제한다.
 * isMember: 봇이 지금 그 서버에 있나(디스코드 캐시)
 */
function upkeep(isMember: (guildId: string) => boolean, at = Date.now()) {
  try {
    for (const guildId of listeningGuilds.recordedGuilds()) {
      if (isMember(guildId)) joined(guildId);
      else left(guildId, at);
    }
    let removed = 0;
    for (const state of listeningGuilds.leftBefore(at - LEFT_KEEP_MS)) {
      if (isMember(state.guildId)) {
        joined(state.guildId);
        continue;
      }
      listeningGuilds.markDeleted(state.guildId, at);
      listeningGuilds.setLeftAt(state.guildId, null);
      removed++;
    }
    if (removed) log.info(L.player.listeningLeftGuildsRemoved({ count: removed }));
  } catch (error) {
    log.warn(L.player.listeningPurgeFailed({ error: messageOf(error) }));
  }
  void purge();
}

let upkeepTimer: NodeJS.Timeout | null = null;
/** 기동: 한 번 정리하고 한 시간마다 다시 한다 */
function startUpkeep(isMember: (guildId: string) => boolean) {
  upkeep(isMember);
  if (upkeepTimer) return;
  upkeepTimer = setInterval(() => upkeep(isMember), UPKEEP_MS);
  upkeepTimer.unref();
}

export { listeningOn, listeningRefusal, setListening, resetAll, purge, left, joined, upkeep, startUpkeep, LEFT_KEEP_MS };
export type { ListeningResult, ListeningRefusal };
