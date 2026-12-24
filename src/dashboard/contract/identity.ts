// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 서버와 화면이 주고받는 모양: 누구인가(/api/me, /api/bot)와 권한 수준 오버라이드.
// 브라우저도 읽으므로 Node를 import하지 않는다

import type { GuildRecap, GuildStats } from "./guilds.ts";
import type { Language } from "../../rules/languages.ts";
import type { EndKind, PersonalState, PlayKind } from "../../rules/listening.ts";

/** 권한 수준 오버라이드의 계층. 높은 쪽부터(화면이 이 순서로 그린다) */
const TIERS = ["server-manager", "dj", "user"] as const;
type Tier = (typeof TIERS)[number];
const isTier = (v: unknown): v is Tier => TIERS.some((t) => t === v);
/** 계층의 높이(높을수록 큰 수) */
const TIER_RANK: Record<Tier, number> = { "server-manager": 2, dj: 1, user: 0 };

/**
 * /api/me. avatarUrl은 프로필 이미지(없으면 null), isOwner는 오버라이드가 반영된 값, isRealOwner는 해제 수단을 계속 보이려는 원래 값,
 * canInvite는 대시보드에서 봇을 초대할 수 있는가(공개 봇이거나 앱 소유자, 팀원이고, code grant를 요구하지 않는다),
 * intents는 봇이 로그인한 특권 인텐트(guildMembers가 꺼지면 서버 화면을, messageContent가 꺼지면 전용 채널에 채팅으로 곡 넣기를 쓸 수 없다),
 * language는 개인 언어(디스코드의 본인 응답과 같은 값)
 */
type Me = { id: string; username: string; globalName: string; avatar: string | null; avatarUrl: string | null; isOwner: boolean; isRealOwner: boolean; viewAs: Tier | null; canInvite: boolean; intents: { messageContent: boolean; guildMembers: boolean }; language: MyLanguage };

/** 개인 언어: 언어, 직접 고른 자동("auto"), 정한 적 없음(null, 자동으로 동작한다). 저장한 언어가 지금 쓸 수 없는 언어면 화면은 자동으로 처리한다 */
type MyLanguage = Language | "auto" | null;
/** 고를 수 있는 언어. name은 그 언어로 쓴 이름 */
type LanguageChoice = { tag: Language; name: string };
/** PUT /api/me/language의 본문. 응답은 저장한 값({ language }) */
type MyLanguageBody = { language: Language | "auto" };

/** /api/bot. 로그인 전 화면이 쓰는 봇의 공개 정보. 이름, 프로필 이미지는 봇이 준비되기 전이면 null.
 *  brandColor는 운영자가 정한 임베드 색(EMBED_COLOR, #RRGGBB). 앨범 아트가 없을 때 화면 색 체계의 바탕색이다.
 *  faviconVersion은 파비콘의 버전(올리거나 지울 때마다 오른다), languages는 지금 쓸 수 있는 언어, botLanguage는 봇 기본 언어 */
type BotInfo = { name: string | null; avatarUrl: string | null; sourceRepo: string; projectRepo: string; brandColor: string; faviconVersion: number; languages: LanguageChoice[]; botLanguage: Language };

/**
 * 로그인 화면으로 돌려보낼 때 담는 원인 코드(?error=). 로그인 콜백: 승인 화면에서 취소(denied), 인증 코드 없음(no_code), 디스코드가 봇의 앱 자격(시크릿)을 거절(bad_client), 그 밖의 실패(auth_failed).
 * 화면의 로그아웃: 로그아웃은 됐지만 세션 저장소에 반영하지 못했다(sign-out-unsaved)
 */
type LoginError = "denied" | "no_code" | "bad_client" | "auth_failed" | "sign_out_unsaved";
/**
 * 로그인 콜백이 실패한 단계(?reason=). 고정 어휘만 담는다(토큰, state, 디스코드의 응답 본문은 담지 않는다).
 * no_cookie: 로그인 쿠키가 없거나 둘 이상, bad_cookie: 쿠키를 풀지 못함, state_mismatch: state가 다름, state_expired: 쿠키 수명이 지남, state_reused: 이미 쓴 state,
 * discord_<RFC 6749 4.1.2.1의 오류>: 디스코드가 승인 화면에서 낸 오류, discord_http_<상태>: 디스코드 API의 거절, discord_timeout, discord_unreachable: 디스코드가 응답하지 않음, session: 세션을 저장하지 못함
 */
type LoginReason = "no_cookie" | "bad_cookie" | "state_mismatch" | "state_expired" | "state_reused" | "discord_timeout" | "discord_unreachable" | "session" | `discord_${string}`;
/** 로그인 실패로 돌려보낼 주소 */
const loginFailed = (why: LoginError, reason?: LoginReason) => `/?error=${why}${reason ? `&reason=${reason}` : ""}`;

/** /api/admin/view-as의 응답 */
type ViewAsReply = { viewAs: Tier | null };

/** 위험한 조작(비밀값 바꾸기 등)을 받는 로그인 뒤의 시간. 지나면 reauth-required(middleware/recent-login) */
const RECENT_LOGIN_MS = 10 * 60_000;
/**
 * 다른 기기 로그아웃을 재인증 없이 허용하는 로그인 후 유효 시간. 거의 언제나 재로그인을 거치게 해 현재 기기의 세션 ID도 바꾼다(세션 고정 방어용 새 ID 발급).
 * 그래서 이 기기의 쿠키를 복제한 쪽도 끊긴다
 */
const SIGN_OUT_LOGIN_MS = 2 * 60_000;

export { TIERS, isTier, TIER_RANK, loginFailed, RECENT_LOGIN_MS, SIGN_OUT_LOGIN_MS };
/** 로그인한 기기가 있는 곳. private: 내부망(집, 같은 망), geo: IP 위치(모르는 필드는 null), null: 모름(위치 DB를 껐거나 없다) */
type DevicePlace = { kind: "private" } | { kind: "geo"; city: string | null; region: string | null; country: string | null } | null;
/**
 * 설정 페이지의 로그인한 기기 하나. id는 세션을 가리키는 핸들(세션 id가 아니다). current: 지금 이 기기.
 * known: 기기 기록이 있다(없으면 이 기능 전에 로그인하고 그 뒤로 쓰지 않은 세션). kind: desktop, mobile, tablet, 모르면 null
 */
type LoginDevice = { id: string; current: boolean; known: boolean; browser: string | null; os: string | null; kind: "desktop" | "mobile" | "tablet" | null; signedInAt: number | null; seenAt: number | null; place: DevicePlace };
/** geoip: 위치를 IP 위치 DB로 표시했다(출처 링크를 단다) */
type LoginDevices = { devices: LoginDevice[]; geoip: boolean };
/** 로그아웃시킨 세션 수 */
type SignedOut = { count: number };
/** POST /api/me/account/export의 응답: 한 번 쓰는 다운로드 주소(1분 안에, 이 세션에서만) */
type AccountExport = { url: string };
/** POST /api/me/account/erase의 응답. at: 삭제 시각, counts: 지운 개수(개인 청취 기록, 넣은 사람 칸을 비운 대기열 곡, 끝낸 로그인 세션) */
type AccountErased = { at: number; counts: { personalPlays: number; queueRows: number; sessions: number } };

/**
 * GET, PUT /api/me/listening의 응답: 내 청취 기록(개인 기록)의 지금 상태와 내 통계의 시간대.
 * timeZone: 정한 시간대(정하지 않았으면 null), defaultTimeZone: 정하지 않았을 때 쓰는 봇 시스템의 시간대, ageConfirmed: 켜기 전 만 14세 이상 확인을 거친 적이 있다,
 * offer: 켜라는 안내를 띄운다
 */
type MyListening = { state: PersonalState; timeZone: string | null; defaultTimeZone: string; retention: number | null; ageConfirmed: boolean; offer: boolean };
/** PUT /api/me/listening/retention, POST .../settings/listening/retention의 본문. months: 보관 기간(13, 25개월, null이면 무기한) */
type RetentionBody = { months: number | null };
/** PUT /api/me/listening/time-zone의 본문. timeZone: IANA 이름, null이면 봇 시스템의 시간대를 쓴다. 응답은 MyListening */
type TimeZoneBody = { timeZone: string | null };
/** PUT /api/me/listening의 본문. on: 켜기(비공개 세션도 끝낸다), pause: 사용 중지(지난 기록은 둔다), delete: 사용 중지하고 지금까지의 기록을 모두 삭제. agreed: 켜기 전 만 14세 이상 확인을 거쳤다(확인한 적이 없으면 이 값 없이는 켜지 않는다) */
type MyListeningBody = { action: "on" | "pause" | "delete"; agreed?: boolean };
/** PUT /api/me/listening/incognito의 본문. minutes: 비공개 세션의 길이(분, rules/listening의 INCOGNITO_MINUTES), null이면 끈다. 응답은 MyListening */
type IncognitoBody = { minutes: number | null };
/** PUT /api/me/listening/offer의 본문. 켜라는 안내를 닫는다. declined: 다시 안내하지 않는다(false면 한동안만). 응답은 MyListening */
type OfferCloseBody = { declined: boolean };
/**
 * 내 최근 들은 기록의 한 행(GET /api/me/listening/recent). 시각은 UTC 밀리초, 시간은 밀리초. guildName: 그 서버의 이름(봇이 없는 서버면 null),
 * heardMs: 내 청취 시간, togetherMs: 그중 다른 사람과 함께 들은 시간, lengthMs: 재생한 음원의 길이(모르면 표시 길이, 그것도 모르면 null),
 * endReason: 끝난 원인(null이면 재생 중, paused는 재생 도중에 기록을 사용 중지했다, unknown은 봇이 꺼져 끝을 모른다), mine: 내가 넣은 곡
 */
type MyPlayRow = {
  playId: string;
  guildName: string | null;
  title: string | null;
  uploader: string | null;
  thumbnail: string | null;
  platform: string | null;
  kind: PlayKind;
  startedAt: number;
  heardMs: number;
  togetherMs: number;
  lengthMs: number | null;
  endReason: EndKind | "paused" | "unknown" | null;
  mine: boolean;
};
/**
 * 내 최근 들은 기록(GET /api/me/listening/recent?before=&q=&range=&guild=). more: 이전 기록이 더 있다, next: 더 볼 때 넘길 before,
 * guilds: 내 기록이 있는 서버(서버 거르기, 봇이 없는 서버면 name이 null). 지우기는 서버 기록과 같은 경로(/api/me/listening/recent/count, /delete)
 */
type MyPlays = { plays: MyPlayRow[]; more: boolean; next: string | null; guilds: Array<{ id: string; name: string | null }> };

/**
 * 내 통계(GET /api/me/listening/stats?period=&guild=). guild가 있으면 그 서버에서 들은 것만. 형식은 서버 통계와 같고, recording은 청취 기록 설정이 있는지(켜짐이나 사용 중지).
 * guilds: 들은 기록이 있는 서버(봇이 없는 서버면 name이 null)
 */
type MyStats = GuildStats & { guilds: Array<{ id: string; name: string | null }> };

/** 내 리캡(GET /api/me/listening/recap?period=, 모든 서버). 형식은 서버 리캡과 같다 */
type MyRecap = GuildRecap;

/**
 * 서버 목록 위 새 리캡 배너(GET /api/me/listening/recap/banner). 내 알림 주기로 거른다.
 * periods: 열린 리캡이 있는 기간 키(해, 분기, 달 순서, 알릴 것이 없으면 빈 배열), me: 내 리캡이 열린 가장 긴 기간(없으면 null),
 * guilds: 그 기간들의 서버 리캡이 열렸고 내가 들었고 지금 멤버인 서버와 그 서버에서 열린 가장 긴 기간(내가 들은 시간이 긴 순서)
 */
type RecapBannerReply = { periods: string[]; me: string | null; guilds: Array<{ id: string; period: string }> };

export type { Tier, Me, MyLanguage, LanguageChoice, MyLanguageBody, BotInfo, LoginError, LoginReason, ViewAsReply, DevicePlace, LoginDevice, LoginDevices, SignedOut, AccountExport, AccountErased, MyListening, TimeZoneBody, RetentionBody, MyListeningBody, IncognitoBody, OfferCloseBody, MyPlayRow, MyPlays, MyStats, MyRecap, RecapBannerReply };
