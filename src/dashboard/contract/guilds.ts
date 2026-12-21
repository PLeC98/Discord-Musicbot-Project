// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 백엔드와 화면이 주고받는 모양: 서버 목록, 실시간 알림, 서버 설정(/api/guilds 아래)

import type { AgePlace } from "../../rules/age-place.ts";
import type { Code } from "../../rules/problems.ts";
import type { SettingsKey, SettingsValues } from "../../rules/guild-settings-values.ts";
import type { Language } from "../../rules/languages.ts";
import type { RecapCadence } from "../../rules/recap-announce.ts";
import type { LanguageChoice } from "./identity.ts";
import type { EndKind, PlayKind } from "../../rules/listening.ts";
import type { Stats } from "../../rules/listening-stats.ts";
import type { Recap } from "../../rules/listening-recap.ts";
import type { RecapExtras } from "../../rules/recap-extras.ts";
import type { GuildLayout } from "../../rules/guild-layout.ts";

/** 서버 목록의 상태: 봇이 음성 채널 밖 = idle, 곡을 트는 중 = playing, 일시정지 = paused, 음성 채널에 있지만 곡이 없다 = waiting */
type ListState = "idle" | "playing" | "paused" | "waiting";

/** 서버 목록의 지금 곡. 곡이 없으면 null */
type GuildTrack = { title: string | null; artist: string | null; thumbnail: string | null };

/** 서버 목록의 한 항목. listening은 사용자가 봇과 같은 음성 채널에 있는지(전역 재생 바가 선택하는 기준), nowPlaying은 그 서버에서 재생 중인 곡. 설정 화면을 열 수 있는지는 GET /player의 hasSettings */
type GuildRow = { id: string; name: string; icon: string | null; hasPlayer: boolean; state: ListState; memberCount: number; listening: boolean; nowPlaying: GuildTrack | null };
/**
 * 디스코드에서 사용자의 서버 목록을 받지 못한 까닭. 고정 어휘와 HTTP 상태만 싣는다(토큰, 디스코드의 응답 본문은 싣지 않는다).
 * no-token: 이 세션에 쓸 수 있는 토큰이 없다, rejected: 디스코드가 토큰을 거절했다(401, 만료나 승인 취소), limited: 요청 한도(429), failed: 그 밖(5xx, 네트워크 오류. 응답이 없으면 status는 null).
 * no-token과 rejected는 다시 로그인하면 해결된다
 */
type GuildsUnavailable = { reason: "no-token" | "rejected" | "limited" | "failed"; status: number | null };
/**
 * unavailable: 디스코드에서 사용자의 서버 목록을 받지 못해 이미 확인한 서버만 보인다.
 * layout: 보는 사람이 정한 서버 배치(정한 적 없으면 없다. 권한 수준 오버라이드와 상관없이 자기 것). guilds 는 서버 ID 순이고 배치대로 펼치는 것은 화면이다
 */
type GuildList = { guilds: GuildRow[]; unavailable?: GuildsUnavailable; layout?: GuildLayout };

/**
 * 실시간 알림(/api/guilds/events)의 한 건. changed: 받은 화면이 그 서버의 상태를 다시 읽는다.
 * layout: 이 사용자의 서버 배치가 저장됐다(다른 탭, 기기). 서버 목록만 다시 읽는다
 */
type GuildEvent = { t: "changed"; g: string } | { t: "layout" };

/** PUT /api/me/guild-layout 의 응답. 저장된 배치(나간 서버를 정리해 보낸 것보다 적을 수 있다) */
type GuildLayoutSaved = { layout: GuildLayout };
/** 배치 저장이 그사이 다른 탭의 저장과 부딪쳤을 때(guild-layout-conflict) 문제 응답에 덧붙는 지금 배치 */
type GuildLayoutConflict = { layout: GuildLayout };

/** 서버 설정 화면의 카드. 누가 보고 고치는지는 dashboard/settings-cards의 표 */
type SettingsCard = "stay" | "normalize" | "listening" | "channel" | "dj" | "sponsorblock" | "playlistAdd" | "agePlace" | "language" | "leave";

/**
 * 상주 모드 카드. on: 켜져 있는가, channel: 머무는 음성 채널(꺼져 있거나 보는 사람이 볼 수 없는 채널이면 null),
 * refusal: 보는 사람이 지금 바꿀 수 없는 이유(바꿀 수 있으면 null). 켜고 끄기(POST .../settings/stay)의 응답도 이 모양
 */
type StayCard = { on: boolean; channel: { id: string; name: string } | null; refusal: Code | null };

/** 볼륨 정규화 카드. refusal은 상주 모드 카드와 같다. 켜고 끄기(POST .../settings/normalize)의 응답도 같은 형식 */
type NormalizeCard = { on: boolean; refusal: Code | null };

/**
 * 서버 청취 기록 카드. 끄면 그 서버의 기록을 삭제한다. 켜고 끄기(POST .../settings/listening)와 시간대 저장(POST .../settings/listening/time-zone, 본문은 TimeZoneBody)의 응답도 같은 형식.
 * timeZone: 서버 통계의 시간대(정하지 않았으면 null), defaultTimeZone: 정하지 않았을 때 쓰는 봇 시스템의 시간대
 */
/** 서버 청취 기록 카드. recapAnnounce: 리캡 공지 주기(채널 공지와 재생 패널 맨 아래의 알림. 화면에서는 별도 카드로 보인다. 청취 기록이 꺼져 있으면 바꿀 수 없어 화면에서 숨긴다) */
type ListeningCard = { on: boolean; timeZone: string | null; defaultTimeZone: string; retention: number | null; recapAnnounce: RecapCadence };
/** POST .../settings/listening/recap-announce, PUT /api/me/listening/recap-announce의 본문. cadence: 리캡 알림 주기 */
type RecapAnnounceBody = { cadence: RecapCadence };

/**
 * 서버 설정 화면. cards는 보는 사람에게 보이는 카드이고, 카드의 값은 보이는 카드만 담는다(안 보이는 카드의 목록, 값은 보내지 않는다).
 * playlistAdd의 value는 저장값(null이면 기본), effective는 실제로 쓰는 값
 */
type GuildSettings = {
  guildName: string;
  cards: SettingsCard[];
  stay?: StayCard;
  normalize?: NormalizeCard;
  listening?: ListeningCard;
  channel?: { botChannelId: string | null; channels: Array<{ id: string; name: string }> };
  dj?: { djRoleIds: string[]; roles: Array<{ id: string; name: string; color: string | null }> };
  /** categories가 null이면 운영자의 기본 구간(defaultCategories)을 따른다 */
  sponsorblock?: { masterEnabled: boolean; enabled: boolean; categories: string[] | null; defaultCategories: string[] };
  playlistAdd?: { value: number | null; effective: number; min: number; max: number; default: number };
  /** 연령 제한 콘텐츠를 틀 곳. 운영자가 연령 제한 콘텐츠를 꺼 두었으면 카드가 없다 */
  agePlace?: AgePlace;
  /** 서버 언어. value가 null이면 봇 기본 언어(botLanguage)를 따른다. languages는 고를 수 있는 언어. 언어가 하나면 카드가 없다 */
  language?: { value: Language | null; botLanguage: Language; languages: LanguageChoice[] };
};

/**
 * 최근 재생 기록의 한 행(GET .../listening/recent). 시각은 UTC 밀리초, 시간은 밀리초. heardMs: 한 명 이상 듣고 있던 시간, lengthMs: 재생한 음원의 길이(모르면 표시 길이, 그것도 모르면 null),
 * endReason: 끝난 원인(null이면 재생 중이거나 이어 틀 수 있게 열어 둔 재생, unknown은 봇이 꺼져 끝을 모른다), listenersMax: 가장 많았을 때의 듣는 사람 수
 */
type RecentPlayRow = {
  id: string;
  title: string | null;
  uploader: string | null;
  thumbnail: string | null;
  platform: string | null;
  kind: PlayKind;
  startedAt: number;
  playedMs: number;
  heardMs: number;
  lengthMs: number | null;
  endReason: EndKind | "unknown" | null;
  listenersMax: number;
};
/**
 * 최근 재생 기록(GET .../listening/recent?before=&q=&range=). more: 더 앞의 재생이 남았다, next: 더 볼 때 넘길 before,
 * canDelete: 보는 사람이 서버 기록에서 재생을 지울 수 있다(서버 관리자)
 */
type RecentPlays = { plays: RecentPlayRow[]; more: boolean; next: string | null; canDelete: boolean };
/** 청취 기록 찾기 결과 중 지울 수 있는 재생 수(GET .../listening/recent/count?q=&range=, 내 기록은 &guild=도) */
type HistoryCount = { count: number };
/** 청취 기록 지우기(POST .../listening/recent/delete)의 응답. deleted: 지운 재생 수 */
type HistoryDeleted = { deleted: number };

/** 바로 처리하는 요청의 응답(봇 내보내기 등) */
type Saved = { success: true };

/** 서버 설정 저장(PATCH)의 응답. 보낸 키가 저장된 뒤의 값(서버가 필터링한 역할 포함) */
type SettingsSaved = { values: SettingsValues };

/** 서버 설정 저장이 그사이 다른 곳의 변경과 충돌했을 때(settings-changed) 문제 응답에 덧붙는 값. current에는 conflicts의 키만 담는다 */
type SettingsConflict = { conflicts: SettingsKey[]; current: SettingsValues };

/**
 * 서버 통계(GET .../listening/stats?period=). period: 지금에서 거슬러 센 기간(local-clock의 Period, 없으면 최근 4주)이나 리캡과 같은 기간의 키(month:2026-11 등).
 * 시각은 UTC 밀리초, 시간은 밀리초. timeZone: 날짜와 분포를 낸 시간대, from, to: 기간의 [시작, 끝)(전체면 from이 null, 지금까지면 to가 null),
 * recording: 서버 기록이 켜져 있는지, available: 기록이 있는 월, 분기, 연의 키(기간 고르기). 보는 사람이 볼 수 있는 음성 채널의 재생만 집계한다
 */
type GuildStats = { period: string; timeZone: string; from: number | null; to: number | null; recording: boolean; stats: Stats; available: string[] };

/**
 * 서버 리캡(GET .../listening/recap?period=month:2026-10). period가 없으면 가장 최근에 끝난 월(rules/local-clock의 recapKey).
 * from, to: 기간의 [시작, 끝), ongoing: 기간이 아직 끝나지 않았다(지금까지의 리캡), recording: 서버 기록이 켜져 있는지.
 * 보는 사람이 볼 수 있는 음성 채널의 재생만 집계한다.
 * extras: 이야기 화면의 더한 집계(리캡이 열리지 않았으면 null).
 * clips: 곡 줄 키(RecapEntry.key, 더한 집계의 곡 키)마다 소리 구간(RecapClip). 지금 캐시 파일이 있는 곡만 들어간다.
 * arts: 공유 이미지가 CORS로 받지 못하는 그림 주소마다 대신 받는 표(GET /api/me/listening/art/<표>). available: 기록이 있는 기간의 키(월, 분기, 연. 기간 고르기 칸)
 */
type GuildRecap = { period: string; timeZone: string; from: number; to: number; ongoing: boolean; recording: boolean; recap: Recap; extras: RecapExtras | null; clips: Record<string, RecapClip>; arts: Record<string, string>; available: string[] };

/**
 * 리캡 이야기에 까는 소리 구간 하나. token: 표(GET /api/me/listening/clip/<표>).
 * title, artist, thumbnail: 실제로 나오는 곡(가수, 작품 줄이면 서버가 그중에서 고른 곡). 모르면 null
 */
type RecapClip = { token: string; title: string | null; artist: string | null; thumbnail: string | null };

/**
 * 지금 알릴 새 리캡(GET .../listening/recap/announce, 서버 리캡과 내 리캡이 같은 형식). 열린 리캡 중 보는 사람의 알림 주기로 거른 것만 담는다.
 * ready: 새로 열린 리캡의 기간 키(해, 분기, 달 순서. 없으면 빈 배열)
 */
type RecapAnnounceReply = { ready: string[] };

export type { ListState, GuildTrack, GuildRow, GuildList, GuildsUnavailable, GuildEvent, GuildLayoutSaved, GuildLayoutConflict, SettingsCard, StayCard, NormalizeCard, GuildSettings, ListeningCard, Saved, SettingsSaved, SettingsConflict, RecentPlayRow, RecentPlays, HistoryCount, HistoryDeleted, GuildStats, GuildRecap, RecapClip, RecapAnnounceReply, RecapAnnounceBody };
