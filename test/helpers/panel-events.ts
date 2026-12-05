// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 플레이어 알림(src/player/events)을 화면 가짜처럼 적는다. player를 주면 그 플레이어의 알림만 적는다. 끝나면 stop()으로 뗀다.
//
//   refresh → "update", ended → "end:<reason>", started → "create:<곡 제목>", released → "webhook:<채널 id>"

import * as playerEvents from "../../src/player/events.ts";
import type { Player } from "../../src/player/player.ts";

/** 적은 것과, 알림을 떼는 stop() */
type Recorded = string[] & { stop(): void };

function recordPanel({ player = null }: { player?: Player | null } = {}): Recorded {
  const seen: string[] = [];
  const mine = (p: Player) => !player || p === player;
  const offs: Array<() => void> = [];
  offs.push(playerEvents.on("refresh", async (p) => mine(p) && seen.push("update")));
  offs.push(playerEvents.on("ended", async (p, reason) => mine(p) && seen.push(`end:${reason}`)));
  offs.push(playerEvents.on("started", async (p) => mine(p) && seen.push(`create:${p.currentTrack?.title}`)));
  offs.push(playerEvents.on("released", (p, textChannelId) => mine(p) && seen.push(`webhook:${textChannelId}`)));
  // 열거되지 않게 붙인다. 기록을 배열로 비교할 때 섞이지 않게
  Object.defineProperty(seen, "stop", { value: () => offs.forEach((off) => off()) });
  return seen as Recorded;
}

export { recordPanel };
