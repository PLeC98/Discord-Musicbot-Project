import { Player } from "../player/player.ts";
import * as songLookup from "../sources/lookup.ts";
import * as guildSettings from "../store/guild-settings.ts";
import * as trackLookup from "../store/track-lookup.ts";
import * as pinnedSources from "../store/pinned-sources.ts";
import { silentResponder } from "./responders.ts";
import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "player" });
import config from "../config/index.ts";
import * as trackState from "../player/track-state.ts";
import { waitForRestore } from "../player/session-restore.ts";
import { textFor } from "../ui/text/index.ts";
import { logLanguage } from "../rules/languages.ts";
import { continuation, validState, batchFor, KINDS } from "./playlist-more.ts";
import { roomFor, roomLeft } from "../rules/queue-room.ts";
import type { More, MoreState } from "../rules/more-choices.ts";
import { capabilities as ffmpegCapabilities } from "../media/ffmpeg/path.ts";
import { liveBlockReason } from "../rules/live-block-reason.ts";
import { withSiteScheme } from "../rules/links.ts";
import { inputKind } from "../rules/input-kind.ts";
import { codeOf, errorKind, messageOf } from "../rules/error-kind.ts";
import type { Code } from "../rules/problems.ts";
import { canSend } from "../ui/channels.ts";
import { inVoiceTarget } from "../infra/guild-context.ts";
import { keyedSerial } from "../infra/keyed-serial.ts";
import { addedView } from "../ui/added-notice.ts";
import type { Guild, GuildTextBasedChannel, VoiceBasedChannel } from "discord.js";
import type { PlayerSeats } from "../player/registry.ts";
import type { QueuedTrack, Requester, TrackInfo } from "../player/track.ts";
import type { NowPlayingPanel, Responder } from "../ui/now-playing-panel.ts";
import { L } from "../infra/log/text.ts";
import type { LogText } from "../infra/log/log-text.ts";
import { bug } from "../infra/bug.ts";

/** 곡 찾기에서 부르는 것 */
type Lookup = Pick<typeof songLookup, "resolveQuery" | "getCollection">;
/** 요청자로 받는 것: 디스코드 멤버, 사용자, 대시보드 세션 사용자, 세션 복구 스텁(이름 문자열) */
type RequesterSource = string | { id?: string | null; displayName?: string | null; username?: string | null; tag?: string | null; user?: { displayName?: string | null; username?: string | null; tag?: string | null } } | null | undefined;

/** 이름이 문구인 곡 요청 입구. 코드는 언어와 상관없어 로그의 sub에 쓰고, 요청 줄의 글에는 그 문구를 쓴다 */
const NAMED_ENTRANCES = {
  "bot-channel": () => L.events.sourceBotChannel(),
  dashboard: () => L.player.sourceDashboard(),
  "dashboard-more": () => L.player.sourceDashboardMore(),
  "search-autocomplete": () => L.player.sourceSearchAutocomplete(),
  "search-results": () => L.player.sourceSearchResults(),
  more: () => L.player.sourceMore(),
} satisfies Record<string, () => LogText>;
/** 곡 요청 입구: 슬래시 명령은 "/<명령 이름>", 나머지는 NAMED_ENTRANCES의 코드 */
type Entrance = `/${string}` | keyof typeof NAMED_ENTRANCES;
const isCommand = (entrance: Entrance): entrance is `/${string}` => entrance.startsWith("/");
/** 요청 줄에 쓰는 입구 이름. 슬래시 명령은 그 이름 그대로 */
const entranceLabel = (entrance: Entrance): string | LogText => (isCommand(entrance) ? entrance : NAMED_ENTRANCES[entrance]());

// 곡 찾기. 진입점(명령, 이벤트, 대시보드)을 거쳐 부르는 테스트는 useLookup으로 가짜를 넘긴다(플레이어의 useBoundary와 같다)
let defaultLookup: Lookup = songLookup;
function useLookup(fake: Lookup | null | undefined) {
  defaultLookup = fake ?? songLookup;
}

/**
 * 곡을 넣지 못했을 때의 원인 코드(code). 로그에 적고, 사용자 문장은 진입점이 ui/error-messages로 고른다. 곡 찾기, 재생이 예외를 던진 것이면 그 오류의 종류(kind)도
 */
type Refused = { code: string; kind?: Code; skipped?: number };
const isRefused = (x: object): x is Refused => "code" in x;
const kindOf = (error: unknown) => (error ? { kind: errorKind(error) } : {});
/** 로그에 적을 문구: code, 오류 종류가 있으면 code(kind) */
const causeOf = ({ code, kind }: { code: string; kind?: Code }) => (kind ? `${code}(${kind})` : code);

/** 이 곡을 대기열에 넣을 수 없는 이유. 넣을 수 있으면 null */
function liveBlock(track: TrackInfo, ffmpegReady: () => boolean): Refused | null {
  const reason = liveBlockReason(track, { ffmpegReady });
  return reason ? { code: reason } : null;
}

/**
 * 곡 추가 경로의 코어. 진입점(슬래시 명령, 전용 채널, 검색 선택, 대시보드)은
 * 권한 검사와 응답 매체(responder)만 맡고 나머지는 전부 여기를 지난다.
 * 디스코드 상호작용도 HTTP 응답도 만들지 않고 결과 객체만 돌려준다.
 */

/**
 * 요청자를 한 모양으로 접는다(GuildMember, 대시보드 세션 사용자, 세션 복구 스텁). 쓰는 쪽은 id, username, tag만 읽는다.
 */
function toRequester(source: RequesterSource): Requester | null {
  if (!source) return null;
  if (typeof source === "string") return { id: null, username: source, tag: source };

  return {
    id: source.id ?? null,
    // displayName을 먼저 본다. GuildMember에는 username이 없어 전역 계정명이 먼저 잡히면
    // 서버 닉네임이 영영 쓰이지 않는다. displayName은 닉네임이 있으면 닉네임, 없으면 표시 이름이다.
    username: source.displayName ?? source.username ?? source.user?.displayName ?? source.user?.username ?? null,
    tag: source.tag ?? source.user?.tag ?? null,
  };
}

/**
 * 서버의 플레이어를 확보한다. 이미 있으면 재사용하고 채널만 갱신한다.
 * voiceChannel은 봇이 음성 밖일 때만 바꾸고, textChannel은 null로 덮어쓰지 않는다(대시보드).
 */
function ensurePlayer(bot: Pick<Bot, "players">, { guild, textChannel = null, voiceChannel = null }: { guild: Guild; textChannel?: GuildTextBasedChannel | null; voiceChannel?: VoiceBasedChannel | null }) {
  const botVoiceChannel = guild.members.me?.voice?.channel ?? null;

  let player = bot.players.get(guild.id);
  if (!player) {
    player = new Player(guild, textChannel, voiceChannel ?? botVoiceChannel);
    bot.players.set(guild.id, player);
    return player;
  }

  // 봇이 이미 음성에 있으면 음성 채널은 그대로(바꾸면 재연결이 엉뚱한 채널로 간다)
  player.bindChannels({ voice: botVoiceChannel ? null : voiceChannel, text: textChannel });
  return player;
}

/**
 * 대시보드처럼 텍스트 채널 개념이 없는 진입점의 출력 채널을 정한다.
 * 서버가 지정한 봇 전용 채널만 쓴다. 아무 채널이나 추측하면 엉뚱한 곳에 도배한다.
 */
async function resolveFallbackTextChannel(guild: Guild) {
  try {
    const botChannelId = await guildSettings.getBotChannel(guild.id);
    if (!botChannelId) return null;
    const channel = guild.channels.cache.get(botChannelId) ?? null;
    return canSend(channel) ? channel : null;
  } catch (error) {
    if (codeOf(error) === "DB_NOT_OPEN") throw error;
    log.warn(L.player.botChannelReadFailed({ guildId: guild.id, error: messageOf(error) }));
    return null;
  }
}

/**
 * 곡 추가/재생 요청. 검색어(query)나 이미 찾은 곡(tracks) 가운데 하나는 있어야 한다.
 * textChannel은 안내, 패널을 보낼 채널, voiceChannel은 붙을 음성 채널, single은 재생목록이어도 첫 곡만,
 * responder는 결과를 알리는 매체(기본: 무동작), source는 요청이 들어온 입구
 */
type PlaybackRequest = {
  guild: Guild;
  requester: RequesterSource;
  collection?: string | null;
  textChannel?: GuildTextBasedChannel | null;
  voiceChannel?: VoiceBasedChannel | null;
  insertFirst?: boolean;
  insertAfterId?: string | null;
  single?: boolean;
  responder?: Responder;
  source?: Entrance;
  lookup?: Lookup;
  ffmpegReady?: () => boolean;
  /** 곡 검색과 대기가 끝난 뒤, 플레이어를 생성하기(첫 상태 변경) 전에 하는 확인이다. 예외를 던지면 아무것도 바꾸지 않는다(대시보드: 세션 종료) */
  go?: () => void;
} & ({ query: string; tracks?: null } | { tracks: TrackInfo[]; query?: string | null });

/** 곡 추가 결과. 못 넣었으면 원인 코드(code)와 오류 종류(kind), 넣었고 목록이 더 남았으면 이어 불러올 상태(more) */
type PlaybackResult = { success: false; code: string; kind?: Code; skipped?: number; dropped?: undefined; more?: undefined; player?: undefined } | (AddResult & { isPlaylist: boolean; tracks: TrackInfo[]; player: Player; more: (More & { batch: number }) | null });

/** 이어 넣은 결과. 넣은 수, 목록의 남은 곡과 다음 위치(next) */
type Continued = { added: number; skipped: number; total: number | null; remaining: number; next: (More & { batch: number }) | null };
/** 이어 넣은 결과. 실패면 원인 코드(code), more-nothing-playable이면 받을 수 없어 뺀 곡 수(skipped)도 */
type CollectionResult = { success: false; code: string; skipped?: number } | (PlaybackResult & Continued);

/**
 * 곡 추가 요청: 추가할 곡과 추가 방식. 여러 곡이면 출처(collection)와 전체 곡 수(total)가 붙는다.
 * go는 서버별 실행 순서를 기다린 뒤, 곡을 추가하기 전에 하는 확인이다(대시보드: 세션 종료). 예외를 던지면 추가하지 않는다
 */
type TrackData = { tracks: QueuedTrack[]; addedVia?: QueuedTrack["addedVia"]; isPlaylist?: boolean; collection?: string | null; insertFirst?: boolean; insertAfterId?: string | null; total?: number | null; skipped?: number; queueLimited?: boolean; go?: () => void };
/**
 * 넣은 것. count는 넣은 곡 수(쉬던 플레이어에 곧바로 튼 곡도 센다), position은 넣은 첫 곡의 대기열 순번(1부터, 곧바로 틀었으면 null),
 * collection은 여러 곡의 출처 종류(한 곡이면 null), total은 출처 전체 곡 수(일부만 불러왔을 때), skipped는 받을 수 없어 뺀 곡 수, first는 넣은 첫 곡
 */
type Placed = { count: number; position: number | null; collection: string | null; total: number | null; skipped: number; first: QueuedTrack | null };
/** 추가 결과. 실패면 원인 코드(code), 오류가 있었으면 오류 종류(kind)도. placed는 넣은 곡 정보(대시보드가 그 자리에서 알림) */
type AddResult = { success: true; dropped?: number; queueLimited?: boolean; placed?: Placed } | { success: false; code: string; kind?: Code; dropped?: number };

// 곡 추가(queueTracks). 진입점을 거쳐 부르는 테스트는 useAdder로 가짜를 넘긴다(useLookup과 같다)
let defaultAdder: typeof queueTracks = (...args) => queueTracks(...args);
function useAdder(fake: typeof queueTracks | null | undefined) {
  defaultAdder = fake ?? ((...args) => queueTracks(...args));
}

/** 곡을 넣을 목록. 찾은 결과거나 이미 찾은 곡. skipped는 출처가 받을 수 없어 뺀 곡 수(유튜브 재생목록의 삭제, 비공개 영상, 사운드클라우드 세트의 미리듣기, 지역 제한) */
type Found = { isPlaylist: boolean; collection?: string | null; collectionId?: string | null; tracks: TrackInfo[]; total?: number | null; nextOffset?: number | null; skipped?: number; queueLimited?: boolean };

async function requestPlayback(bot: Bot, asked: PlaybackRequest): Promise<PlaybackResult> {
  // 붙여 넣은 링크 앞뒤의 공백(NBSP, 전각 공백, BOM 포함)은 여기서 걷고, 스킴을 뺀 알려진 사이트 주소에는 https:// 를 붙인다(안 붙이면 그 글자로 검색한다).
  // 곡 찾기와 링크 판정은 다듬은 글자를 받는다
  const request = typeof asked.query === "string" ? { ...asked, query: withSiteScheme(asked.query.trim()) } : asked;
  const { guild, insertFirst = false, responder = silentResponder } = request;
  // 재생목록을 넣을 때 한 번에 들어가는 곡 수. 서버 설정(출처가 더 작게 자르면 그쪽), 더 넣기 선택지 단위이기도 하다
  const batch = batchFor(request.query, guildSettings.resolvePlaylistAddMax(guild.id));

  // 곡을 찾은 뒤에 플레이어를 만든다. 먼저 만들면 못 찾았을 때 연결도 곡도 없는 플레이어가 레지스트리에 남는다
  const checked = await findTracks(bot, request, batch);
  const who = toRequester(request.requester);
  logRequest(request, who, isRefused(checked) ? checked : trimmed(checked, request.single));
  if (isRefused(checked)) return { success: false, ...checked };
  // 기동 복원이 아직 이 서버에 오지 않았으면 먼저 복원한다(곧 되살아날 세션을 새 플레이어가 지우지 않게). 복원한 플레이어에 넣는다
  await waitForRestore(guild.id);
  const textChannel = await textChannelFor(bot, request);
  request.go?.();
  const player = ensurePlayer(bot, { guild, textChannel, voiceChannel: request.voiceChannel ?? null });

  // 끝이 없는 것은 반복할 수 없다. 라이브가 들어오면 걸려 있던 반복을 푼다.
  if (checked.tracks.some((t) => t.isLive)) player.releaseLoopForLive();

  const trackData = trimmed(checked, request.single);
  withKnownLengths(trackData.tracks);
  const toAdd: TrackData = { ...trackData, ...placement(request), addedVia: addedViaOf(request, trackData), go: request.go };

  const result = await defaultAdder(bot, guild.id, toAdd, who, responder);
  logOutcome(result, player);

  // 목록이 더 남았으면 이어 불러올 상태. 상한으로 곡을 뺐으면(대기열이 찬 경합) 권하지 않는다
  const more = result.success && !result.dropped ? continuation(request.query ?? null, trackData, { insertFirst }) : null;
  return { ...result, isPlaylist: trackData.isPlaylist, tracks: trackData.tracks, player, more: more && { ...more, batch } };
}

// 곡 찾기. 찾는 동안 봇이 붙을 음성 채널(요청의 채널, 없으면 플레이어가 기억한 채널)을 문맥에 싣는다(봇이 아직 음성 밖일 때 연령 제한 판정이 본다, sources/age-gate)
function findTracks(bot: Bot, request: PlaybackRequest, batch: number) {
  const existing = bot.players.get(request.guild.id) ?? null;
  const target = request.voiceChannel ?? existing?.voiceChannel ?? null;
  return inVoiceTarget(target?.id ?? null, () => tracksFor(existing, request, batch));
}

// 서버의 플레이어에 지정할 텍스트 채널이다. 요청에도 플레이어에도 없으면 전용 채널을 쓴다
async function textChannelFor(bot: Bot, { guild, textChannel = null }: PlaybackRequest) {
  if (textChannel || bot.players.get(guild.id)?.textChannel) return textChannel;
  return resolveFallbackTextChannel(guild);
}

// 넣을 곡. 이미 찾은 곡이면 그대로, 검색어면 찾음. 넣을 수 없으면 원인 코드를 담은 Refused
// 플레이어가 아직 없으면(곡을 찾은 뒤에 만든다) 빈 대기열로 센다
async function tracksFor(player: Player | null, request: PlaybackRequest, batch: number): Promise<Found | Refused> {
  const found = request.tracks ? { isPlaylist: request.tracks.length > 1, collection: request.collection ?? null, tracks: request.tracks } : await search(player, request.query, request, batch);
  if (isRefused(found)) return found;
  // 운영자가 직접 지정한 음원을 붙인다(재생목록, 검색 결과, 더 넣기, 대시보드, /search의 곡들. 링크 하나의 요청은 곡 찾기가 이미 붙였다).
  // 막힌 것 필터링, 라이브 검사보다 먼저: 라이브, 예정 방송인 원래 영상도 지정한 음원이 있으면 막히지 않는다
  for (const track of found.tracks) pinnedSources.applyPin(track);
  return withoutBlocked(found, request.ffmpegReady);
}

async function search(player: Player | null, query: string, { single = false, source = "/play", lookup = defaultLookup }: PlaybackRequest, batch: number): Promise<Found | Refused> {
  // 불러올 곡 수. 한 번에 넣는 배치와 남은 자리 중 작은 쪽. 비어 있으면 첫 곡은 지금 곡이 되니 한 자리 더.
  // 추산값이다: 최종 판정은 서버별로 줄 선 추가 구간(enqueue)이 한다. 자리가 없으면 곡을 찾기 전에 거절한다(찾는 사이 자리가 나도 기다리지 않는다)
  const room = roomFor(player ?? { queue: [], currentTrack: null }, config.bot.maxQueueSize);
  if (room <= 0) return { code: "queue-full" };
  const limit = single ? 1 : Math.max(1, Math.min(batch, room));
  // 로그의 하위 이름. 슬래시 명령의 "/"는 뺀다. 카테고리와 "/"로 이어 붙으므로 그대로 두면 track//play가 된다
  const found = await lookup.resolveQuery(query, `${source.replace(/^\//, "")}.resolveQuery`, { limit });
  // 곡 찾기 중 예외(lookup-failed)는 곡 찾기가 오류 원문과 함께 이미 로그로 남김. 여기서는 원인 코드(code)와 오류 종류(kind)만 반환
  if (!found.success) return { code: found.code, ...kindOf(found.error), ...(found.skipped ? { skipped: found.skipped } : {}) };

  // 자리가 모자라 덜 불러왔는데 뒤에 곡이 더 있으면 알린다 (총 곡 수를 모르면 요청한 만큼 왔는지로 본다)
  const more = found.total == null ? found.tracks.length >= limit : found.total > found.tracks.length;
  return !single && found.isPlaylist && room < batch && more ? { ...found, queueLimited: true } : found;
}

// 방송 중인 라이브는 주소를 ffmpeg에 넘기는 분기로 재생한다. 막는 것은 두 가지뿐이다.
// 아직 시작하지 않은 방송(틀 것이 없다)과, 그 분기를 열 수 없는 ffmpeg 빌드.
// 조용히 버리면 아무 반응이 없는 것처럼 보이므로, 넣기 전에 필터링하고 이유를 알린다.
function withoutBlocked(found: Found, ffmpegReady = () => ffmpegCapabilities().ok): Found | Refused {
  const blocked = found.tracks.map((t) => liveBlock(t, ffmpegReady));
  const firstBlock = blocked.find((why): why is Refused => Boolean(why));
  if (!firstBlock) return found;
  const playable = found.tracks.filter((_, i) => !blocked[i]);
  // 전부 막혔으면 처음 막힌 곡의 이유를 반환
  return playable.length === 0 ? firstBlock : { ...found, tracks: playable };
}

// 곡 길이는 처음 보일 때 정해진다(rules/duration-shown). 다운로드해 둔 음원이 있으면 출처가 준 길이 대신 그 음원을 잰 길이를 보인다.
// 스포티파이 곡은 스포티파이 길이를 들고 오는데, 틀 음원(찾아 둔 유튜브 영상)과 수 초씩 다를 수 있다
function withKnownLengths(tracks: TrackInfo[]) {
  for (const track of tracks) {
    if (track.isLive) continue;
    const sec = trackLookup.knownAudioLength(track);
    if (sec) Object.assign(track, { duration: sec, durationSource: "measured" });
  }
}

// 재생목록에서 첫 곡만 (대시보드의 "한 곡만" 옵션)
// 곡을 넣은 경로(청취 기록에 남긴다). 검색 결과에서 선택한 곡은 링크로 넣어도 검색이다
function addedViaOf(request: PlaybackRequest, found: Found): NonNullable<QueuedTrack["addedVia"]> {
  // 재생목록 이어 넣기는 한 곡만 남았어도 재생목록이다
  if (found.isPlaylist || request.source === "more" || request.source === "dashboard-more") return "playlist";
  if (request.source === "search-autocomplete" || request.source === "search-results") return "search";
  return request.query && inputKind(request.query) === "search" ? "search" : "link";
}

function trimmed(found: Found, single = false): Found {
  return single && found.tracks.length > 1 ? { ...found, isPlaylist: false, collection: null, tracks: found.tracks.slice(0, 1) } : found;
}

// 넣을 위치. 적힌 것만 싣는다
function placement({ insertFirst = false, insertAfterId = null }: PlaybackRequest) {
  return { ...(insertFirst ? { insertFirst: true } : {}), ...(insertAfterId ? { insertAfterId } : {}) };
}

// 조작 하나에 info 한 줄: 누가 무엇을 찾아 무엇이 선택됐나. 틀거나 넣기 전에 남겨, 곧바로 튼 곡의 "재생" 줄보다 앞선다
function logRequest({ source = "/play", query, insertFirst = false }: PlaybackRequest, who: Requester | null, found: Found | Refused) {
  const asked = query ?? null;
  const head = { source: entranceLabel(source), who: nameOf(who), query: asked };
  if (isRefused(found)) {
    log.info({ sub: "play" }, L.player.requestRefused({ ...head, cause: causeOf(found) }));
    return;
  }
  log.info({ sub: "play" }, L.player.requested({ ...head, what: whatOf(found, asked), first: insertFirst, skipped: found.skipped ?? 0, queueLimited: Boolean(found.queueLimited) }));
}

// 찾은 것. 목록이면 출처와 곡 수, 한 곡이면 제목. 주소로 요청하지 않았으면 선택한 곡의 주소를 붙인다
function whatOf({ isPlaylist, collection, tracks }: Found, asked: string | null) {
  const first = tracks[0];
  const title = first?.title ?? "?";
  if (isPlaylist) return L.player.requestedCollection({ collection: textFor(logLanguage()).labels.collection(collection), count: tracks.length, title });
  return L.player.requestedTrack({ title, url: first && !(asked && isUrl(asked)) ? first.pageUrl : null });
}

const isUrl = (text: string) => /^https?:\/\//i.test(text.trim());

// 추가한 뒤의 로그. 추가하지 못했으면 원인을 info로. 추가했으면 대기열 상태는 추적용이라 debug로(곧바로 튼 곡은 "재생" 줄이 따로 남김).
// 상한으로 일부를 뺀 것도 담긴 것이라 debug 줄에 싣는다. 사용자에게는 담은 안내가 말한다
function logOutcome(result: AddResult, player: Player) {
  if (result.success === false) log.info({ sub: "play" }, L.player.addFailed({ cause: causeOf(result) }));
  else log.debug({ sub: "play" }, L.player.addDone({ dropped: result.dropped ?? 0, queued: player.queue.length }));
}

const nameOf = (who: Requester | null) => who?.tag ?? who?.username ?? who?.id ?? "?";
/** 로그에 적을 요청자 이름. 곡 요청 줄과 같게 */
const requesterName = (source: RequesterSource) => nameOf(toRequester(source));

const MORE_BATCH = 100;

/** 이어 넣기 요청. state는 이어 불러올 위치, count는 넣을 곡 수, onProgress(불러온 수, 불러올 수) */
type CollectionRequest = {
  guild: Guild;
  requester: RequesterSource;
  state: MoreState;
  count: number;
  textChannel?: GuildTextBasedChannel | null;
  voiceChannel?: VoiceBasedChannel | null;
  source?: Entrance;
  onProgress?: (done: number, want: number) => void;
  lookup?: Lookup;
  /** 곡을 불러온 뒤, 추가하기 전에 하는 확인이다(requestPlayback의 go) */
  go?: () => void;
};

const ignoreProgress = () => {
  /* 진행을 알릴 곳이 없다 */
};

/**
 * 재생목록 이어 넣기. 디스코드 메뉴와 대시보드가 같이 쓴다.
 *
 * 불러오는 곡 수는 누른 시점의 남은 자리와 출처의 클릭당 상한(perClick)으로 다시 자른다. 앵커(직전 마지막 곡)를 찾으려고 출처의 lookback만큼 앞에서부터
 * 불러오고, 찾으면 그 뒤부터, 못 찾으면 요청 위치부터 넣는다. 맨 앞에 넣었던 목록이면 앵커 곡 바로 뒤에 넣는다.
 * 곡은 배치로 나눠 불러오며 onProgress(불러온 수, 불러올 수)를 부른다. 대기열에는 다 불러온 뒤 한 번에 넣는다.
 */
async function continueCollection(bot: Bot, request: CollectionRequest): Promise<CollectionResult> {
  const { guild, state } = request;
  const player = bot.players.get(guild.id);
  if (!player) return { success: false, code: "ended-while-adding" };
  const want = Math.min(request.count, roomFor(player, config.bot.maxQueueSize), KINDS[state.kind].perClick);
  if (want <= 0) return { success: false, code: "queue-full" };

  const { found, cursor, total, skipped } = await gather(request, want);

  // 앵커가 앞당겨져 더 불러왔으면 넘친 만큼 되돌린다. 다음 이어 불러오기는 앵커가 바로잡는다
  const tracks = found.slice(0, want);
  if (tracks.length === 0) return skipped > 0 ? { success: false, code: "more-nothing-playable", skipped } : { success: false, code: "more-nothing-found" };
  const nextOffset = cursor - (found.length - tracks.length);

  const result = await requestPlayback(bot, {
    guild,
    requester: request.requester,
    tracks,
    collection: KINDS[state.kind].collection,
    textChannel: request.textChannel,
    voiceChannel: request.voiceChannel,
    insertAfterId: state.insertFirst ? state.anchorId : null,
    source: request.source ?? "more",
    go: request.go,
  });
  const remaining = total != null ? Math.max(0, total - nextOffset) : 0;
  const next = result.success && remaining > 0 ? validState({ ...state, offset: nextOffset, anchorId: tracks.at(-1)?.id }) : null;
  const batch = Math.min(guildSettings.resolvePlaylistAddMax(guild.id), KINDS[state.kind].perClick);
  return { ...result, added: tracks.length - (result.dropped || 0), skipped, total, remaining, next: next && total != null ? { ...next, total, remaining, batch } : null };
}

// 한 구간을 불러온다. 앞서 모은 곡이 있으면 실패는 거기서 멈춤(null)으로, 하나도 없으면 그 오류를 그대로 던진다
async function nextPart(lookup: Lookup, url: string, range: { offset: number; limit: number }, gathered: number) {
  try {
    return await lookup.getCollection(url, range);
  } catch (error) {
    if (gathered === 0) throw error;
    log.warn(L.player.playlistMoreStopped({ gathered, error: messageOf(error) }));
    return null;
  }
}

// 불러온 구간에서 뺀 곡. before는 다시 읽은 앞 구간(cursor 앞)의 것으로 지난번에 셌다. 위치를 모르는 출처(앞을 다시 읽지 않는다)는 받은 수 그대로
function skippedIn(part: songLookup.Collection, cursor: number) {
  const before = part.skippedAt?.filter((at) => at < cursor).length ?? 0;
  return { before, newlySkipped: part.skippedAt ? part.skippedAt.length - before : (part.skipped ?? 0) };
}

// 불러온 구간에서 새 곡. 앵커(직전 마지막 곡)를 찾으면 그 뒤, 못 찾으면 다시 불러온 앞 back 곡을 건너뛴 뒤
function freshOf(tracks: TrackInfo[], anchor: string | undefined, back: number) {
  const hit = tracks.findIndex((t) => t.id === anchor);
  return hit >= 0 ? tracks.slice(hit + 1) : tracks.slice(back);
}

// 목록 끝까지 왔나(전체 곡 수를 모르면 아니다)
const atEnd = (cursor: number, total: number | null) => total != null && cursor >= total;

// 목록에서 want 곡을 배치로 나눠 불러온다. 앵커를 찾으면 그 뒤부터, 못 찾으면 요청 위치부터
async function gather({ state, onProgress = ignoreProgress, lookup = defaultLookup }: CollectionRequest, want: number) {
  const { url: urlOf, lookback, reads } = KINDS[state.kind];
  const url = urlOf(state.listId);
  const found: TrackInfo[] = [];
  let cursor = state.offset;
  let anchor: string | undefined = state.anchorId;
  let total: number | null = null;
  let skipped = 0;
  for (let read = 0; found.length < want && read < reads; read++) {
    const back = Math.min(lookback, cursor);
    const limit = Math.min(MORE_BATCH, want - found.length) + back;
    const part = await nextPart(lookup, url, { offset: cursor - back, limit }, found.length);
    if (!part) break;
    if (part.total != null) total = part.total;
    const { before, newlySkipped } = skippedIn(part, cursor);
    skipped += newlySkipped;
    const fresh = freshOf(part.tracks, anchor, back - before);
    found.push(...fresh);
    anchor = fresh.at(-1)?.id ?? anchor;
    const next = part.nextOffset;
    const advanced = next != null && next > cursor;
    if (advanced) cursor = next;
    onProgress(Math.min(found.length, want), want);
    if ((fresh.length === 0 && newlySkipped === 0) || !advanced || atEnd(cursor, total)) break;
  }
  return { found, cursor, total, skipped };
}

// ── 곡 추가 ───────────────────────────────────────────────────────────

/** 곡 추가에서 호출하는 패널(그리기만) */
type Panel = Pick<NowPlayingPanel, "postPlaying" | "updatePlaying" | "postAddedNotice">;
/** 곡을 추가하는 데 쓰는 것: 서버마다의 플레이어와 재생 패널 */
type Bot = { players: Pick<PlayerSeats, "get" | "set">; panels: Panel };
/** 패널을 세운 결과. 세우지 못해도 재생은 성공이다 */
type Opened = { success: true };
/** 쉬던 플레이어에 첫 곡을 튼 결과. opened는 패널까지 세운 결과, failure는 시작 실패의 원인, started는 곧바로 튼 곡 */
type FirstStart = { opened: Opened | null; failure: Refused | null; started?: QueuedTrack };
/** 대기열에 담은 것과 안내에 붙일 것 */
type Addition = { queued: QueuedTrack[]; collection: string | null; insertFirst: boolean; position: number | null; notice: { dropped: number; skipped: number; total: number | null; queueLimited: boolean } };

// 서버마다 한 번에 하나(infra/keyed-serial). 해석이 끝난 뒤의 담기만 줄 선다
const adding = keyedSerial();

/** 곡을 서버의 플레이어에 담는다. 쉬고 있으면 첫 곡을 틀고 패널을 세우고, 나머지는 대기열에. responder: 결과를 알릴 매체 */
function queueTracks(bot: Bot, guildId: string, trackData: TrackData, requester: Requester | null, responder: Responder = silentResponder) {
  return adding.run(guildId, () => {
    // 순서를 기다리는 사이에 중단됐으면 추가하지 않는다
    trackData.go?.();
    return processTracks(bot, guildId, trackData, requester, responder);
  });
}

async function processTracks(bot: Bot, guildId: string, trackData: TrackData, requester: Requester | null, responder: Responder): Promise<AddResult> {
  const player = bot.players.get(guildId);
  if (!player) return { success: false, code: "ended-while-adding" };
  try {
    return await place(bot.panels, player, trackData, requester, responder);
  } catch (error) {
    log.error({ kind: errorKind(error) }, L.player.addHandlingFailed(), error);
    return { success: false, code: "add-failed", ...kindOf(error) };
  }
}

/**
 * 추가 결과. started: 쉬던 플레이어에 곡을 틀기 시작했다(첫 곡이 실패해 다음 곡으로 살린 것 포함, started는 곧바로 튼 첫 곡),
 * failed: 쉬던 플레이어인데 첫 곡도 다음 곡도 틀지 못했다, queued: 틀고 있었거나 곡을 넘기는 사이라 담기만 했다
 */
type Outcome = { kind: "started"; opened: Opened; started?: QueuedTrack; addition: Addition } | { kind: "failed"; refused: Refused } | { kind: "queued"; addition: Addition };

// 이번에 넣은 것. 곧바로 튼 첫 곡도 센다(재생목록에서 50곡을 불러왔으면 안내도 50곡).
// 첫 곡이 실패해 다음 곡으로 살렸으면 그 곡은 이미 대기열 몫에 들어 있다. 곧바로 틀었으면 첫 곡은 대기열에 없다(순번 없음)
function placedOf(addition: Addition, started: QueuedTrack | undefined, opened: boolean): Placed {
  const tracks = started ? [started, ...addition.queued] : addition.queued;
  return { count: tracks.length, position: opened ? null : addition.position, collection: addition.collection, total: addition.notice.total, skipped: addition.notice.skipped, first: tracks[0] ?? null };
}

// 쉬던 플레이어(지금 곡도 대기열도 없다)면 첫 곡을 틀고 나머지를 담는다. 첫 곡이 실패했으면 다음 곡부터 다시 시도한다. 쉬지 않았으면 담기만 한다.
// 첫 곡을 트는 동안은 틀지 못해도 플레이어가 끝내지 않는다(남은 곡을 아직 넣지 않았다). 끝은 호출부(place)가 맡는다
async function startAndEnqueue(panel: Panel, player: Player, trackData: TrackData, stamped: QueuedTrack[], responder: Responder): Promise<Outcome> {
  if (player.currentTrack || player.queue.length > 0) return { kind: "queued", addition: enqueue(player, trackData, stamped) };
  player.finishByCaller = true;
  try {
    const start = await startFirst(panel, player, stamped[0], responder);
    // 음성 채널에 붙지 못했으면 나머지도 담지 않는다. 담기는 세션의 첫 쓰기라 앞 플레이어가 남긴 세션(/join으로 이어 들을 것)을 넘겨받아 지운다.
    // 다음 곡도 붙지 못하니 틀어 보지 않는다
    const voiceFailed = notJoined(start.failure);
    const addition = enqueue(player, trackData, voiceFailed ? [] : stamped.slice(1));
    const opened = start.failure ? (voiceFailed ? null : await startNext(panel, player, responder)) : start.opened;
    if (opened) return { kind: "started", opened, started: start.started, addition };
    // startFirst는 실패가 없으면 패널까지 세운다. 여기 왔으면 실패가 있다
    return { kind: "failed", refused: start.failure as Refused };
  } finally {
    player.finishByCaller = false;
  }
}

async function place(panel: Panel, player: Player, trackData: TrackData, requester: Requester | null, responder: Responder): Promise<AddResult> {
  const { tracks } = trackData;
  // 호출부(곡 찾기, 더 넣기)가 빈 결과를 거절한다
  if (tracks.length === 0) throw bug("추가할 곡이 없음");
  const stamp = (track: QueuedTrack): QueuedTrack => ({ ...track, requestedBy: requester, ...(trackData.addedVia ? { addedVia: trackData.addedVia } : {}) });
  const outcome = await startAndEnqueue(panel, player, trackData, tracks.map(stamp), responder);

  // 첫 곡도 다음 곡도 틀지 못했다. 실패를 돌려주면 진입점이 사용자에게 알린다.
  // 음성 채널에 붙지 못한 플레이어는 버린다(저장한 세션은 둔다). 틀 곡이 남지 않았으면 다 튼 것과 같이 끝낸다(나갈 예약).
  // 연달아 실패해 멈추고 남은 곡이 있으면 그 패널 그대로 둔다
  if (outcome.kind === "failed") {
    if (notJoined(outcome.refused)) await player.dispose({ reason: L.player.disposeVoiceConnectFailed(), session: "keep", end: "connect-failed" });
    else if (!player.currentTrack && player.queue.length === 0) await player.finishQueue();
    return { success: false, ...outcome.refused };
  }

  if (outcome.kind === "queued") {
    const result = await queueOnly(panel, player, responder, outcome.addition);
    return result.success ? { ...result, placed: placedOf(outcome.addition, undefined, false) } : result;
  }

  // 틀기 시작했다. 넣으려던 곡이 여럿이면 추가 안내(뺀 수 포함)를 내고 패널의 대기열 수를 고친다
  const { opened, started, addition } = outcome;
  const placed = placedOf(addition, started, true);
  if (tracks.length > 1) {
    await panel.postAddedNotice(player, started ? [started, ...addition.queued] : addition.queued, addition.collection, addition.insertFirst, addition.notice);
    await panel.updatePlaying(player);
    return { ...opened, dropped: addition.notice.dropped, queueLimited: addition.notice.queueLimited, placed };
  }
  return { ...opened, placed };
}

// 음성 채널에 붙지 못한 원인 코드: 종료 중이라 붙지 않았으면 bot-shutting-down, 연결에 실패했으면 voice-failed
const voiceRefusal = (error: unknown) => (codeOf(error) === "bot-shutting-down" ? "bot-shutting-down" : "voice-failed");
const notJoined = (failure: Refused | null) => failure?.code === "voice-failed" || failure?.code === "bot-shutting-down";

// 쉬던 플레이어에 첫 곡을 튼다
async function startFirst(panel: Panel, player: Player, track: QueuedTrack, responder: Responder): Promise<FirstStart> {
  // 음성에 먼저 붙는다. 첫 곡 지정은 DB에 쓰므로, 붙지 못했을 때 앞 플레이어가 남긴 세션(/join으로 이어 듣기)을 건드리지 않게
  if (!player.connection) {
    try {
      await player.voice.connect();
    } catch (error) {
      // VoiceLink.connect가 실패 원인을 error로 남기고 예외를 던졌다. 요청 결과 코드는 곡 요청 줄에 남는다
      return { opened: null, failure: { code: voiceRefusal(error) } };
    }
  }
  player.takeOverSaved();
  trackState.setCurrent(player, track);
  const failure = await startPlayback(player);
  // 그 곡에서 일시정지해 뒀다(다음 곡도 같은 이유로 안 된다, 원인 모를 실패가 이어짐). 곡을 지우지도 다음 곡을 열지도 않고 멈춘 패널을 세운다. 이유는 채널 알림이 말한다
  if (failure?.code === "parked") return { opened: await openPanel(panel, player, track, responder), failure: null, started: track };
  if (failure) {
    // 실패한 곡으로는 패널을 세우지 않고 대기열에도 넣지 않는다(다시 틀어도 실패한다)
    trackState.setCurrent(player, null);
    return { opened: null, failure };
  }
  return { opened: await openPanel(panel, player, track, responder), failure: null, started: track };
}

// 음성 채널에 연결하고 재생 시작. 실패면 원인 코드(붙지 못했으면 voice-failed 또는 bot-shutting-down, play()가 실패를 반환하면 그 code(없으면 play-failed), 예외를 던졌으면 play-threw). 붙지 못한 원인은 voiceLink가 로그로 남김
async function startPlayback(player: Player): Promise<Refused | null> {
  if (!player.connection) {
    try {
      await player.voice.connect();
    } catch (error) {
      return { code: voiceRefusal(error) };
    }
  }
  try {
    const playResult = await player.play();
    // play()는 실패를 던지지 않고 { ok: false }로 알린다. 놓치면 재생이 안 됐는데도
    // 패널을 세워 '유령 재생'이 된다.
    // superseded는 실패가 아니다. 그사이 시작한 다른 재생(음성 복구)이 곡을 틀고 있다
    if (playResult && playResult.ok === false && playResult.code !== "superseded") return { code: playResult.code ?? "play-failed", ...kindOf(playResult.error) };
    return null;
  } catch (playError) {
    log.error(L.player.playHandlingFailed(), playError);
    return { code: "play-threw", ...kindOf(playError) };
  }
}

// 첫 곡이 실패한 뒤 대기열의 다음 곡을 튼다. 틀었으면 패널을 세운 결과
async function startNext(panel: Panel, player: Player, responder: Responder): Promise<Opened | null> {
  if (player.currentTrack || player.queue.length === 0) return null;
  try {
    const nextResult = await player.play(0);
    // 그 곡에서 일시정지해 뒀어도 패널을 세운다(멈춘 곡으로)
    if (nextResult && (nextResult.ok !== false || nextResult.code === "parked" || nextResult.code === "superseded") && player.currentTrack) {
      return await openPanel(panel, player, player.currentTrack, responder);
    }
  } catch (e) {
    log.error(L.player.nextStartAfterFirstFailed({ error: messageOf(e) }));
  }
  return null;
}

// 화면이 실패해도 재생은 이어진다. 패널을 올리지 못해도(Components V2로 고칠 수 없는 응답 등) 곡은 그대로 튼다
async function openPanel(panel: Panel, player: Player, track: QueuedTrack, responder: Responder): Promise<Opened> {
  try {
    return await panel.postPlaying(player, track, responder);
  } catch (error) {
    log.error(L.player.panelPostFailed(), error);
    return { success: true };
  }
}

// 대기열에 넣는다. 상한은 여기서 판정한다. 해석이 끝난 뒤 서버별로 줄 선 구간이라, 동시에 온 목록이 같은 빈자리를 두 번 쓰지 않는다
function enqueue(player: Player, trackData: TrackData, tracks: QueuedTrack[]): Addition {
  const queued = tracks.slice(0, roomLeft(player, config.bot.maxQueueSize));
  const insertFirst = trackData.insertFirst || false;
  if (trackData.insertAfterId) trackState.insertAfter(player, trackData.insertAfterId, queued);
  else if (insertFirst) trackState.enqueue(player, queued, { front: true });
  // 자동재생이 미리 선택해 둔 곡보다는 앞에. 사용자가 선택한 곡이 먼저다
  else trackState.enqueueAheadOfAutoplay(player, queued);
  const received = trackData.tracks.length;
  return {
    queued,
    // 여러 곡을 추가했으면 그 출처의 종류(playlist, album 등, 모르면 playlist), 한 곡이면 null
    collection: trackData.isPlaylist ? (trackData.collection ?? "playlist") : null,
    insertFirst,
    // 넣은 첫 곡의 대기열 순번(1부터). 한 곡도 못 넣었으면 null
    position: queued.length ? player.queue.indexOf(queued[0]) + 1 : null,
    // 안내에 붙일 것. 전체 곡 수는 불러온 것보다 많을 때만
    notice: { dropped: tracks.length - queued.length, skipped: trackData.skipped ?? 0, total: trackData.total && trackData.total > received ? trackData.total : null, queueLimited: Boolean(trackData.queueLimited) },
  };
}

// 틀고 있는 중에 대기열에만 담았다
async function queueOnly(panel: Panel, player: Player, responder: Responder, { queued, collection, insertFirst, position, notice }: Addition): Promise<AddResult> {
  // 자리가 없어 한 곡도 추가하지 못했다
  if (queued.length === 0 && notice.dropped > 0) return { success: false, code: "queue-full", dropped: notice.dropped };

  // 패널의 대기열 수를 고친다
  if (player.nowPlayingMessage && player.currentTrack) {
    await panel.updatePlaying(player);
  }

  await responder.notifyQueued((T) => addedView(T, { tracks: queued, collection, insertFirst, position, notice }));

  return { success: true, dropped: notice.dropped, queueLimited: notice.queueLimited };
}

export { requestPlayback, continueCollection, queueTracks, toRequester, requesterName, ensurePlayer, resolveFallbackTextChannel, useLookup, useAdder };
export const _internals = { resolveFallbackTextChannel };
export type { PlaybackRequest, RequesterSource, Entrance, Lookup, CollectionResult, TrackData, AddResult, Placed };
