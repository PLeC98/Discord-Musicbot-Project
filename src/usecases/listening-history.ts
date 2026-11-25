// 청취 기록을 보는 사람에게 보여 줄 만큼 읽는다.
// 볼 수 없는 음성 채널에서 무엇을 들었는지 드러나지 않게, 재생된 채널을 모두 볼 수 있을 때만 보여 준다.
// 지금 있는 채널은 보는 사람의 실제 권한(권한 수준 오버라이드의 대역 멤버가 아니다)으로, 삭제된 채널은 기록 당시 모두에게 공개였는지로 판정한다.
// 채널을 모르는 재생(채널을 알기 전에 끝났다)은 판정할 수 없어 보이지 않는다

import { PermissionFlagsBits, type Guild, type GuildMember } from "discord.js";
import * as listening from "../store/listening.ts";
import type { RecentPlay } from "../store/listening.ts";
import { guildState, mayKeep } from "../store/listening-guilds.ts";

/** 한 번에 보여 줄 재생 수 */
const PAGE = 30;
// 걸러 내고 모자라면 더 읽는다. 볼 수 없는 재생만 이어지는 서버에서 끝없이 읽지 않게 이만큼까지
const SCAN_MAX = 600;

type Viewer = Pick<GuildMember, "permissionsIn">;

function seesChannel(guild: Pick<Guild, "channels">, viewer: Viewer, channel: { id: string; public: boolean }) {
  const now = guild.channels.cache.get(channel.id);
  if (!now) return channel.public;
  return viewer.permissionsIn(now).has(PermissionFlagsBits.ViewChannel);
}

/**
 * 그 서버의 최근 재생 중 보는 사람이 볼 수 있는 것(최근에 시작한 것부터). before: 이 시작 시각보다 앞의 것만(더 보기).
 * more: 뒤에 더 읽을 재생이 남았다. next: 더 볼 때 넘길 before
 */
function recentPlaysFor(guild: Pick<Guild, "id" | "channels">, viewer: Viewer, { before = null, limit = PAGE }: { before?: number | null; limit?: number } = {}) {
  // 서버 기록을 끄면 삭제가 끝나기 전에도 보이지 않는다
  if (!guildState(guild.id).enabled) return { plays: [], more: false, next: null };
  const batch = limit * 2;
  const shown: RecentPlay[] = [];
  let cursor = before;
  let scanned = 0;
  // 기록을 끝까지 다 읽었는지
  let exhausted = false;
  while (!exhausted && shown.length < limit && scanned < SCAN_MAX) {
    const rows = listening.recent(guild.id, { limit: batch, before: cursor });
    scanned += rows.length;
    let read = 0;
    for (const row of rows) {
      read++;
      cursor = row.startedAt;
      if (mayKeep(row.guildId, row.recordedFrom) && row.channels.length > 0 && row.channels.every((c) => seesChannel(guild, viewer, c))) shown.push(row);
      if (shown.length === limit) break;
    }
    exhausted = rows.length < batch && read === rows.length;
  }
  return { plays: shown, more: !exhausted, next: cursor };
}

export { recentPlaysFor };
