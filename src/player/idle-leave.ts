// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 언제 음성 채널을 떠나나. 타이머 둘을 이 모듈이 가지고 stop() 하나로 치운다.
//   혼자 남음   듣는 사람이 없으면 정해진 시간 뒤에도 없을 때 정리한다(leaveDelayAloneMs). 멈추는 것은 플레이어의 억제 사유(alone)다
//   틀 게 없음  대기열이 비면 정해진 시간 뒤 정리한다(leaveDelayQueueEmptyMs)
// 24/7 자리(store/stay-seats)에 있으면 둘 다 걸지 않는다. 걸 때와 만료될 때 모두 본다(그 사이에 자리가 켜지거나 꺼진다)
// 혼자 남았는지는 플레이어가 알려 주고(onAlone), 여기는 시간만 잰다.
// 곡이 없을 때 사람이 나가거나 돌아와 나갈 시각이 바뀌면 알린다(끝난 패널의 "쉬러 갈게요").

import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "player" });
import config from "../config/index.ts";
import * as playerEvents from "./events.ts";
import type { Player } from "./player.ts";
import { messageOf } from "../rules/error-kind.ts";
import { listenersIn } from "../rules/holds.ts";
import * as staySeats from "../store/stay-seats.ts";
import { L } from "../infra/log/text.ts";
import type { LogText } from "../infra/log/log-text.ts";

/** 24/7 자리에 있나: 서버의 자리가 그 채널이다. 자리에서는 나가는 타이머를 걸지 않고 정지도 채널에 남는다 */
function seatedIn(guildId: string, channelId: string | null | undefined) {
  return Boolean(channelId) && staySeats.seatOf(guildId)?.channelId === channelId;
}

class IdleLeave {
  player: Player;
  aloneTimer: NodeJS.Timeout | null;
  emptyTimer: NodeJS.Timeout | null;
  // 타이머마다 나갈 시각. 걸려 있지 않으면 null
  aloneAt: number | null = null;
  emptyAt: number | null = null;

  // 알림(events)에 플레이어를 넘기므로 플레이어 그대로 받는다
  constructor(player: Player) {
    this.player = player;
    this.aloneTimer = null;
    this.emptyTimer = null;
  }

  // 혼자 남아 기다리는 시간. 타이머를 걸 때마다 읽는다(설정값을 바꾸면 다음 타이머부터 적용된다. 틀 게 없음과 같다)
  get aloneMs() {
    return config.bot.leaveDelayAloneMs;
  }

  // ── 혼자 남음 ──
  // 타이머는 "듣는 사람이 없다"(억제 사유 alone)만 따른다. 사유는 플레이어가 지금 음성 상태에서 계산하고(syncHolds), 바뀌면 여기로 넘긴다.
  // 대기열과는 상관없다(대기열이 끝나도 타이머를 지우지 않는다. 채널 밖에서 곡을 추가하면 사유가 남은 채 소리 없이 남지 않게).

  /** 24/7 자리에 있나(seatedIn) */
  seated() {
    return seatedIn(this.player.guild.id, this.player.voiceChannel?.id);
  }

  /** 자리가 켜졌거나 꺼졌다(옮겨져 자리에 들거나 나온 것도). 지금 상태로 타이머를 걸거나 지우고 알린다 */
  reconsider() {
    if (this.seated()) {
      this.stop();
    } else {
      const player = this.player;
      if (player.pause.holds.has("alone")) this._startAlone();
      if (!player.currentTrack && player.queue.length === 0 && !this.emptyTimer) this.scheduleEmpty(L.player.idleWithoutTrack());
    }
    this.announce();
  }

  /** 듣는 사람이 없어졌다(true), 돌아왔다(false) */
  onAlone(alone: boolean) {
    if (alone) this._startAlone();
    else this._endAlone();
  }

  /** 옮겨진 채널에서도 혼자다. 새 채널 기준으로 다시 잰다 */
  restartAlone() {
    this._clearAlone();
    this._startAlone();
  }

  _startAlone() {
    const player = this.player;
    if (this.aloneTimer || this.seated()) return;
    log.info(L.player.aloneDetected({ guild: player.guild?.name ?? player.guild?.id, channel: player.voiceChannel?.name ?? player.voiceChannel?.id ?? null, seconds: Math.round(this.aloneMs / 1000) }));
    this.aloneAt = Date.now() + Math.max(this.aloneMs, 0);
    this.aloneTimer = setTimeout(
      () => {
        this._aloneExpired().catch((error: unknown) => log.error(L.player.aloneLeaveFailed(), error));
      },
      Math.max(this.aloneMs, 0),
    );
    this.announce();
  }

  // 사람이 돌아왔다. 타이머가 돌고 있었을 때만 알린다(대기열이 끝난 뒤 지운 타이머 등은 알릴 것이 없다)
  _endAlone() {
    const player = this.player;
    if (!this._clearAlone()) return;
    log.info(L.player.aloneCancelled({ guild: player.guild?.name ?? player.guild?.id, channel: player.voiceChannel?.name ?? player.voiceChannel?.id ?? null }));
    this.announce();
  }

  // 타이머를 지운다. 돌고 있었으면 true
  _clearAlone() {
    if (!this.aloneTimer) return false;
    clearTimeout(this.aloneTimer);
    this.aloneTimer = null;
    this.aloneAt = null;
    return true;
  }

  // 혼자 남은 채 기다린 시간이 지났다. 놓친 이벤트가 있을 수 있으니 한 번 더 맞추고, 그래도 아무도 없으면 나간다
  async _aloneExpired() {
    const player = this.player;
    this.aloneTimer = null;
    this.aloneAt = null;
    if (this.seated()) return;
    player.syncHolds();
    // 붙어 있지 않아 맞추지 못했을 수 있다(재연결 중). 그때는 플레이어의 채널을 직접 센다
    const channelId = player.voiceChannel?.id;
    const channel = channelId ? player.guild.channels.cache.get(channelId) : null;
    const listeners = channel?.isVoiceBased() ? listenersIn(channel.members.values()) : 0;
    if (listeners > 0) return; // 사유, 패널은 syncHolds가 풀었다

    // 이미 버려진(교체된) 플레이어면 dispose가 아무것도 하지 않는다. 대기열은 /join으로 이어 들을 수 있게 남긴다(기동 복원, 24/7 자리 지킴이는 이어 틀지 않는다).
    // 패널 모양은 dispose가 곡을 비우기 전에 정한다
    const resumable = Boolean(player.currentTrack) || player.queue.length > 0;
    await player.dispose({ reason: L.player.aloneTimeout(), session: "save-for-join", panel: resumable ? "leave" : "disconnected", end: "alone-timeout" });
  }

  // ── 틀 게 없음 ──

  scheduleEmpty(reason: LogText = L.player.queueDrained()) {
    const player = this.player;
    this.cancelEmpty();
    if (this.seated()) return;
    this.emptyAt = Date.now() + config.bot.leaveDelayQueueEmptyMs;
    this.emptyTimer = setTimeout(() => {
      this.emptyTimer = null;
      this.emptyAt = null;
      if (player.queue.length !== 0 || player.currentTrack || this.seated()) return;
      const channel = player.voiceChannel?.id ?? "?";
      // 끝난 패널의 "쉬러 갈게요"를 음성 밖 문구로
      player.dispose({ reason, session: "remove", panel: "disconnected", end: "queue-drained" }).catch((error: unknown) => log.error(L.player.queueDrainedLeaveFailed({ guild: player.guild?.name ?? player.guild?.id, channel, error: messageOf(error) })));
    }, config.bot.leaveDelayQueueEmptyMs);
  }

  cancelEmpty() {
    if (this.emptyTimer) clearTimeout(this.emptyTimer);
    this.emptyTimer = null;
    this.emptyAt = null;
  }

  /** 곡이 없을 때 나갈 시각. 걸린 타이머 중 먼저 끝나는 쪽, 없으면 null */
  leavesAt() {
    const times = [this.aloneAt, this.emptyAt].filter((t): t is number => t !== null);
    return times.length ? Math.min(...times) : null;
  }

  /** 곡 없이 기다리는 끝난 패널에 보일 나갈 시각. 패널을 타이머보다 먼저 그리므로 틀 게 없음 타이머가 아직 없으면 걸 시각으로 센다 */
  upcomingLeave() {
    if (this.seated()) return null;
    const ms = config.bot.leaveDelayQueueEmptyMs;
    const empty = this.emptyAt ?? (ms > 0 ? Date.now() + ms : null);
    const times = [this.aloneAt, empty].filter((t): t is number => t !== null);
    return times.length ? Math.min(...times) : null;
  }

  // 곡이 없을 때만. 재생 중이면 패널이 나갈 시각을 표시하지 않는다
  announce() {
    if (this.player.currentTrack) return;
    const player = this.player;
    const leavesAt = this.leavesAt();
    playerEvents.leaving(player, leavesAt).catch((error: unknown) => log.warn(L.player.leaveTimeUpdateFailed({ guild: player.guild?.name ?? player.guild?.id, leavesAt: leavesAt === null ? null : new Date(leavesAt).toISOString(), error: messageOf(error) })));
  }

  /** 두 타이머를 모두 지운다(플레이어를 버릴 때). 알리지 않는다 */
  stop() {
    this._clearAlone();
    this.cancelEmpty();
  }
}

export { IdleLeave, seatedIn };
