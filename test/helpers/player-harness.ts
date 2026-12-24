// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 진짜 Player를 세워 play()를 끝까지 돌리는 하네스.
//
// 다른 테스트는 가짜 객체에 메서드를 빌려 붙여 일부만 테스트하므로, 생성자와 협력자가 다 얽힌
// play()는 돌지 않는다. 여기서는 플레이어를 진짜로 만들고, 바깥과 닿는 곳만 교체한다.
//
//   음성 라이브러리, ffmpeg, 청크 스트림, HTTP, 직접 링크, 스트림 주소
//                                          플레이어의 바깥 경계로 넘긴다(Player.useBoundary). 명령, 곡 추가가
//                                          만드는 플레이어도 같은 가짜를 쓴다
//   캐시 DB                                진짜 audioCache를 임시 DB로. "캐시 DB에 무엇을 적었나"를 그대로 본다
//   다운로드, SponsorBlock, 유튜브 매칭   테스트마다 behavior에 적은 것을 반환한다(바깥 경계로 넘긴다)
//   음성 연결, 세션 저장, 예열            연결은 붙은 것으로, 저장은 호출한 것만 기록한다
//
// node --test는 테스트 파일마다 프로세스를 따로 실행하므로 여기서 바꾼 것이 다른 테스트 파일로 새지 않는다.

import { after } from "node:test";
import fs from "fs";
import os from "os";
import path from "path";
import { EventEmitter } from "events";
import { PassThrough, Writable, type Readable } from "stream";
import { audioKeyOf } from "../../src/rules/audio-key-of.ts";
import type { AudioPlayer, StreamType, VoiceConnection } from "@discordjs/voice";
import type { OpusOutput } from "../../src/media/opus-output.ts";
import type { EncodeSession, SessionHooks } from "../../src/media/encode-pool.ts";
import type { Guild, GuildTextBasedChannel, VoiceBasedChannel } from "discord.js";
import type { Boundary } from "../../src/player/player.ts";
import type { QueuedTrack } from "../../src/player/track.ts";
import type { DownloadTrack } from "../../src/media/cache-download.ts";
import type { ChunkedOptions } from "../../src/media/chunked-stream.ts";
import type { SeekRequest, SeekAnswer, DirectSeekRequest, DirectSeekAnswer } from "../../src/media/seek-start.ts";
import { startOf, type FragmentOptions } from "../../src/media/fragment-stream.ts";
import type { StreamInfo } from "../../src/sources/stream-url.ts";
import type { Segments } from "../../src/sources/sponsor-block.ts";
import type { RestoredSession } from "../../src/store/player-sessions.ts";
import type { AudioRow } from "../../src/store/audio-cache.ts";
import type { LookupRow } from "../../src/store/rows.ts";

// 가짜 ffmpeg 프로세스와 오디오 리소스. 테스트가 읽는 필드
type FakeChild = EventEmitter & { args: string[]; label: string; stdout: PassThrough; stderr: PassThrough; stdin: Writable; written: Buffer[]; exitCode: number | null; signalCode: string | null; killed: boolean; kill(): boolean };
// input은 출력 스트림(media/opus-output)이다. 그 PCM 소스는 input.source
type FakeResource = {
  input: OpusOutput;
  options: { inputType?: StreamType; inlineVolume?: boolean; metadata?: unknown };
  metadata: unknown;
  playbackDuration: number;
  audioPlayer?: unknown;
  playStream: { destroy(): void };
};

// 재생 입력이 fetch에 넘기는 필드
type FetchInit = { headers: Record<string, string>; signal?: AbortSignal };

// 판정 테스트에서 무엇이 불렸는지 모은다. 테스트마다 reset()으로 비운다
const calls = {
  spawns: [] as FakeChild[],
  resources: [] as FakeResource[],
  chunked: [] as ChunkedOptions[],
  seeks: [] as SeekRequest[], // 인덱스로 받기 시작할 위치를 조회한 요청
  directSeeks: [] as DirectSeekRequest[], // 직접 링크 파일의 색인을 조회한 요청
  chunkedStreams: [] as Array<PassThrough & { received: number; resuming: boolean }>, // 청크 스트림 가짜. 받은 양, 이어받는 중인가는 테스트가 정한다
  fragments: [] as FragmentOptions[], // 세그먼트 스트림을 연 요청
  fetches: [] as Array<{ url: string; init: FetchInit }>,
  downloads: [] as DownloadTrack[],
  persists: [] as string[],
  settings: 0, // 플레이어가 설정이 바뀌었다고 알린 횟수
  positions: 0, // 지금 위치만 쓴 횟수
  directStreams: [] as string[],
  sink: [] as string[],
  steps: [] as string[],
  sent: [] as unknown[], // 텍스트 채널에 보낸 것
  recoveries: [] as string[], // 연결 복구를 시작한 것
};

// ── 1. 음성 라이브러리 ──────────────────────────────────────────────────
import { AudioPlayerStatus } from "@discordjs/voice";
import { cacheDb } from "../../src/store/cache-db.ts";
import * as stores from "../../src/store/stores.ts";
import { renderLogText, type LogText } from "../../src/infra/log/log-text.ts";

class FakeAudioPlayer extends EventEmitter {
  state: { status: AudioPlayerStatus; resource?: unknown };
  played: unknown[];
  stops: number;

  constructor() {
    super();
    this.state = { status: AudioPlayerStatus.Idle };
    this.played = [];
    this.stops = 0;
  }
  // voice처럼 넘겨받은 리소스에 표시하고, 교체하거나 멈추면 옛 리소스를 destroy 한다
  play(resource: unknown) {
    if (this.state.resource && this.state.resource !== resource) destroyResource(this.state.resource);
    (resource as FakeResource).audioPlayer = this;
    this.played.push(resource);
    this.state = { status: AudioPlayerStatus.Buffering, resource };
  }
  pause() {
    if (this.state.status !== AudioPlayerStatus.Playing) return false;
    this.state = { ...this.state, status: AudioPlayerStatus.Paused };
    return true;
  }
  unpause() {
    if (this.state.status !== AudioPlayerStatus.Paused) return false;
    this.state = { ...this.state, status: AudioPlayerStatus.Playing };
    return true;
  }
  stop() {
    this.stops += 1;
    if (this.state.resource) destroyResource(this.state.resource);
    this.state = { status: AudioPlayerStatus.Idle };
    return true;
  }
}

const destroyResource = (resource: unknown) => (resource as Partial<FakeResource>).playStream?.destroy?.();

// 인코딩 워커 대신. 플레이어 테스트는 소리를 읽지 않는다. 빈 패킷이면 missedFrames가 쌓이므로 크기를 맞춘다.
// 보낸 프레임의 패킷은 read()의 drain이 주고, 읽지 않으면 다음 마이크로태스크에 준다(실제의 이벤트 길). send 안에서 바로 주면 실제에 없는 재진입이 생긴다
function fakeEncoder(hooks: SessionHooks): EncodeSession {
  let queued = 0;
  let scheduled = false;
  let freed = false;
  const deliver = () => {
    scheduled = false;
    for (; queued > 0 && !freed; queued--) hooks.onPacket(Buffer.alloc(320));
  };
  return {
    depth: 2,
    send() {
      queued++;
      if (scheduled) return;
      scheduled = true;
      queueMicrotask(deliver);
    },
    drain: deliver,
    late() {},
    underrun() {},
    free() {
      freed = true;
    },
    describe: () => ({ worker: null, oldestMs: null }),
  };
}

function createAudioResource(input: OpusOutput, options: FakeResource["options"] = {}): FakeResource {
  const resource: FakeResource = {
    input,
    options,
    metadata: options.metadata,
    playbackDuration: 0,
    // StreamType.Opus면 voice의 playStream은 넘긴 출력 그 자체다
    playStream: { destroy: () => input.destroy() },
  };
  calls.resources.push(resource);
  return resource;
}

// ── 2. ffmpeg ─────────────────────────────────────────────────────────
function fakeChild(args: string[], label: string): FakeChild {
  const written: Buffer[] = []; // 입력(stdin)으로 들어온 데이터를 모은다
  const child: FakeChild = Object.assign(new EventEmitter(), {
    args,
    label,
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    stdin: new Writable({
      write: (chunk: Buffer, _e, done) => {
        written.push(chunk);
        done();
      },
    }),
    written,
    exitCode: null,
    signalCode: null,
    killed: false,
    kill: () => {
      child.killed = true;
      return true;
    },
  });
  return child;
}
function spawnFfmpeg(args: string[], label: string) {
  const child = fakeChild(args, label);
  calls.spawns.push(child);
  return child;
}
const caps = { ok: true, https: true, hls: true, dash: true, segMaxRetry: true, chromaprint: true };

// ── 3. 청크 스트림 ─────────────────────────────────────────────────────
async function openChunkedStream(opts: ChunkedOptions) {
  calls.chunked.push(opts);
  if (behavior.chunked) await behavior.chunked(opts);
  const stream = Object.assign(new PassThrough(), {
    received: 0,
    resuming: false,
    stats: () => ({ requests: 1, received: stream.received, totalBytes: opts.totalBytes, idleMs: 0, expiresInS: null, resuming: stream.resuming }),
  });
  calls.chunkedStreams.push(stream);
  return stream;
}

// 인덱스 조회 가짜. 기본은 없음이라 청크 스트림은 처음부터 받는다
async function seekDirect(request: DirectSeekRequest): Promise<DirectSeekAnswer> {
  calls.directSeeks.push(request);
  return behavior.seekDirect ? behavior.seekDirect(request) : { ok: false, why: "테스트", near: true };
}
async function seekStart(request: SeekRequest): Promise<SeekAnswer> {
  calls.seeks.push(request);
  return behavior.seekStart ? behavior.seekStart(request) : { ok: false, why: "테스트", near: true };
}

// 세그먼트 스트림 가짜. 진짜처럼 위치가 든 세그먼트의 시작부터 내보낸다고 알린다
function openFragmentStream(opts: FragmentOptions) {
  calls.fragments.push(opts);
  const { atMs } = startOf(opts.fragments, opts.durationMs, opts.startMs);
  return Object.assign(new PassThrough(), { startedAtMs: atMs, describe: () => "세그먼트 가짜" });
}

// ── 4. 캐시 DB: 진짜를 임시 DB로 ──────────────────────────────────────
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "player-harness-"));
const audioCache = await import("../../src/store/audio-cache.ts");
audioCache._setCacheDir(path.join(TMP, "audio_cache"));
stores.open(TMP);
audioCache.initialize();
// 테스트 파일이 끝나면 삭제한다. DB를 먼저 닫아야 Windows에서 삭제된다
after(() => {
  audioCache.close();
  stores.close();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5 });
});

// 설정. 캐시 길이 상한은 테스트마다 기본값으로 되돌린다(reset)
const config = (await import("../../src/config/index.ts")).default;
const DEFAULT_MAX_TRACK_SEC = 60 * 60;

// ── 5. Player와 협력자를 import해 바깥 경계에 가짜를 넘긴다 ────────────────
const Player = (await import("../../src/player/player.ts")).Player;
type Player = InstanceType<typeof Player>;
const { TrackDownloader } = await import("../../src/media/cache-download.ts");
const SponsorBlock = await import("../../src/sources/sponsor-block.ts");
const VoiceLink = (await import("../../src/player/voice-link.ts")).VoiceLink;
const SessionPersistence = (await import("../../src/player/session-mirror.ts")).SessionPersistence;
const QueueWarmer = (await import("../../src/player/queue-warmer.ts")).QueueWarmer;
const { PlayerRegistry } = await import("../../src/player/registry.ts");
// 직접 링크 곡의 파일 태그, 앨범 아트 찾기는 원본을 열지 않는다(테스트는 네트워크로 나가지 않는다). 찾기는 embedded-art 테스트가 따로 본다
(await import("../../src/sources/embedded-art.ts"))._internals.useOpen(async () => {
  throw new Error("테스트에서는 원본을 열지 않는다");
});
const playerEvents = await import("../../src/player/events.ts");
// 운영처럼 버려진 플레이어는 레지스트리가 뺀다(그 서버에 이 플레이어가 아직 있을 때만). 서버마다 레지스트리가 따로라 알림은 여기서 한 번만 듣는다
playerEvents.on("disposed", (player) => registryOf(player)?.forget(player));

// 협력 모듈 가짜. 플레이어의 바깥 경계(createVoice, createPersistence, createWarmer)로 넘긴다
// 붙은 것으로 둔 연결. 테스트는 emit으로 상태를 흉내 낸다
// 파기한 방식(leave: 나가기 요청, stay: 채널에 남음)을 destroyed에 적는다
const fakeConnection = () =>
  Object.assign(new EventEmitter(), {
    state: { status: "ready" },
    destroyed: [] as string[],
    destroy(adapterAvailable = true) {
      this.destroyed.push(adapterAvailable ? "leave" : "stay");
    },
    subscribe() {},
  }) as unknown as VoiceConnection & { destroyed: string[] };
class FakeVoice extends VoiceLink {
  override recover(why: LogText) {
    calls.recoveries.push(renderLogText(why));
  }
  override async connect() {
    await behavior.connect?.();
    this.player.connection = fakeConnection();
    this.state = "ready";
    return true;
  }
}

// 대기열이 바뀔 때 세션 저장이 받는 알림(on…)은 어떤 알림이 어떤 순서로 가는지만 남긴다
class FakePersistence extends SessionPersistence {
  override _mirror() {}
  override async save(reason: string) {
    calls.persists.push(reason);
  }
  override startPeriodicSave() {}
  override stopPeriodicSave() {}
  // 잠깐 모았다가 쓰는 것은 세션 저장 테스트가 본다. 여기서는 알림만 센다
  override onSettingsChanged() {
    calls.settings++;
  }
  override savePosition() {
    calls.positions++;
  }
  override removeSession() {
    calls.persists.push("remove");
  }
  // 테스트가 복원을 정했으면 그것으로(결과는 복원한 뒤의 상태로 구분한다). 아니면 진짜
  override async restoreSession(record: RestoredSession | null | undefined, options?: { announce?: boolean }) {
    if (behavior.restore) {
      await behavior.restore.call(this.player, record, options);
      if (this.player.lifecycle.parked) return "parked";
      return this.player.currentTrack ? "restored" : this.player.queue.length ? "failed" : "empty";
    }
    return super.restoreSession(record, options);
  }
  override onSetCurrent() {
    calls.sink.push("onSetCurrent");
  }
  override onEnqueue() {
    calls.sink.push("onEnqueue");
  }
  override onTake() {
    calls.sink.push("onTake");
  }
  override onRetire() {
    calls.sink.push("onRetire");
  }
  override onRewind() {
    calls.sink.push("onRewind");
  }
  override onRemoveAt() {
    calls.sink.push("onRemoveAt");
  }
  override onMove() {
    calls.sink.push("onMove");
  }
  override onClearQueue() {
    calls.sink.push("onClearQueue");
  }
  override onReset() {
    calls.sink.push("onReset");
  }
  override onReplace() {
    calls.sink.push("onReplace");
  }
}

class FakeWarmer extends QueueWarmer {
  override start() {}
}

// 테스트마다 바꾸는 협력자. 기본값은 "아무 일도 안 일어남"
type Behavior = {
  stream: ((track: QueuedTrack, options?: { fresh?: boolean }) => StreamInfo | Promise<StreamInfo>) | null;
  equivalent: ((track: QueuedTrack) => string | null) | null;
  sponsor: ((track: QueuedTrack) => Segments | null | Promise<Segments | null>) | null;
  download: ((track: DownloadTrack) => string | Promise<string>) | null;
  fetch: ((url: string, init: FetchInit) => unknown) | null;
  chunked: ((opts: ChunkedOptions) => unknown) | null;
  seekStart: ((request: SeekRequest) => SeekAnswer | Promise<SeekAnswer>) | null;
  seekDirect: ((request: DirectSeekRequest) => DirectSeekAnswer | Promise<DirectSeekAnswer>) | null;
  directStream: ((url: string, opts?: { startMs?: number; liveOnly?: boolean; reopen?: { after: string | null } | null; onResumed?: (info: { attempts: number; downtimeMs: number; starvedMs: number }) => void }) => Readable | Promise<Readable>) | null;
  restore: ((this: Player, record: RestoredSession | null | undefined, options?: { announce?: boolean }) => unknown) | null;
  autoplay: (() => QueuedTrack | null) | null;
  connect: (() => unknown) | null;
  encoder: (() => boolean) | null;
};
const behavior: Behavior = {
  stream: null, // (track, options) → streamInfo. 예외를 던지면 스트림 실패. options.fresh: 다시 쓴 주소가 열리지 않아 새로 조회한다
  equivalent: null, // (track) → youtubeUrl. 스포티파이의 유튜브 매칭
  sponsor: null, // (track) → SponsorBlock.forTrack의 반환값
  download: null, // (track) → Promise<file>. 기본은 끝나지 않는 약속
  fetch: null, // (url, init) → Response 비슷한 것
  chunked: null, // (opts) → 예외를 던지면 청크 스트림의 첫 요청 실패
  seekStart: null, // (request) → 인덱스의 답. 기본은 없음(처음부터 받는다)
  seekDirect: null, // (request) → 직접 링크 색인의 답. 기본은 없음
  directStream: null, // (url) → Readable
  restore: null, // function (record), this는 플레이어. 세션 복원(명령, 곡 추가의 분기)
  autoplay: null, // () → 자동재생이 선택할 곡. 기본은 못 찾음
  connect: null, // () → 예외를 던지면 음성 채널에 붙지 못함
  encoder: null, // () → false면 인코딩 워커를 쓸 수 없음. 기본은 쓸 수 있음
};

// 유튜브 매칭 가짜. 찾으면 진짜처럼 트랙에 음원 주소를 적는다
const findEquivalent = async (track: QueuedTrack) => {
  calls.steps.push("equivalent");
  const url = behavior.equivalent ? behavior.equivalent(track) : null;
  if (url) {
    track.audioUrl = url;
  }
  return url;
};
// 진짜처럼 영상 ID를 알 때만 결과를 반환한다(스포티파이는 유튜브 매칭 뒤)
const sponsorFor = async (track: QueuedTrack) => {
  calls.steps.push("sponsor");
  if (!SponsorBlock._trackVideoId(track)) return null;
  return behavior.sponsor ? behavior.sponsor(track) : null;
};
// 진짜 다운로드는 첫 await 전에 두 가지를 동기로 한다. 캐시 파일 기록에 "다운로드 중" 행을 만들고(recordDownloadStart),
// 다운로드 중 목록에 올린다. play() 끝의 링크 데이터 기록이 그 행에 기대므로(외래 키) 가짜도 똑같이 해야 한다.
// 다운로드 중 목록은 진짜 것을 쓴다. 그래야 다운로드 중인 파일을 캐시로 치지 않는 판정(findCacheFile)이 그대로 돈다
const { inFlight } = TrackDownloader._internals;
class FakeDownloader extends TrackDownloader {
  override downloadTrack(track: DownloadTrack) {
    calls.downloads.push(track);
    const key = audioKeyOf(track.audioUrl);
    if (key) audioCache.recordDownloadStart(key, track);
    const filepath = this.trackFilePath(track);
    const download = behavior.download;
    const running: Promise<string> = download ? Promise.resolve().then(() => download(track)) : new Promise(() => {});
    inFlight.set(filepath, running);
    running.then(
      () => inFlight.delete(filepath),
      () => inFlight.delete(filepath),
    );
    return running;
  }
}
// 플레이어의 바깥 경계. 이 뒤로 만드는 플레이어가 모두 쓴다
// 음성 라이브러리, ffmpeg, 청크 스트림, HTTP 가짜는 여기서 한 번씩 진짜 타입으로 본다(테스트가 읽는 필드만 흉내 낸다)
const fakes: Partial<Boundary> = {
  createAudioPlayer: () => new FakeAudioPlayer() as unknown as AudioPlayer,
  createVoice: (player) => new FakeVoice(player),
  createPersistence: (player) => new FakePersistence(player),
  createWarmer: (player, deps) => new FakeWarmer(player, deps),
  createDownloader: (player) => new FakeDownloader(player),
  findEquivalent,
  sponsorFor,
  // 자동재생 길 찾기. 기본은 "못 찾음"(밖으로 나가지 않는다)
  pickAutoplay: async () => (behavior.autoplay ? behavior.autoplay() : null) as Awaited<ReturnType<Boundary["pickAutoplay"]>>,
  createAudioResource: createAudioResource as unknown as Boundary["createAudioResource"],
  openEncoder: fakeEncoder,
  encoderAvailable: () => (behavior.encoder ? behavior.encoder() : true),
  spawnFfmpeg: spawnFfmpeg as unknown as Boundary["spawnFfmpeg"],
  ffmpegCapabilities: () => caps,
  openChunkedStream: openChunkedStream as unknown as Boundary["openChunkedStream"],
  seekStart,
  seekDirect,
  openFragmentStream: openFragmentStream as unknown as Boundary["openFragmentStream"],
  getStream: async (track, options) => {
    if (!behavior.stream) throw new Error("테스트가 스트림을 정하지 않았다");
    const got = await behavior.stream(track as QueuedTrack, options);
    // 진짜(sources/stream-url)처럼 받은 음원 주소의 키를 담는다. 테스트가 키를 정했으면(null 포함) 그 키를 담는다
    return "audioKey" in got ? got : { ...got, audioKey: audioKeyOf((track as QueuedTrack).audioUrl) };
  },
  directStream: (async (url: string, opts?: Parameters<NonNullable<typeof behavior.directStream>>[1]) => {
    calls.directStreams.push(url);
    return behavior.directStream ? behavior.directStream(url, opts) : Object.assign(new PassThrough(), { live: false, bounded: false });
  }) as unknown as Boundary["directStream"],
  fetch: (async (url: string, init: FetchInit) => {
    calls.fetches.push({ url, init });
    if (behavior.fetch) return behavior.fetch(url, init);
    return { ok: true, status: 200, body: new PassThrough() };
  }) as unknown as Boundary["fetch"],
};
Player.useBoundary(fakes);

// ── 6. 헬퍼 ────────────────────────────────────────────────────────
// 서버마다의 레지스트리. 운영에서는 조립이 하나 만들어 넘기고, 하네스는 가짜 서버마다 하나를 둔다
const registries = new WeakMap<object, InstanceType<typeof PlayerRegistry>>();
/** 이 플레이어의 서버 레지스트리 */
const registryOf = (player: Pick<Player, "guild">) => registries.get(player.guild);

function fakeGuild(id = "g1"): Guild {
  const client = { user: { id: "bot" }, guilds: { fetch: async () => null } };
  const guild = {
    id,
    name: `서버 ${id}`,
    client,
    channels: { cache: new Map() },
    members: { me: { user: { id: "bot" }, id: "bot" } },
    voiceAdapterCreator: () => ({}),
  };
  registries.set(guild, new PlayerRegistry());
  return guild as unknown as Guild;
}

type PlayerClass<P extends Player> = new (...args: ConstructorParameters<typeof Player>) => P;

/**
 * 플레이어 하나. 연결은 이미 붙은 것으로 둔다(play()의 "연결" 단계는 따로 테스트한다).
 * as로 하위 클래스를 주면 그것으로 세운다(테스트가 일부 메서드를 정할 때).
 */
function makePlayer<P extends Player = Player>({ connected = true, guildId = "g1", as }: { connected?: boolean; guildId?: string; as?: PlayerClass<P> } = {}): P {
  const guild = fakeGuild(guildId);
  const send = async (message: unknown) => {
    calls.sent.push(message);
    return {};
  };
  const text = { id: "text1", name: "text", send } as unknown as GuildTextBasedChannel;
  const voice = { id: "voice1", name: "voice" } as unknown as VoiceBasedChannel;
  const Cls = as ?? (Player as unknown as PlayerClass<P>);
  const player = new Cls(guild, text, voice);
  registryOf(player)?.set(guild.id, player);
  if (connected) player.connection = fakeConnection();
  return player;
}

/** 캐시 파일을 만든다. 키로 찾는 경로(audioCache.getFilePath)에 둔다. */
function writeCacheFile(key: string, bytes = "opus") {
  const file = audioCache.getFilePath(key);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
  return file;
}

/**
 * 다운로드해 둔 곡을 심는다. 파일과 audio_cache 행을 같이. 실제로 다운로드한 곡과 같은 모양이어야
 * 링크 데이터 기록(외래 키로 audio_cache 행을 요구한다)이 운영과 같게 돈다.
 */
function seedCache(key: string, track: QueuedTrack, { durationSec = 200 } = {}) {
  const file = writeCacheFile(key);
  audioCache.recordDownloadStart(key, track);
  audioCache.recordDownloadComplete(key, fs.statSync(file).size, track, { durationSec });
  return file;
}

function reset() {
  // 지난 테스트가 틀다 둔 출력. 운영에서는 voice가 교체, Idle 때, 정리가 버릴 때 destroy 한다
  for (const resource of calls.resources) resource.input.destroy();
  for (const list of Object.values(calls)) if (Array.isArray(list)) list.length = 0;
  calls.settings = 0;
  calls.positions = 0;
  for (const k of Object.keys(behavior) as Array<keyof Behavior>) behavior[k] = null;
  inFlight.clear();
  Object.assign(caps, { ok: true, https: true, hls: true, dash: true, segMaxRetry: true });
  // 캐시 길이 상한은 테스트마다 기본값(60분)으로 되돌린다
  config.cache.maxTrackSec = DEFAULT_MAX_TRACK_SEC;
  cacheDb.get().exec("DELETE FROM track_lookup; DELETE FROM audio_cache;");
  fs.rmSync(audioCache.cacheDir(), { recursive: true, force: true, maxRetries: 5 });
  fs.mkdirSync(audioCache.cacheDir(), { recursive: true });
}

/**
 * 끊긴 라이브를 다시 여는 기다림을 가짜 시계로 바꾼다. 쉬는 만큼 시계만 앞으로 간다.
 * at은 지난 시간(ms), onSleep은 한 번 쉴 때마다 호출한다(기다리는 동안 버튼을 누르는 것을 흉내 낸다)
 */
function fastReconnect(player: Player, onSleep: (at: number) => void = () => {}) {
  const clock = { at: 0 };
  player.reconnect.now = () => clock.at;
  player.io = {
    ...player.io,
    sleep: async (ms) => {
      clock.at += ms;
      onSleep(clock.at);
      await new Promise((done) => setImmediate(done));
    },
  };
  return clock;
}

/** 타이머를 남기지 않게 정리한다. 테스트 끝에 호출한다. */
function dispose(player: Player) {
  player._stopTimers();
  player.sponsorSkipper?.stop();
  player.warmer?.stop?.();
}

/** 링크 데이터에서 한 행. 없으면 null. */
const lookupRow = (requestKey: string) => cacheDb.get().prepare<[string], LookupRow>("SELECT * FROM track_lookup WHERE request_key = ?").get(requestKey) || null;
const audioRow = (key: string) => cacheDb.get().prepare<[string], AudioRow>("SELECT * FROM audio_cache WHERE audio_key = ?").get(key) || null;

/** 예약한 타이머의 시간(Node 타이머의 내부 필드). 취소한 타이머는 -1 */
const timerDelay = (timer: unknown) => (timer as { _idleTimeout?: number } | null)?._idleTimeout;

/** 플레이어의 가짜 오디오 플레이어. 테스트가 멈춘 횟수, 튼 것을 본다 */
const fakeAudioOf = (player: Player) => player.audioPlayer as unknown as FakeAudioPlayer;

export { Player, audioCache, AudioPlayerStatus, calls, behavior, caps, makePlayer, writeCacheFile, seedCache, reset, dispose, fastReconnect, lookupRow, audioRow, fakeAudioOf, timerDelay, fakeConnection, fakeGuild, registryOf, TMP };
export type { FakeChild, FakeResource, Behavior };
