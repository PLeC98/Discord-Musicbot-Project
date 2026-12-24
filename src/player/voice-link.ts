// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 음성 연결 한 가닥. 라이브러리의 연결 전이와 게이트웨이가 알린 봇의 음성 상태를 한 곳에서 받아 다음 상태와 할 일을 정한다.
// 복구, 강제 퇴장, 채널 사라짐, 이동, 서버 음소거를 여기서만 구분한다.

import { VoiceConnectionStatus, VoiceConnectionDisconnectReason, joinVoiceChannel, entersState, type VoiceConnection, type VoiceConnectionState } from "@discordjs/voice";
import { ChannelType, PermissionFlagsBits, RESTJSONErrorCodes, Status, type VoiceBasedChannel, type VoiceState } from "discord.js";
import type { Player } from "./player.ts";
import logger from "../infra/log/logger.ts";
import { asText, type LogText } from "../infra/log/log-text.ts";
import { holdingAdapterCreator, leavePayload } from "../infra/voice-adapter.ts";
import { isShuttingDown } from "../infra/shutdown-state.ts";
import { botChannelAtDiscord } from "./voice-leave.ts";
import { auditReason } from "./events.ts";
import { bindToGuild } from "../infra/guild-context.ts";
import { codeOf, codedError, describeError, errorKind, messageOf } from "../rules/error-kind.ts";
import { L } from "../infra/log/text.ts";
import { logTextError } from "../infra/log/log-text.ts";

const log = logger.child({ category: "voice" });

/** 음성 라이브러리에서 호출하는 것. newSessionAt: 그 샤드가 마지막으로 게이트웨이 새 세션을 받은 때(ms, infra/gateway-sessions). 없으면 새 세션을 모르는 것으로 본다 */
type VoiceLib = { joinVoiceChannel: typeof joinVoiceChannel; entersState: typeof entersState; newSessionAt?: (shardId: number) => number | null };
/** 연결을 맡으며 읽고 바꾸는 플레이어 필드 */
type VoiceHost = Pick<Player, "audioPlayer" | "connection" | "dispose" | "currentTrack" | "guild" | "onVoiceRecovered" | "voiceChannel" | "syncHolds" | "movedVoiceStatus" | "noticeStage">;
type LinkState = "idle" | "joining" | "ready" | "waiting" | "recovering" | "closed";
/** 게이트웨이의 봇 음성 상태에서 일어난 일. 억제 사유, 화면은 호출한 쪽이 맞춘다(player.syncHolds) */
type BotStateChange = { left: boolean; moved: boolean };

const VOICE_LIB: VoiceLib = { joinVoiceChannel, entersState };
const JOIN_READY_MS = 30_000; // 처음 붙을 때 Ready까지 기다리는 시간
const RECOVER_READY_MS = 15_000; // 재연결할 때 Ready까지 기다리는 시간
const MOVE_BOUNCE_MS = 1500; // 옮겨진 뒤 이만큼 안에, 방금 고치지 않은 참가 요청을 보낸 채널로 돌아오면 라이브러리의 되돌림으로 본다
const STUCK_MS = 5000; // 참가 요청에 이만큼 응답이 없으면 풀어 본다(_unstick)
const MAX_LIB_REJOINS = 5; // 라이브러리가 Ready 없이 자동으로 다시 참가하는 횟수의 상한. 넘으면 우리 복구(시도 사이에 간격을 둔다)로 넘긴다
const RENEWED_WINDOW_MS = 30_000; // 4014 앞으로 이만큼 안에 받은 게이트웨이 새 세션은 그 4014의 원인으로 본다
const UNKNOWN_CHANNEL = RESTJSONErrorCodes.UnknownChannel;
const DO_NOT_RECONNECT = 4014; // 음성 서버의 닫힘 코드. 쫓겨났거나 옮겨졌다
const RATE_LIMITED = 4021; // 음성 서버의 닫힘 코드. 요청 제한
const CALL_TERMINATED = 4022; // 음성 서버의 닫힘 코드. 통화를 끝내 모두를 끊었다(스테이지 종료, 채널 삭제 등)
// 디스코드 문서에서 재연결하지 말라고 명시한 닫힘 코드. 서둘러 재연결하지 않는다
const HOLD_OFF: ReadonlySet<number> = new Set([DO_NOT_RECONNECT, RATE_LIMITED, CALL_TERMINATED]);
const BOUNCE_FIX_GAP_MS = 10_000; // 되돌려 붙기 사이 최소 간격. 되돌림이 되풀이돼도 핑퐁이 되지 않게

// 로그에 찍을 이름
const guildName = (p: VoiceHost) => p.guild?.name ?? p.guild?.id;
const channelName = (p: VoiceHost) => p.voiceChannel?.name ?? p.voiceChannel?.id ?? "?";
const LIVE: ReadonlySet<LinkState> = new Set(["joining", "ready", "waiting", "recovering"]);
const RECOVERY_ATTEMPTS_MAX = 5; // 한 번 끊겼을 때 연결 복구가 실패해도 되는 횟수(게이트웨이가 끊긴 동안의 실패는 세지 않는다). 넘으면 세션을 저장하고 정리한다
// 빠짐, 사라짐으로 버릴 때의 정리 인자(세션 삭제)
const FORCED_OUT = { reason: L.voice.reasonKicked(), session: "remove", panel: "disconnected", end: "kicked" } as const;
// 스테이지가 끝나도 쫓겨난 것과 같은 빠짐 알림만 온다. 판별하는 것은 음성 서버의 닫힘 코드: 끝나면 모두를 끊어 4022, 한 명만 내보내면 4014.
// 4014는 빠짐 알림보다 먼저, 4022는 0.1 ~ 0.2초 뒤에 온다. 코드가 끝내 오지 않으면 둘 다 말한다
const STAGE_ENDED = { reason: L.voice.reasonStageEnded(), session: "remove", panel: "disconnected", end: "stage-ended" } as const;
const STAGE_OUT = { reason: L.voice.reasonStageOut(), session: "remove", panel: "disconnected", end: "stage-disconnect" } as const;
const CHANNEL_GONE = { reason: L.voice.reasonChannelGone(), session: "remove", panel: "disconnected", end: "channel-gone" } as const;

// 서버 헤드셋 끄기. 자기 헤드셋 끄기로는 디스코드가 채널의 말소리를 계속 보내온다.
// 멤버에 남아(채널을 옮기거나 다시 들어와도) 대개 서버마다 한 번 걸린다. 음성 밖에서는 걸 수 없다(40032)
const NOT_IN_VOICE = 40032;

class VoiceLink {
  player: VoiceHost;
  lib: VoiceLib;
  state: LinkState = "idle";
  /** 기다림, 복구의 세대. 바뀌면(새 기다림, 정리) 늦게 온 결과를 버린다 */
  gen = 0;
  waitTimer: NodeJS.Timeout | null = null;
  /** 붙어 있던 연결이 Ready 상태에서 벗어난 뒤 라이브러리에 맡겨 두는 마감 시각(ms). 도중에 상태가 바뀌어도 늘리지 않는다 */
  libDeadline: number | null = null;
  /** 기다림을 건 끊김의 닫힘 코드. 4014면 쫓겨났거나 옮겨진 것 */
  waitCloseCode: number | null = null;
  waitAt: number | null = null; // 끊겨 기다리기 시작한 때
  readyAt: number | null = null; // 연결이 마지막으로 Ready가 된 때
  /** 지금 음성 서버 연결이 닫힌 코드(새 연결이면 비운다). 스테이지에서 빠진 이유를 판별한다 */
  lastCloseCode: number | null = null;
  closeWaiters: Array<(code: number | null) => void> = [];
  recoveryAttempts = 0; // 이번 복구의 회차
  recoveryFailures = 0; // 이번 복구에서 센 실패 횟수
  /** 이번 복구에서 게이트웨이가 끊겨 실패를 세지 않은 적이 있다(그 로그는 한 번만 남긴다) */
  gatewayWaitNoted = false;
  // 이번 복구의 마지막 시도가 실패한 원인. 포기 줄이 담는다(회차별 실패는 debug)
  lastRecoveryError: string | null = null;
  /** 사람이 서버 헤드셋 끄기를 풀었다. 다투지 않게 이 연결(복구, 옮겨짐 포함) 동안은 다시 걸지 않는다. 채널에 새로 들어오면 다시 건다 */
  undeafened = false;
  // 기다리는 시간. 테스트가 줄인다
  waitStartMs = 5000; // 끊긴 뒤 라이브러리가 재연결을 시작하기(Signalling, Connecting)까지의 시간
  waitReadyMs = 20_000; // 재연결을 시작한 뒤 Ready까지의 시간
  rejoinReplyMs = 2000; // 음성 서버가 닫힌 뒤 라이브러리가 보낸 참가 요청에 음성 서버 정보가 오기까지의 시간. 보통 1초 안에 온다
  recoveryRetryDelayMs = 3000; // 복구 시도 사이
  closeWaitMs = 1500; // 스테이지에서 빠진 뒤 닫힘 코드를 기다리는 시간
  attemptSpanMs = RECOVER_READY_MS + 3000; // 복구 시도 하나가 쓰는 시간의 하한(곧바로 실패해도 이만큼 뒤에 다음 시도)
  lastMove: { from: string; to: string; at: number } | null = null;
  lastBounceFix: number | null = null;
  /** 라이브러리가 고치지 않고 내보낸 마지막 참가 요청(어댑터가 알린다). 되돌림을 사람의 이동과 구분한다 */
  lastPlainJoin: { channelId: string; at: number } | null = null;
  /** 답 없는 참가를 풀려고 직접 나간 채널. 그 빠짐 알림은 쫓겨난 것이 아니다 */
  selfLeave: string | null = null;
  /** 발언자가 되려고 이미 손쓴 스테이지. 들어올 때마다 한 번만(붙은 뒤 맞추기와 들어옴 알림이 겹친다) */
  stageTaken: string | null = null;
  /** 발언 요청을 이미 알린 스테이지. 끊겼다 재연결해 다시 요청해도 채널에 되풀이해 알리지 않는다 */
  stageNoticed: string | null = null;
  stuckTimer: NodeJS.Timeout | null = null;
  /** 이번 복구에서 디스코드에 닿는데도 받아 둔 음성 서버 정보로 재연결하지 못했다(정보가 낡음). 남은 시도는 새로 참가한다 */
  reattachRefused = false;

  constructor(player: VoiceHost, lib: VoiceLib = VOICE_LIB) {
    this.player = player;
    this.lib = lib;
  }

  get isRecovering() {
    return this.state === "recovering";
  }

  /** 붙어 있거나 붙는 중이다(기다림, 복구 포함). `/join`이 "이미 접속"으로 볼지 이것으로 정한다 */
  isAlive() {
    return LIVE.has(this.state);
  }

  _label() {
    return `"${channelName(this.player)}" (${guildName(this.player)})`;
  }

  // ── 붙기 ──

  /** 음성 채널에 붙는다. 못 붙으면 예외를 던진다(호출한 쪽이 처리). 종료 중이면 붙지 않고 bot-shutting-down 예외를 던진다 */
  async connect() {
    if (isShuttingDown()) throw codedError("bot-shutting-down", L.voice.connectSkippedShutdown());
    this.state = "joining";
    try {
      await this._join(JOIN_READY_MS);
      this.state = "ready";
      log.info(L.voice.channelJoined({ channel: this._label() }));
      this._settled();
      return true;
    } catch (error) {
      this._drop({ leave: true });
      this.state = "idle";
      log.error(L.voice.connectFailed({ error: messageOf(error) }));
      throw codedError("voice-failed", L.voice.cannotConnect(), { cause: error });
    }
  }

  // 새 연결을 만들어 상태 변화 이벤트를 걸고 오디오 플레이어를 구독한 뒤, 준비될 때까지 기다린다. 모든 새 음성 연결이 여기를 지난다.
  // 종료 중에는 호출하지 않는다(connect와 복구 루프가 바로 앞에서 확인한다)
  async _join(readyMs: number) {
    const player = this.player;
    const channelId = player.voiceChannel?.id;
    if (!channelId) throw logTextError(L.voice.noVoiceChannel());
    // debug: 라이브러리의 진행 줄(음성 서버, 네트워킹)을 받는다(_watch). 켜면 라이브러리가 웹소켓 메시지마다 문자열을 만들므로 trace를 남길 때만 켠다
    const connection = this.lib.joinVoiceChannel({ channelId, guildId: player.guild.id, adapterCreator: this._adapterCreator(), debug: log.level === "trace" });
    player.connection = connection;
    this._watch(connection);
    connection.subscribe(player.audioPlayer);
    this._armUnstick(connection, channelId, 0);
    try {
      await this.lib.entersState(connection, VoiceConnectionStatus.Ready, readyMs);
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") throw logTextError(L.voice.connectTimedOut({ seconds: readyMs / 1000 }), { cause: error });
      throw error;
    } finally {
      this._clearUnstick();
      // 나감 알림은 참가의 답(Ready)보다 먼저 온다. 끝났으면 기다릴 것이 없다
      this.selfLeave = null;
    }
  }

  _armUnstick(connection: VoiceConnection, channelId: string, tries: number) {
    this._clearUnstick();
    this.stuckTimer = setTimeout(() => {
      this._unstick(connection, channelId, tries).catch((error: unknown) => log.warn(L.voice.unstickFailed({ error: messageOf(error) })));
    }, STUCK_MS);
  }

  _clearUnstick() {
    if (this.stuckTimer) clearTimeout(this.stuckTimer);
    this.stuckTimer = null;
  }

  // 참가 요청에 응답이 없다. 끊긴 동안 요청이 사라졌거나, 디스코드가 봇이 이미 그 채널에 있다고 보아 같은 채널 참가에 응답하지 않는 것이다.
  // 디스코드에 조회해(조회하지 못하면 기다린다) 처음에는 참가를 다시 보내고, 그래도 응답이 없고 봇이 그 채널에 있으면 게이트웨이로 나갔다가 다시 참가한다
  async _unstick(connection: VoiceConnection, channelId: string, tries: number) {
    if (!this._stillSignalling(connection)) return;
    const at = await this._botChannelAtDiscord("unstick", L.voice.fallbackWait());
    // 조회하는 사이에 붙었거나 연결이 바뀌었으면 할 일이 없다
    const state = connection.state;
    if (connection !== this.player.connection || state.status !== VoiceConnectionStatus.Signalling) return;
    if (at === undefined) return this._armUnstick(connection, channelId, tries);
    if (tries === 0 || at !== channelId) {
      const line = L.voice.joinRequestResent({ channel: this._label() });
      if (tries === 0) log.warn(line);
      else log.debug(line);
      connection.rejoin();
      return this._armUnstick(connection, channelId, tries + 1);
    }
    const { selfDeaf, selfMute } = connection.joinConfig;
    this.selfLeave = channelId;
    if (!state.adapter.sendPayload(leavePayload(this.player.guild.id, { selfDeaf, selfMute }))) {
      this.selfLeave = null;
      return this._armUnstick(connection, channelId, tries);
    }
    log.warn(L.voice.staleConnectionRejoin({ channel: this._label() }));
    connection.rejoin();
  }

  _stillSignalling(connection: VoiceConnection) {
    return connection === this.player.connection && connection.state.status === VoiceConnectionStatus.Signalling;
  }

  // 디스코드가 보는 봇의 음성 채널(REST). 채널에 없으면 null, 조회하지 못하면 undefined
  _botChannelAtDiscord(caller: string, fallback: LogText): Promise<string | null | undefined> {
    return botChannelAtDiscord(this.player.guild, caller, fallback);
  }

  // 옮겨질 때 옛 채널로 다시 참가하지 않게 참가 요청을 잠깐 붙잡는 어댑터(infra/voice-adapter)
  _adapterCreator() {
    const player = this.player;
    return holdingAdapterCreator(player.guild.voiceAdapterCreator, {
      onRewrite: (from: string, to: string) => log.info(L.voice.rejoinRetargeted({ from, to, guild: guildName(player) })),
      onSend: (channelId: string, rewritten: boolean) => {
        if (!rewritten) this.lastPlainJoin = { channelId, at: Date.now() };
      },
    });
  }

  // 연결의 전이, 오류를 듣는다. 옛 연결은 파기하기 전에 리스너를 떼므로(_detach) 여기로 오는 것은 지금 연결의 소식이다
  // 연결은 라이브러리가 쏜다. 이 서버의 문맥에 묶어 새어 나온 오류가 이 서버로 돌아오게 한다(infra/guild-context)
  _watch(connection: VoiceConnection) {
    const guildId = this.player.guild.id;
    connection.on(
      "stateChange",
      bindToGuild(guildId, (oldState: VoiceConnectionState, newState: VoiceConnectionState) => this._onStateChange(oldState, newState)),
    );
    connection.on(
      "error",
      bindToGuild(guildId, (error: Error) => this._onError(error)),
    );
    // 음성 웹소켓 메시지, 상태 바뀜마다 나오는 양이라 trace. 담긴 토큰, 암호 키는 로그 sink가 가린다
    connection.on("debug", (message: string) => log.trace(L.voice.connectionDebug({ text: message, channel: this._label() })));
  }

  _onStateChange(oldState: VoiceConnectionState, newState: VoiceConnectionState) {
    if (this.state === "closed") return;
    this._watchNetworking(oldState, newState);
    if (oldState.status !== newState.status) log.debug(L.voice.connectionStateChanged({ from: oldState.status, to: newState.status, channel: this._label() }));
    if (newState.status === VoiceConnectionStatus.Ready) {
      this._onReady(oldState);
      return;
    }
    if (this.state === "ready" && (newState.status === VoiceConnectionStatus.Signalling || newState.status === VoiceConnectionStatus.Connecting)) {
      this._limitLibReconnect(newState.status);
      return;
    }
    if (newState.status === VoiceConnectionStatus.Disconnected && this.state === "ready") {
      if (newState.reason === VoiceConnectionDisconnectReason.Manual) return;
      this._wait(newState.reason, "closeCode" in newState ? newState.closeCode : undefined);
      return;
    }
    if (newState.status === VoiceConnectionStatus.Destroyed) this.recover(L.voice.recoverDestroyed());
  }

  // 연결이 Ready가 됐다. 끊긴 뒤 기다리던 중이면 자동 재연결된 것이다
  _onReady(oldState: VoiceConnectionState) {
    this.readyAt = Date.now();
    if (this.state === "waiting") {
      this._clearWait();
      this.state = "ready";
      log.info({ tags: ["recovered"] }, L.voice.autoReconnected({ channel: this._label() }));
      this._settled();
      return;
    }
    // 옮겨질 때처럼 우리 상태는 그대로인 채 라이브러리가 새 음성 서버에 다시 붙었다
    if (this.state === "ready" && oldState.status !== VoiceConnectionStatus.Ready) {
      this._clearWait();
      this._settled();
    }
  }

  // 음성 서버 연결의 닫힘 코드. 4014가 아니면 라이브러리가 끊김 없이 자동으로 다시 참가해(Ready → Signalling) 전이에는 이유가 없다.
  // 연결이 다시 참가하기 전에 찍도록 앞에 건다
  _watchNetworking(oldState: VoiceConnectionState, newState: VoiceConnectionState) {
    const networking = "networking" in newState ? newState.networking : null;
    if (!networking || ("networking" in oldState && oldState.networking === networking)) return;
    this.lastCloseCode = null;
    networking.prependOnceListener("close", (code: number) => {
      const line = L.voice.serverConnectionClosed({ code, channel: this._label() });
      if (code !== DO_NOT_RECONNECT && code !== CALL_TERMINATED && this.state === "ready" && this.player.connection?.state.status === VoiceConnectionStatus.Ready) log.warn(line);
      else log.debug(line);
      this.lastCloseCode = code;
      for (const done of this.closeWaiters.splice(0)) done(code);
      this._noRejoin(networking, code);
      this._capRejoins(networking, code);
    });
  }

  // 봇이 이미 채널에서 빠졌다(스테이지 종료 등). 라이브러리는 4014가 아닌 닫힘이면 같은 채널로 다시 참가하므로(잠깐 청중으로 들어갔다 나온다)
  // 이 리스너가 먼저 도는 동안 나가기 요청 없이 파기한다. 봇은 디스코드가 이미 채널에서 뺐다
  _noRejoin(networking: object, code: number) {
    const connection = this.player.connection;
    if (this.state !== "closed" || code === DO_NOT_RECONNECT || !connection) return;
    if (!("networking" in connection.state) || connection.state.networking !== networking) return;
    connection.destroy(false);
  }

  // 라이브러리는 4014가 아닌 닫힘마다 쉬지 않고 같은 채널로 다시 참가한다(다시 붙지 말라는 4021 요청 제한에도). 이 리스너가 라이브러리보다 먼저 돌 때 파기한다.
  // 상태 리스너 안에서 파기하면 라이브러리가 바꾼 상태의 어댑터를 읽다 예외를 던진다. 파기됨은 _onStateChange가 복구로 넘기고, 복구 중이면 다음 시도가 새로 참가한다
  _capRejoins(networking: object, code: number) {
    const connection = this.player.connection;
    if (this.state === "closed" || this.state === "idle" || code === DO_NOT_RECONNECT || !connection) return;
    if (!("networking" in connection.state) || connection.state.networking !== networking) return;
    if (connection.rejoinAttempts < MAX_LIB_REJOINS) return;
    log.warn(L.voice.libRejoinAbandoned({ attempts: connection.rejoinAttempts, closeCode: code, channel: this._label() }));
    connection.destroy(false);
  }

  _onError(error: Error) {
    if (this.state === "closed") return;
    // 네트워크가 끊긴 것은 복구 시작 줄이 원인과 함께 남긴다
    if (errorKind(error) === "network-error") {
      this.recover(L.voice.recoverNetworkError({ error: messageOf(error) }));
      return;
    }
    log.warn(L.voice.connectionError({ channel: this._label(), state: this.state, kind: errorKind(error), error: describeError(error) }));
    this.recover(L.voice.recoverConnectionError());
  }

  // ── 끊김: 라이브러리가 자동으로 재연결하기를 기다린다 ──

  _wait(reason: VoiceConnectionDisconnectReason, closeCode: number | undefined) {
    this.state = "waiting";
    this.waitCloseCode = closeCode ?? null;
    this.waitAt = Date.now();
    const gen = ++this.gen;
    const line = L.voice.connectionLost({ channel: this._label(), reason, closeSuffix: closeCode ? `(${closeCode})` : "" });
    // 4014는 내보냄, 옮겨짐, 봇의 게이트웨이 끊김 중 하나다. 어느 쪽인지는 뒤따르는 줄(떠남, 이동, 복구)이 남긴다
    if (closeCode === DO_NOT_RECONNECT) log.debug(line);
    else log.warn(line);
    this._clearWait();
    this.waitTimer = setTimeout(() => {
      if (gen !== this.gen || this.state !== "waiting") return;
      const status = this.player.connection?.state.status;
      // 재연결을 시작했으면 Ready까지 조금 더 기다린다
      if (status === VoiceConnectionStatus.Signalling || status === VoiceConnectionStatus.Connecting) {
        this.waitTimer = setTimeout(() => {
          if (gen === this.gen && this.state === "waiting") this._afterWait();
        }, this.waitReadyMs);
        return;
      }
      this._afterWait();
    }, this.waitStartMs);
  }

  // 붙은 상태에서 라이브러리가 자동으로 다시 참가하거나 음성 서버에 다시 붙기 시작했다(Ready → Signalling, Connecting. Disconnected는 오지 않는다).
  // 참가 요청에 응답이 없으면 그대로 멈춰 버리므로, 시간 안에 Ready가 안 되면 기다림이 끝났을 때처럼 처리한다. 옮겨질 때도 이 경로를 탄다(곧 Ready가 된다).
  // 연결이 닫힌 뒤의 재참가(Signalling)는 짧게 기다린다. 봇이 아직 그 채널에 있으면 디스코드는 음성 서버 정보를 보내지 않는다
  _limitLibReconnect(status: VoiceConnectionStatus) {
    const now = Date.now();
    const deadline = this.libDeadline ?? now + this.waitReadyMs;
    this._clearWait();
    this.libDeadline = deadline;
    const left = Math.max(0, deadline - now);
    const closed = this.lastCloseCode !== null && !HOLD_OFF.has(this.lastCloseCode);
    const gen = ++this.gen;
    this.waitTimer = setTimeout(
      () => {
        this.waitTimer = null;
        if (gen !== this.gen || this.state !== "ready" || this.player.connection?.state.status === VoiceConnectionStatus.Ready) return;
        this._afterWait();
      },
      closed && status === VoiceConnectionStatus.Signalling ? Math.min(this.rejoinReplyMs, left) : left,
    );
  }

  _clearWait() {
    if (this.waitTimer) clearTimeout(this.waitTimer);
    this.waitTimer = null;
    this.libDeadline = null;
  }

  // 기다려도 재연결되지 않았다. 봇이 채널에 없으면(퇴장 알림이 아직 안 옴) 빠진 것으로, 있으면 우리가 재연결한다
  _afterWait() {
    const inChannel = this.player.guild.members?.me?.voice?.channelId;
    if (inChannel === null) {
      if (this._renewedSession()) return;
      this._leftChannel(this.player.voiceChannel?.id ?? null);
      return;
    }
    log.warn(L.voice.autoReconnectFailed({ channel: this._label() }));
    this.recover(L.voice.recoverAutoReconnectFailed());
  }

  // ── 복구: 우리가 재연결한다 ──

  /** 연결을 재연결한다. 붙어 있거나 끊겨 기다리는 중일 때만 받는다(이미 복구 중, 끝남, 붙는 중이면 아무것도 안 한다) */
  recover(why: LogText) {
    // 붙는 중에 파기되면 connect()가 실패를 받는다
    if (this.state !== "ready" && this.state !== "waiting") return;
    this._clearWait();
    this.state = "recovering";
    this.recoveryAttempts = 0;
    this.recoveryFailures = 0;
    this.gatewayWaitNoted = false;
    this.lastRecoveryError = null;
    this.reattachRefused = false;
    const gen = ++this.gen;
    log.warn(L.voice.recoveryStarted({ channel: this._label(), reason: why, maxAttempts: RECOVERY_ATTEMPTS_MAX }));
    this._recoverLoop(gen).catch((error: unknown) => log.error(L.voice.recoveryLoopError(), error));
  }

  // 시도 → 기다림 → 쉼을 차례로 되풀이한다. 세대가 바뀌면(정리, 새 복구) 늦게 돌아온 결과로 아무것도 하지 않는다
  async _recoverLoop(gen: number) {
    // 종료가 시작되면 복구를 멈춘다(새 연결을 만들지 않는다. 남은 연결은 종료가 정리한다)
    const active = () => gen === this.gen && this.state === "recovering" && !isShuttingDown();
    while (active()) {
      if (this.recoveryFailures >= RECOVERY_ATTEMPTS_MAX) return this._giveUp();
      this.recoveryAttempts++;
      if (!this._liveChannel()) return this.channelGone();
      const started = Date.now();
      const gatewayBefore = this._gatewayCounts();
      const joined = await this._rejoin(active);
      if (!active()) return;
      if (joined) {
        this.state = "ready";
        log.info({ tags: ["recovered"] }, L.voice.recoveryDone({ channel: this._label(), attempts: this.recoveryAttempts }));
        this._settled();
        await this.player.onVoiceRecovered();
        return;
      }
      this._countFailure(gatewayBefore && this._gatewayCounts());
      // 곧바로 실패한 시도(네트워크가 끊겨 있다)도 한 시도만큼의 시간은 쓴다. 끊긴 동안 시도를 다 써 버리지 않게
      const rest = Math.max(this.recoveryRetryDelayMs, this.attemptSpanMs - (Date.now() - started));
      await new Promise((resolve) => setTimeout(resolve, rest));
    }
  }

  // 실패를 셀지 정한다. 게이트웨이가 붙어 있거나 다시 붙지 않는 상태(Disconnected)면 센다. 다시 붙는 중이면 세지 않는다(장애가 끝나면 붙을 수 있다)
  _gatewayCounts() {
    const status = this.player.guild.shard?.status;
    return status === undefined || status === Status.Ready || status === Status.Disconnected;
  }

  // 시도가 한 번 실패했다. 시도 앞뒤로 게이트웨이가 붙어 있었으면 센다. 끊겨 있었으면 앞서 센 실패도 지운다.
  // 게이트웨이는 끊김을 음성보다 늦게 알 수 있으므로(하트비트 응답이 빠져야 안다) 그사이의 실패도 장애 탓이다
  _countFailure(counted: boolean) {
    if (counted) {
      this.recoveryFailures++;
      return;
    }
    this.recoveryFailures = 0;
    if (this.gatewayWaitNoted) return;
    this.gatewayWaitNoted = true;
    log.warn(L.voice.recoveryGatewayWait({ channel: this._label() }));
  }

  // 한 번 재연결해 본다. 성공하면 true.
  // 디스코드가 봇이 이 채널에 있다고 보는 동안은 같은 채널 참가에 응답하지 않으므로, 연결이 받아 둔 음성 서버 정보로 음성 서버에 재연결한다(채널에서 나가지 않는다).
  // 그 정보를 쓸 수 없으면(음성 서버가 거절했거나, 디스코드와 통신이 되는데도 제한 시간 안에 못 붙었거나, 받아 둔 것이 없으면) 채널에서 나갔다가 새로 참가해 새 세션을 받는다.
  // 디스코드가 봇을 채널에서 뺐으면(게이트웨이가 끊겼던 것) 나가기 요청 없이 새로 참가한다.
  // 디스코드에 조회하는 사이 정리됐으면(active가 false) 아무것도 하지 않는다. 그 뒤에 만든 연결은 정리할 곳이 없다
  async _rejoin(active: () => boolean) {
    const connection = this.player.connection;
    const at = connection && connection.state.status !== VoiceConnectionStatus.Destroyed ? await this._botChannelAtDiscord("rejoin", L.voice.fallbackRejoin()) : null;
    if (!active()) return false;
    try {
      if (connection && this._mayReattach(at) && this._reattach(connection)) {
        if (await this._reattached(connection, at !== undefined)) return true;
        if (!active()) return false;
      }
      await this._joinAfresh(at);
      return true;
    } catch (error) {
      // 중간 시도의 실패. 다음 시도가 받고, 끝내 못 붙으면 포기 줄이 남긴다
      log.debug(L.voice.recoveryAttemptFailed({ attempt: this.recoveryAttempts, error: messageOf(error) }));
      this.lastRecoveryError = messageOf(error);
      return false;
    }
  }

  // 받아 둔 정보로 시도한 재연결이 Ready가 되기를 기다린다. 성공하면 true, 음성 서버가 거절했으면(4006 세션 무효 등) false.
  // 1006(코드 없이 끊김)은 네트워크 탓일 수 있어 거절로 보지 않는다
  async _reattached(connection: VoiceConnection, reachable: boolean) {
    log.debug(L.voice.recoveryReattach({ attempt: this.recoveryAttempts, channel: this._label() }));
    const { promise: refused, resolve } = Promise.withResolvers<false>();
    const onClose = (code: number | null) => {
      if (code !== null && code >= 4000 && !HOLD_OFF.has(code)) resolve(false);
    };
    this.closeWaiters.push(onClose);
    try {
      const ready = await Promise.race([this.lib.entersState(connection, VoiceConnectionStatus.Ready, RECOVER_READY_MS).then(() => true), refused]);
      if (!ready) this.reattachRefused = true;
      return ready;
    } catch (error) {
      // 제한 시간 안에 응답이 없었다. 곧바로 난 실패(네트워크가 아직 불안정)는 정보가 만료된 탓이 아니다
      if (reachable && error instanceof Error && error.name === "AbortError") this.reattachRefused = true;
      throw error;
    } finally {
      this.closeWaiters = this.closeWaiters.filter((one) => one !== onClose);
    }
  }

  // 기존 연결을 버리고 새로 참가한다. at은 디스코드가 보는 봇의 채널. 아직 이 채널이면 나가기 요청을 먼저 보낸다
  async _joinAfresh(at: string | null | undefined) {
    log.debug(L.voice.recoveryRejoin({ attempt: this.recoveryAttempts, channel: this._label() }));
    const leave = typeof at === "string" && at === this.player.voiceChannel?.id;
    if (leave) this.selfLeave = at;
    this._drop({ leave });
    await this._join(RECOVER_READY_MS);
  }

  // 캐시된 음성 서버 정보로 재연결해도 되는지 확인한다. 디스코드가 봇을 이 채널에 있다고 보거나 조회하지 못했고(at이 undefined), 이번 복구에서 그 정보가 만료됐다고 보지 않았다
  _mayReattach(at: string | null | undefined) {
    return !this.reattachRefused && (at === undefined || at === this.player.voiceChannel?.id);
  }

  // 받아 둔 음성 서버 정보로 음성 서버에 재연결을 시작한다. 시작했으면 true(정보가 없거나 파기된 연결이면 라이브러리가 아무것도 하지 않는다)
  _reattach(connection: VoiceConnection) {
    connection.configureNetworking();
    return connection.state.status === VoiceConnectionStatus.Connecting;
  }

  // 서버에 아직 있는 음성 채널. 삭제됐으면 없다
  _liveChannel() {
    const channelId = this.player.voiceChannel?.id;
    return channelId ? this.player.guild.channels.cache.get(channelId) : null;
  }

  // 4014로 끊겨 봇이 채널에서 빠졌는데 그 앞뒤에 봇의 게이트웨이가 새 세션을 받았다. 내보낸 것이 아니라 디스코드가 음성 상태를 지운 것이라 다시 참가한다.
  // 아래쪽 경계(연결이 마지막으로 Ready 된 때)는 기동, 재연결 직후 사람이 내보낸 것을 복구로 보지 않게 둔다
  _renewedSession() {
    if (this.state !== "waiting" || this.waitCloseCode !== DO_NOT_RECONNECT || this.waitAt === null) return false;
    const shardId = this.player.guild.shardId;
    const renewed = typeof shardId === "number" ? this.lib.newSessionAt?.(shardId) : null;
    if (!renewed || renewed < Math.max(this.waitAt - RENEWED_WINDOW_MS, this.readyAt ?? 0)) return false;
    log.warn(L.voice.gatewaySessionRejoin({ channel: this._label() }));
    this.recover(L.voice.recoverGatewaySession());
    return true;
  }

  // 재연결하지 못했다. 세션을 저장하고 버린다. /join이 저장된 세션으로 이어서 튼다
  _giveUp() {
    log.error(L.voice.recoveryGaveUp({ channel: this._label(), maxAttempts: RECOVERY_ATTEMPTS_MAX, lastError: this.lastRecoveryError }));
    this._end({ reason: L.voice.reasonRecoveryGaveUp(), session: "save", panel: "disconnected", end: "voice-lost" });
  }

  // ── 게이트웨이: 봇 자신의 음성 상태 ──

  /** 게이트웨이가 알린 봇의 음성 상태. 빠짐(강제 퇴장, 채널 사라짐), 옮겨짐, 서버 음소거를 구분한다 */
  onBotState(oldState: Pick<VoiceState, "channelId"> & Partial<Pick<VoiceState, "serverDeaf">>, newState: Pick<VoiceState, "channelId" | "suppress" | "channel"> & Partial<Pick<VoiceState, "serverDeaf">>): BotStateChange {
    if (oldState.channelId && !newState.channelId) {
      this.stageTaken = null; // 다시 들어오면 다시 발언자가 된다
      // 답 없는 참가를 풀려고 직접 나갔다. 다시 참가가 뒤따른다
      if (this.selfLeave === oldState.channelId) {
        this.selfLeave = null;
        log.debug(L.voice.selfLeaveRejoinWait({ channel: this._label() }));
        return { left: false, moved: false };
      }
      // 재연결하는 중이면 쫓겨난 것이 아니다. 봇의 게이트웨이가 끊기면 디스코드가 음성 상태를 지운다. 복구가 다시 참가한다
      // 4014("재연결하지 말 것")로 끊겨 기다리는 중이면 쫓겨난 것이다(게이트웨이 새 세션은 _renewedSession이 판별한다). 음성 서버의 닫힘이 게이트웨이의 빠짐 알림보다 먼저 올 때가 있다
      if (this.state === "recovering" || (this.state === "waiting" && this.waitCloseCode !== DO_NOT_RECONNECT)) {
        log.info(L.voice.leftWhileReconnecting({ channel: this._label() }));
        this.recover(L.voice.recoverStateCleared());
        return { left: false, moved: false };
      }
      if (this._renewedSession()) return { left: false, moved: false };
      this._leftChannel(oldState.channelId);
      return { left: true, moved: false };
    }
    this._undeafened(oldState, newState);
    let moved = false;
    let bounced = false;
    if (oldState.channelId && newState.channelId && oldState.channelId !== newState.channelId && newState.channel) {
      bounced = this.followMove(oldState.channelId, newState.channel);
      moved = true;
    }
    // 되돌려 붙는 중이면 그 채널은 곧 떠난다
    if (newState.channelId !== oldState.channelId && !bounced) this._entered(newState);
    return { left: false, moved };
  }

  // 채널에 들어왔다(부름, 옮겨짐, 재연결). 스테이지에 청중으로 들어왔으면 발언자가 되려 한다. 들어올 때만: 모더레이터가 청중으로 내린 것은 따른다.
  // 음성 서버 연결이 붙기 전에 발언자가 되면 소리를 보내도 들리지 않는다. 그때는 붙은 뒤(_settled)에 한다
  _entered(now: Pick<VoiceState, "channelId" | "suppress" | "channel">) {
    if (this.stageTaken !== now.channelId) this.stageTaken = null;
    if (now.suppress && now.channel && this._linked()) this._enterStage(now.channel);
  }

  _linked() {
    return this.state === "ready" && this.player.connection?.state.status === VoiceConnectionStatus.Ready;
  }

  // 붙었다(참가, 자동 재연결, 복구, 옮겨진 채널). 이미 음소거, 청중인 채로 붙으면 바뀜 알림이 오지 않으므로 지금 상태로 맞추고,
  // 스테이지 청중이면 발언자가 되려 한다. 게이트웨이를 다시 붙어도 캐시는 새로 차지만 voiceStateUpdate는 오지 않는다
  _settled() {
    this.player.syncHolds();
    const now = this.player.guild.members.me?.voice;
    if (now?.channelId && now.suppress && now.channel) this._enterStage(now.channel);
    this._deafen();
  }

  // 서버 헤드셋 끄기를 건다. 권한이 있고 봇이 플레이어의 채널에 붙어 있으며 아직 걸리지 않았고 사람이 풀지 않았을 때만 건다
  _deafen() {
    const me = this.player.guild.members.me;
    const voice = me?.voice;
    if (this.undeafened || !me || !voice?.channel) return;
    if (voice.serverDeaf !== false || voice.channelId !== this.player.voiceChannel?.id || typeof voice.setDeaf !== "function") return;
    if (!voice.channel.permissionsFor?.(me)?.has(PermissionFlagsBits.DeafenMembers)) return;
    voice.setDeaf(true, auditReason(this.player.guild.id, "deafen")).then(
      () => log.debug(L.voice.serverDeafened({ channel: this._label() })),
      (error: unknown) => {
        if (codeOf(error) !== NOT_IN_VOICE) log.warn(L.voice.serverDeafenFailed({ channel: this._label(), error: messageOf(error) }));
      },
    );
  }

  // 같은 채널에서 서버 헤드셋 끄기가 풀렸다. 봇은 풀지 않으므로 사람이 푼 것이다
  _undeafened(oldState: Partial<Pick<VoiceState, "channelId" | "serverDeaf">>, newState: Partial<Pick<VoiceState, "channelId" | "serverDeaf">>) {
    if (!oldState.channelId || oldState.channelId !== newState.channelId || oldState.serverDeaf !== true || newState.serverDeaf !== false) return;
    if (this.undeafened) return;
    this.undeafened = true;
    log.info(L.voice.serverDeafenUndone({ channel: this._label() }));
  }

  _enterStage(channel: VoiceBasedChannel) {
    if (channel.type !== ChannelType.GuildStageVoice || this.stageTaken === channel.id) return;
    this.stageTaken = channel.id;
    void this._takeStage(channel);
  }

  /**
   * 스테이지에서는 발언자여야 들린다. 멤버 음소거 권한이 있으면 직접 발언자가 되고, 없으면 발언을 요청한다.
   * 모더레이터가 받아 주면 suppress가 풀려 이어 튼다(player.syncHolds). 둘 다 안 되면 알린다
   */
  async _takeStage(channel: VoiceBasedChannel) {
    const me = this.player.guild.members.me;
    const permissions = me ? channel.permissionsFor(me) : null;
    try {
      if (me && permissions?.has(PermissionFlagsBits.MuteMembers)) {
        await me.voice.setSuppressed(false);
        log.info(L.voice.stageSpeaker({ channel: this._label() }));
      } else if (me && permissions?.has(PermissionFlagsBits.RequestToSpeak)) {
        await me.voice.setRequestToSpeak(true);
        log.info(L.voice.stageSpeakRequested({ channel: this._label() }));
        if (this.stageNoticed !== channel.id) this.player.noticeStage("stage-requested");
        this.stageNoticed = channel.id;
      } else {
        log.warn(L.voice.stageCannotSpeak({ channel: this._label() }));
        this.player.noticeStage("stage-cannot-speak");
      }
    } catch (error) {
      log.warn(L.voice.stageSpeakFailed({ channel: this._label(), error: describeError(error) }));
    }
  }

  // 봇이 채널에서 빠졌다. 채널이 없으면 채널 사라짐, 있으면 강제 퇴장. 빠짐 알림이 채널 삭제 알림보다 먼저 올 수 있어 캐시가 아니라 디스코드에 조회한다
  _leftChannel(channelId: string | null) {
    if (this.state === "closed") return;
    this.stop();
    this.state = "closed";
    const closed = this._closeCode();
    this._channelExists(channelId)
      .then(async (exists) => this.player.dispose(exists ? this._outOf(await closed) : CHANNEL_GONE))
      .catch((error: unknown) => log.error(L.voice.leftCleanupFailed(), error));
  }

  // 채널이 아직 있나. 캐시에 없으면 없다. 있으면 디스코드에 조회해 없다는 응답(10003)일 때만 없다(조회하지 못하면 있다고 본다)
  async _channelExists(channelId: string | null) {
    if (!channelId) return true;
    const channels = this.player.guild.channels;
    if (!channels.cache.has(channelId)) return false;
    try {
      return Boolean(await channels.fetch(channelId, { force: true }));
    } catch (error) {
      if (codeOf(error) === UNKNOWN_CHANNEL) return false;
      // 접근 권한 없음(50001)은 채널이 봇에게 숨겨진 것이라 있는 것으로 본다
      if (codeOf(error) === RESTJSONErrorCodes.MissingAccess) log.debug(L.voice.channelFetchFailedAssumeExists({ error: describeError(error) }));
      else log.warn(L.voice.channelFetchFailedAssumeKicked({ channel: this._label(), error: describeError(error) }));
      return true;
    }
  }

  /** 봇이 음성에서 쫓겨났다. 세션을 삭제하고 끝난 패널로 버린다 */
  forcedOut() {
    this._end(FORCED_OUT);
  }

  // 채널이 남아 있는데 빠졌다. 스테이지면 닫힘 코드로 끝남, 쫓겨남을 판별한다
  _outOf(code: number | null) {
    if (this.player.voiceChannel?.type !== ChannelType.GuildStageVoice) return FORCED_OUT;
    if (code === CALL_TERMINATED) return STAGE_ENDED;
    if (code === DO_NOT_RECONNECT) return FORCED_OUT;
    return STAGE_OUT;
  }

  // 빠진 때의 닫힘 코드. 스테이지에서 아직 닫히지 않았으면 닫히기를 기다린다(시간 안에 닫히지 않으면 null)
  _closeCode() {
    if (this.lastCloseCode !== null || this.player.voiceChannel?.type !== ChannelType.GuildStageVoice) return Promise.resolve(this.lastCloseCode);
    return new Promise<number | null>((resolve) => {
      const timer = setTimeout(() => {
        this.closeWaiters = this.closeWaiters.filter((one) => one !== done);
        resolve(null);
      }, this.closeWaitMs);
      const done = (code: number | null) => {
        clearTimeout(timer);
        resolve(code);
      };
      this.closeWaiters.push(done);
    });
  }

  /** 봇의 음성 채널이 사라졌다. 세션을 삭제하고 버린다 */
  channelGone() {
    this._end(CHANNEL_GONE);
  }

  _end(o: Parameters<VoiceHost["dispose"]>[0]) {
    if (this.state === "closed") return;
    this.stop();
    this.state = "closed";
    this.player.dispose(o).catch((error: unknown) => log.error(L.voice.disposeFailed({ reason: asText(o.reason) }), error));
  }

  /**
   * 누가 봇을 다른 채널로 옮겼다. 음성 라이브러리는 상태 패킷으로 목적지를 따라가므로
   * 재연결하지 않고 기록만 맞춘다. 이벤트마다 재연결하면 그 재연결이 또 이벤트를 만들어 채널 사이를 오간다.
   *
   * 다만 라이브러리에 경쟁이 있다. 옮겨지는 순간 음성 서버 연결이 상태 패킷보다 먼저 닫히면 옛 설정으로
   * 다시 참가해 원래 채널로 되돌아간다(@discordjs/voice onNetworkingClose). 대개는 어댑터가 그 요청을 붙잡아 고쳐 보내지만
   * 늦으면 고치지 않은 채 나간다. 방금 옮겨진 곳에서 곧바로 원래 채널로 돌아왔고, 그 직전에 라이브러리가 그 채널로 고치지 않은
   * 참가 요청을 보냈으면 되돌림으로 보고 목적지로 한 번 재연결한다. 사람이 빠르게 되돌린 이동에는 그런 요청이 없다.
   * @returns {boolean} 되돌려 붙었나
   */
  followMove(fromId: string, toChannel: VoiceBasedChannel, now = Date.now()) {
    const player = this.player;
    const where = guildName(player);
    const target = this._bouncedFrom(fromId, toChannel, now);
    if (target) {
      this.lastBounceFix = now;
      this.lastMove = null;
      player.voiceChannel = target;
      log.warn(L.voice.moveBounceFixed({ channel: target.name ?? target.id, guild: where }));
      const connection = player.connection;
      if (connection) connection.rejoin({ channelId: target.id, selfDeaf: connection.joinConfig.selfDeaf, selfMute: connection.joinConfig.selfMute });
      return true;
    }
    this.lastMove = { from: fromId, to: toChannel.id, at: now };
    player.voiceChannel = toChannel;
    log.info(L.voice.channelMoved({ channel: toChannel.name ?? toChannel.id, guild: where }));
    player.movedVoiceStatus(fromId);
    return false;
  }

  // 방금 옮겨진 곳에서 곧바로 원래 채널로 되돌아왔으면 재연결할 목적지. 아니면(또는 막 되돌려 붙었으면) null
  _bouncedFrom(fromId: string, toChannel: VoiceBasedChannel, now: number): VoiceBasedChannel | null {
    const last = this.lastMove;
    if (!last || now - last.at >= MOVE_BOUNCE_MS || last.from !== toChannel.id || last.to !== fromId) return null;
    const sent = this.lastPlainJoin;
    if (!sent || sent.channelId !== toChannel.id || now - sent.at >= MOVE_BOUNCE_MS) return null;
    if (!this.player.connection || now - (this.lastBounceFix ?? -Infinity) < BOUNCE_FIX_GAP_MS) return null;
    const channel = this.player.guild.channels.cache.get(last.to);
    return channel?.isVoiceBased() ? channel : null;
  }

  // ── 정리 ──

  /** 기다림, 복구를 멈춘다(플레이어를 버릴 때). 늦게 돌아온 결과는 버린다 */
  stop() {
    this.gen++;
    this._clearWait();
    this._clearUnstick();
  }

  // 지금 연결을 떼어 비우고 반환한다. 리스너를 먼저 떼어 파기되는 연결이 전이를 알리지 않게 한다
  _detach() {
    const connection = this.player.connection;
    this.player.connection = null;
    connection?.removeAllListeners();
    return connection;
  }

  // 지금 연결을 떼어 파기한다. 붙기에 실패했으면 나가기 요청을 보내고, 재연결 전이면 새 세션이 필요할 때만 보낸다(보내면 디스코드가 봇을 채널에서 뺀다)
  _drop({ leave }: { leave: boolean }) {
    const connection = this._detach();
    if (!connection || connection.state.status === VoiceConnectionStatus.Destroyed) return;
    const status = connection.state.status;
    try {
      connection.destroy(leave);
    } catch (error) {
      // 새 연결로 진행
      log.warn(L.voice.oldConnectionDestroyFailed({ channel: this._label(), status, leave, error: messageOf(error) }));
    }
  }

  /** 나가기 요청을 보내지 않고 이 쪽 연결만 정리한다. 채널에서 빠지는 것은 게이트웨이 세션에 따른다: 정상 종료는 연결을 닫자마자, 프로세스가 죽으면 세션이 끝날 때 디스코드가 뺀다 */
  release(reason: LogText) {
    this.stop();
    this.state = "closed";
    const connection = this._detach();
    if (!connection || connection.state.status === VoiceConnectionStatus.Destroyed) return;
    try {
      connection.destroy(false);
      log.info(L.voice.connectionDestroyed({ channel: this._label(), reason: asText(reason) }));
    } catch (error) {
      log.error(L.voice.connectionDestroyFailed(), error);
    }
  }

  /** 연결을 파기하고 채널에서 나간다. 로그 없이 나가면 왜 나갔는지 나중에 알 수 없으므로 원인을 남긴다 */
  disconnect(reason: LogText = L.voice.reasonCleanup()) {
    this.stop();
    this.state = "closed";
    const connection = this._detach();
    if (!connection) return;
    try {
      // 이미 파기한 연결(채널에서 빠진 뒤 다시 참가하지 않게 파기함)이면 채널에서도 이미 빠졌다
      if (connection.state.status !== VoiceConnectionStatus.Destroyed) connection.destroy();
      log.info(L.voice.channelLeft({ channel: this._label(), reason }));
    } catch (error) {
      log.error(L.voice.connectionLeaveFailed(), error);
    }
  }
}

export { VoiceLink };
export type { VoiceHost, VoiceLib, LinkState, BotStateChange };
