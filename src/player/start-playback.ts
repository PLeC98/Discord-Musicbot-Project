// play()의 단계. play()는 이 셋을 차례로 부르고, 둘째와 셋째 사이에서 소리를 연다(media/playback-input).
//   prepareStart   틀 곡과 시작 위치. 대기열에서 꺼내고 음성 채널에 붙고, 새로 트는 곡이면 인트로 끝을 시작 위치로
//   resolveSource  소리를 어디서 받나. 캐시 파일, 위치 이동이면 직전 재생의 주소, 없으면 새 스트림
//   commitPlaying  연 소리를 튼다. SponsorBlock, 볼륨, 캐시 보호, 재생 기록, 멈춤 사유, 위치 재개 정보, 감시와 저장
// 플레이어의 상태를 읽고 쓰므로 플레이어를 받는다.

import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "player" });
import { TrackDownloader } from "../media/cache-download.ts";
import * as recheckQueue from "../media/recheck-queue.ts";
import * as embeddedArt from "../sources/embedded-art.ts";
import * as audioCache from "../store/audio-cache.ts";
import * as trackLookup from "../store/track-lookup.ts";
import { assertAgeAllowed, markedAgeRestricted } from "../sources/age-gate.ts";
import { extractVideoId, youtubeWatchUrl } from "../rules/links.ts";
import * as trackState from "./track-state.ts";
import { audioKeyOf } from "../rules/audio-key-of.ts";
import { reuseState } from "../rules/stream-reuse.ts";
import { shownDuration } from "../rules/duration-shown.ts";
import { gainOf } from "../rules/volume-gain.ts";
import { codeOf, messageOf, codedError, describeError, errorKind } from "../rules/error-kind.ts";
import type { Player } from "./player.ts";
import type { CurrentPlayback } from "./current-playback.ts";
import type { QueuedTrack } from "./track.ts";
import type { StreamInfo } from "../sources/stream-url.ts";
import type { Segments } from "../sources/sponsor-block.ts";
import { logTitle } from "../infra/log/title.ts";
import { L } from "../infra/log/text.ts";
import { logTextError } from "../infra/log/log-text.ts";

/** 소리를 어디서 받을지 정한 것. cacheKey: 여기서 찾은 캐시 파일의 음원 키. 스트림이면 서술자가 키를 싣는다. sponsorKey: SponsorBlock을 물은 음원 */
type Source = { cacheFile: string | null; cacheKey: string | null; streamInfo: StreamInfo | null; titleVerified: boolean; isLive: boolean | null; sponsor: Promise<Segments | null>; sponsorKey: string | null };
const INTRO_START_TOL_SEC = 1; // 0~1초 사이에서 시작하는 구간을 인트로로 본다

/**
 * 틀 곡과 시작 위치.
 */
async function prepareStart(player: Player, seekMs: number): Promise<{ ok: true; startMs: number } | { ok: false; code: "queue-empty" }> {
  if (!player.currentTrack) {
    if (player.queue.length === 0) return { ok: false, code: "queue-empty" };
    trackState.shiftNext(player);
  }
  // 붙지 못하면 voice-failed 예외를 던진다. play()는 넘기거나 세지 않고 그 결과를 돌려준다. 음성 복구 중이면 붙지 않는다(새로 붙으면 복구가 멈추고, 실패하면 채널에서 나간다. 복구가 다시 연다)
  if (!player.connection) {
    if (player.isVoiceRecovering) throw codedError("voice-failed", L.player.voiceRecovering());
    await player.voice.connect();
  }

  const wanted = Number(seekMs) || 0;
  let startMs = Math.max(0, Math.floor(wanted));
  // 새로 트는 곡(위치 이동 아님)이면 스트림을 열기 전에 영상 id와 SponsorBlock을 먼저 확보해
  // 인트로 끝을 시작 위치로 삼는다(0부터 틀고 옮기는 이중 재생을 피한다).
  if (wanted === 0) {
    const track = player.currentTrack;
    let searching = false;
    try {
      if (!track) throw logTextError(L.player.noTrackToPlay());
      if (!track.audioUrl) {
        searching = true;
        await player.io.findEquivalent(track); // 멱등. 영상 id 확정
        searching = false;
      }
      const introEnd = introOffsetMs(await player.io.sponsorFor(track, player.guild.id));
      if (introEnd > 0) startMs = introEnd;
    } catch (error) {
      if (codeOf(error) === "DB_NOT_OPEN") throw error;
      // 조회 실패는 넘긴다(fail-open). 오프셋 없이 재생. 검색 실패는 검색 모듈이 이미 warn으로 남겼다
      const line = L.player.prePlayLookupFailed({ track: player._trackLabel(track), requestKey: track?.requestKey ?? "?", kind: errorKind(error), error: describeError(error) });
      if (searching) log.debug(line);
      else log.warn(line);
    }
  }
  return { ok: true, startMs };
}

/** 곡 첫머리(0 부근)에서 시작하는 건너뛸 구간의 끝(ms). 없으면 0 */
function introOffsetMs(sponsor: Partial<Pick<Segments, "skipSegments">> | null | undefined) {
  const segs = sponsor?.skipSegments;
  if (!segs || !segs.length) return 0;
  const intro = segs.find((s) => s.start <= INTRO_START_TOL_SEC);
  return intro && intro.end > 0 ? Math.round(intro.end * 1000) : 0;
}

/**
 * 소리를 어디서 받나. 캐시 파일이 있으면 yt-dlp를 부르지 않는다.
 * 음원 주소가 정해졌으니 SponsorBlock 조회도 여기서 시작해 둔다(여는 동안 나란히 묻는다).
 * @param previous  직전 재생. 같은 곡을 다시 열면 그 재생이 받은 서술자를 다시 쓴다
 */
async function resolveSource(player: Player, track: QueuedTrack, startMs: number, previous: CurrentPlayback | null): Promise<Source> {
  // 캐시 파일을 찾기 전에 보호를 건다. 찾은 뒤에 걸면 그사이 퇴거가 삭제할 수 있다(틀지 못하고 나오면 play가 푼다)
  // 연령 제한으로 적힌 곡은 그 전에 판정한다. 캐시는 쿠키 없이 틀므로 여기서 막지 않으면 연령 제한 콘텐츠를 꺼도 틀린다
  let cacheKey: string | null = null;
  const pickCacheFile = () => {
    ageCheck(track.audioUrl);
    cacheKey = audioKeyOf(track.audioUrl);
    audioCache.protect(player.guild.id, cacheKey);
    return TrackDownloader.cacheFileOf(cacheKey);
  };
  // 키는 음원 주소에서 바로 나온다(스포티파이는 영상을 찾은 뒤)
  let cacheFile = pickCacheFile();
  // 같은 곡을 다시 열면(위치 이동, 처음으로, 한 곡 반복, 끊긴 뒤) 직전 재생 때 받은 주소를 다시 쓴다. 캐시 파일로 틀면 주소가 필요 없다.
  // 직전 재생 때 그 주소가 막혔으면 다시 쓰지 않고, 받아 둔 영상 정보에도 같은 주소가 들어 있어 함께 버리고 새로 받는다
  const refused = !cacheFile ? refusedBefore(track, previous) : false;
  let streamInfo: StreamInfo | null = !cacheFile && !refused ? resumeStream(track, previous, startMs) : null;

  if (!streamInfo && !cacheFile) {
    // 음원 주소가 없는 곡(스포티파이)은 유튜브 동등물을 먼저 찾는다. 그래야 캐시 키가 정해지므로
    // 캐시 파일을 한 번 더 보고, 있으면 스트림을 받지 않는다
    if (!track.audioUrl) {
      const ytUrl = await player.io.findEquivalent(track);
      if (!ytUrl) throw codedError("sp-no-youtube-match", L.player.youtubeMatchNotFound({ title: logTitle(track.title) }));
      cacheFile = pickCacheFile();
    }
    // 어느 사이트에서 받을지는 sources/stream-url 한 곳에서 분기한다
    if (!cacheFile) streamInfo = await player.io.getStream(track, { canPlayHls: player.io.ffmpegCapabilities().ok, fresh: refused });
  }

  // 캐시 파일로 튼다: 원본을 본 지 오래됐으면 뒤에서 다시 묻는다(이번 재생은 기다리지 않는다)
  if (cacheFile) recheckQueue.notePlayedFromCache(track, player.guild.id);
  return {
    cacheFile,
    cacheKey: cacheFile ? cacheKey : null,
    streamInfo,
    titleVerified: verifyTitle(track, streamInfo),
    isLive: liveAnswer(streamInfo, cacheFile),
    sponsor: askSponsor(player, track),
    sponsorKey: audioKeyOf(track.audioUrl),
  };
}

// 조회 실패는 넘긴다(fail-open). 구간 건너뛰기 없이 재생
function askSponsor(player: Player, track: QueuedTrack) {
  return player.io.sponsorFor(track, player.guild.id).catch((error: unknown) => {
    if (codeOf(error) === "DB_NOT_OPEN") throw error;
    log.warn(L.player.sponsorLookupFailed({ error: messageOf(error) }));
    return null;
  });
}

// SponsorBlock 구간은 트는 음원의 것이어야 한다(구간은 그 영상의 시각이다).
// 물은 영상과 트는 음원이 다르면(여는 동안이나 캐시 폴백에서 다시 찾아졌다) 트는 영상으로 다시 묻는다. 유튜브가 아니면 구간이 없다
async function sponsorOfPlaying(player: Player, track: QueuedTrack, source: Pick<Source, "sponsor" | "sponsorKey">, audioKey: string | null) {
  const asked = await source.sponsor;
  if (source.sponsorKey === audioKey) return asked;
  const videoId = audioKey?.startsWith("yt:") ? audioKey.slice(3) : null;
  return videoId ? askSponsor(player, { ...track, audioUrl: youtubeWatchUrl(videoId) }) : null;
}

/** 연령 제한으로 적어 둔 유튜브 영상이면 연령 제한 콘텐츠를 틀어도 되는지 본다(sources/age-gate) */
function ageCheck(audioUrl: string | null | undefined) {
  const videoId = extractVideoId(audioUrl);
  if (videoId && markedAgeRestricted(videoId)) assertAgeAllowed(videoId);
}

// 재생목록으로 추가한 곡은 재생목록 페이지가 준 제목을 쓰고 있는데, 같은 영상인데도 다를 수 있다.
// 스트림을 가져왔다면 그 응답에 영상 자체의 제목이 실려 있으므로 왕복 없이 고칠 수 있다.
// (캐시로 재생하는 곡은 여기를 지나지 않는다. 그쪽은 다운로드할 때 고친다.)
// 스포티파이 곡은 제외한다: 유튜브 동등물의 제목은 다른 문자열이고, 사용자가 추가한 것은
// 스포티파이 곡이므로 표시는 그쪽이 맞다. 직접 지정한 음원으로 트는 곡도 제외한다(곡 정보는 요청의 것이다).
function verifyTitle(track: QueuedTrack, streamInfo: StreamInfo | null) {
  if (track.platform !== "youtube" || track.audioFoundBy === "pinned" || !streamInfo?.title) return false;
  if (streamInfo.title !== track.title) {
    log.debug(L.player.titleCorrected({ title: logTitle(track.title), correctedTitle: streamInfo.title }));
    track.title = streamInfo.title;
  }
  return true;
}

// 지금 라이브인지는 yt-dlp 응답이 정본이다. 대기열에 추가될 때 방송 중이었어도 그사이 끝나
// 다시보기가 됐을 수 있고, 반대로 라이브인 줄 모르고 추가된 것도 있다(재생목록, 믹스).
// 캐시 파일이 있다는 것은 끝이 있는 음원이라는 뜻이다. 라이브는 다운로드하지 않는다. 모르면 null
function liveAnswer(streamInfo: StreamInfo | null, cacheFile: string | null) {
  if (streamInfo && "liveStatus" in streamInfo) return streamInfo.liveStatus === "is_live";
  return cacheFile ? false : null;
}

// 직전 재생 때 같은 음원의 주소가 막혀(4xx) 끊겼나. 만료 전이어도(CDN 거절, 네트워크가 바뀜) 같은 주소는 다시 열어도 똑같이 막힌다
function refusedBefore(track: QueuedTrack, previous: CurrentPlayback | null) {
  const status = previous?.input?.refused;
  const key = audioKeyOf(track.audioUrl);
  if (!status || !key || previous?.stream?.audioKey !== key) return false;
  log.debug(L.player.refusedStreamRefetch({ status, title: logTitle(track.title) }));
  return true;
}

/**
 * 같은 곡을 다시 열 때 직전 재생이 받은 주소를 다시 쓴다(yt-dlp를 다시 부르지 않는다). 위치가 0이어도 같다:
 * 새로 받은 유튜브 주소는 앞 광고가 끝날 때까지 본편을 막지만(media/playback-input의 광고 대기) 직전 주소는 그 시간이 이미 지났다.
 * 그 주소를 받은 음원이 지금 곡이 열 음원일 때만. 곡의 음원은 재생 중에 바뀔 수 있어(다시 찾기) 곡이 아니라 서술자에 실린 키와 비교한다.
 * 키를 모르면 다시 쓰지 않는다(잘못 다시 쓰면 다른 소리가 난다).
 * 유튜브만. 직접 링크는 서술자를 만드는 데 받는 것이 없고, 사운드클라우드 목록 주소는 받은 지 몇 분에 막힌다(주소의 expires는 그보다 한참 뒤다).
 * 파이프로 연 서술자만. 주소 분기(HLS, DASH)에는 막혔을 때 새로 받는 길이 없다.
 * 주소의 만료 시각(expire=)이 남은 곡을 다 받을 만큼 넉넉할 때만. 만료 시각을 모르는 주소는 다시 받는다.
 * 라이브는 늘 새로 받는다(끊긴 라이브를 다시 열 때 새 답을 봐야 방송이 끝났는지 안다)
 */
function resumeStream(track: QueuedTrack, previous: CurrentPlayback | null, startMs: number): StreamInfo | null {
  const stream = previous?.stream;
  const key = audioKeyOf(track.audioUrl);
  if (!stream?.url || !key?.startsWith("yt:") || stream.audioKey !== key || previous?.transport?.via !== "pipe" || stream.liveStatus === "is_live") return null;
  const remainingMs = Math.max(0, (stream.duration || track.duration || 0) * 1000 - startMs);
  const state = reuseState(stream.url, remainingMs);
  if (state !== "ok") {
    log.debug(L.player.reusedStreamUrlExpiring({ expiryUnknown: state === "unknown", title: logTitle(track.title) }));
    return null;
  }
  // 재사용한 주소다. 열리지 않으면 재생 쪽이 새로 받아 한 번 더 연다(media/playback-input)
  return { ...stream, reused: true };
}

/**
 * 연 소리를 튼다. 소리는 이미 pb.resource에 있다.
 */
async function commitPlaying(player: Player, pb: CurrentPlayback, source: Source, { continued, liveReopen = false, gen }: { continued: boolean; liveReopen?: boolean; gen: number }) {
  const track = pb.track;
  const { streamInfo } = source;
  const { resource } = pb;
  if (!resource) throw codedError("stream-failed", L.player.noOpenStream());

  // SponsorBlock 구간을 받은 뒤 자동 스킵을 켠다. 기준점은 시작 위치다(위치 이동으로 구간 안에 들어가면 건너뛰지 않는다)
  pb.sponsor = await sponsorOfPlaying(player, track, source, pb.audioKey);
  // 기다리는 사이에 플레이어가 버려졌거나(정리가 이 리소스를 destroy 했다) 다른 재생이 시작했다(play()가 버린다). 틀지 않는다
  if (player.lifecycle.disposed || gen !== player._playGen) return;
  player.sponsorSkipper.onPlayStart(pb.startOffsetMs);

  // 출력은 만들 때 볼륨을 받았다. 여는 동안 바뀐 값을 다시 건다
  pb.output?.setVolume(gainOf(player.volume));

  const durationSec = audioDurationSec(pb.audioKey, streamInfo, pb.cacheFile);
  pb.lengthMs = durationSec ? durationSec * 1000 : null;
  // 표시는 처음 보인 값을 지킨다. 캐시 기록은 다운로드해 둔 음원을 잰 값, 스트림 정보는 출처가 준 값이다
  const shown = shownDuration(track, durationSec, pb.cacheFile ? "measured" : "provided");
  if (shown) Object.assign(track, shown);
  // 길이는 끝 판정이 쓰는 음원 길이(표시 길이가 아니다). 트랙 종료 판정 줄과 맞대 볼 수 있다
  // 일시정지한 채 여는 곡은 그 원인을 이 줄에 붙인다(곡 하나의 info는 시작, 끝 두 줄). 일시정지하는 건 Playing 리스너다. 지금은 아직 버퍼링 상태라 pause()가 적용되지 않는다
  const pausedBy = player.paused ? [...(player.pause.userPaused ? ["user"] : []), ...player.pause.holds].join(", ") : null;
  log.info(L.player.playbackStarted({ track: player._trackLabel(track), startSeconds: Math.round(pb.startOffsetMs / 1000), live: player.isLive, lengthSeconds: pb.lengthMs ? Math.round(pb.lengthMs / 1000) : null, cached: Boolean(pb.cacheFile), pausedBy }));

  // 볼륨 정규화: 소리를 바꾸기 직전에 이 재생의 탭을 확정한다(이전 탭은 마지막 게인으로 고정된다. 여는 동안 생긴 측정값과 바로잡힌 키를 다시 본다)
  player.gain.commit(pb.tap, pb.audioKey);
  player.audioPlayer.play(resource);
  player._handedGen = gen;
  recordHanded(player, pb, { continued, liveReopen });
  // 라이브는 다운로드해 두지 않으므로 적을 것이 없다.
  if (!player.isLive) recordPlayed(track, pb.audioKey, verifiedFor(track, source), { countPlay: !continued });

  // 파일로 틀면 다시 쓸 주소가 없다(캐시 폴백이면 그 주소는 열리지 않았다)
  pb.stream = pb.cacheFile ? null : streamInfo;

  // 끝을 알리지 못하는 입력의 마지막 그물. 곡 끝은 Idle 때 판정한다
  player.watch.startOverflow();

  player.persistence.startPeriodicSave();
  player.warmer.start();
  // 지금 곡의 파일 태그, 앨범아트를 먼저 찾게 한다(직접 링크만. 대기열은 예열의 틱이 넘긴다)
  embeddedArt.want([track], { first: true });
  await player.persistence.save("play");

  // 다음 자동재생 곡을 미리 선택해 둔다. 기다리지 않는다. 재생 시작을 늦추면 안 된다.
  player.ensureAutoplayNext().catch((error) => log.warn(L.player.autoplayPrefetchFailed({ error: messageOf(error) })));
}

// 청취 기록에 넘긴 리소스를 알린다. 지금 듣는 사람을 먼저 알리고(음성 상태 변화가 없었어도 처음 인원을 안다) 넘긴다.
// 새로 트는 곡이 인트로 끝에서 시작하면 그 앞을 건너뛴 구간으로 적는다(prepareStart)
function recordHanded(player: Player, pb: CurrentPlayback, { continued, liveReopen }: { continued: boolean; liveReopen: boolean }) {
  player._observeListeners();
  player.recorder.handed({ track: pb.track, startOffsetMs: pb.startOffsetMs, resource: pb.resource, lengthMs: pb.lengthMs }, { continued, liveReopen, loop: player.loop || "off" });
  const intro = continued || liveReopen ? 0 : introOffsetMs(pb.sponsor);
  if (intro > 0 && intro === pb.startOffsetMs) player.recorder.skipped(0, intro);
}

// 제목 확인됨은 받은 서술자가 링크 데이터에 적을 음원(곡의 음원 주소)의 것일 때만. 여는 동안 다시 찾아졌으면 그 제목은 다른 영상의 것이다
const verifiedFor = (track: QueuedTrack, source: Pick<Source, "titleVerified" | "streamInfo">) => source.titleVerified && (source.streamInfo?.audioKey ?? null) === audioKeyOf(track.audioUrl);

// 재생 통계와 "이 요청은 이 음원이다"를 DB에 기록. 같은 곡을 이어 틀 때는 재생 횟수를 세지 않는다(퇴거 점수가 본다).
// 재생 횟수는 실제로 튼 음원(playedKey)에, 링크 데이터는 다음에 이 요청을 열 음원(곡의 음원 주소)에 적는다. 둘은 재생 중에 갈릴 수 있다.
// 기록일 뿐이므로 실패해도 재생을 끌어내리지 않는다. 여기서 예외를 던지면 방금 시작한 소리가 catch에서 멈춘다.
function recordPlayed(track: QueuedTrack, playedKey: string | null, titleVerified: boolean, { countPlay }: { countPlay: boolean }) {
  try {
    if (countPlay && playedKey) audioCache.recordPlayback(playedKey);
    if (audioKeyOf(track.audioUrl)) trackLookup.recordTrackLookup(track, { verified: titleVerified });
  } catch (error) {
    log.warn(L.player.audioCacheRecordFailed({ error: messageOf(error) }));
  }
}

// 곡 끝 판정, SponsorBlock 곡 끝 구간에 쓰는 실제 오디오 길이. 곡 메타데이터(스포티파이 등)는 오디오와 수 초씩 다르다.
// audioKey는 이 재생이 트는 음원. 스트림이 알려 준 길이는 그 스트림이 같은 음원일 때만 쓴다(캐시 폴백이 다른 음원의 파일로 끝났을 수 있다)
function audioDurationSec(audioKey: string | null, streamInfo: Pick<StreamInfo, "duration" | "audioKey"> | null, cacheFile: string | null): number | null {
  if (cacheFile && audioKey) {
    const cached = audioCache.lookupByAudioKey(audioKey)?.duration_sec;
    if (cached && cached > 0) return cached;
  }
  const streamed = streamInfo && (streamInfo.audioKey ?? null) === audioKey ? streamInfo.duration : null;
  return streamed && streamed > 0 ? streamed : null;
}

/**
 * 이 재생이 트는 음원의 키. 스트림이면 서술자가 실은 키, 여기서 찾은 캐시 파일이면 그 키.
 * 캐시 폴백이 받은 파일이면 트던 스트림이나 곡의 음원 파일인지 경로로 보고(흔한 경우. 막 받은 파일은 캐시 행을 적기 전일 수 있다),
 * 아니면(같은 다운로드를 기다리던 다른 곡이 다시 찾아 다른 파일로 끝났다) 그 파일의 캐시 행에서 찾는다. 모르면 null
 */
function playingKey(source: Pick<Source, "cacheFile" | "cacheKey" | "streamInfo">, file: string | null, track: Pick<QueuedTrack, "audioUrl">): string | null {
  if (!file) return source.streamInfo?.audioKey ?? null;
  if (file === source.cacheFile) return source.cacheKey;
  const known = [source.streamInfo?.audioKey ?? null, audioKeyOf(track.audioUrl)].find((key) => key && audioCache.getFilePath(key) === file);
  return known ?? audioCache.keyOfFile(file);
}

export { prepareStart, resolveSource, commitPlaying, introOffsetMs, audioDurationSec, playingKey, ageCheck as _ageCheck };
export type { Source };
