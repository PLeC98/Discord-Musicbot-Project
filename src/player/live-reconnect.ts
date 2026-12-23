// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 끊긴 라이브를 다시 연다. 열릴 때까지 간격을 늘려 가며 되풀이하고(rules/live-retry), 그만둘 때는 실패의 종류(failure-scope의 liveFailure)를 따른다.
// 플레이어의 곡 끝 처리(ending) 안에서 돈다. 기다리는 동안에는 열린 소리가 없어 멈춰도 Idle이 오지 않으므로, 넘기기, 이전 곡, 정지는 _stopWith가 end로 넘긴다.
// 음성 복구 중에는 열지 않고 기다린다. 복구가 끝나면 플레이어가 깨운다.

import { liveFailure, servedDirectly, type LiveFailure } from "./failure-scope.ts";
import * as playerEvents from "./events.ts";
import type { Player } from "./player.ts";
import type { QueuedTrack } from "./track.ts";
import { reopenDelayMs, reopenLimitMs } from "../rules/live-retry.ts";
import { autoplayGenre } from "../rules/autoplay-mode.ts";
import { errorKind, messageOf } from "../rules/error-kind.ts";
import * as youtubeSource from "../sources/youtube/index.ts";
import { failureReason } from "../rules/failure-reason.ts";
import logger from "../infra/log/logger.ts";
import { L } from "../infra/log/text.ts";
import { renderLogText } from "../infra/log/log-text.ts";
const log = logger.child({ category: "player" });

/** 기다리는 동안 이 간격으로 다음 곡이 생겼는지 본다 */
const CHECK_MS = 1000;
/** 소리가 이만큼 끊겼는데 다음 곡도 없으면 채널에 알린다 */
const TELL_AFTER_MS = 10_000;

/** 이번 끊김. since: 한도를 재기 시작한 때(음성이 복구되면 그때부터 다시), opens: 열어 본 횟수, told: 다시 연결하는 중이라고 알렸다 */
type Outage = { label: string; track: QueuedTrack | null; droppedAt: number; since: number; opens: number; failure: { kind: LiveFailure; error: unknown } | null; told: boolean };

class LiveReconnect {
  /** 다시 여는 중이다(기다리는 동안 포함) */
  active = false;
  /** 시계. 테스트가 바꾼다 */
  now = () => Date.now();
  private readonly player: Player;
  private interrupt: (() => void) | null = null;

  constructor(player: Player) {
    this.player = player;
  }

  /** 기다리고 있으면 바로 깨운다(넘기기, 버리기, 음성 복구) */
  wake() {
    this.interrupt?.();
  }

  /** 기다리는 중이면 그만두고 끝 처리가 reason으로 마저 처리하게 한다. 받았으면 true. 여는 중이거나 열었으면 받지 않는다 */
  end(reason: string): boolean {
    if (!this.active || this.player.lifecycle.phase !== "idle") return false;
    this.player._endInstead ??= reason;
    this.wake();
    return true;
  }

  /**
   * 열릴 때까지 되풀이한다. tries: 첫 시도의 번호(이 곡이 이번에 끊긴 횟수).
   * true면 끝 처리가 더 할 일이 없다(열었다, 일시정지해 뒀다, 버려졌다). false면 끝 처리가 다음 곡으로 넘긴다
   */
  async run(label: string, tries: number): Promise<boolean> {
    this.active = true;
    try {
      return await this.reopen(label, tries);
    } finally {
      this.active = false;
    }
  }

  private async reopen(label: string, first: number): Promise<boolean> {
    const { player } = this;
    const now = this.now();
    const outage: Outage = { label, track: player.currentTrack, droppedAt: now, since: now, opens: 0, failure: null, told: false };
    for (let tries = first; ; tries++) {
      const rested = await this.rest(outage, tries);
      if (rested !== null) return rested;
      // 음성이 끊긴 동안은 세지 않는다. 복구되면 처음부터 다시 센다
      if (player.isVoiceRecovering) {
        outage.failure = null;
        outage.since = this.now();
        tries = 0;
        continue;
      }
      const opened = await this.open(outage);
      if (opened !== null) return opened;
    }
  }

  // 다음 시도까지 쉰다. 이제 열어 볼 차례면 null, 끝낼 것이면 run의 답
  private async rest(outage: Outage, tries: number): Promise<boolean | null> {
    const delay = reopenDelayMs(tries, this.now() - outage.since);
    if (this.expired(outage, delay)) return this.giveUp(outage);
    await this.wait(delay, () => this.expired(outage));
    const left = this.left(outage);
    if (left !== null) return left;
    return this.expired(outage) ? this.giveUp(outage) : null;
  }

  // 한 번 열어 본다. 더 해 볼 것이면 null, 끝낼 것이면 run의 답
  private async open(outage: Outage): Promise<boolean | null> {
    const { label } = outage;
    const tries = ++outage.opens;
    const result = await this.player.play(0, { liveReopen: true });
    if (result.ok) {
      log.info({ tags: ["retry", "recovered"] }, L.player.liveReconnected({ track: label, seconds: Math.round((this.now() - outage.droppedAt) / 1000), tries }));
      return true;
    }
    if (["disposed", "superseded", "bot-shutting-down"].includes(result.code)) return true;
    const left = this.left(outage);
    if (left !== null) return left;
    // 음성에 붙지 못했다. 복구가 이어지면 기다리고, 복구를 포기하면 플레이어가 버려진다
    if (result.code === "voice-failed") return null;
    if (!result.error) {
      log.info(L.player.liveEndedNext({ track: label }));
      return false;
    }
    return this.failed(outage, result.error);
  }

  private failed(outage: Outage, error: unknown): boolean | null {
    const kind = liveFailure(error, { direct: servedDirectly(outage.track) });
    outage.failure = { kind, error };
    if (kind === "ended" || kind === "blocked") return this.giveUp(outage);
    log.debug(L.player.liveReopenRetry({ track: outage.label, tries: outage.opens, reason: reasonOf(error) }));
    if (!outage.told && this.now() - outage.since >= TELL_AFTER_MS && (kind === "offline" || !this.hasNext())) {
      outage.told = true;
      this.tell("live-reconnecting");
    }
    return null;
  }

  // 버려졌거나 곡이 바뀌었으면 true, 넘기기 등이 들어왔으면 false, 그대로면 null
  private left({ track }: Outage): boolean | null {
    const { player } = this;
    if (player.lifecycle.disposed || player.currentTrack !== track) return true;
    return player._endInstead ? false : null;
  }

  // 멈춘 동안에는 다음 곡이 없는 것처럼 오래 기다린다. 넘겨도 소리가 나지 않고, 다시 재생하는 사람은 듣던 방송을 찾는다
  private hasNext() {
    const { player } = this;
    return !player.paused && (player.queue.length > 0 || Boolean(autoplayGenre(player.autoplay)));
  }

  // extraMs 뒤면 한도를 넘나. 아직 열어 보지 않았으면 아니다.
  // 다음 곡도 같은 이유로 안 열리는 실패(offline)는 다음 곡이 있어도 기다린다. 음성 복구 중에는 넘겨도 소리를 낼 수 없다
  private expired({ failure, since }: Outage, extraMs = 0): boolean {
    const { player } = this;
    if (!failure || player.isVoiceRecovering) return false;
    return this.now() - since + extraMs > reopenLimitMs({ hasNext: failure.kind !== "offline" && this.hasNext(), seated: player.idle.seated() });
  }

  private giveUp({ label, failure }: Outage): boolean {
    if (!failure) return false;
    const { kind, error } = failure;
    if (kind === "blocked" || kind === "offline") {
      this.player.park(0, { kind: "environment", error });
      return true;
    }
    log.warn({ kind: errorKind(error) }, L.player.liveReopenFailed({ track: label, reason: reasonOf(error) }));
    if (kind === "unknown") this.tell("live-lost");
    return false;
  }

  // ms 동안, 또는 wake가 호출되거나 done이 참이 될 때까지 기다린다
  private async wait(ms: number, done: () => boolean) {
    const until = this.now() + ms;
    let woken = false;
    const interrupted = new Promise<void>((resolve) => {
      this.interrupt = () => {
        woken = true;
        resolve();
      };
    });
    try {
      for (let left = ms; left > 0 && !woken && !done(); left = until - this.now()) await Promise.race([this.player.io.sleep(Math.min(CHECK_MS, left)), interrupted]);
    } finally {
      this.interrupt = null;
    }
  }

  private tell(code: "live-reconnecting" | "live-lost") {
    const { player } = this;
    if (player.quietFailures) return;
    playerEvents.notice(player, code, {}).catch((error: unknown) => log.warn(L.player.noticeSendFailed({ notice: code, guild: `${player.guild.name} (${player.guild.id})`, channel: player.textChannel?.id ?? "?", error: messageOf(error) })));
  }
}

const reasonOf = (error: unknown) => renderLogText(failureReason(error, youtubeSource.cookiesConfigured()));

export { LiveReconnect };
