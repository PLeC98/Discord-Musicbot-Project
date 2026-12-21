// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "track" });
import config from "../config/index.ts";
import * as youtubeSource from "../sources/youtube/index.ts";
import * as autoplayRoute from "../autoplay/route.ts";
import * as trackState from "./track-state.ts";
import type { Tracks } from "./track-state.ts";
import type { QueuedTrack } from "./track.ts";
import { tooLongToCache } from "../media/cache-download.ts";
import { logTitle } from "../infra/log/title.ts";
import { messageOf } from "../rules/error-kind.ts";
import { failureScope, servedDirectly } from "./failure-scope.ts";
import { L } from "../infra/log/text.ts";
import type { Autoplay } from "../rules/autoplay-mode.ts";

/** 예열이 읽는 플레이어 필드. 뺀 슬롯을 메울 때 자동재생을 호출한다 */
type WarmerHost = Pick<Tracks, "queue" | "currentTrack" | "loop" | "trackSink"> & { guild?: { id: string; name?: string } | null; autoplay?: Autoplay; ensureAutoplayNext?(): Promise<unknown> };
/** 협력자. 간격 셋은 생략하면 설정값 */
type WarmerDeps = {
  intervalMs?: number;
  ahead?: number;
  gapMs?: number;
  warm(track: QueuedTrack): Promise<unknown>;
  isCached(track: QueuedTrack): boolean;
  isBusy(track: QueuedTrack): boolean;
  keyOf(track: QueuedTrack | null | undefined): string | null;
  setProtection(guildId: string, keys: string[]): void;
  /** 직접 링크 곡의 파일 태그, 앨범 아트를 찾게 넘긴다(앞의 것이 먼저) */
  wantArt?(tracks: Array<QueuedTrack | null>): void;
  /** 미리 받는 범위의 곡(앞의 것이 먼저). 볼륨 정규화용으로 캐시 파일의 볼륨을 측정하게 넘긴다 */
  wantLoudness?(tracks: QueuedTrack[]): void;
};
/** 파일 태그, 앨범 아트를 찾게 넘기는 대기열 곡 수(대기열 상한이 없을 때. 대시보드가 받는 창의 최대) */
const ART_WINDOW = 1000;

/**
 * 대기열 앞부분을 캐시에 올려둔 상태로 유지한다.
 *
 * 조작 지점마다 알리는 대신 주기적으로 대기열을 직접 본다. 큐를 변형하는 지점이 수십 곳이라
 * 알림 방식은 하나만 빠뜨려도 그 경로가 조용히 예열되지 않는다. 직접 보면 최악이 몇 초 지연이고,
 * 큐 조작이 늘어도 여기를 고칠 필요가 없다.
 *
 * 앞 N곡의 서명이 연속 두 틱 같을 때만 움직인다. 셔플하는 동안에는 매 틱 목표가 바뀌어서
 * 곧 쓸모없어질 곡을 계속 다운로드하게 된다. 조작이 멎기를 기다렸다가 한 번만 움직인다.
 *
 * 예열 루프는 하나뿐이고 매 반복마다 목표를 다시 계산한다. 그래서 세대를 셀 필요가 없고,
 * 루프가 하나라는 사실만으로 동시 다운로드가 1로 묶인다.
 */
class QueueWarmer {
  player: WarmerHost;
  intervalMs: number;
  ahead: number;
  gapMs: number;
  warm: WarmerDeps["warm"];
  isCached: WarmerDeps["isCached"];
  isBusy: WarmerDeps["isBusy"];
  keyOf: WarmerDeps["keyOf"];
  setProtection: WarmerDeps["setProtection"];
  wantArt: WarmerDeps["wantArt"];
  wantLoudness: WarmerDeps["wantLoudness"];
  _timer: NodeJS.Timeout | null;
  _sleepTimer: NodeJS.Timeout | null;
  _wake: (() => void) | null;
  _lastSeen: string | null;
  _applied: string | null;
  _running: boolean;
  _stopped: boolean;
  _failed: Set<QueuedTrack>;
  _gaveUp: WeakSet<QueuedTrack>;

  constructor(player: WarmerHost, deps: WarmerDeps) {
    this.player = player;

    this.intervalMs = deps.intervalMs ?? config.preload.tickMs;
    this.ahead = deps.ahead ?? config.preload.ahead;
    this.gapMs = deps.gapMs ?? config.preload.gapMs;

    // 한 곡을 캐시에 올린다. 실패하면 예외를 던진다.
    this.warm = deps.warm;
    // 캐시 파일이 이미 있는가 / 지금 다운로드 중인가. 이 둘만이 "다운로드할 필요가 없다"의 근거다.
    this.isCached = deps.isCached;
    this.isBusy = deps.isBusy;
    // 곡 → 캐시 키(없을 수 있다: 아직 유튜브 동등물을 못 찾은 스포티파이 곡)
    this.keyOf = deps.keyOf;
    // 길드의 보호 키 집합을 통째로 교체한다
    this.setProtection = deps.setProtection;
    this.wantArt = deps.wantArt;
    this.wantLoudness = deps.wantLoudness;

    this._timer = null;
    this._sleepTimer = null;
    this._wake = null; // 쉬는 약속을 푸는 함수. 멈출 때 호출해 루프가 끝나게 한다
    this._lastSeen = null; // 직전 틱의 서명. 안정 여부 판정용
    this._applied = null; // 실제로 반영한 서명
    this._running = false;
    this._stopped = false;
    this._failed = new Set(); // 이번 서명에서 실패한 곡. 같은 곡을 무한히 재시도하지 않는다
    // 곡 탓으로 실패한 곡(같은 곡을 못 찾음, 영상 없음, 연령 제한 등). 서명이 바뀌어도 다시 시도하지 않는다.
    // 대기열 항목 객체에 붙으므로 같은 곡을 다시 넣으면 새 항목이라 다시 시도한다
    this._gaveUp = new WeakSet();
  }

  start() {
    if (this._timer) return;
    this._stopped = false;
    this._timer = setInterval(() => this.tick(), this.intervalMs);
    if (typeof this._timer.unref === "function") this._timer.unref();
  }

  stop() {
    this._stopped = true;
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
    if (this._sleepTimer) {
      clearTimeout(this._sleepTimer);
      this._sleepTimer = null;
    }
    // 쉬던 약속을 풀어야 루프가 멈춤을 보고 끝난다. 타이머만 지우면 루프가 돌던 채로 남아 다시 시작해도 돌지 않는다
    this._wake?.();
    this._lastSeen = null;
    this._applied = null;
    this._failed = new Set();
    const guildId = this.player.guild?.id;
    if (guildId) this.setProtection(guildId, []);
  }

  /** 틱 하나. 서명이 안정됐고 아직 반영하지 않았을 때만 움직인다. */
  tick() {
    if (this._stopped) return;
    // 대기열 뒤쪽에 추가된 곡도 순서가 오기 전에 앨범 아트가 생기게. 서명과 상관없이 틱마다 넘긴다(아는 곡은 메모리에서 건너뛴다)
    this.wantArt?.([this.player.currentTrack, ...this.player.queue.slice(0, ART_WINDOW)]);
    // 서명이 바뀔 때만 보면 볼륨 정규화를 켠 직후의 대기열을 측정하지 못한다. 한 곡 반복 중에는 미리 받는 곡이 없다
    this.wantLoudness?.(this.player.loop === "track" ? [] : this.player.queue.slice(0, this.ahead));

    const signature = this.signature();
    const stable = signature === this._lastSeen;
    this._lastSeen = signature;

    if (!stable) return; // 아직 조작 중. 목표가 확정되길 기다린다
    if (signature === this._applied) return;
    this._applied = signature;
    this._failed = new Set();

    // 보호를 먼저 건다. 예열이 끝나기 전에 퇴거가 돌아 방금 다운로드한 파일을 가져가면 안 된다.
    // 아직 캐시가 없는 키까지 넣는다. 해당 행이 없으면 퇴거 쪽에서 무해하게 무시된다.
    const guildId = this.player.guild?.id;
    if (guildId) {
      const keys = this.targets()
        .map((t) => this.keyOf(t))
        .filter((key): key is string => Boolean(key));
      log.debug(L.track.warmProtectionUpdated({ count: keys.length }));
      this.setProtection(guildId, keys);
    }

    this._run().catch((err) => log.error(L.track.warmFailed({ error: messageOf(err) })));
  }

  /**
   * 내려간 영상을 선택한 자동재생 곡을 대기열에서 빼고 다른 곡으로 채운다.
   *
   * 소스 DB(VocaDB, LB Radio 등)는 그 영상이 아직 살아 있다고 믿으므로, 우리가 기억해 두지
   * 않으면 다음 선택에서 같은 것을 또 선택한다.
   *
   * @returns {boolean} 버렸으면 true. 호출부는 평소의 실패 처리를 건너뛴다.
   */
  _dropDeadAutoplay(track: QueuedTrack, err: unknown) {
    if (!youtubeSource.isVideoUnavailableError(err)) return false;

    const index = this.player.queue.indexOf(track);
    if (index < 0) return false;

    autoplayRoute.markDead(track);
    trackState.removeAt(this.player, index);
    log.info(L.track.warmAutoplayRemoved({ title: logTitle(track.title) }));

    const player = this.player;
    // 뺀 슬롯을 메운다. 기다리지 않는다. 예열 루프를 잡아 두면 뒤 곡이 밀린다.
    if (player.ensureAutoplayNext) Promise.resolve(player.ensureAutoplayNext()).catch((error: unknown) => log.warn(L.track.warmAutoplayRefillFailed({ guildName: player.guild?.name ?? "?", guildId: player.guild?.id ?? "?", genre: player.autoplay || "off", error: messageOf(error) })));
    return true;
  }

  /**
   * 예열 대상. 대기열 앞 N곡.
   *
   * 현재 곡은 제외한다(재생 경로가 이미 다운로드하고 있다). 라이브는 끝이 없어, 너무 긴 곡은 비용이 커 캐시 대상이 아니다.
   * 한 곡 반복 중에는 다음 곡이 현재 곡이므로 앞을 다운로드해 둘 이유가 없다.
   */
  targets() {
    if (this.player.loop === "track") return [];
    const out: QueuedTrack[] = [];
    for (const track of this.player.queue) {
      if (out.length >= this.ahead) break;
      if (!track || track.isLive || tooLongToCache(track.duration)) continue;
      out.push(track);
    }
    return out;
  }

  /**
   * 대기열 앞부분의 지문. 순서가 바뀌면 달라져야 하므로 이어붙인다.
   * 현재 곡도 넣는다. 대기열은 그대로인데 현재 곡만 바뀌는 경로(이전 곡)가 있다.
   *
   * 캐시 키가 아니라 요청 키를 쓴다. 캐시 키는 스포티파이 곡에서 받는 도중에 정해지므로, 키로 지문을
   * 만들면 곡을 하나 받을 때마다 대기열이 바뀐 것처럼 보여 루프가 매번 끊긴다. 여기서 봐야
   * 하는 것은 대기열이 바뀌었는가지 해석이 얼마나 진행됐는가가 아니다.
   */
  signature() {
    const idOf = (track: QueuedTrack | null) => track?.requestKey || this.keyOf(track) || "-";
    const parts = [idOf(this.player.currentTrack)];
    for (const track of this.targets()) parts.push(idOf(track));
    return parts.join("\n");
  }

  /** 아직 다운로드하지 않았고 다운로드 중도 아닌 첫 목표. 없으면 null. */
  nextTarget() {
    for (const track of this.targets()) {
      if (this.isCached(track) || this.isBusy(track) || this._failed.has(track) || this._gaveUp.has(track)) continue;
      return track;
    }
    return null;
  }

  async _run() {
    if (this._running) return; // 루프는 언제나 하나
    this._running = true;
    try {
      for (;;) {
        if (this._stopped) return;
        // 도중에 대기열이 흔들렸으면 멈춘다. 다음 안정된 틱이 새 목표로 다시 깨운다.
        if (this.signature() !== this._applied) return;

        const track = this.nextTarget();
        if (!track) return;

        try {
          // 예열은 조용히 도는 배경 작업이라, 이게 없으면 "왜 지금 이 곡을 다운로드하고 있나"를
          // 사후에 알 방법이 없다. 다운로드 완료는 track 카테고리가 따로 남긴다.
          log.debug(L.track.warmStarted({ title: logTitle(track.title), targets: this.targets().length }));
          await this.warm(track);
        } catch (err) {
          // 영상이 내려간 자동재생 곡은 여기서 버린다. 그냥 두면 재생할 때 스트림도 실패해
          // 대기열이 빈 채로 멈춘다. 우리가 선택한 곡이니 사용자에게 알릴 일이 아니라
          // 조용히 빼고 다른 곡을 선택하는 것이 맞다.
          if (track.autoplay && this._dropDeadAutoplay(track, err)) continue;

          // 이 서명 동안은 다시 시도하지 않고, 곡 탓이면 그 뒤로도 하지 않는다. 재생할 때의 다운로드는 따로 시도한다.
          // 원인은 다운로드가 남겼다(캐시 다운로드 실패 줄)
          log.debug(L.track.warmTrackFailed({ title: logTitle(track.title) }));
          this._failed.add(track);
          if (failureScope(err, { direct: servedDirectly(track) }) === "track") this._gaveUp.add(track);
        }

        if (this.gapMs > 0) await this._sleep(this.gapMs);
      }
    } finally {
      this._running = false;
    }
  }

  _sleep(ms: number) {
    return new Promise<void>((resolve) => {
      this._wake = () => {
        this._wake = null;
        resolve();
      };
      this._sleepTimer = setTimeout(() => {
        this._sleepTimer = null;
        this._wake?.();
      }, ms);
      if (typeof this._sleepTimer.unref === "function") this._sleepTimer.unref();
    });
  }
}

export type { WarmerDeps, WarmerHost };
export { QueueWarmer };
