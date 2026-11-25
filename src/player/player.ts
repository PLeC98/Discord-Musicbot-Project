import { AudioPlayerStatus, createAudioPlayer, createAudioResource, joinVoiceChannel, entersState } from "@discordjs/voice";
import { logSourceLabel } from "../rules/text/index.ts";
import logger from "../infra/log/logger.ts";
import { VOLUME_MAX } from "../rules/limits.ts";
import { gainOf } from "../rules/volume-gain.ts";
import * as guildSettings from "../store/guild-settings.ts";
import { encodePool } from "../media/encode-pool.ts";
const log = logger.child({ category: "player" });
// 워치독, 상태 전이는 재생 로그와 섞이면 묻힌다. 대시보드에서도 별도 필터가 생긴다
const wlog = logger.child({ category: "watchdog" });
import * as youtubeSource from "../sources/youtube/index.ts";
import * as genreConfig from "../config/genres.ts";
import { GENRE_DEFAULTS } from "../config/schema/genres.ts";
// 사용자, 대시보드가 일으킨 조작. 워치독 분석에서 "사람이 넘긴 것"과 "봇이 자른 것"을 구분해야 한다
const clog = logger.child({ category: "control" });
// 곡을 못 틀었을 때의 오류. 오류 안내와 같은 분류에 남긴다
const elog = logger.child({ category: "error" });
import { ChannelType, PermissionFlagsBits, type Guild, type GuildTextBasedChannel, type VoiceBasedChannel, type Message, type WebhookClient } from "discord.js";
import type { AudioPlayer, AudioPlayerState, VoiceConnection } from "@discordjs/voice";
import type { QueuedTrack } from "./track.ts";
import type { Loop } from "../rules/loop-cycle.ts";
import type { WarmerDeps } from "./queue-warmer.ts";
import type { AudioSplicer } from "../media/audio-splicer.ts";
import type { Deps as AutoplayDeps } from "../autoplay/route.ts";
import type { StreamOptions } from "../sources/stream-url.ts";
import type { Seeking } from "../sources/youtube/equivalent.ts";

import config from "../config/index.ts";
import * as autoplayRoute from "../autoplay/route.ts";
import { errorKind, messageOf, codedError, codeOf } from "../rules/error-kind.ts";
import { failureScope, servedDirectly, type FailureScope } from "./failure-scope.ts";
import { failureReason } from "../rules/failure-reason.ts";
import { asText, renderLogText, type LogText } from "../infra/log/log-text.ts";
import * as streamUrl from "../sources/stream-url.ts";
import { SponsorSkipper } from "./sponsor-skipper.ts";
import * as embeddedArt from "../sources/embedded-art.ts";
import { applyTags } from "../sources/direct-tags.ts";
import * as equivalent from "../sources/youtube/equivalent.ts";
import * as SponsorBlock from "../sources/sponsor-block.ts";
import { openChunkedStream } from "../media/chunked-stream.ts";
import { openFragmentStream } from "../media/fragment-stream.ts";
import { openDirectInput, type DirectInputOptions } from "../media/direct-input.ts";
import { seekStart } from "../media/seek-start.ts";
import { openInput } from "../media/playback-input.ts";
import { InputHealth } from "../media/input-health.ts";
import { endVerdict, type EndFacts } from "../rules/end-verdict.ts";
import { countDrop, FRESH, MAX_LIVE_REOPENS, MAX_TRACK_RETRIES, PROGRESS_MS, type RetryState } from "../rules/retry-budget.ts";
import * as voiceChannelStatus from "./voice-channel-status.ts";
import { voiceStatusText } from "../rules/voice-status-text.ts";
import { emojiBook } from "../store/app-emoji-book.ts";
import * as audioCache from "../store/audio-cache.ts";
import { VoiceLink } from "./voice-link.ts";
import { PlaybackWatch } from "./playback-watch.ts";
import { IdleLeave } from "./idle-leave.ts";
import { PauseState, type PauseChange } from "./pause-state.ts";
import { holdsOf, listenersIn, listenerIds, type VoiceView } from "../rules/holds.ts";
import { ListeningRecorder } from "./listening-recorder.ts";
import { itemKeyOf } from "../rules/listening-keys.ts";
import { saveAudioMeta } from "../sources/audio-meta.ts";
import { PlaybackState } from "./playback-state.ts";
import { CurrentPlayback } from "./current-playback.ts";
import { GainControl, type TapInfo } from "./gain-control.ts";
import { measureQueue } from "../media/loudness-measure.ts";
import { leaveDeadPin } from "../sources/pinned-fallback.ts";
import * as playerEvents from "./events.ts";
import { prepareStart, resolveSource, commitPlaying, playingKey } from "./start-playback.ts";
import { TrackDownloader, tooLongToCache } from "../media/cache-download.ts";
import { createPlayerSessionId } from "./player-session-id.ts";
import { SessionPersistence } from "./session-mirror.ts";
import { QueueWarmer } from "./queue-warmer.ts";
import * as trackState from "./track-state.ts";
import { spawnFfmpeg } from "../media/ffmpeg/process.ts";
import { transportOf } from "../rules/transport-of.ts";
import { buildFfmpegArgs } from "../media/ffmpeg/args.ts";
import { inputKind } from "../rules/input-kind.ts";
import { audioKeyOf } from "../rules/audio-key-of.ts";
import { capabilities as ffmpegCapabilities } from "../media/ffmpeg/path.ts";
import { bindToGuild, inGuild } from "../infra/guild-context.ts";
import { newSessionAt } from "../infra/gateway-sessions.ts";
import type { Job } from "../infra/process-job.ts";
import { bestEffort } from "../infra/best-effort.ts";
import { logTitle } from "../infra/log/title.ts";
import { sec } from "../infra/log/seconds.ts";
import { L } from "../infra/log/text.ts";

// 재생 상수. .env로 빼지 않는다. 자연스러운 값의 범위가 좁게 정해져 있어
// 사용자가 조정해서 나아질 여지가 없다.
const SWITCH_LEAD_MS = 2000; // 전환 지점을 현재보다 얼마나 앞에 잡는가(캐시 디코더가 뜨는 시간보다 넉넉히)
const LIVE_REOPEN_DELAY_MS = 1000; // 라이브 다시 열기 간격의 단위. 예산을 쓴 횟수에 비례해 늘린다
const FAILED_TRACKS_LIMIT = 3; // 곡이 연달아 이만큼 실패하면 넘기기를 그만두고 그 곡에서 일시정지해 둔다(원인을 모르는 실패, 자동재생이 고른 곡)
const SKIP_NOTICES_IN_ROW = 3; // 곡 탓으로 연달아 넘길 때 하나씩 알리는 수. 넘으면 모았다가 한 번에
const LENGTH_MISMATCH_LOG_MS = 2000; // 저절로 끝난 위치가 길이와 이만큼 넘게 다르면 남긴다
// 재생 중 패킷 공급이 끊겨도 이만큼(20ms 프레임 500개 = 10초) 버틴다. 라이브러리 기본은 5(0.1초).
// 입력 층(청크 스트림 이어받기, HLS 재접속, 직접 링크 본문 무응답)이 이보다 먼저 결론 내게 둔다.
// 이 값을 넘으면 플레이어가 멈추고 곡 끝 판정이 "패킷 공급이 끊겨 멈춤"으로 그 위치부터 다시 연다
const MAX_MISSED_FRAMES = 500;
const DIRECT_BODY_IDLE_MS = 6000; // 직접 링크를 틀 때 본문 무응답 한도
// 무음을 내보내는 멈춤(무음 프레임 5개 = 100ms)이 이만큼 지나도 Idle에 닿지 못하면(그새 일시정지 등) 바로 멈춘다
const SILENT_STOP_CAP_MS = 500;
// 일시정지가 이만큼 이어지면 스트림을 휴면시킨다(프로세스 해제). 짧으면 사람의 ▶ 가 자주 늦고, 이득은 오래 멈춘 상주 자리에서 쌓인다
const REST_AFTER_MS = 10 * 60_000;

/** play()의 결과. 못 틀었으면 원인(code), 예외를 던졌으면 그 오류 */
type PlayResult = { ok: true; track: QueuedTrack | null } | { ok: false; code: "queue-empty" | "live-ended" | "live-upcoming" | "disposed" | "superseded" | "bot-shutting-down"; error?: undefined } | { ok: false; code: "play-failed" | "live-reopen-failed" | "parked" | "voice-failed"; error: unknown };
/** 그 곡에서 일시정지해 둔 이유. environment: 다음 곡도 안 되는 실패, failures: 원인을 모르는 연속 실패(count 곡), dropped: 들리던 곡이 끊겨 다시 열지 못함 */
type ParkReason = { kind: "environment"; error: unknown } | { kind: "failures"; count: number; error?: undefined } | { kind: "dropped"; error?: unknown };

// 끊긴 라이브를 다시 열었는데 라이브가 아니다(방송이 끝나 다시보기가 됐다)
const endedLive = (liveReopen: boolean, transport: { live: boolean }) => liveReopen && !transport.live;

// 기다리는 사이에 플레이어가 버려졌거나 다른 재생이 시작했다(위치 이동 중의 음성 복구, 연달아 넘기기). 다른 재생이면 곡과 소리, 단계는 그쪽 것이다. 둘 다 아니면 null
function overtaken(player: Pick<Player, "lifecycle" | "_playGen">, gen: number): PlayResult | null {
  if (player.lifecycle.disposed) return { ok: false, code: "disposed" };
  return gen === player._playGen ? null : { ok: false, code: "superseded" };
}

// voice에 넘기지 못한 리소스를 destroy 한다. 넘긴 것은 voice가 교체, Idle 때 destroy 한다
function dropUnplayed(player: Pick<Player, "_trackLabel">, pb: CurrentPlayback | null) {
  const resource = pb?.resource;
  if (!pb || !resource || resource.audioPlayer) return;
  try {
    resource.playStream.destroy();
  } catch (error) {
    log.warn(L.player.unplayedOutputDestroyFailed({ track: player._trackLabel(pb.track), input: pb.input?.kind ?? "?", viaSuffix: pb.transport ? `(${pb.transport.via})` : "", error: messageOf(error) }));
  }
}

// 곡이 어떻게 끝났나. dropped: 사고로 끊겼다, live: 그중 라이브가 끊긴 것
type EndShape = { playedMs: number; label: string; dropped: boolean; live: boolean; why: LogText; cause?: string | null };

// 끝 판정에 넘길 사실. 판정은 rules/end-verdict
function endFactsOf(pb: CurrentPlayback | null, reason: string, positionMs: number): EndFacts {
  const live = Boolean(pb?.live);
  const input = pb?.input;
  return {
    reason,
    live,
    streamEnded: streamEndedOf(pb),
    broken: input?.broken ?? null,
    exitCode: input?.exitCode ?? null,
    positionMs,
    lengthMs: live ? null : (pb?.lengthMs ?? null),
  };
}

// 라이브러리는 Idle로 가며 재생 스트림을 부순다. 끝까지 읽힌 스트림은 부서져도 끝난 것으로 남는다
const streamEndedOf = (pb: CurrentPlayback | null) => pb?.resource?.playStream?.readableEnded ?? true;

// 패킷 공급이 끊겨 멈췄을 때 남길 입력 상태. 버티는 시간(MAX_MISSED_FRAMES)이 맞는지 볼 근거다.
// 입력이 마지막으로 들어온 때는 스트림, 주소 분기만 적는다(파일과 캐시 전환 뒤에는 없다)
function starvedDetail(pb: CurrentPlayback | null) {
  const input = pb?.input;
  const tracked = input && !input.cacheSwitch && pb.inputProgressAt;
  const parts: Array<LogText> = [L.player.starvedInput({ kind: input?.kind ?? "?" })];
  if (tracked) parts.push(L.player.starvedInputQuiet({ seconds: sec(Date.now() - tracked) }));
  const detail = input?.detail();
  if (detail) parts.push(detail);
  // 워커가 늦거나 멈춘 것을 입력 탓으로 읽지 않게 출력 쪽도 적는다
  const out = pb?.output?.describe();
  if (out) parts.push(L.player.outputDetail({ worker: out.worker, inflight: out.inflight, oldestSeconds: out.oldestMs === null ? null : sec(out.oldestMs), ready: out.ready, depth: out.depth }));
  return parts.map(asText).join(" · ");
}

// 채널 알림을 못 보낸 것(권한, 삭제된 채널)은 재생을 막지 않는다
const noticeFailed = (player: Pick<Player, "guild" | "textChannel">, notice: string) => (error: unknown) => log.warn(L.player.noticeSendFailed({ notice, guild: guildLabel(player), channel: player.textChannel?.id ?? "?", error: withCode(error) }));
const guildLabel = (player: Pick<Player, "guild">) => `${player.guild.name} (${player.guild.id})`;
const withCode = (error: unknown) => {
  const code = codeOf(error);
  return code === undefined ? messageOf(error) : L.player.errorWithCode({ error: messageOf(error), code });
};
function writeVoiceStatus(player: Pick<Player, "guild" | "voiceChannel" | "updateVoiceStatus">, status: string) {
  const channel = player.voiceChannel?.id;
  player.updateVoiceStatus(status).catch((error: unknown) => {
    // 채널이 방금 삭제됐으면(10003) 쓸 곳이 없다. 나머지는 남긴다
    if (codeOf(error) === 10003) return;
    log.warn(L.player.voiceStatusUpdateFailed({ guild: guildLabel(player), channel: channel ?? "?", error: withCode(error) }));
  });
}
function clearVoiceStatus(player: Pick<Player, "guild" | "voiceChannel" | "updateVoiceStatus">) {
  const channel = player.voiceChannel?.id;
  const connected = Boolean(channel) && player.guild.members?.me?.voice?.channelId === channel;
  player.updateVoiceStatus("").catch((error: unknown) => {
    // 채널이 삭제됐거나(10003) 이미 나간 채널이라 채널 관리 권한이 없으면(50013) 지울 상태도 없다. 나머지는 남긴다
    const code = codeOf(error);
    if (code === 10003 || (code === 50013 && !connected)) return;
    log.warn(L.player.voiceStatusClearFailed({ guild: guildLabel(player), channel: channel ?? "?", connected: connected ? "y" : "n", error: withCode(error) }));
  });
}
const refreshPanel = (player: Player, content: LogText) => playerEvents.refresh(player).catch((error: unknown) => log.warn(L.player.panelRefreshFailed({ guild: guildLabel(player), content, error: messageOf(error) })));

/** 다운로드가 고칠 수 있는 곡 정보 */
const infoOf = (track: QueuedTrack) => ({ title: track.title, artist: track.artist, album: track.album, duration: track.duration });

// 바깥 경계: 음성 라이브러리, ffmpeg, 청크 스트림, HTTP, 직접 링크, 스트림 주소. 기본은 진짜다.
// 음성 연결, 세션 저장, 대기열 미리 다운로드, 캐시 다운로더를 만드는 함수와 동등물, SponsorBlock 조회도 여기 둔다.
// 테스트는 생성자에 가짜를 넘기거나, 플레이어를 직접 만들지 않는 경로(명령, 곡 추가)에서는 useBoundary로 기본을 바꾼다
const REAL = {
  createAudioPlayer,
  createAudioResource,
  openEncoder: encodePool.open.bind(encodePool),
  encoderAvailable: () => encodePool.available(),
  spawnFfmpeg,
  ffmpegCapabilities,
  openChunkedStream,
  seekStart,
  openFragmentStream,
  fetch: (url: string, init: RequestInit) => fetch(url, init),
  sleep: (ms: number) => new Promise<void>((done) => setTimeout(done, ms)),
  // 재생은 본문 무응답을 짧게 본다. 플레이어가 버티는 10초(MAX_MISSED_FRAMES)보다 먼저 끊겨 곡 끝 판정이 입력 깨짐으로 다시 연다
  directStream: (url: string, opts: DirectInputOptions) => openDirectInput(url, { ...opts, bodyIdleMs: DIRECT_BODY_IDLE_MS }),
  getStream: (track: Seeking & { platform?: string | null }, options?: Partial<StreamOptions>) => streamUrl.getStream(track, options),
  joinVoiceChannel,
  entersState,
  newSessionAt,
  createVoice: (player: Player) => new VoiceLink(player, player.io),
  createPersistence: (player: Player) => new SessionPersistence(player),
  createWarmer: (player: Player, deps: WarmerDeps) => new QueueWarmer(player, deps),
  createDownloader: (player: Player) => new TrackDownloader(player),
  createRecorder: (player: Player) => new ListeningRecorder({ guildId: player.guild.id, isPublic: (channelId) => everyoneSees(player.guild, channelId) }),
  findEquivalent: (track: QueuedTrack, opts?: { skipPin?: boolean }) => equivalent.findYouTubeEquivalent(track, opts),
  sponsorFor: (track: QueuedTrack, guildId: string) => SponsorBlock.forTrack(track, guildId),
  pickAutoplay: (cfg: Parameters<typeof autoplayRoute.pickTrack>[0], recent: Parameters<typeof autoplayRoute.pickTrack>[1], deps?: AutoplayDeps) => autoplayRoute.pickTrack(cfg, recent, deps),
};
type Boundary = typeof REAL;

// 청취 기록의 음원 메타데이터: 직접 링크 곡의 파일 태그(곡 정보로 쓰지 않는 연도, 장르, ISRC까지). 태그가 하나도 없으면 남기지 않는다
function recordFileTags(track: QueuedTrack | undefined, tags: embeddedArt.Found["tags"]) {
  const key = track ? itemKeyOf(track.audioUrl) : null;
  if (!track || !key) return;
  const raw = { v: 1, title: tags.title, artist: tags.artist, album: tags.album, year: tags.year ?? null, genre: tags.genre ?? null, isrc: tags.isrc ?? null };
  if (Object.values(raw).every((v) => v === null || v === 1)) return;
  saveAudioMeta({ key, platform: track.platform, title: track.title || null, uploader: track.artist ?? null, uploaderId: null, thumbnail: track.thumbnail ?? null, lengthMs: null, kind: track.isLive ? "radio" : "file", seenAt: Date.now() }, raw, "file-tags");
}

// 그 음성 채널에 있는데 멤버 캐시에 없는 사람. 개인 청취 기록을 켠 사람은 사람이 분명하니 헤드셋을 끄지 않았으면 듣는 사람(ids)에 넣고,
// 나머지는 봇인지 몰라 수만 센다(unknown)
function uncachedIn(guild: Guild, channelId: string, optedIn: (userId: string) => boolean) {
  const ids: string[] = [];
  let unknown = 0;
  for (const state of guild.voiceStates?.cache.values() ?? []) {
    if (state.channelId !== channelId || state.member) continue;
    if (!optedIn(state.id)) unknown++;
    else if (!state.selfDeaf && !state.serverDeaf) ids.push(state.id);
  }
  return { ids, unknown };
}

// 그 음성 채널이 @everyone에게 보이나(권한 덮어쓰기까지 반영). 채널이나 역할을 모르면 false
function everyoneSees(guild: Guild, channelId: string) {
  const everyone = guild.roles?.everyone;
  const channel = guild.channels?.cache.get(channelId);
  return Boolean(everyone && channel?.permissionsFor(everyone)?.has(PermissionFlagsBits.ViewChannel));
}

// 여는 중이고 그 재생의 소리를 아직 오디오 플레이어에 넘기지 않았다. 이때 온 끝 요청은 적어 두었다가 연 뒤에 건다(같은 재생에서는 먼저 온 것이 이긴다).
// play()가 끝 원인을 지우고, 이때 멎은 옛 소리의 Idle은 끝으로 보지 않는다(onAudioIdle). 넘긴 뒤(세션 저장을 기다리는 사이)는 보통처럼 멈춘다.
// 소리가 없으면 멈출 것이 없어 true. 옛 소리가 붙어 있으면(위치 이동, 음성 복구의 재개) false, 부른 쪽이 그 소리를 바로 멈춘다
function deferWhileStarting(player: Pick<Player, "lifecycle" | "audioPlayer" | "_playGen" | "_handedGen" | "_endWhileStarting" | "currentTrack">, reason: string) {
  if (!player.lifecycle.starting || player._handedGen === player._playGen) return false;
  if (player._endWhileStarting?.gen !== player._playGen) player._endWhileStarting = { reason, gen: player._playGen, track: player.currentTrack };
  return player.audioPlayer.state.status === AudioPlayerStatus.Idle;
}

// 연 소리의 음원을 재생에 적는다(캐시 폴백이 다른 음원의 파일로 끝났을 수 있다). 파일로 틀면 그 파일을 지킨다.
// 키를 모르면 보호는 그대로 둔다(키 없이 걸면 그 서버의 보호가 풀린다)
function settleAudio(guildId: string, pb: CurrentPlayback, source: Parameters<typeof playingKey>[0]) {
  pb.audioKey = playingKey(source, pb.cacheFile, pb.track);
  if (pb.cacheFile && pb.audioKey) audioCache.protect(guildId, pb.audioKey);
}

// 끝 처리가 다음 곡을 고를 때 쓰는 끝 원인. 다시 여는 동안 받은 이전 곡, 넘기기가 있으면 그것이다(이전 곡이면 대기열을 이미 되감아 다 튼 곡으로 기록하지 않는다)
const reasonAfter = (player: Partial<Pick<Player, "_endInstead">>, reason: string) => player._endInstead ?? reason;
/**
 * 플레이어가 왜 끝났나(dispose). 끝난 패널의 끊김 안내(cause), 끝 알림(disposed)을 듣는 쪽이 가른다.
 * 사람이 끝냄: stop, leave. 기다리다 나감: queue-drained, alone-timeout. 디스코드 쪽: kicked, stage-ended, stage-disconnect, channel-gone, voice-lost, guild-gone, operator-leave, dashboard-leave.
 * 세션을 남기고 버림: connect-failed, restore-failed, adopt-failed, replaced(새 플레이어가 곧 선다). 오류: fault(되풀이되어 멈춤), fault-cleared(곡 없이 정리), fault-restart(곧 복원한다)
 */
type PlayerEnd = "stop" | "leave" | "queue-drained" | "alone-timeout" | "kicked" | "stage-ended" | "stage-disconnect" | "channel-gone" | "voice-lost" | "guild-gone" | "operator-leave" | "dashboard-leave" | "connect-failed" | "restore-failed" | "adopt-failed" | "replaced" | "fault" | "fault-cleared" | "fault-restart";
/** 갭리스 전환에서 스플라이서에게 묻고 부르는 필드 */
type Switchable = Pick<AudioSplicer, "destroyed" | "switchPending" | "emittedMs" | "slips" | "planSwitch"> & { once(event: "switched", listener: (ms: number) => void): unknown };
let defaultBoundary: Boundary = REAL;

/** 재생 패널. 웹훅으로 올렸으면 API 메시지 모양(channel_id), 채널로 보냈으면 Message */
type PanelMessage = Message | { id: string; channel_id: string };
/** 재생 패널을 올린 웹훅. 고치고 삭제하는 것만 */
type PanelHook = Pick<WebhookClient, "editMessage" | "deleteMessage">;

class Player {
  guild: Guild;
  textChannel: GuildTextBasedChannel | null;
  voiceChannel: VoiceBasedChannel | null;
  io: Boundary;
  audioPlayer: AudioPlayer;
  connection: VoiceConnection | null;
  playback: CurrentPlayback | null;
  // trackState.init이 채운다
  currentTrack!: QueuedTrack | null;
  queue!: QueuedTrack[];
  previousTracks!: QueuedTrack[];
  volume: number;
  loop: Loop;
  /** 끄면 false, 켜면 장르 이름 */
  autoplay: string | false;
  // 화면(ui)이 채우는 패널
  nowPlayingMessage: PanelMessage | null;
  nowPlayingWebhook?: PanelHook | null;
  sessionId: string;
  /** 멈춘 이유. 멈추는 쪽이 _stopWith로 적고 끝 처리(Idle)가 가져간다 */
  _endReason: string | null;
  /** 끊긴 곡을 다시 연 예산(_retryTrack의 것). rules/retry-budget */
  retry: RetryState;
  /** 연달아 실패한 곡 수. 소리를 낸 곡이 끝나면 0 */
  failedTracks: number;
  /** 연달아 실패한 곡(로그용). 실패 수와 같이 비운다 */
  failedLabels: string[] = [];
  /** 자동재생이 고른 곡이 연달아 실패한 수(갈래와 상관없이). 소리를 낸 곡이 끝나면 0 */
  autoplayFailures = 0;
  /** 곡 탓으로 연달아 넘긴 수, 그중 알리지 않고 모은 수. 소리가 나기 시작하면 모은 것을 한 번에 알린다 */
  skippedInRow = 0;
  skippedQuiet = 0;
  /** 그 곡에서 일시정지해 두기(park) 전에 사람이 이미 일시정지했나. 일시정지해 둔 곡을 떠날 때 일시정지를 되돌릴지 정한다 */
  _parkedOverUserPause = false;
  /** 일시정지해 둔 곡을 재생 버튼으로 다시 여는 중(대시보드가 그 사이에도 곡을 보이게) */
  _retryingParked = false;
  /** play()의 세대. 끝 정리는 자기 세대가 마지막일 때만 한다(겹친 play의 정리가 새 것의 단계, 보호를 지우지 않게) */
  _playGen = 0;
  _handedGen = 0; // 소리를 오디오 플레이어에 넘긴 재생의 세대(commitPlaying)
  /** 끝 처리 중에 끝난 곡(그 처리가 막 튼 다음 곡). 그 처리가 끝나면 이어서 처리한다 */
  _laterEnd: { reason: string; playback: CurrentPlayback } | null = null;
  /** 끝 처리 안에서 끊긴 라이브를 다시 열다 실패했을 때, 여는 중에 들어온 끝 요청의 원인(버리지 않고 둠). 끝 처리가 이 원인으로 다음 곡을 고름 */
  _endInstead: string | null = null;
  /** 곡 끝 처리가 걸려 있다(Idle 뒤 다음 틱에 돈다). untilSwitched가 본다 */
  _endScheduled = false;
  _endWhileStarting: { reason: string; gen: number; track: QueuedTrack | null } | null = null; // 여는 중에 온 끝 요청과 그때의 곡. 연 뒤에 건다(_stopWith)
  restAfterMs = REST_AFTER_MS; // 테스트가 줄인다
  _restTimer: NodeJS.Timeout | null = null;
  _waking = false; // 휴면 중인 곡의 스트림을 다시 여는 중(wake). 화면이 곡을 보이게
  _halting = false; // 24/7 자리의 정지(stopStaying). 지금 곡의 끝에서 다음 곡, 반복, 자동재생으로 잇지 않는다
  /** 무음을 내보내며 멈추는 중(Idle 전). 상한이 지나면 바로 멈춘다 */
  _silentStop: NodeJS.Timeout | null = null;
  /** 걸린 곡 끝 처리가 끝나기를 기다리는 쪽 */
  _endWaiters = new Set<() => void>();
  /** 연달아 실패해 멈춰도 텍스트 채널에 알리지 않는다(세션을 복원하는 /join이 명령 응답으로 말하는 동안) */
  quietFailures = false;
  /** 곡 추가가 쉬던 플레이어에 첫 곡을 트는 동안. 틀지 못해도 대기열 소진으로 끝내지 않는다(추가할 곡이 아직 남았다). 끝은 곡 추가 쪽이 맡는다 */
  finishByCaller = false;
  lifecycle: PlaybackState;
  heldPositionMs: number;
  /** 멈춤: 사람의 뜻과 지금 음성 상태에서 계산한 억제 사유. 밖에서는 이것의 메서드와 syncHolds로만 바꾼다 */
  pause: PauseState;
  voice: VoiceLink;
  watch: PlaybackWatch;
  idle: IdleLeave;
  downloader: TrackDownloader;
  persistence: SessionPersistence;
  trackSink: SessionPersistence;
  /** 설정 필드(볼륨, 반복, 자동재생, 멈춤, 채널)가 바뀌면 알릴 곳. 무엇을 언제 쓸지는 받는 쪽(세션 저장)이 정한다. 복원은 DB에서 읽은 값이라 알리지 않는다 */
  settingsSink: { onSettingsChanged(): void } | null;
  warmer: QueueWarmer;
  sponsorSkipper: SponsorSkipper;
  recorder: ListeningRecorder;
  /** 볼륨 정규화의 게인 조절기 */
  gain: GainControl;
  _retryTrack?: QueuedTrack | null;
  _autoplayPicking?: boolean;
  /** 자동재생 길 찾기의 바깥 경계. 테스트만 넘긴다 */
  autoplayDeps?: AutoplayDeps;

  constructor(guild: Guild, textChannel: GuildTextBasedChannel | null, voiceChannel: VoiceBasedChannel | null, boundary: Partial<Boundary> = {}) {
    this.guild = guild;
    this.textChannel = textChannel;
    this.voiceChannel = voiceChannel;
    this.io = { ...defaultBoundary, ...boundary };

    this.audioPlayer = this.io.createAudioPlayer({ behaviors: { maxMissedFrames: MAX_MISSED_FRAMES } });
    this.connection = null;
    this.playback = null; // 지금 트는 한 번(CurrentPlayback). 곡이 바뀌면 버린다

    // 대기열 관리. 현재곡, 대기열, 기록은 trackState로만 바꾼다
    trackState.init(this);
    // 사람이 바꾸는 재생 설정. 세션에 저장되어 다시 시작할 때 돌아온다
    this.volume = guildSettings.resolveVolume(guild.id); // 이 서버에서 마지막으로 정한 볼륨
    this.loop = false;
    this.autoplay = false;

    this.nowPlayingMessage = null; // 이 재생의 패널 메시지

    // 이 재생의 라벨. 패널 버튼에 실어 지난 재생의 버튼을 구분한다
    this.sessionId = createPlayerSessionId();

    // 곡 끝, 다시 열기, 연달아 실패의 상태
    this._endReason = null;
    this.retry = FRESH;
    this.failedTracks = 0;
    this.lifecycle = new PlaybackState(() => this._trackLabel()); // 재생 단계와 끝 처리 중인가
    this.heldPositionMs = 0; // 재생이 없을 때(복원 직후 등) 알려 줄 위치

    // 소리가 멈춰 있어야 하나는 사람의 뜻과 억제 사유로 계산한다(paused)
    this.pause = new PauseState(
      () => this.audioPlayer,
      (change) => this._pauseChanged(change),
    );

    // 협력 모듈. 각자 자기 상태와 타이머를 가진다
    this.gain = new GainControl({ isOn: () => this._normalizing(), measure: (key) => measureQueue.request(key, { current: true }) });
    this.voice = this.io.createVoice(this);
    this.watch = new PlaybackWatch(this); // 넘침 안전망, 버퍼링 감시, 멎음 감시
    this.idle = new IdleLeave(this); // 혼자 남음, 틀 게 없음 퇴장
    this.downloader = this.io.createDownloader(this);
    this.persistence = this.io.createPersistence(this);
    this.trackSink = this.persistence; // trackState가 바뀐 것을 저장으로 알린다
    this.settingsSink = this.persistence; // 설정이 바뀐 것도
    this.warmer = this.io.createWarmer(this, {
      // 다음 곡 미리 다운로드. 실행한 프로세스가 이 서버의 작업으로 적히게 문맥을 붙인다(예열 루프는 대시보드 요청에서 시작될 수도 있다)
      warm: (track) => {
        const before = infoOf(track);
        return inGuild(this.guild.id, () => this.downloader.warm(track), "prefetch").then((done) => {
          if (this._noteTrackInfo(track, before)) void refreshPanel(this, L.player.panelPrefetchInfo());
          return done;
        });
      },
      wantArt: (tracks) => embeddedArt.want(tracks),
      wantLoudness: (tracks) => {
        if (!this._normalizing()) return;
        for (const track of tracks) {
          const key = audioKeyOf(track.audioUrl);
          if (key) measureQueue.request(key);
        }
      },
      isCached: (track) => this.downloader.isCached(track),
      isBusy: (track) => TrackDownloader.isDownloading(this.downloader.trackFilePath(track)),
      keyOf: (track) => audioKeyOf(track?.audioUrl),
      setProtection: (guildId, keys) => audioCache.setQueuedKeys(guildId, keys),
    });
    this.sponsorSkipper = new SponsorSkipper(this);
    this.recorder = this.io.createRecorder(this); // 청취 기록

    this._listenToAudioPlayer();
  }

  /** 이 서버의 볼륨 정규화 켜짐 여부(프레임마다 부르므로 메모리에서 읽는다) */
  _normalizing() {
    return guildSettings.resolveNormalize(this.guild.id);
  }

  _listenToAudioPlayer() {
    // 오디오 플레이어는 라이브러리가 쏜다. 리스너를 이 서버의 문맥에 묶어 새어 나온 오류가 이 서버로 돌아오게 한다(infra/guild-context)
    const own = <A extends unknown[]>(fn: (...args: A) => void) => bindToGuild(this.guild.id, fn);

    this.audioPlayer.on(
      AudioPlayerStatus.Playing,
      own(() => {
        // pause()는 재생 중일 때만 적용된다. 버퍼링 중에 걸린 멈춤은 재생으로 넘어오는 이 순간에 건다.
        // 멈추면 Paused 리스너가 음성 채널 상태를 고친다(여기서도 고치면 곡마다 두 번 쓴다)
        this.pause.apply();
        if (!this.paused) this._showTrackInVoiceStatus();
      }),
    );

    this.audioPlayer.on(
      AudioPlayerStatus.Paused,
      own(() => this._showTrackInVoiceStatus()),
    );

    this.audioPlayer.on(
      AudioPlayerStatus.Idle,
      own(() => this.onAudioIdle("idle")),
    );

    // 내장 방어(maxMissedFrames)는 Playing 중에만 돈다. Buffering에서 멈추면 시작 워치독이 깨운다.
    // 전이 자체는 정상 동작이라 debug, 버퍼링이 3초를 넘기면 warn.
    this.audioPlayer.on(
      "stateChange",
      own((oldState: AudioPlayerState, newState: AudioPlayerState) => this._onAudioState(oldState, newState)),
    );

    // 오디오 플레이어의 오류는 재생 스트림(음원) 쪽이다. 음성 연결 쪽은 연결의 오류, 전이로 온다(voiceLink).
    // 오디오 플레이어는 이것을 알린 뒤 Idle로 가므로 끝 원인만 적어 둔다. 곡 끝 처리가 같은 곡을 끊긴 곳에서 다시 연다(_recoverDrop).
    // 스트림 중단이라 debug이고, 오류 메시지는 재생에 적어 두고 다시 열기나 복구 실패 줄이 원인으로 싣는다
    this.audioPlayer.on(
      "error",
      own((error: Error) => {
        log.debug(L.player.playStreamError({ track: this._trackLabel(), error: messageOf(error) }));
        if (!this._endReason && this.playback) this.playback.streamError = messageOf(error);
        this._endReason ??= "stream-error";
      }),
    );
  }

  _onAudioState(oldState: AudioPlayerState, newState: AudioPlayerState) {
    if (oldState.status === newState.status) return;
    if (newState.status === AudioPlayerStatus.Idle) this.watch.armIdle();

    if (oldState.status === AudioPlayerStatus.Buffering) {
      const heldMs = this.watch.bufferingSince ? Date.now() - this.watch.bufferingSince : null;
      this.watch.stopBuffering();
      if (heldMs !== null) {
        const line = L.watchdog.bufferingTransition({ status: newState.status, track: this._trackLabel(), seconds: sec(heldMs) });
        if (heldMs >= 3000) wlog.warn(L.watchdog.bufferingSlow({ transition: line }));
        else wlog.debug(line);
      }
      return;
    }

    wlog.debug(L.watchdog.playerStateChanged({ from: oldState.status, to: newState.status, track: this._trackLabel() }));

    if (newState.status === AudioPlayerStatus.Buffering) this.watch.startBuffering();
  }

  // ── 음성 연결. 연결 상태와 복구는 voice(VoiceLink)가 가진다 ──

  /** 지금 재생의 오디오 리소스. 없으면 null */
  get resource() {
    return this.playback?.resource ?? null;
  }

  /** 지금 곡이 라이브인가. 틀고 있으면 이번 재생의 답, 아직 모르면 추가할 때의 답 */
  get isLive() {
    const pb = this.playback;
    if (pb && pb.track === this.currentTrack && pb.isLive != null) return pb.isLive;
    return Boolean(this.currentTrack?.isLive);
  }

  /** 지금 곡의 SponsorBlock 구간, 하이라이트. 틀고 있을 때만 있다 */
  get sponsor() {
    const pb = this.playback;
    return pb && pb.track === this.currentTrack ? pb.sponsor : null;
  }

  /** play()가 곡을 여는 중인가(자동 스킵, 대시보드 탐색이 끼어들지 않게 본다) */
  get isPlayStarting() {
    return this.lifecycle.starting;
  }

  /** 음성 연결을 자체적으로 복구하는 중인가(바깥의 복구 감시가 방해하지 않게 본다) */
  get isVoiceRecovering() {
    return this.voice?.isRecovering ?? false;
  }

  /** 음성 연결이 복구됐다(voice가 알린다). 끊긴 위치에서 다시 튼다. 못 틀면 곡을 오류로 끝낸다 */
  async onVoiceRecovered() {
    // 실패로 일시정지해 둔 곡은 다시 열지 않는다(다시 트는 것은 사람의 ▶). 휴면 중인 곡은 깨우기가 연다(바로 앞의 syncHolds가 이미 깨웠을 수 있다)
    // 바로 앞의 syncHolds가 깨우기 시작했으면 그 열기가 맡는다(두 번 열지 않게). 깨우기가 끝난 뒤 실패했으면 다시 연다
    if (!this.currentTrack || this.lifecycle.released || this._waking) return;
    try {
      await this.play(this.getCurrentTime(), { continued: true });
    } catch (error) {
      log.error(L.player.resumeFailed(), error);
      await this.onTrackEnd("error");
    }
  }

  // ── 재생. 단계는 startPlayback, 소리를 여는 것은 media/playback-input ──────

  /**
   * @param seekMs  곡 안의 시작 위치
   * @param o.continued  같은 곡을 이어 튼다(위치 이동, 끊김 복구, 세션 복원). 재생 횟수에 세지 않는다
   * @param o.liveReopen  끊긴 라이브를 다시 연다. 라이브가 아니면(방송이 끝나 다시보기가 됐다) 틀지 않고 live-ended,
   *                      열지 못하면 남기거나 알리지 않고 live-reopen-failed를 돌려준다. 끝 처리(_recoverDrop)가 다음 곡으로 넘긴다
   */
  async play(seekMs = 0, { continued = false, liveReopen = false }: { continued?: boolean; liveReopen?: boolean } = {}): Promise<PlayResult> {
    // 재진입 가드. play()가 셋업(스트림/다운로드) 중일 때 워처의 자동 스킵 seek가
    // 겹쳐 들어오면 비캐시 곡의 재생이 깨진다. starting 동안 워처는 발동을 미룬다.
    this.lifecycle.to("starting");
    this._cancelRest(); // 새로 여는 소리는 연 뒤에 다시 잰다
    const gen = ++this._playGen;
    let pb: CurrentPlayback | null = null;
    try {
      const start = await prepareStart(this, seekMs);
      if (!start.ok) return start;
      // 기다리는 동안 버려졌거나(stop, leave) 다른 재생이 시작했으면 새 소리를 열지 않는다
      const late = overtaken(this, gen);
      if (late) return late;

      // 새 재생. 위치 재개는 직전 재생이 남긴 스트림 정보를 쓴다(같은 곡일 때만)
      this._endReason = null;
      const previous = this.playback;
      // 틀 곡은 prepareStart가 정했다
      const current = this.currentTrack;
      if (!current) return { ok: false, code: "queue-empty" };
      pb = this.playback = new CurrentPlayback(current, { startOffsetMs: start.startMs });
      const opening = pb; // 아래 콜백은 let의 좁힌 형식을 이어받지 못한다
      this.heldPositionMs = start.startMs;
      const track = pb.track;

      const open = () => this._openSource(opening, start.startMs, previous, { liveReopen, continued });
      const opened = await open().catch(async (error: unknown) => {
        // 직접 지정한 음원이 여는 순간 사라졌으면(직접 링크는 여기서야 연다) 이번 재생은 지정을 건너뛰고 다시 찾아 한 번 더.
        // 스트림 주소로 여는 음원(유튜브, 사운드클라우드)은 sources/stream-url이 이미 했다
        if (!(await leaveDeadPin(track, error, { findYouTubeEquivalent: (t, o) => this.io.findEquivalent(t as QueuedTrack, o) }))) throw error;
        return open();
      });
      if (!opened) return { ok: false, code: "live-ended" };
      const { source, input } = opened;
      if (!input.resource) throw codedError("stream-failed", L.player.audioResourceFailed());
      pb.resource = input.resource;
      pb.output = input.output ?? null;
      pb.tap = input.tap ?? null;
      pb.cacheFile = input.cacheFile;
      settleAudio(this.guild.id, pb, source);
      pb.input = input.health;
      const stale = overtaken(this, gen);
      if (stale) {
        dropUnplayed(this, pb);
        return stale;
      }

      await commitPlaying(this, pb, source, { continued, liveReopen, gen });
      // 넘기는 사이에 버려졌거나(넘긴 리소스는 정리가 destroy 했다) 다른 재생이 시작했다. 넘기지 못한 소리는 버린다(넘긴 것은 그대로 둔다)
      const lost = overtaken(this, gen);
      if (lost) {
        dropUnplayed(this, pb);
        return lost;
      }
      this.lifecycle.to("playing");
      this._tellSkipped();
      this._armRest(); // 멈춘 채 열었으면(멈춘 채 넘기기, 위치 이동, 복원) 여기서부터 잰다
      this._takeEndWhileStarting(gen);
      return { ok: true, track: this.currentTrack };
    } catch (error) {
      return await this._playFailed(error, liveReopen, pb, { at: seekMs, continued });
    } finally {
      // 틀지 못하고 나왔다(대기열이 비었거나 라이브가 끝났거나 실패). 캐시 파일을 찾으며 건 보호도 푼다.
      // 실패 처리가 다음 곡을 틀었으면 그쪽 단계가 이미 섰고 보호도 그 곡의 것이다
      this._closeStart(gen);
    }
  }

  // 틀지 못하고 나왔다. 캐시 파일을 찾으며 건 보호를 풀고 쉬는 단계로. 그사이 다른 play()가 시작했으면(세대가 다르다) 그쪽의 단계, 보호라 건드리지 않는다
  _closeStart(gen: number) {
    // 열지 못했으면 여는 중에 온 끝 요청은 버린다. 실패 처리가 이미 다른 곡으로 넘겼다(두 번 넘기지 않게). 연 경우는 이미 걸었다.
    // 그 곡에서 일시정지해 뒀으면 마저 건다. 이전 곡, 점프는 대기열을 먼저 옮겨 두어, 버리면 옮긴 대기열만 남는다
    const pending = this._endWhileStarting?.gen === gen ? this._endWhileStarting : null;
    if (pending) this._endWhileStarting = null;
    if (pending && this.currentTrack === pending.track) {
      if (this.lifecycle.parked) this._stopWith(pending.reason);
      else if (this.lifecycle.ending) this._endInstead = pending.reason;
    }
    if (!this.lifecycle.starting || gen !== this._playGen) return;
    this.releaseAudioProtection();
    this.lifecycle.to("idle", L.watchdog.startFailed());
  }

  // 연 곡에 여는 중에 온 끝 요청이 있었으면 이제 건다. 다른 재생이 그사이 시작했으면 그쪽 것이 아니다
  _takeEndWhileStarting(gen: number) {
    const pending = this._endWhileStarting;
    this._endWhileStarting = null;
    if (!pending || pending.gen !== gen || this.lifecycle.disposed) return;
    log.debug(L.player.deferredStopHandled({ reason: pending.reason, track: this._trackLabel() }));
    this._stopWith(pending.reason);
  }

  // 소리를 어디서 받을지 정하고 연다. 끊긴 라이브를 다시 여는데 방송이 끝났으면 null(다시보기를 처음부터 틀지 않는다. 사용자가 추가한 것은 방송이다)
  // continued, liveReopen: 같은 곡을 이어 튼다(볼륨 정규화의 재생 상태를 이어 간다)
  async _openSource(pb: CurrentPlayback, startMs: number, previous: CurrentPlayback | null, { liveReopen, continued }: { liveReopen: boolean; continued: boolean }) {
    const track = pb.track;
    const source = await resolveSource(this, track, startMs, previous);
    const { streamInfo, cacheFile } = source;
    // 트는 음원은 소리를 열기 전에 정해 둔다(여는 중에 스트림이 끊기면 캐시 전환이 본다). 캐시 폴백이 다른 파일을 받으면 연 뒤에 고친다
    pb.audioKey = playingKey(source, cacheFile, track);
    pb.isLive = source.isLive;
    const transport = (pb.transport = transportOf({ file: cacheFile, streamUrl: streamInfo?.url, streamInfo }));
    pb.live = transport.live; // 끝 처리가 재연결 여부를 이걸로 구분한다
    if (endedLive(liveReopen, transport)) return null;

    const input = await openInput({
      io: this.io,
      transport,
      streamInfo,
      cacheFile,
      startMs,
      durationSec: track.duration,
      download: !cacheFile && transport.cacheable ? this._downloadAlongside(track, streamInfo) : null,
      // 오류는 곡이 바뀐 뒤, 같은 곡의 새 재생을 여는 동안에 도착할 수 있다. 이 재생을 붙잡아 두어 엉뚱한 곡, 위치로 갈아타지 않게 한다
      onStreamLost: (splicer) => this._planCacheSwitch(splicer, pb),
      gain: gainOf(this.volume),
      // 입력 방식이 정해진 뒤 연다. 키는 잠정이고 확정할 때 다시 본다
      openTap: (facts) => this.gain.openTap(this._tapInfo(pb, startMs, streamInfo, facts.cacheFile, continued || liveReopen), facts),
      onProgress: () => {
        pb.inputProgressAt = Date.now();
      },
      // 라이브로 추가된 곡은 라이브로만 튼다(직접 링크 HLS의 목록이 끝났으면 live-ended)
      liveOnly: transport.live,
      // 재사용한 스트림 주소가 열리지 않으면 새 주소를 받아 연다
      refresh: streamInfo?.reused ? () => this.io.getStream(track, { canPlayHls: this.io.ffmpegCapabilities().ok, fresh: true }) : null,
      label: this._trackLabel(track),
    });
    // 새로 받은 주소로 열었으면 위치 이동 때 다시 쓸 주소도 그것이다
    if (input.streamInfo) source.streamInfo = input.streamInfo;
    return { source, input };
  }

  // play()가 예외를 던졌다. 끊긴 라이브를 다시 여는 중이었으면 끝 처리에 맡긴다
  // (방송이 막 끝나면 yt-dlp가 오류로 끝나기도 한다("technical difficulties"). 끝난 것인지 사고인지 구분할 수 없어 끝 처리가 남긴다)
  async _playFailed(error: unknown, liveReopen: boolean, pb: CurrentPlayback | null, { at, continued }: { at: number; continued: boolean }) {
    // 만들었지만 voice에 넘기지 못한 리소스는 voice도 정리도 destroy 하지 않는다. 그대로 두면 ffmpeg, Opus 인코더가 남는다
    dropUnplayed(this, pb);
    if (this.lifecycle.disposed) return { ok: false, code: "disposed" } satisfies PlayResult;
    // 종료 중이라 음성 채널에 붙지 않았다. 곡을 그대로 두고 알리지도, 실패로 세지도, 넘기지도 않는다(종료가 세션을 저장하고 정리한다)
    if (codeOf(error) === "bot-shutting-down") return { ok: false, code: "bot-shutting-down" } satisfies PlayResult;
    // 음성에 붙지 못했다. 넘기거나 세지 않는다(다음 곡도 붙지 못한다). 곡 추가는 직접 정리하고(finishByCaller), 음성 복구 중이면 복구가 다시 연다. 그 밖은 세션을 남기고 버린다
    if (codeOf(error) === "voice-failed") {
      log.warn(L.player.voiceConnectPlayFailed({ track: this._trackLabel(), error: messageOf(error) }));
      if (!this.finishByCaller && !this.isVoiceRecovering) await this.dispose({ reason: L.player.disposeVoiceConnectFailed(), session: "keep", end: "connect-failed" });
      return { ok: false, code: "voice-failed", error } satisfies PlayResult;
    }
    // 열어 보고서야 방송이 끝난 것을 안 라이브(직접 링크 HLS). 다시 연 것이 아니면(처음, 세션 복원) 실패로 세지 않고 알리고 넘긴다
    const ended = codeOf(error) === "live-ended";
    if (liveReopen) return ended ? ({ ok: false, code: "live-ended" } satisfies PlayResult) : ({ ok: false, code: "live-reopen-failed", error } satisfies PlayResult);
    if (ended) {
      log.info(L.player.liveEndedSkipped({ track: this._trackLabel() }));
      await this.handleError(error, { tell: true, counted: false });
      return { ok: false, code: "live-ended" } satisfies PlayResult;
    }
    // 넣은 사람이 고른 시작 전 라이브. 봇의 실패가 아니라 세지 않고 알리고 넘긴다
    if (codeOf(error) === "live-upcoming") {
      log.info(L.player.liveUpcomingSkipped({ track: this._trackLabel() }));
      await this.handleError(error, { tell: true, counted: false });
      return { ok: false, code: "live-upcoming" } satisfies PlayResult;
    }
    // 한 줄에는 무엇이 막았는지만. 원문(yt-dlp의 WARNING 줄 포함)은 조사할 때 본다
    elog.error({ sub: "Player.play", kind: errorKind(error) }, L.error.playFailed({ track: this._trackLabel(), reason: renderLogText(failureReason(error, youtubeSource.cookiesConfigured())) }));
    elog.debug({ sub: "Player.play" }, L.error.playFailedRaw({ error: youtubeSource.briefError(error) }));
    await this.handleError(error, { tell: true, at, continued });
    if (this.lifecycle.parked) return { ok: false, code: "parked", error } satisfies PlayResult;
    return { ok: false, code: "play-failed", error } satisfies PlayResult;
  }

  /**
   * 스트림과 나란히 다운로드하는 캐시. 너무 긴 곡은 다운로드하지 않고 스트림으로만 튼다(디스크, 변환 비용).
   * 곡 길이는 아직 스트림 정보로 채우기 전이라 스트림이 알려 준 길이를 먼저 본다
   */
  _downloadAlongside(track: QueuedTrack, streamInfo: { duration?: number | null } | null) {
    const seconds = streamInfo?.duration || track.duration;
    if (tooLongToCache(seconds)) {
      log.debug(L.player.tooLongStreamOnly({ minutes: Math.round(seconds / 60), track: this._trackLabel(track) }));
      return null;
    }
    return { start: () => this._startBackgroundDownload(), filePath: this.downloader.trackFilePath(track), wait: (file: string) => TrackDownloader.waitFor(file) };
  }

  /** 즉시 재생과 나란히 캐시를 다운로드해 둔다. 기다리지 않으며, 실패해도 재생은 스트림으로 계속된다. */
  _startBackgroundDownload() {
    // currentTrack은 다운로드가 끝나기 전에 바뀔 수 있다. 지금 곡을 붙잡아 둔다
    const track = this.currentTrack;
    if (!track) return;
    const before = infoOf(track);
    this.downloader
      .downloadTrack(track)
      .then((file) => {
        log.debug(L.player.backgroundDownloadDone({ track: this._trackLabel(track), file }));
        if (this.currentTrack === track) {
          this._learnLength(track);
          this._loudnessAfterDownload();
        }
        if (this._noteTrackInfo(track, before)) void refreshPanel(this, L.player.panelDownloadInfo());
      })
      .catch(() => {
        // 원인은 다운로드가 남겼다(캐시 다운로드 실패 줄)
        log.debug(L.player.backgroundDownloadFailed({ track: this._trackLabel(track) }));
      });
  }

  /**
   * 곡 정보가 바뀌었으면(유튜브 영상의 제목, 직접 링크의 파일 태그, 다운로드 전에 몰랐던 표시 길이) 세션 사본을 다시 쓰게 표시하고 바뀌었다고 반환한다.
   * 패널, 대시보드는 부른 쪽이 새로 그린다. 채널 상태는 재생을 시작할 때만 쓰므로 지금 곡의 제목이 바뀌었으면 여기서 고친다
   */
  _noteTrackInfo(track: QueuedTrack, before: ReturnType<typeof infoOf>): boolean {
    const now = infoOf(track);
    if ((Object.keys(before) as Array<keyof typeof before>).every((field) => before[field] === now[field])) return false;
    this.persistence.onTrackInfo();
    if (this.currentTrack === track && now.title !== before.title) this._showTrackInVoiceStatus();
    return true;
  }

  /** 직접 링크 곡의 파일 태그를 찾았다(sources/embedded-art). 그 음원의 곡(지금 곡, 대기열, 지난 곡)에 반영하고, 반영했거나 앨범아트가 생겼으면 새로 그린다 */
  takeFileTags(audioKey: string, found: embeddedArt.Found) {
    const tracks = [this.currentTrack, ...this.queue, ...this.previousTracks].filter((track): track is QueuedTrack => Boolean(track) && embeddedArt.directKeyOf(track as QueuedTrack) === audioKey);
    if (tracks.length === 0) return;
    let changed = false;
    for (const track of tracks) {
      const before = infoOf(track);
      applyTags(track, found.tags);
      if (this._noteTrackInfo(track, before)) changed = true;
    }
    if (changed || found.art) void refreshPanel(this, L.player.panelFileTags());
    recordFileTags(tracks[0], found.tags);
  }

  // 볼륨 정규화의 탭을 열 때 넘길 것. 음악 가정의 10분 기준에 쓰는 길이는 캐시 파일이면 캐시 행의 길이, 스트림이면 캐시할지 정할 때 쓰는 길이이다.
  // 재생과 함께 받는 캐시 다운로드는 track.audioUrl 기준이라 다시 찾은 음원이면 이 재생과 다른 소리다
  _tapInfo(pb: CurrentPlayback, startMs: number, streamInfo: { duration?: number | null } | null, cacheFile: string | null, continued: boolean): TapInfo {
    const key = pb.audioKey;
    const lengthSec = cacheFile ? (key ? (audioCache.lookupByAudioKey(key)?.duration_sec ?? null) : null) : streamInfo?.duration || pb.track.duration || null;
    return { key, continued, startMs, lengthSec, downloadMatches: Boolean(key) && audioKeyOf(pb.track.audioUrl) === key };
  }

  // 지금 곡의 캐시 다운로드가 끝났다. 다시 받은 파일이 기존 측정값과 맞으면 바로 쓰고, 아니면 측정을 요청한다
  _loudnessAfterDownload() {
    const key = this.playback?.audioKey;
    if (!key || !this._normalizing()) return;
    this.gain.valueArrived(key);
    measureQueue.request(key, { current: true });
  }

  /** 트는 음원의 길이를 몰랐는데(다운로드 전의 직접 링크) 다운로드하며 쟀으면 이 재생에 적는다. 곡 끝 판정, 넘침 안전망이 쓴다.
   *  곡이 그사이 다른 음원으로 다시 찾아졌으면 받은 것은 그 음원의 길이라 적지 않는다(트는 음원의 행에 길이가 없다) */
  _learnLength(track: QueuedTrack) {
    const pb = this.playback;
    if (!pb || pb.track !== track || pb.lengthMs || !pb.audioKey) return;
    const cachedSec = audioCache.lookupByAudioKey(pb.audioKey)?.duration_sec;
    if (cachedSec && cachedSec > 0) pb.lengthMs = cachedSec * 1000;
  }

  /**
   * 스트림이 죽었을 때 캐시 파일로 소리 없이 갈아탄다. 예약했으면 true.
   * 캐시가 아직 없으면 하지 않는다. 스트림이 이어받거나, Idle → play(위치)가 받는다.
   * pb: 그 스트림을 연 재생. 같은 곡의 새 재생(위치 이동, 다시 열기)을 여는 동안 옛 스트림이 끊기면 지금 재생(this.playback)은 이미 새 것이라,
   * 위치, 입력은 그 스트림을 연 재생의 것으로 센다. 새 재생이 자리 잡을 때까지 옛 소리는 캐시로 이어진다
   */
  _planCacheSwitch(splicer: Switchable | null, pb: Pick<CurrentPlayback, "track" | "startOffsetMs" | "input" | "audioKey">) {
    const { track } = pb;
    const giveUp = (why: LogText) => {
      wlog.debug(L.watchdog.gaplessSwitchAbandoned({ track: this._trackLabel(), reason: why }));
      return false;
    };

    if (!splicer || splicer.destroyed || splicer.switchPending) return giveUp(L.watchdog.gaplessNotReady());
    // 늦게 도착한 오류가 다음 곡의 재생을 건드리지 않도록
    if (!track || this.currentTrack !== track) return giveUp(L.watchdog.gaplessTrackChanged());

    // 트는 음원의 파일만 잇는다. 곡이 그사이 다른 음원으로 다시 찾아졌으면 그 파일은 다른 소리다(잇지 않고 끊긴 곡 다시 열기가 새 음원으로 연다)
    const file = TrackDownloader.cacheFileOf(pb.audioKey);
    if (!file) return giveUp(pb.audioKey !== audioKeyOf(track.audioUrl) ? L.watchdog.gaplessAudioChanged() : L.watchdog.gaplessNoCacheFile());

    // 전환 지점은 스플라이서 출력 기준이다. 리소스는 그보다 뒤처져 있으므로
    // resource.playbackDuration을 쓰면 지점이 어긋난다.
    const atMs = splicer.emittedMs + SWITCH_LEAD_MS;
    const seekMs = (pb.startOffsetMs || 0) + atMs; // 캐시 파일 안에서의 절대 위치

    let decoder;
    try {
      decoder = this.io.spawnFfmpeg(buildFfmpegArgs({ file, seekMs }), "switch");
    } catch (error) {
      log.warn(L.player.cacheSwitchSpawnFailed({ error: messageOf(error) }));
      return false;
    }

    if (!splicer.planSwitch(decoder.stdout, atMs)) {
      decoder.kill("SIGKILL");
      return false;
    }
    // 갈아타면 곡 끝 판정은 캐시 파일 쪽을 본다. 버린 스트림이 늦게 남기는 표시는 이 재생과 무관하다
    const health = new InputHealth(L.player.inputCacheSwitch(), { cacheSwitch: true }).watch(decoder);
    splicer.once("switched", (ms: number) => {
      pb.input = health;
      log.info({ tags: ["fallback", "recovered"] }, L.player.gaplessSwitchedToCache({ track: this._trackLabel() }));
      // 지점, 조정 횟수는 스플라이서 내부 수치라 조사할 때만 본다.
      wlog.debug(L.watchdog.gaplessSwitchDetail({ seconds: sec(ms), slips: splicer.slips }));
    });
    return true;
  }

  // 로그용 곡 식별
  _trackLabel(track = this.currentTrack) {
    return track ? `"${logTitle(track.title)}" (${track.platform})` : asText(L.player.noTrackLabel());
  }

  onAudioIdle(trigger = "idle") {
    this._clearSilentStop();
    this.recorder.settle();
    const reason = this._endReason ?? trigger;
    this._endReason = null;
    // 일시정지해 두거나 휴면시키며 해제한 스트림이다. 곡이 끝난 것이 아니다(park, rest)
    if (this.lifecycle.released) return;
    // 여는 중에 옛 소리가 멎었다(위치 이동, 음성 복구의 재개). 여는 소리가 대신하고, 그사이 온 끝 요청은 연 뒤에 건다
    if (this.lifecycle.starting && this._handedGen !== this._playGen) return;
    // 멈춘 쪽의 호출이 끝난 뒤에 처리한다. 바로 멈추면 Idle이 곧바로, 무음을 내보내면 100ms 뒤에 온다
    this._scheduleEnd(reason);
  }

  // 곡 끝 처리를 다음 틱에 건다
  _scheduleEnd(reason: string) {
    this._endScheduled = true;
    setImmediate(() => {
      this.onTrackEnd(reason).catch((error) => log.error(L.player.trackEndFailed(), error));
    });
  }

  /**
   * 걸린 곡 끝 처리(넘기기, 이전 곡 뒤 다음 곡 틀기)가 끝날 때까지. 걸린 처리가 없으면 곧바로.
   * 다음 곡을 여는 데 오래 걸리면 capMs 까지만 기다린다. 대시보드가 바뀐 곡을 응답에 싣게 한다
   */
  untilSwitched(capMs = 2000): Promise<void> {
    if (!this._endScheduled && !this._silentStop && !this.lifecycle.ending) return Promise.resolve();
    return new Promise((done) => {
      const finish = () => {
        clearTimeout(cap);
        this._endWaiters.delete(finish);
        done();
      };
      const cap = setTimeout(finish, capMs);
      this._endWaiters.add(finish);
    });
  }

  /**
   * 지금 곡을 멈추고 그 원인을 끝 처리(Idle)에 넘긴다. 곡을 멈추는 쪽은 모두 여기를 지난다.
   * 이미 멈추는 중이면 먼저 들어온 원인을 덮어쓰지 않는다(나중 원인은 로그로만).
   * 재생 중이면 무음 프레임 5개를 보낸 뒤 멈춘다(디스코드 문서의 보간 막기): 그냥 끊으면 듣는 쪽이 끊긴 소리를 늘여 메우고,
   * 연결에 남은 마지막 패킷(@discordjs/voice가 미리 준비해 둔 것)이 다음 곡 첫머리에 나간다. 무음으로 끝나면 남는 것도 무음이다.
   * 무음은 재생 중에만 흘러가므로 버퍼링, 일시정지 중이거나 force면 바로 멈춘다
   */
  _stopWith(reason: string, { force = false }: { force?: boolean } = {}) {
    // 일시정지해 뒀거나 휴면 중인 곡에는 열린 소리가 없어 멈춰도 Idle이 오지 않는다. 끝 처리를 직접 건다
    if (this.lifecycle.released) {
      this._endReason = null;
      if (!this._endScheduled) this._scheduleEnd(reason);
      return;
    }
    if (deferWhileStarting(this, reason)) return;
    if (this._endReason && this._endReason !== reason) log.debug(L.player.stopAlreadyPending({ current: this._endReason, requested: reason, track: this._trackLabel() }));
    this._endReason ??= reason;
    if (force || this.audioPlayer.state.status !== AudioPlayerStatus.Playing) {
      this._clearSilentStop();
      this.audioPlayer.stop(true);
      return;
    }
    if (this._silentStop) return;
    this.audioPlayer.stop();
    this._silentStop = setTimeout(() => {
      this._silentStop = null;
      if (this.audioPlayer.state.status === AudioPlayerStatus.Idle) return;
      log.debug(L.player.silentStopTimedOut({ limitMs: SILENT_STOP_CAP_MS, state: this.audioPlayer.state.status, track: this._trackLabel() }));
      this.audioPlayer.stop(true);
    }, SILENT_STOP_CAP_MS);
    this._silentStop.unref?.();
  }

  _clearSilentStop() {
    if (this._silentStop) clearTimeout(this._silentStop);
    this._silentStop = null;
  }

  /** 무음을 내보내며 멈추는 중이다(곡이 곧 바뀐다) */
  get isStopping() {
    return this._silentStop !== null;
  }

  /** 소리가 멈춰 있어야 하나(사람이 일시정지했거나 억제 사유가 있다) */
  get paused() {
    return this.pause.silent;
  }

  /**
   * 억제 사유를 지금 음성 상태로 맞춘다. 몇 번 불러도 결과가 같다(이벤트를 놓쳐도 다음 부름이 바로잡는다).
   * 봇이 이 플레이어의 채널에 붙어 있지 않으면(연결 중, 재연결 중, 옮겨지는 중) 모르므로 그대로 둔다.
   * 혼자 남음 타이머는 여기서 넘긴다: 호출부가 바뀜을 다루면 같은 이벤트를 먼저 맞춘 쪽만 바뀜을 보고 나중 쪽은 놓친다.
   * moved: 봇이 다른 채널로 옮겨졌다(혼자 남음이 그대로 참이면 새 채널 기준으로 다시 잰다)
   */
  syncHolds({ moved = false }: { moved?: boolean } = {}) {
    const view = this.lifecycle.disposed ? null : this._voiceView();
    if (!view) return;
    this._observeListeners();
    const { added, removed } = this.pause.setHolds(holdsOf(view));
    if (added.includes("alone")) this.idle.onAlone(true);
    else if (removed.includes("alone")) this.idle.onAlone(false);
    else if (moved && this.pause.holds.has("alone")) this.idle.restartAlone();
    // 억제 사유가 모두 빠지고 사람도 멈추지 않았으면 휴면 중인 곡의 스트림을 다시 연다. 음성 상태 이벤트 안이라 실패를 여기서 받는다
    if (removed.length && !this.paused && this.lifecycle.resting) {
      const label = this._trackLabel();
      const at = this.getCurrentTime();
      this.wake().catch((error: unknown) => log.error(L.player.wakeReplayFailed({ track: label, positionSeconds: sec(at), holds: removed.join(", "), error: messageOf(error) })));
    }
  }

  // 청취 기록에 봇의 채널과 듣는 사람을 알린다. 멤버 캐시에 없는 사람은 개인 기록을 켰으면 듣는 사람에 넣고, 아니면 봇인지 몰라 따로 센다
  // 재생으로 번지지 않게 예외를 막는다(음성 상태를 아직 모르는 서버 등)
  _observeListeners() {
    try {
      const channelId = this.guild.members?.me?.voice?.channelId ?? null;
      const channel = channelId ? this.guild.channels?.cache.get(channelId) : null;
      if (!channelId || !channel?.isVoiceBased()) return;
      const uncached = uncachedIn(this.guild, channelId, (id) => this.recorder.personal(id)?.on === true);
      this.recorder.observe(channelId, [...listenerIds(channel.members.values()), ...uncached.ids], uncached.unknown);
    } catch (error) {
      log.warn(L.player.listeningRecordFailed({ guild: this.guild.id, error: messageOf(error) }));
    }
  }

  // 억제 사유를 계산할 지금 음성 상태. 봇이 이 플레이어의 채널에 붙어 있지 않으면 null
  _voiceView(): VoiceView | null {
    const me = this.guild.members.me?.voice;
    const channelId = me?.channelId;
    if (!me || !channelId || channelId !== this.voiceChannel?.id) return null;
    const channel = this.guild.channels.cache.get(channelId);
    if (!channel?.isVoiceBased()) return null;
    return { serverMute: Boolean(me.serverMute), suppress: Boolean(me.suppress), onStage: channel.type === ChannelType.GuildStageVoice, listeners: listenersIn(channel.members.values()) };
  }

  // 멈춤이 바뀌었다. 로그, 저장 알림, 패널 갱신
  _pauseChanged({ user, added, removed }: PauseChange) {
    const label = this._trackLabel();
    if (user !== undefined) log.info(user ? L.player.pauseHoldAdded({ hold: "user", track: label }) : L.player.pauseHoldRemoved({ hold: "user", track: label }));
    for (const hold of added) log.info(L.player.pauseHoldAdded({ hold, track: label }));
    for (const hold of removed) log.info(L.player.pauseHoldRemoved({ hold, track: label }));
    this.settingsSink?.onSettingsChanged(); // 받는 쪽이 잠깐 모았다가 읽는다
    // 멈춘 위치를 곧바로 쓴다. 주기 저장은 멈춘 플레이어를 건너뛰고, 세션 행에는 사람의 멈춤만 있어 억제로 멈춘 것은 행이 바뀌지 않는다
    if (this.paused) this.persistence?.savePosition();
    if (this.paused) this._armRest();
    else this._cancelRest();
    if (this.currentTrack) playerEvents.refresh(this).catch((error: unknown) => log.warn(L.player.pausePanelRefreshFailed({ guild: guildLabel(this), error: messageOf(error) })));
  }

  // 일시정지한 채 열린 곡이면 휴면 타이머를 건다. 이미 걸려 있으면 그대로(억제 사유가 오락가락해도 처음 멈춘 때부터 잰다)
  _armRest() {
    if (this._restTimer || !this.paused || this.lifecycle.phase !== "playing" || !this.playback?.resource || this.isLive) return;
    this._restTimer = setTimeout(() => {
      this._restTimer = null;
      this._restIfStill();
    }, this.restAfterMs);
    this._restTimer.unref?.();
  }

  _cancelRest() {
    if (this._restTimer) clearTimeout(this._restTimer);
    this._restTimer = null;
  }

  // 멈춘 지 restAfterMs. 그 안에 나갈 예정이면(혼자 남음, 틀 게 없음) 곧 버릴 플레이어라 내리지 않고 다시 잰다(그 예정이 사라질 수 있다). 나머지 조건은 rest()가 다시 본다
  _restIfStill() {
    const leavesAt = this.idle.leavesAt();
    if (leavesAt !== null && leavesAt - Date.now() < this.restAfterMs) {
      this._armRest();
      return;
    }
    this.rest();
  }

  /** 반복 타이머를 모두 멈춘다. 재생 상태, 저장된 세션은 건드리지 않는다. 버리는 플레이어는 꼭 부른다(남은 타이머가 플레이어를 붙잡는다) */
  _stopTimers() {
    this._clearSilentStop();
    this._cancelRest();
    this.idle.stop();
    this.warmer.stop();
    this.persistence.stopPeriodicSave();
    this.voice.stop();
    this.watch.stop();
  }

  // 이 서버가 트는 곡의 캐시 보호 해제. 보호는 저장 계층이 서버마다 들고 있어 currentTrack이 이미 비었어도 풀린다
  releaseAudioProtection() {
    audioCache.unprotect(this.guild.id);
  }

  /**
   * 이 플레이어를 버린다. 모든 정리(정지, 나가기, 강제 퇴장, 채널 사라짐, 복구 포기, 비활성, 복원 실패, 교체, 운영자)가 여기를 지난다.
   * 두 번째 부름은 아무것도 하지 않는다. 버린 뒤 레지스트리가 알아서 뺀다(disposed 알림).
   * @param o.reason  로그에 남길 원인
   * @param o.session  remove: 세션을 삭제한다, save: 저장해 둔다(기동 복원, /join으로 이어 튼다), save-for-join: 저장해 두되 /join으로만 이어 듣게 한다,
   *   keep: 건드리지 않는다(따로 저장된 세션이 있다)
   * @param o.panel  끝난 패널 모양(ended의 reason). 없으면 패널을 고치지 않는다
   * @param o.end  곡이 있었으면 끝 줄에 남길 원인(kicked, alone-timeout, leave 등). 기본 stop
   * @param o.stay  음성 채널에는 남는다(곧 재연결한다. 서버 하나 다시 시작). 기본은 나간다
   */
  async dispose({ reason: given, session, panel, end, stay = false }: { reason: LogText; session: "remove" | "save" | "save-for-join" | "keep"; panel?: "stop" | "leave" | "disconnected"; end: PlayerEnd; stay?: boolean }) {
    if (this.lifecycle.disposed) return;
    // 재생 단계와 버림 알림은 글을 받는다
    const reason = asText(given);
    this.lifecycle.to("disposed", reason);
    try {
      clearVoiceStatus(this);
      if (session === "save") await this.persistence.save("leave");
      else if (session === "save-for-join") await this.persistence.save("leave-for-join");
      else if (session === "remove") this.persistence?.removeSession();
      // 남긴다: 아래에서 메모리를 비우는 것(_endPlayback)이 미러를 타고 저장된 곡 행까지 지우지 않게 미러를 뗀다
      else if (this.persistence) this.persistence.frozen = true;

      this.sponsorSkipper?.stop();
      this.pause.reset();
      this._stopTimers();
      this.releaseAudioProtection(); // currentTrack을 읽으므로 비우기 전에
      // 청취 기록의 재생을 닫는다. 세션 저장(위)이 재생 id를 가져간 뒤다
      this.recorder.finish({ reason: end });
      this._endPlayback(end);
      if (stay) this.voice.release(given);
      else this.voice.disconnect(given);
    } catch (error) {
      log.error(L.player.disposeError(), error);
    }
    playerEvents.disposed(this, reason, end);
    // 패널은 정리가 끝난 뒤에. 패널 참조(텍스트 채널, 메시지)를 놓기 전에 끝난 모양으로 고친다
    if (panel) await playerEvents.ended(this, panel, end).catch((error) => log.warn(L.player.endedPanelRefreshFailed({ error: messageOf(error) })));
    this._dropPanel();
  }

  // 버린 플레이어는 곡 끝 처리(다음 곡, 재시도)를 하지 않는다. 끝 줄은 여기서 남긴다
  _endPlayback(end: PlayerEnd) {
    const ending = this.currentTrack ? this._trackLabel() : null;
    trackState.reset(this, { history: true });
    this.audioPlayer.removeAllListeners();
    this.audioPlayer.stop(true);
    if (ending) log.info(L.player.trackEnded({ track: ending, reason: end }));
    try {
      this.playback?.resource?.playStream?.destroy();
    } catch (error) {
      log.warn(L.player.disposeOutputDestroyFailed({ track: ending ?? this._trackLabel(null), end, input: this.playback?.input?.kind ?? "?", error: messageOf(error) }));
    }
    this.playback = null;
    this.gain.end();
    this.heldPositionMs = 0;
  }

  // 패널 참조를 놓는다. 남은 패널은 ui가 기록으로 찾아 끝낸다
  _dropPanel() {
    this.nowPlayingMessage = null;
    this.voiceChannel = null;
    if (this.textChannel?.id) playerEvents.released(this, this.textChannel.id);
    this.textChannel = null;
  }

  /**
   * 재생 위치 이동. `/seek`, `/replay`, `/highlight`, 대시보드가 전부 여기를 지난다.
   *
   * 각 진입점이 `play(ms)`를 직접 부르면 로그에서 사람이 위치를 옮긴 것과 봇이 다음 곡으로
   * 넘어간 것을 구분할 수 없다. 진입점마다 로그를 다는 대신 통로를 하나로 둔다.
   *
   * @param {number} seekMs  이동할 위치(ms)
   * @param {string} reason  누가 시켰나. "seek" | "replay" | "highlight" | "dashboard"
   */
  async seek(seekMs: number, reason = "seek") {
    // 라이브에는 실시간밖에 없다. 되감을 위치도, 앞서 갈 위치도 없다.
    if (this.isLive) {
      clog.info(L.control.seekRejectedLive({ track: this._trackLabel(), reason }));
      return { ok: false, code: "live-no-seek" };
    }
    // 출발은 지금 재생 위치다(heldPositionMs는 재생이 없을 때 알려 줄 위치다)
    const from = Math.round(this.getCurrentTime() / 1000);
    clog.info(L.control.seeked({ track: this._trackLabel(), fromSeconds: from, toSeconds: Math.round(seekMs / 1000), reason }));
    if (reason === "replay") this.recorder.markReplay();
    return this.play(seekMs, { continued: true });
  }

  // reason: "skip"(기본) 또는 "jump"(대기열 점프. 한 곡 반복 중에도 재시작이 아니라 선택 곡으로 이동)
  skip(reason = "skip") {
    if (this.currentTrack) {
      clog.info(L.control.trackSkipped({ track: this._trackLabel(), reason, queued: this.queue?.length ?? 0 }));
      // 이 곡에 걸린 감시, 대기 타이머를 멈춘다
      this.watch.stopOverflow();
      this.idle.cancelEmpty();

      this._stopWith(reason);
      return true;
    }
    return false;
  }

  previous() {
    // 틀고 있는 곡이 없으면 멈출 것도 없다. 멈춤이 곡 끝을 부르지 않아 되감은 곡이 대기열에 걸린 채 남는다
    if (!this.currentTrack) return false;
    clog.info(L.control.previousTrackPlayed({ track: this._trackLabel(), history: this.previousTracks?.length ?? 0, loop: this.loop || "off" }));
    // 한 곡 반복 중 이전 곡 = 현재 곡 재시작. 대기열 반복인데 대기열이 비었으면 고리에 지금 곡뿐이라 같다. 대기열, 기록 불변.
    if (this._restartsOnPrevious()) {
      this.watch.stopOverflow();
      this._stopWith("previous");
      return true;
    }

    // 대기열 반복은 대기열이 고리다. 지금 곡 바로 앞은 대기열 맨 끝 곡(기록이 아니다)
    const rewound = this.loop === "queue" ? trackState.rewindRing(this) : this.previousTracks.length > 0 ? trackState.rewind(this) : null;
    if (rewound) {
      // 지금 곡은 currentTrack으로 남겨 onTrackEnd가 기록하게 한다. 여기서 이전 곡을
      // 미리 넣으면 끊김 복구(_recoverDrop)가 그 곡을 중간부터 다시 연다.

      this.watch.stopOverflow();

      this._stopWith("previous");
      return true;
    }
    return false;
  }

  /** 이전 곡이 지금 곡을 처음부터 트는가. 한 곡 반복, 또는 대기열 반복인데 대기열이 비었다(고리에 지금 곡뿐) */
  _restartsOnPrevious() {
    return trackState.restartsOnPrevious(this);
  }

  setVolume(volume: number) {
    // 조작 로그는 호출부(usecases/controls)가 잇단 변경을 모아 한 줄로 남긴다
    this.volume = Math.max(0, Math.min(VOLUME_MAX, volume));
    this.playback?.output?.setVolume(gainOf(this.volume));
    this.settingsSink?.onSettingsChanged();
    return this.volume;
  }

  shuffleQueue() {
    if (this.queue.length > 1) {
      clog.info(L.control.queueShuffled({ count: this.queue.length }));
      trackState.shuffle(this);
      return true;
    }
    return false;
  }

  /** 재생 중이거나 대기열에 라이브가 있는가. 반복은 끝이 있어야 성립한다. */
  hasLiveTrack() {
    if (this.isLive) return true;
    return Boolean(this.queue?.some((track) => track?.isLive));
  }

  /** 라이브가 대기열에 들어왔을 때 걸려 있던 반복을 푼다. 풀었으면 true. */
  releaseLoopForLive() {
    if (!this.loop) return false;
    clog.info(L.control.loopReleasedForLive({ mode: this.loop }));
    this.setLoop(false);
    return true;
  }

  setLoop(mode: Loop) {
    // 끝이 없는 것은 반복할 수 없다. 켜려는 요청만 막고 끄는 것은 언제나 통한다.
    if (mode && this.hasLiveTrack()) {
      clog.info(L.control.loopRejectedLive({ mode }));
      return this.loop;
    }
    if (this.loop !== mode) clog.info(L.control.loopChanged({ from: this.loop || "off", to: mode || "off" }));
    this.loop = mode;
    this.settingsSink?.onSettingsChanged();
    return this.loop;
  }

  /**
   * 자동재생 장르 설정(false면 끔). 진입점은 `player.autoplay`에 직접 대입하지 않고 여기를 지난다.
   * 그래야 대기열이 저절로 늘어난 이유(누가 켰나)가 로그에 남는다.
   */
  setAutoplay(genre: string | false | null | undefined) {
    const next = genre || false;
    const changed = this.autoplay !== next;
    if (changed) clog.info(L.control.autoplayChanged({ from: this.autoplay || "off", to: next || "off" }));
    this.autoplay = next;

    // 미리 선택해 둔 곡은 껐으면 남을 이유가 없고, 장르를 바꿨으면 이전 장르의 곡이다.
    // 사용자가 추가한 곡은 건드리지 않는다.
    if (changed) {
      const dropped = trackState.dropAutoplay(this);
      if (dropped > 0) clog.info(L.control.autoplayPrefetchDropped({ count: dropped }));
      if (next) this.ensureAutoplayNext().catch((error: unknown) => log.warn(L.player.autoplayGenreChangePrefetchFailed({ guild: guildLabel(this), genre: next, error: messageOf(error) })));
    }
    this.settingsSink?.onSettingsChanged();
    return this.autoplay;
  }

  clearQueue() {
    const cleared = this.queue.length;
    if (cleared) clog.info(L.control.queueCleared({ count: cleared }));
    trackState.clearQueue(this);
    if (cleared) this._refillAutoplay(L.player.refillQueueCleared());
    return cleared;
  }

  // 위치는 0부터, 로그는 대기열 화면처럼 1부터 센다
  /** 대기열에서 그 곡들을 뺀다(같은 객체로 찾는다). 이미 빠진 곡은 건너뛴다. 뺀 곡을 대기열 차례로 돌려준다 */
  removeFromQueue(tracks: readonly QueuedTrack[]) {
    const wanted = new Set(tracks);
    const at = this.queue.flatMap((t, i) => (wanted.has(t) ? [i] : []));
    // 뒤에서부터 빼야 앞의 순번이 그대로다
    const removed = at.toReversed().flatMap((i) => trackState.removeAt(this, i) ?? []);
    removed.reverse();
    if (removed.length === 1) clog.info(L.control.queueTrackRemoved({ position: at[0] + 1, title: logTitle(removed[0].title), remaining: this.queue.length }));
    else if (removed.length > 1) clog.info(L.control.queueTracksRemoved({ count: removed.length, position: at[0] + 1, remaining: this.queue.length }));
    if (removed.length) this._refillAutoplay(L.player.refillTrackRemoved());
    return removed;
  }

  // 사용자가 곡을 빼서 자동재생 곡이 정해 둔 수(prefetchCount)보다 적어졌으면 다음 곡이 시작하기 전에 다시 채운다(기다리지 않는다).
  // 다 차 있거나 자동재생이 꺼져 있으면 ensureAutoplayNext가 아무것도 하지 않고, 이미 고르는 중이면 그 고르기가 정해 둔 수까지 이어서 채운다. after: 로그에 쓰는 앞선 동작
  _refillAutoplay(after: LogText) {
    this.ensureAutoplayNext().catch((error: unknown) => log.warn(L.player.autoplayRefillFailed({ action: after, guild: guildLabel(this), genre: this.autoplay || "off", error: messageOf(error) })));
  }

  moveInQueue(from: number, to: number) {
    const track = trackState.move(this, from, to);
    if (track) {
      clog.info(L.control.queueMoved({ title: logTitle(track.title), from: from + 1, to: to + 1 }));
      return true;
    }
    return false;
  }

  /** 곡 안의 지금 위치(ms). 리소스가 실제로 낸 양이라 멈춤, 버퍼링은 세지 않는다 */
  getCurrentTime() {
    const pb = this.playback;
    if (!pb) return this.heldPositionMs || 0;
    return (pb.startOffsetMs || 0) + (pb.resource?.playbackDuration || 0);
  }

  // 곡 끝 처리. 다시 틀기, 한 곡 반복, 다음 곡, 자동재생, 대기열 소진을 분기한다
  async onTrackEnd(reason = "idle") {
    this._endScheduled = false;
    if (!this.lifecycle.beginEnd()) {
      // 앞 곡의 끝 처리가 다음 곡을 튼 뒤(세션 저장 등) 아직 끝나지 않았는데 그 다음 곡이 끝났다(연달아 넘기기).
      // 버리면 아무도 다음 곡을 틀지 않아 멎음 감시가 실패로 센다. 앞 처리가 끝난 뒤 이어서 처리한다
      if (this.playback) this._laterEnd = { reason, playback: this.playback };
      return;
    }
    this._toIdleOnEnd(reason);
    this.sponsorSkipper?.stop(); // 다음 곡의 play()가 onPlayStart로 다시 켠다

    try {
      this.watch.stopOverflow();

      const finishedTrack = this.currentTrack;
      this.releaseAudioProtection();
      // 소리를 낸 곡이 끝났으면 연달아 실패한 것이 아니다
      if ((this.playback?.resource?.playbackDuration ?? 0) >= PROGRESS_MS) this._resetFailures();
      const end = this._describeEnd(finishedTrack, reason);
      // 멎어서 넘기는 곡도 실패로 센다. 멎음 감시가 대기열을 10초마다 한 곡씩 버리지 않게
      if (reason === "stuck" && this._countFailure(finishedTrack)) return this.park(this.getCurrentTime(), { kind: "failures", count: this._takeFailures() });
      if (await this._recoverDrop(finishedTrack, end)) return;
      // 다시 틀지 않기로 정했다. 청취 기록의 재생을 닫는다(다음 곡으로 넘어가는 원인으로)
      this.recorder.end(reasonAfter(this, reason));
      // 볼륨 정규화: 끝 판정을 거친 곡의 재생 중 측정값을 저장한다(끊겨 다시 연 곡은 아직 끝나지 않았다)
      this.gain.finish(endFactsOf(this.playback, reason, end.playedMs));

      if (!finishedTrack) {
        this.playback = null;
        return;
      }
      if (this._halting) {
        this._halting = false;
        await this.finishQueue({ stopped: true });
        return;
      }
      if (await this._playNext(finishedTrack, reasonAfter(this, reason))) return;
      await this.finishQueue();
    } finally {
      this._closeEnd();
    }
  }

  // 곡 끝에서 쉬는 단계로. 일시정지해 둔 곡을 떠나는 것이면 park가 건 일시정지를 되돌린다(휴면 중인 곡은 일시정지를 건드리지 않았다)
  _toIdleOnEnd(reason: string) {
    this._cancelRest();
    const wasParked = this.lifecycle.parked;
    if (this.lifecycle.phase === "playing" || this.lifecycle.released) this.lifecycle.to("idle", L.watchdog.trackEndPhase({ reason }));
    if (wasParked) this._leaveParked();
  }

  // 끝 처리를 닫는다. 미뤄 둔 끝을 걸고, 더 걸린 끝이 없으면 곡이 바뀌기를 기다리던 쪽을 깨운다
  _closeEnd() {
    this.lifecycle.finishEnd();
    this._endReason = null;
    this._endInstead = null;
    this._runLaterEnd();
    if (!this._endScheduled) for (const wake of [...this._endWaiters]) wake();
  }

  // 끝 처리 중에 끝난 곡이 아직 지금 재생이고 소리가 멈춰 있으면 그 끝을 처리한다(이미 다음 곡으로 넘어갔으면 버린다)
  _runLaterEnd() {
    const later = this._laterEnd;
    this._laterEnd = null;
    if (!later || this.lifecycle.disposed || later.playback !== this.playback || this.audioPlayer.state.status !== AudioPlayerStatus.Idle) return;
    this._scheduleEnd(later.reason);
  }

  // 어떻게 끝났는지 재고 로그로 남긴다
  _describeEnd(finishedTrack: QueuedTrack | null, reason: string): EndShape {
    const playedMs = this.getCurrentTime();
    this.heldPositionMs = playedMs;
    const label = this._trackLabel(finishedTrack);
    log.info(L.player.trackEnded({ track: label, reason }));
    if (!finishedTrack) return { playedMs, label, dropped: false, live: false, why: L.player.endNoTrack() };

    const facts = endFactsOf(this.playback, reason, playedMs);
    const { dropped, why } = endVerdict(facts);
    const lengthText = facts.lengthMs ? L.player.inSeconds({ seconds: sec(facts.lengthMs) }) : L.player.lengthUnknown();
    wlog.debug(L.watchdog.endVerdict({ dropped, why, playedSeconds: sec(playedMs), length: lengthText }));
    if (reason === "idle" && !facts.streamEnded && !facts.live) log.warn(L.player.packetsStarved({ track: label, detail: starvedDetail(this.playback) }));
    // 길이는 판정에 쓰지 않는다. 저절로 끝난 위치가 길이와 크게 다르면 길이 쪽을 살필 수 있게 남긴다
    if (!dropped && reason === "idle" && facts.lengthMs && Math.abs(playedMs - facts.lengthMs) > LENGTH_MISMATCH_LOG_MS) {
      log.info(L.player.endedOffLength({ track: label, playedSeconds: sec(playedMs), length: lengthText }));
    }
    return { playedMs, label, dropped, live: dropped && facts.live, why, cause: reason === "stream-error" ? (this.playback?.streamError ?? null) : null };
  }

  // 사고로 끊겼으면 다시 튼다. 다시 틀었거나 연달아 실패해 멈췄으면 true, 다음 곡으로 넘길 것이면 false
  async _recoverDrop(finishedTrack: QueuedTrack | null, { playedMs, label, dropped, live, why, cause }: EndShape) {
    if (!dropped) {
      this.retry = FRESH;
      return false;
    }
    // 곡이 바뀌는 경로가 여기만이 아니라서, 포기할 때 비우는 대신 곡으로 구분한다
    if (this._retryTrack !== finishedTrack) {
      this._retryTrack = finishedTrack;
      this.retry = FRESH;
    }
    const step = countDrop(this.retry, this.playback?.resource?.playbackDuration ?? 0, live);
    this.retry = step.state;
    const tries = `${step.state.used}/${live ? MAX_LIVE_REOPENS : MAX_TRACK_RETRIES}`;
    const at = L.player.inSeconds({ seconds: sec(playedMs) });
    const causeText = cause ? L.player.causeSuffix({ cause }) : "";
    if (step.reopen && live) {
      log.warn({ tags: ["retry"] }, L.player.liveReconnecting({ track: label, reason: asText(why), tries, causeSuffix: causeText }));
      // 주소에는 수명이 있고, 만료된 주소로는 몇 번을 재연결해도 실패한다.
      // 위치 0으로 트는 것이 곧 "yt-dlp로 주소를 새로 받는다"이고, 라이브는 애초에 엣지로만 붙는다.
      await new Promise((done) => setTimeout(done, LIVE_REOPEN_DELAY_MS * step.state.used));
      return this._reopenLive(label);
    }
    if (step.reopen) {
      log.warn({ tags: ["retry"] }, L.player.reopeningAt({ position: at, track: label, reason: asText(why), tries, causeSuffix: causeText }));
      const started = Date.now();
      const reopened = await this.play(playedMs, { continued: true });
      if (reopened.ok) log.info({ tags: ["retry"] }, L.player.reopenDone({ track: label, seconds: sec(Date.now() - started) }));
      return true;
    }
    // 들리던 곡이다(곡 탓으로 볼 근거가 없다). 끊긴 위치에서 일시정지해 둔다. 라이브는 끊긴 위치가 의미 없어 세고 넘긴다
    if (!live) {
      log.error(L.player.recoveryFailedParked({ track: label, position: at, reason: asText(step.why), causeSuffix: causeText }));
      this.park(playedMs, { kind: "dropped" });
      return true;
    }
    const stopping = this._countFailure();
    log.error(L.player.liveReopenGaveUp({ parked: stopping, track: label, reason: step.why, causeSuffix: causeText }));
    if (!stopping) return false;
    this.park(0, { kind: "failures", count: this._takeFailures() });
    return true;
  }

  // 끊긴 라이브를 다시 연다. 열었거나 그사이 플레이어가 버려졌거나 종료 중이면 true(끝 처리가 더 할 일이 없다).
  // 환경 탓(망이 끊김 등, player/failure-scope)으로 열지 못했으면 다음 곡도 안 되니 넘기지 않고 일시정지해 둔다(true).
  // 방송이 끝났거나 그 밖의 이유로 열지 못했으면 실패로 세지 않고 알리지 않는다. false면 끝 처리가 다 튼 곡처럼 기록에 넣고 다음 곡으로 넘긴다
  async _reopenLive(label: string) {
    const reopened = await this.play(0, { liveReopen: true });
    if (reopened.ok || reopened.code === "disposed" || reopened.code === "superseded" || reopened.code === "bot-shutting-down") return true;
    if (reopened.error && failureScope(reopened.error, { direct: servedDirectly(this.currentTrack) }) === "environment") {
      this.park(0, { kind: "environment", error: reopened.error });
      return true;
    }
    if (reopened.code === "live-ended") log.info(L.player.liveEndedNext({ track: label }));
    else if (reopened.error) log.warn({ kind: errorKind(reopened.error) }, L.player.liveReopenFailed({ track: label, reason: renderLogText(failureReason(reopened.error, youtubeSource.cookiesConfigured())) }));
    else log.warn(L.player.liveReopenFailed({ track: label, reason: reopened.code }));
    return false;
  }

  // 곡 하나가 실패했다. 연달아 한도에 닿았으면 true(호출부가 그 곡에서 일시정지해 둔다)
  _countFailure(track: QueuedTrack | null = this.currentTrack) {
    this.failedTracks += 1;
    this.failedLabels.push(this._trackLabel(track));
    return this.failedTracks >= FAILED_TRACKS_LIMIT;
  }

  // 소리를 낸 곡이 끝났다. 연달아 실패한 것이 아니다
  _resetFailures() {
    this.failedTracks = 0;
    this.failedLabels = [];
    this.autoplayFailures = 0;
  }

  // 한도에 닿아 일시정지해 둔다. 실패한 곡들을 로그에 남기고 다시 센다(사람이 다시 틀 때 한 번 실패로 곧바로 멈추지 않게). 실패한 수
  _takeFailures() {
    const count = this.failedTracks;
    log.error(L.player.consecutiveFailures({ count, tracks: this.failedLabels.join(", ") || this._trackLabel() }));
    this.failedTracks = 0;
    this.failedLabels = [];
    return count;
  }

  // 한 곡 반복, 다음 곡, 자동재생 중 하나를 튼다. 틀었으면 true
  async _playNext(finishedTrack: QueuedTrack, reason: string) {
    // 멎어서 넘기는 곡(stuck)은 한 곡 반복이어도 되풀이하지 않는다
    const restart = this.loop === "track" ? !["stop", "jump", "stuck"].includes(reason) : reason === "previous" && this._restartsOnPrevious();
    if (restart) {
      // 한 곡 반복: 자연 종료, 스킵, 이전 곡 모두 현재 곡을 처음부터 다시 재생. 대기열 반복인데 대기열이 비었을 때의 이전 곡도 같다
      // 대기열, 이전 곡 기록은 불변. 다음 곡으로 넘어가려면 반복 해제 또는 대기열 점프(jump).
      await this.play(0);
      return true;
    }
    if (reason !== "previous") {
      trackState.retire(this, finishedTrack, { requeue: this.loop === "queue" });
    }

    this.playback = null;
    this.heldPositionMs = 0;

    if (this.queue.length > 0) {
      trackState.shiftNext(this);
      await this.play(0);
      // 패널 고치기(디스코드 메시지 수정)는 기다리지 않는다. 연달아 넘기면 요청 제한에 걸려 끝 처리가 그만큼 붙들린다
      playerEvents.refresh(this).catch((error) => log.warn(L.player.nextPanelRefreshFailed({ error: messageOf(error) })));
      return true;
    }
    return this.autoplay ? this._continueAutoplay(this.autoplay) : false;
  }

  // 대기열이 비어 자동재생으로 잇는다. 틀었으면 true
  async _continueAutoplay(genre: string) {
    const { genres } = genreConfig.genres();
    if (!genres[genre]) {
      // 알 수 없는 장르(장르 목록 변경 전에 저장된 세션 등). 끄고 알린 뒤 일반 대기열 종료 흐름으로
      log.warn(L.player.autoplayUnknownGenre({ genre }));
      if (!this.quietFailures) playerEvents.notice(this, "autoplay-unknown-genre", { genre }).catch(noticeFailed(this, "autoplay-unknown-genre"));
      this.setAutoplay(false);
      return false;
    }
    const missing = genreConfig.unusableGenre(genre);
    if (missing) {
      log.warn(L.player.autoplayGenreUnusable({ genre, sources: missing.map(logSourceLabel).join(", ") }));
      if (!this.quietFailures) playerEvents.notice(this, "autoplay-genre-unusable", { genre, keys: missing.join(", ") }).catch(noticeFailed(this, "autoplay-genre-unusable"));
      this.setAutoplay(false);
      return false;
    }
    this.retry = FRESH;
    // 선택하지 못했으면 false로 대기열 소진 흐름으로 떨어진다.
    // 그냥 끝내면 현재곡이 끝난 곡을 가리킨 채 남아 곡 추가, 스킵이 전부 먹통이 된다.
    // 이때 자동재생은 켜 둔 채로 둔다. 후보를 한 번 못 찾은 것이 장르를 끌 이유는 아니다.
    return this.playAutoplayNow();
  }

  /**
   * 24/7 자리에서의 정지: 대기열을 비우고 지금 곡을 끝내 곡 없이 기다린다(채널, 플레이어는 남는다).
   * 사람의 멈춤은 푼다(남으면 다음 곡이 소리 없이 시작한다). 곡을 여는 중에는 부르지 않는다(usecases/controls가 거절한다)
   */
  async stopStaying() {
    trackState.clearQueue(this);
    const open = this.lifecycle.released || this.audioPlayer.state.status !== AudioPlayerStatus.Idle;
    if (!this.currentTrack || !open) {
      this.pause.setUser(false);
      await this.finishQueue({ stopped: true });
      return;
    }
    this._halting = true;
    this._stopWith("stop");
    // 정지를 건 뒤에 푼다. 먼저 풀면 멈춰 있던 곡이 정지 전에 잠깐 소리를 낸다
    this.pause.setUser(false);
  }

  // 다 끝났다. 다음 재생은 새로 시작하는 것이라 이전 곡 기록도 비운다. stopped: 24/7 자리에서 사람이 정지했다(끝난 패널이 "다 틀었어요"를 알리지 않는다)
  async finishQueue({ stopped = false }: { stopped?: boolean } = {}) {
    this._tellSkipped();
    trackState.reset(this, { history: true });
    this.warmer.stop(); // 곡 없이 기다리는 동안 틱을 돌리지 않는다. 다음 곡을 열면 다시 켠다

    this.showIdleVoiceStatus();
    // 세션은 끝난 패널 그리기를 기다리기 전에 지운다. 그리는 사이 새 곡이 시작되면(직후의 /play) 그 곡의 세션을 지우지 않는다
    this.persistence?.removeSession();

    await playerEvents.ended(this, stopped ? "stay-stop" : "queue-end");

    if (!this.currentTrack) this.idle.scheduleEmpty();
  }

  /**
   * 자동재생 후보 한 곡을 선택한다. 선택하지 못하면 null.
   *
   * 선택만 한다. 대기열도 재생도 건드리지 않는다. 호출부가 지금 틀지(playAutoplayNow)
   * 미리 대기열에 둘지(ensureAutoplayNext) 정한다. job: 실행한 yt-dlp의 작업(미리 선택은 prefetch라 yt-dlp의 백그라운드 큐에 선다)
   */
  async pickAutoplayTrack(job: Job | null = null) {
    if (!this.autoplay || typeof this.autoplay !== "string") return null;

    try {
      // 장르 정의와 기준값은 장르 설정 한 곳에서 관리. 장르가 기준값을 덮어쓴다.
      const cfg = this._autoplayConfig();
      if (!cfg) return null;

      // 최근에 튼 곡과 대기열에 이미 있는 곡을 함께 넘긴다. 미리 선택해 둔 자동재생 곡이
      // 대기열에 있으므로, 그걸 빼지 않으면 같은 곡을 두 번 선택할 수 있다.
      const recent = [this.currentTrack, ...this.previousTracks.slice(-20), ...this.queue].filter(Boolean);

      // 길 찾기는 바깥 경계(pickAutoplay)를 지난다. autoplayDeps: 그 안의 소스, 검색, 링크 데이터, AI 보조. 테스트만 넘긴다. 없으면 진짜
      const picked = await inGuild(this.guild.id, () => this.io.pickAutoplay(cfg, recent, this.autoplayDeps), job);
      if (!picked) {
        log.warn(L.player.autoplayNoPick({ genre: this.autoplay }));
        return null;
      }

      picked.requestedBy = this.guild.members.me?.user;
      picked.autoplay = true; // 대기열 표시, 정리에서 사용자 곡과 구분한다
      if (this.autoplay) picked.autoplayGenre = this.autoplay;

      // 어디서 어떻게 왔는지 한 줄. "이 곡이 왜 나왔지"를 로그로 되짚는 근거다.
      // platform으로는 구분하지 못한다. 음원을 직접 트는 곡도 platform은 출처 이름(anisongdb 등)이다.
      // 소리가 어디서 오는지는 음원 주소가 구분한다.
      const how = picked.audioFoundBy === "pinned" ? L.control.autoplayFromPinned({ url: picked.audioUrl }) : L.control.autoplayAudioFrom({ kind: inputKind(picked.audioUrl), url: picked.audioUrl, ledger: picked.audioFoundBy === "ledger" });
      clog.info(L.control.autoplayPicked({ title: logTitle(picked.title), artist: picked.artist || "?", genre: this.autoplay, source: picked.pickedFrom || "?", how }));
      return picked;
    } catch (error) {
      log.error(L.player.autoplayError({ error: messageOf(error) }));
      return null;
    }
  }

  /**
   * 틀 것이 하나도 없을 때. 아무거나 틀지 않고 알린 뒤 끈다.
   *
   * 조용히 멈추면 무엇이 잘못됐는지 알 길이 없다. pickTrack은 이미 모든 소스를 훑고 오므로
   * 여기까지 왔다는 것은 한 번 삐끗한 것이 아니라 정말로 낼 것이 없다는 뜻이다.
   */
  _giveUpAutoplay() {
    if (!this.autoplay) return;
    const genre = this.autoplay;
    log.warn(L.player.autoplayGaveUp({ genre }));
    playerEvents.notice(this, "autoplay-gave-up", { genre }).catch(noticeFailed(this, "autoplay-gave-up"));
    this.setAutoplay(false);
  }

  /** 지금 선택해서 바로 튼다. 곡이 끝났을 때와, 아무것도 안 틀고 있을 때 켠 경우. 틀었으면 true. */
  async playAutoplayNow() {
    const picked = await this.pickAutoplayTrack();
    if (!picked) {
      // 미리 선택(ensureAutoplayNext)에서는 끄지 않는다. 거기서는 선택하지 못해도 여기서 재시도한다.
      this._giveUpAutoplay();
      return false;
    }

    // 아무것도 안 틀던 새 플레이어면 앞 플레이어가 남긴 세션을 처리한다(이미 넘겨받았으면 아무것도 안 한다)
    this.takeOverSaved();
    trackState.enqueue(this, [picked]);
    trackState.shiftNext(this);
    await this.play(0);
    // 음성에 붙지 못해 버려졌다(play가 세션을 남기고 버린다)
    if (this.lifecycle.disposed) return false;

    // 패널이 없을 수 있다. 아무것도 안 틀던 서버에서 자동재생으로 처음 트는 길.
    // 패널 고치기는 있는 패널을 고칠 뿐이라, 그대로 두면 소리만 나고 화면이 없다.
    if (this.nowPlayingMessage) await playerEvents.refresh(this);
    else await playerEvents.started(this);
    return true;
  }

  /**
   * 곡이 시작될 때 다음 자동재생 곡을 미리 대기열에 둔다.
   *
   * 그래야 QueueWarmer가 평소처럼 다운로드해 두고 전환이 즉시가 된다. 곡이 끝난 뒤에 검색을 시작하면
   * 대기열에 머무는 시간이 0이라 다운로드해 둘 틈이 없다.
   *
   * 호출부는 기다리지 않는다. 검색에 몇 초가 걸리는데 그걸 기다리면 재생 시작이 늦어진다.
   */
  async ensureAutoplayNext() {
    if (this._autoplayPicking) return false; // 선택하는 중. 겹쳐 부르면 두 곡이 들어간다
    if (!this._canPrefetchAutoplay()) return false;

    this._autoplayPicking = true;
    try {
      // prefetchCount만큼 채운다. 한 번에 한 곡만 넣으면 값을 키워도 늘 한 곡 앞만 보게 된다
      // 이 함수는 곡이 시작할 때 한 번만 호출되고, 그 사이에는 다시 호출되지 않기 때문이다.
      //
      // 다만 쉬지 않고 연달아 선택하지는 않는다. 선택 한 번에 유튜브 검색이 여러 번 나가므로
      // (소스 재시도 × 검색어) 다섯 곡을 붙여 선택하면 수십 번이 몇 초 안에 몰린다.
      // 급한 것은 첫 곡뿐이니 나머지는 예열과 같은 간격(preload.gapMs)을 둔다.
      let added = 0;
      while (this._canPrefetchAutoplay()) {
        if (added > 0) {
          await this.io.sleep(config.preload.gapMs);
          if (!this._canPrefetchAutoplay()) break; // 쉬는 사이 사용자가 곡을 추가했을 수 있다
        }

        const picked = await this.pickAutoplayTrack("prefetch");
        if (!picked) break;
        // 선택하는 사이 대기열이 변했을 수 있다. 사용자가 곡을 추가했으면 미리 선택은 취소한다.
        if (!this._canPrefetchAutoplay()) break;

        // 선택했다는 줄은 pickAutoplayTrack이 이미 찍었다. 그쪽이 아티스트와 음원 출처까지 적는다.
        trackState.enqueue(this, [picked]);
        added++;
      }

      if (added) await refreshPanel(this, L.player.panelAutoplayTrack());
      return added > 0;
    } finally {
      this._autoplayPicking = false;
    }
  }

  // 지금 장르의 자동재생 설정. 기준값 위에 장르 설정을 얹는다. 모르는 장르면 null.
  _autoplayConfig() {
    const { defaults, genres } = genreConfig.genres();
    const name = this.autoplay;
    const genre = name ? genres[name] : undefined;
    // 이름도 같이 넘긴다. AI 보조가 "이 장르가 맞나"를 물을 때 쓴다(autoplay/assist).
    // 제외 키워드는 전역 하나다(장르마다 두지 않는다. 키워드 출처 필드가 덮어쓴다, autoplay/route)
    return name && genre ? { ...defaults, ...genre, blockedKeywords: defaults.blockedKeywords, genreName: name } : null;
  }

  // 미리 선택해 둘 수 있는 상태인가. 선택하기 전과 넣기 직전에 같은 것을 본다.
  _canPrefetchAutoplay() {
    if (!this.autoplay || typeof this.autoplay !== "string") return false;
    if (this.lifecycle.released) return false; // 일시정지해 뒀거나 휴면 중인 동안(망이 끊겼을 수 있다, 듣는 사람이 없다) 더 고르지 않는다
    if (!this.currentTrack) return false; // 틀고 있는 게 없으면 미리 둘 이유가 없다
    if (this.loop === "track") return false; // 한 곡 반복이면 다음 곡으로 넘어가지 않는다
    const want = Number(this._autoplayConfig()?.prefetchCount ?? GENRE_DEFAULTS.prefetchCount);
    return this.queue.length < Math.max(1, want);
  }

  // 내려간 영상을 선택한 자동재생 곡이면 기억해 두고(다음에 또 선택하지 않게) true. 우리가 선택한 것이니 사용자에게 알릴 일이 아니다
  _droppedDeadAutoplay(error: unknown) {
    const failed = this.currentTrack;
    if (!failed?.autoplay || !youtubeSource.isVideoUnavailableError(error)) return false;
    autoplayRoute.markDead(failed);
    log.info(L.player.autoplayTrackUnavailable({ title: logTitle(failed.title) }));
    return true;
  }

  /**
   * 곡을 못 틀었다. 실패가 어디까지 닿는지(player/failure-scope)로 정한다:
   * 곡 탓은 넘기고 세지 않는다, 환경 탓은 넘기지 않고 그 곡에서 일시정지해 둔다(넘기면 멀쩡한 대기열을 태운다), 모름은 넘기고 세어 연달아 한도에 닿으면 그 곡에서 일시정지해 둔다.
   * 같은 곡을 이어 열다(continued: 위치 이동, 끊김 복구, 세션 복원, 음성 복구) 곡 탓이 아닌 실패는 들리던 곡이라 그 위치(at)에서 일시정지해 둔다
   * tell: 넘길 때 무엇이 잘못됐는지 채널에 알린다. counted: 모름을 연달은 실패로 센다(끝난 방송은 세지 않는다)
   */
  async handleError(error: unknown, { tell = false, counted = true, at = 0, continued = false }: { tell?: boolean; counted?: boolean; at?: number; continued?: boolean } = {}) {
    const failed = this.currentTrack;
    const scope = failureScope(error, { direct: servedDirectly(failed) });
    this._countAutoplayFailure(failed);
    if (this._droppedDeadAutoplay(error)) tell = false;
    if (this._parkedOnFailure(error, scope, { at, continued, counted })) return;
    // 곡 탓이면 대기열의 같은 곡도 뺀다(같은 이유로 안 열린다)
    await this._skipFailed(error, { tell, removed: scope === "track" && failed ? this._dropCopies(failed) : 0 });
  }

  // 자동재생이 고른 곡은 갈래와 상관없이 따로 센다. 곡 탓을 세지 않으면 실패 → 자동재생 → 실패의 고리를 끊을 것이 없다
  _countAutoplayFailure(failed: QueuedTrack | null) {
    if (!failed?.autoplay || ++this.autoplayFailures < FAILED_TRACKS_LIMIT) return;
    this.autoplayFailures = 0;
    this._giveUpAutoplay();
  }

  // 넘기지 않고 그 곡에서 일시정지해 둘 실패인가. 일시정지해 뒀으면 true
  _parkedOnFailure(error: unknown, scope: FailureScope, { at, continued, counted }: { at: number; continued: boolean; counted: boolean }) {
    if (scope === "environment") this.park(at, { kind: "environment", error });
    else if (continued && scope !== "track") this.park(at, { kind: "dropped", error });
    else if (scope === "unknown" && counted && this._countFailure()) this.park(0, { kind: "failures", count: this._takeFailures() });
    else return false;
    return true;
  }

  // 못 튼 곡을 넘긴다. tell: 무엇이 잘못됐는지 채널에 알린다. removed: 같이 뺀 같은 곡 수
  async _skipFailed(error: unknown, { tell, removed }: { tell: boolean; removed: number }) {
    this.recorder.failed(this.currentTrack);
    // 못 튼 곡의 재생, 위치를 버린다(곡 끝과 같이). 남기면 다음 곡을 여는 동안 주기 저장이 그 위치를 새 곡의 위치로 쓴다
    this.playback = null;
    this.heldPositionMs = 0;

    // 대기열이 비었어도 자동재생 중이면 멈추지 않는다. 그대로 두면 봇이 얼어붙는다.
    if (this.queue.length === 0 && this.autoplay) {
      trackState.setCurrent(this, null);
      if (await this.playAutoplayNow()) return;
    }

    // 남은 곡이 있으면 못 튼 원인을 알리고 다음 곡으로 넘긴다
    if (this.queue.length > 0) {
      if (tell) this._tellSkip(error, removed);
      trackState.shiftNext(this);
      await this.play(0);
    } else {
      trackState.setCurrent(this, null);
      // 마지막 곡 실패 정리: 오디오플레이어를 정지해 '말하는 중'(speaking) 상태, 유령 재생을 해제.
      // 사용자 알림은 호출자(명령 editReply / 대시보드 응답)가 play() 반환값으로 처리한다. 여기서 텍스트 채널로 또 보내지 않는다.
      try {
        this.audioPlayer.stop(true);
      } catch (error) {
        log.warn(L.player.audioPlayerStopFailed({ error: messageOf(error) }));
      }
      // 틀 곡이 없다. 다 튼 것과 같이 끝낸다(끝난 패널, 세션 삭제, 나갈 예약). 곡 추가가 첫 곡을 트는 중이면 곡 추가 쪽이 끝낸다
      if (!this.finishByCaller) await this.finishQueue();
    }
  }

  // 대기열에서 이 곡과 요청 키가 같은 곡을 뺀다. 뺀 수
  _dropCopies(track: QueuedTrack) {
    const key = track.requestKey;
    if (!key) return 0;
    let removed = 0;
    for (let i = this.queue.length - 1; i >= 0; i--) {
      if (this.queue[i]?.requestKey !== key) continue;
      trackState.removeAt(this, i);
      removed++;
    }
    if (removed) log.info(L.player.duplicatesRemoved({ track: this._trackLabel(track), count: removed }));
    return removed;
  }

  // 곡 탓으로 넘겼다고 알린다. 연달아 넘긴 것이 셋을 넘으면 그 뒤는 모았다가 소리가 나기 시작할 때 한 번에(삭제된 곡만 든 재생목록에 알림이 쌓이지 않게)
  _tellSkip(error: unknown, removed: number) {
    if (++this.skippedInRow <= SKIP_NOTICES_IN_ROW) playerEvents.notice(this, "skipped-after-error", { error, removed }).catch(noticeFailed(this, "skipped-after-error"));
    else this.skippedQuiet++;
  }

  // 모아 둔 넘기기를 알린다. 소리가 나기 시작했거나 대기열이 끝났을 때
  _tellSkipped() {
    const quiet = this.skippedQuiet;
    this.skippedInRow = 0;
    this.skippedQuiet = 0;
    if (quiet > 0) playerEvents.notice(this, "skipped-more", { count: quiet }).catch(noticeFailed(this, "skipped-more"));
  }

  /**
   * 그 곡에서 일시정지해 둔다(parked): 지금 곡은 그대로, 열린 소리는 없고, 사람이 ▶ 해야 다시 연다. 실패로 멈추는 길은 이것 하나다.
   * 저장은 사람의 멈춤, 위치로 한다(복원이 멈춘 채 되살린다). at: 다시 열 위치
   */
  park(at: number, why: ParkReason) {
    if (this.lifecycle.disposed || !this.currentTrack) return;
    // 단계를 먼저 바꾼다. 아래에서 열려 있던 소리를 내리면 Idle이 동기로 오는데, 그 끝 처리가 곡을 넘기지 않게(onAudioIdle이 parked를 본다)
    this.lifecycle.to("parked", why.kind);
    this._clearSilentStop();
    if (this.audioPlayer.state.status !== AudioPlayerStatus.Idle) this.audioPlayer.stop(true);
    this._endReason = null;
    this.sponsorSkipper?.stop();
    this.warmer.stop();
    this.watch.stopIdle();
    this.watch.stopOverflow();
    this.releaseAudioProtection();
    this.playback = null;
    this.heldPositionMs = Math.max(0, at || 0);
    this._parkedOverUserPause = this.pause.userPaused;
    this.pause.setUser(true);
    // 소리를 한 번도 열지 못한 플레이어는 상태 동기화에 없어 설정 변경이 저장되지 않는다. 붙이고 지금 상태를 곧바로 쓴다
    this.persistence.startPeriodicSave();
    bestEffort(log, this.persistence.save("parked"), L.player.sessionSave()); // 쓰기는 동기라 여기서 끝난다
    this._showTrackInVoiceStatus();
    log.warn(L.player.parkedOnTrack({ track: this._trackLabel(), kind: why.kind, reasonSuffix: why.error ? ` | ${renderLogText(failureReason(why.error, youtubeSource.cookiesConfigured()))}` : "" }));
    // 기다리지 않는다. 기다리는 사이 재생 버튼으로 시작한 새 재생을 이 실패한 재생의 끝 정리가 덮는다
    if (!this.quietFailures) playerEvents.notice(this, "parked", why).catch(noticeFailed(this, `parked(${why.kind})`));
  }

  // 일시정지해 둔 곡을 떠난다(넘기기, 점프, 이전, 대기열 소진). park가 건 일시정지를 되돌린다. 사람이 이미 일시정지했으면 남긴다
  _leaveParked() {
    const userPausedBefore = this._parkedOverUserPause;
    this._parkedOverUserPause = false;
    if (!userPausedBefore) this.pause.setUser(false);
  }

  /** ▶: 일시정지해 둔 곡을 그 위치부터 다시 연다. 이미 여는 중이거나 끝 처리가 걸려 있으면(방금 넘김) 아무것도 안 한다 */
  async retryParked() {
    if (!this.lifecycle.parked || this._endScheduled) return;
    this._parkedOverUserPause = false;
    this._retryingParked = true;
    try {
      this.pause.setUser(false);
      await this.play(this.getCurrentTime(), { continued: true });
    } finally {
      this._retryingParked = false;
    }
  }

  /** 실패로 일시정지해 둔 곡이 있다(재생 버튼으로 다시 여는 중 포함). 화면에는 이때도 곡이 일시정지로 보인다 */
  get parked() {
    return this.lifecycle.parked || this._retryingParked;
  }

  // ── 스트림 휴면: 장시간 일시정지한 곡의 스트림(ffmpeg, 원본 연결, 인코딩 세션)을 해제하고, 일시정지가 풀리면 그 위치부터 다시 연다 ──

  /**
   * 스트림을 해제한다. 곡, 위치, 재생 정보(SponsorBlock 구간, 라이브 판정, 받아 둔 원본)는 남는다. 해제했으면 true.
   * 열린 곡이 일시정지 중이고 끝 처리, 무음 정지가 걸려 있지 않을 때만. 라이브는 이어 틀 위치가 없어 휴면시키지 않는다
   */
  rest() {
    const pb = this.playback;
    if (this.lifecycle.phase !== "playing" || !pb?.resource || !this.paused || this.isLive || this._endScheduled || this.lifecycle.ending || this.isStopping) return false;
    const at = this.getCurrentTime();
    // 소리를 낸 곡이면 연달은 실패가 아니다. 곡 끝(onTrackEnd)은 리소스가 낸 시간으로 보는데 휴면하면 리소스가 없다
    if ((pb.resource.playbackDuration ?? 0) >= PROGRESS_MS) this._resetFailures();
    // 단계를 먼저 바꾼다. 아래 stop이 Idle을 동기로 알리는데, 그 끝 처리가 곡을 넘기지 않게(onAudioIdle이 released를 본다)
    this.lifecycle.to("resting", L.watchdog.longPause());
    pb.startOffsetMs = at;
    pb.resource = null;
    this.heldPositionMs = at;
    this.audioPlayer.stop(true);
    // Idle이 멎음 감시를 다시 건다. 해제한 뒤에 끈다
    this.watch.stopIdle();
    this.watch.stopOverflow();
    this.sponsorSkipper?.stop();
    this.persistence?.savePosition();
    log.info(L.player.restingStarted({ track: this._trackLabel(), positionSeconds: Math.round(at / 1000) }));
    return true;
  }

  /** 휴면 중인 곡의 스트림을 그 위치부터 다시 연다. 아직 멈춰야 하거나 끝 처리가 걸려 있으면(방금 넘김) 아무것도 안 한다 */
  async wake() {
    if (!this.lifecycle.resting || this.paused || this._endScheduled || this.lifecycle.ending || this.isStopping || !this.currentTrack) return;
    this._waking = true;
    try {
      log.info(L.player.restingWake({ track: this._trackLabel() }));
      await this.play(this.getCurrentTime(), { continued: true });
    } finally {
      this._waking = false;
    }
  }

  /** 휴면 중인 곡이 있다(다시 여는 중 포함). 화면은 이때도 곡을 보인다 */
  get resting() {
    return this.lifecycle.resting || this._waking;
  }

  // ── 세션 영속화. 로직은 SessionPersistence ────────────────────────────────

  /** 앞 플레이어가 남긴 세션을 지우고 이 플레이어의 것으로 삼는다. 사람이 넣은 곡이 있었으면 채널에 알린다(이어 듣기는 /join). 음성에 붙은 뒤 첫 쓰기 전에 부른다 */
  takeOverSaved() {
    const count = this.persistence.claimSaved();
    if (count > 0) playerEvents.notice(this, "saved-session-replaced", { count }).catch(noticeFailed(this, "saved-session-replaced"));
    return count;
  }

  /** 쓸 채널을 정한다. 준 것만 바꾸고 null은 덮지 않는다(대시보드처럼 텍스트 채널이 없는 진입점이 지우지 않게) */
  bindChannels({ voice = null, text = null }: { voice?: VoiceBasedChannel | null; text?: GuildTextBasedChannel | null }) {
    if (voice) this.voiceChannel = voice;
    if (text) this.textChannel = text;
    this.settingsSink?.onSettingsChanged();
  }

  /** 패널을 다른 텍스트 채널로 옮긴다. 옛 패널 참조를 놓는다(옛 패널은 새로 올릴 때 기록을 보고 치운다) */
  movePanel(channel: GuildTextBasedChannel) {
    this.nowPlayingMessage = null;
    this.nowPlayingWebhook = null;
    this.textChannel = channel;
    this.settingsSink?.onSettingsChanged();
  }

  /** 저장된 설정을 복원한다(세션 복원). 억제 사유는 건드리지 않는다(지금 음성 상태에서 계산하므로 syncHolds가 맞춘다) */
  restoreSettings({ volume, loop, autoplay, userPaused }: { volume?: number | null; loop: Loop; autoplay: string | false; userPaused: boolean }) {
    this.pause.setUser(userPaused);
    if (typeof volume === "number") this.volume = Math.max(0, Math.min(VOLUME_MAX, volume));
    this.loop = loop;
    this.autoplay = autoplay;
  }

  /** 지금 곡을 음성 채널 상태에. 일시정지면 그 접두어로(접두어의 앱 이모지만 바꾸고 500자로, rules/voice-status-text) */
  _showTrackInVoiceStatus() {
    if (!this.currentTrack) return;
    const { playingPrefix, pausedPrefix } = config.voiceStatus;
    writeVoiceStatus(this, voiceStatusText(this.paused ? pausedPrefix : playingPrefix, this.currentTrack.title ?? "", emojiBook()));
  }

  /** 곡 없이 기다리는 동안의 음성 채널 상태(대기 중 문구) */
  showIdleVoiceStatus() {
    writeVoiceStatus(this, voiceStatusText(config.voiceStatus.idleText, "", emojiBook()));
  }

  /** 음성 채널 상태를 지금 모습으로 다시 쓴다(앱 이모지 id가 바뀐 뒤 옛 id를 가리키지 않게) */
  refreshVoiceStatus() {
    if (!this.voiceChannel) return;
    if (this.currentTrack) this._showTrackInVoiceStatus();
    else this.showIdleVoiceStatus();
  }

  /** 스테이지에서 발언을 요청했다, 발언자가 될 길이 없다(voice-link가 알린다) */
  noticeStage(code: "stage-requested" | "stage-cannot-speak") {
    playerEvents.notice(this, code, {}).catch(noticeFailed(this, code));
  }

  /** 봇이 다른 음성 채널로 옮겨졌다. 옛 채널에 우리가 쓴 상태를 지우고(사람이 남아 있으면 디스코드가 지우지 않는다) 새 채널에 지금 상태를 쓴다 */
  movedVoiceStatus(fromId: string) {
    this.updateVoiceStatus("", fromId).catch((error: unknown) => {
      // 이전 채널이 삭제됐거나(10003) 이미 나간 채널이라 채널 관리 권한이 없으면(50013) 지울 상태도 없다. 나머지는 남긴다
      const code = codeOf(error);
      if (code === 10003 || code === 50013) return;
      log.warn(L.player.movedOldStatusClearFailed({ guild: guildLabel(this), channel: fromId, error: withCode(error) }));
    });
    if (this.currentTrack) this._showTrackInVoiceStatus();
    else this.showIdleVoiceStatus();
  }

  // 실패하면 예외를 던진다. 호출부가 받는다. channelId를 주지 않으면 지금 음성 채널
  async updateVoiceStatus(status: string | null, channelId = this.voiceChannel?.id) {
    const channel = channelId ? this.guild.channels.cache.get(channelId) : null;
    // 상태 문구는 일반 음성 채널에만 있다(스테이지에는 없다)
    if (!channel || channel.type !== ChannelType.GuildVoice) return;

    const me = this.guild.members.me;
    if (!me) return;
    const perms = channel.permissionsFor(me);
    if (!perms?.has(PermissionFlagsBits.SetVoiceChannelStatus)) return;

    // 사람이 적어 둔 상태는 건드리지 않는다. 현재 값은 게이트웨이로만 알 수 있다(voiceChannelStatus).
    if (!voiceChannelStatus.canWrite(channel.id)) return;

    await this.guild.client.rest.put(`/channels/${channel.id}/voice-status`, { body: { status: status ?? "" } });
    voiceChannelStatus.mark(channel.id, status ?? "");
  }

  /** 이 뒤로 만드는 플레이어의 바깥 경계 기본값. 테스트만 쓴다. 인자 없이 부르면 진짜로 돌아간다 */
  static useBoundary(overrides?: Partial<Boundary>) {
    defaultBoundary = overrides ? { ...REAL, ...overrides } : REAL;
  }
}

export type { Boundary, PanelMessage, PanelHook, PlayerEnd };
export { Player };
