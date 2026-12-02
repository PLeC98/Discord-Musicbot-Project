// 초기화(운영자 패널 백업, 초기화 탭의 초기화 카드). 모양은 contract/reset. 줄마다 이미 있는 삭제 함수를 호출하고 메모리를 DB에 맞춘다.
// 설정이 바뀌는 줄(봇 설정, 서버별 설정)은 바꾸기 전에 설정 스냅샷(before-reset)을 남긴다.
// 공유 타입이 대시보드 층에 있어 usecases가 아니라 여기 둔다(백업의 settings-archive와 같다).

import fs from "node:fs";
import path from "node:path";
import * as audioCache from "../store/audio-cache.ts";
import * as loudness from "../store/loudness.ts";
import * as embeddedArt from "../sources/embedded-art.ts";
import { settingsDb } from "../store/settings-db.ts";
import { rowCounts } from "../store/cache-db.ts";
import * as fullReset from "../store/full-reset.ts";
import * as settingsDocs from "../store/settings-docs.ts";
import * as secrets from "../store/secrets.ts";
import * as tunables from "../store/tunables.ts";
import * as serviceKeys from "../store/service-keys.ts";
import * as guildSettings from "../store/guild-settings.ts";
import * as userSettings from "../store/user-settings.ts";
import * as snapshots from "../store/snapshots.ts";
import * as documents from "../config/documents.ts";
import * as appearance from "./appearance.ts";
import * as backgroundStore from "./login-background/store.ts";
import * as backgroundRunner from "./login-background/runner.ts";
import { LOGIN_BG_LIMITS_DEFAULT, LOGIN_BG_OPTIONS_DEFAULT } from "./contract/login-background.ts";
import { STAGED_AUDIO } from "./settings-archive.ts";
import type { ResetOverview, StagedRestore } from "./contract/reset.ts";
import * as sponsorBlock from "../sources/sponsor-block.ts";
import * as spotify from "../sources/spotify.ts";
import type { AudioCachePart } from "../rules/audio-cache-parts.ts";
import logger from "../infra/log/logger.ts";
import { L } from "../infra/log/text.ts";
import * as listeningSettings from "../usecases/listening-settings.ts";
import * as listeningGuilds from "../store/listening-guilds.ts";
import * as listeningPersonal from "../store/listening-personal.ts";
import { asText, type LogText } from "../infra/log/log-text.ts";
const log = logger.child({ category: "dashboard" });

const PART_NAMES: Record<AudioCachePart, LogText> = { files: L.dashboard.cachePartFiles(), ledger: L.dashboard.cachePartLedger(), external: L.dashboard.cachePartExternal(), pins: L.dashboard.cachePartPins() };
const MB = (bytes: number) => Math.round(bytes / 1024 / 1024);

/**
 * 오디오 캐시에서 선택한 것을 삭제한다. 바깥 서비스 데이터면 메모리의 기억(SponsorBlock 구간, 스포티파이 익명 상태)도 버린다.
 * @param by  로그에 남길 실행한 사람
 */
async function resetAudioCache(parts: readonly AudioCachePart[], by: string, go?: () => void) {
  const result = await audioCache.resetCache(parts, go);
  // 기억한 파일 태그, 앨범아트는 캐시 파일의 버전을 가리킨다. 볼륨 값의 표는 캐시 파일 표와 함께 비웠으니 메모리 캐시도 비운다
  if (parts.includes("files")) {
    embeddedArt.clear();
    loudness.forgetMemory();
  }
  if (parts.includes("external")) {
    sponsorBlock.forget();
    spotify.forgetAnonState();
  }
  const files = parts.includes("files") ? [L.dashboard.cacheFilesReset({ removed: result.removed, mb: MB(result.freedBytes), kept: result.kept })] : [];
  const rows = parts.filter((part) => part !== "files").map((part) => L.dashboard.cachePartRows({ part: PART_NAMES[part], rows: result.cleared[part] ?? 0 }));
  log.warn({ sub: "admin" }, L.dashboard.audioCacheReset({ targets: [...files, ...rows].map(asText).join(", "), by }));
  return result;
}

/**
 * 봇 설정을 기본값으로: 설정 문서(운영 설정값, 장르, 상태 문구, AI 설정, 프롬프트)와 비밀값(서비스 키, AI 키, 쿠키)을 한 트랜잭션에서 삭제한다.
 * 기본값을 써 넣지 않는다(그 버전의 기본값이 굳어 다음 버전의 기본값을 따라가지 않는다). 순서는 불러오기와 같다: 스냅샷 → 한 트랜잭션 → 다시 읽기.
 * restart: 다시 시작해야 적용되는 값이 기동 시 값과 달라졌다
 */
async function resetBotSettings(by: string, go?: () => void) {
  const snapshot = await snapshots.take("before-reset", undefined, { tidy: false });
  go?.();
  snapshots.tidy();
  const removed = settingsDb.get().transaction(() => ({ documents: settingsDocs.removeAll(), secrets: secrets.removeAll() }))();
  documents.reload();
  tunables.reload();
  serviceKeys.load();
  const restart = tunables.view().pending.length > 0;
  log.warn({ sub: "admin" }, L.dashboard.botSettingsReset({ documents: removed.documents, secrets: removed.secrets, snapshot, restart, by }));
  return { snapshot, restart };
}

/** 모든 서버의 서버별 설정을 삭제한다. 바꾸기 전에 스냅샷을 남긴다 */
async function resetGuildSettings(by: string, go?: () => void) {
  const snapshot = await snapshots.take("before-reset", undefined, { tidy: false });
  go?.();
  snapshots.tidy();
  const guilds = guildSettings.guildCount();
  guildSettings.removeAll();
  log.warn({ sub: "admin" }, L.dashboard.guildSettingsReset({ guilds, snapshot, by }));
  return { snapshot, guilds };
}

/** 모든 사람의 사용자 데이터(개인 언어)를 삭제한다. 설정 스냅샷에 들지 않는 값이라 스냅샷을 남기지 않는다 */
function resetUserData(by: string) {
  const users = userSettings.userCount();
  userSettings.removeAll();
  // 설정이 삭제된 사용자의 개인 청취 기록을 나눠서 지운다
  void listeningSettings.purge();
  log.warn({ sub: "admin" }, L.dashboard.userDataReset({ users, by }));
  return { users };
}

/** 모든 서버의 청취 기록을 삭제한다. 켜짐 설정은 남고 설정 스냅샷과 무관하다 */
function resetListening(by: string, players: Parameters<typeof listeningSettings.resetAll>[0]) {
  const plays = listeningSettings.resetAll(players);
  log.warn({ sub: "admin" }, L.dashboard.listeningReset({ plays, by }));
  return { plays };
}

/** 파비콘, 로그인 배경(기록, 화면 값, 한도까지)을 비운다. 로그인 배경은 백업 불러오기와 같은 길(도는 단계를 멈추고 기록을 통째로 바꾼다) */
function resetDisplay(by: string) {
  const favicons = appearance.clearFavicons();
  const backgrounds = backgroundStore.items().length;
  backgroundRunner.stopAll();
  backgroundStore.replace({ current: null, items: [], options: LOGIN_BG_OPTIONS_DEFAULT, limits: LOGIN_BG_LIMITS_DEFAULT });
  log.warn({ sub: "admin" }, L.dashboard.displayReset({ favicons, backgrounds, by }));
  return { favicons, backgrounds };
}

// 명령 전체 백업이 풀어 둔 오디오 캐시 번들(열린 설정 DB의 폴더 안)
const stagedAudioFile = () => path.join(path.dirname(settingsDb.get().name), STAGED_AUDIO);
// 예약한 복원: DB 스냅샷 묶음, 명령 전체 백업의 오디오 캐시
const stagedRestore = (): StagedRestore => ({ snapshot: snapshots.staged()?.key ?? null, audioCache: fs.existsSync(stagedAudioFile()) });

/**
 * 카드가 줄마다 표시하는 지금 양
 * @param botName   봇 전체 초기화에서 입력할 이름(대시보드가 표시하는 봇 이름)
 * @param launcher  실행기로 켰나(곧바로 다시 시작할 수 있나)
 */
function overview(botName: string, launcher: boolean): ResetOverview {
  const rows = rowCounts();
  const { files, bytes } = audioCache.storageStats().cache;
  return {
    audioCache: { files, bytes, ledger: rows.track_lookup, checks: rows.source_checks, sponsorSegments: rows.sponsorblock_cache, ageRestricted: rows.age_restricted, pins: rows.pinned_sources },
    botSettings: { tunables: Object.keys(tunables.view().values).length, documents: settingsDocs.names().filter((name) => name !== "tunables").length, secrets: secrets.count() },
    guildSettings: { guilds: guildSettings.guildCount() },
    userData: { users: userSettings.userCount(), personalPlays: listeningPersonal.personalCount() },
    listening: { plays: listeningGuilds.playCount() },
    display: { favicons: appearance.faviconCount(), backgrounds: backgroundStore.items().length },
    botName,
    launcher,
    staged: fullReset.requested(),
    restore: stagedRestore(),
  };
}

/**
 * 봇 전체 초기화를 예약한다: 예약한 복원을 취소하고(남기면 초기화한 봇에 옛 설정이 들어온다) 스냅샷을 남긴 뒤 마커를 건다.
 * 삭제는 다음 기동에서 한다(store/full-reset). 곧바로 다시 시작할지는 호출부(경로)가 정한다
 */
async function stageFullReset(by: string, restarting: boolean, go?: () => void) {
  // 스냅샷을 먼저 생성하고(이전 스냅샷 정리는 보류), 그사이 세션이 끝나 중단되지 않았으면 예약한 복원을 취소한다. 스냅샷 생성 중에 중단된 요청이 상태를 바꾸지 않게 한다
  const snapshot = await snapshots.take("before-reset", undefined, { tidy: false });
  go?.();
  snapshots.tidy();
  const unstaged = stagedRestore();
  snapshots.unstage();
  fs.rmSync(stagedAudioFile(), { force: true });
  fullReset.request();
  log.warn({ sub: "admin" }, L.dashboard.fullResetScheduled({ restarting, snapshot, restore: unstaged.snapshot, audioCache: unstaged.audioCache, by }));
  return { snapshot, unstaged };
}

/** 봇 전체 초기화 예약을 취소한다. 예약되어 있었으면 true */
function cancelFullReset(by: string): boolean {
  if (!fullReset.cancel()) return false;
  log.warn({ sub: "admin" }, L.dashboard.fullResetCancelled({ by }));
  return true;
}

export { resetAudioCache, resetBotSettings, resetGuildSettings, resetUserData, resetListening, resetDisplay, overview, stageFullReset, cancelFullReset };
