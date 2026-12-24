// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 대시보드 요청의 모양. 경로가 직접 400을 내는 값만 여기서 본다. 오류 메시지에는 문장 대신 문제 코드(rules/problems)를 적는다.
// 재생 조작의 값(볼륨, 반복 모드, 대기열 위치)은 usecases/controls가, 서버에 그 역할, 채널이 있나처럼 서버를 봐야 아는 것은 경로가 본다.

import { AGE_PLACES } from "../rules/age-place.ts";
import { KNOWN_TAGS } from "../rules/languages.ts";
import { z } from "zod";
import { MAX_COUNT } from "../rules/more-choices.ts";
import { RETENTIONS, isIncognitoMinutes } from "../rules/listening.ts";
import { HISTORY_RANGES } from "../rules/local-clock.ts";
import { RECAP_CADENCES } from "../rules/recap-announce.ts";
import { checkLayout, type GuildLayout } from "../rules/guild-layout.ts";
import { QUEUE_WINDOW_MAX } from "./contract/player.ts";
import { HISTORY_PICK_MAX, HISTORY_QUERY_MAX, SEARCH_MAX_LEN } from "../rules/limits.ts";
import { isCode, type Code } from "../rules/problems.ts";
import { AUDIO_CACHE_PARTS } from "../rules/audio-cache-parts.ts";
import type { FieldProblem } from "./contract/problem.ts";
import { UPLOAD_PURPOSES } from "./contract/uploads.ts";
import { EDITABLE_KINDS } from "./contract/listening-db.ts";
import { LOGIN_BG_BLUR_MAX, LOGIN_BG_COVER_MAX, LOGIN_BG_HISTORY_MAX, LOGIN_BG_ID, SEAM_KINDS, SEAM_SECONDS } from "./contract/login-background.ts";

// 필드의 위치를 JSON Pointer로 적는다(빈 위치는 본문 전체)
const pointerOf = (path: PropertyKey[]) => path.map((key) => `/${String(key).replaceAll("~", "~0").replaceAll("/", "~1")}`).join("");

/** 검사 → { ok: true, value } | { ok: false, code: 첫 문제의 코드, errors: 필드별 문제 }. 코드를 적지 않은 검사에 걸리면 bad-request */
function parse<T extends z.ZodType>(schema: T, input: unknown): { ok: true; value: z.output<T> } | { ok: false; code: Code; errors: FieldProblem[] } {
  const result = schema.safeParse(input);
  if (result.success) return { ok: true, value: result.data };
  const errors = result.error.issues.map((issue): FieldProblem => ({ pointer: pointerOf(issue.path), code: isCode(issue.message) ? issue.message : "bad-request" }));
  return { ok: false, code: errors[0].code, errors };
}

// ── 재생 ──

// 대기열 ID(track-state가 찍는다). 화면은 받은 그대로 돌려보낸다
const BAD_ENTRY = { error: "bad-request" satisfies Code };
const Entry = z.number(BAD_ENTRY).int(BAD_ENTRY).positive(BAD_ENTRY);
// onTrack: 지금 곡이 이 항목일 때만 조작한다(넘기기, 이전, 하이라이트). 없으면 확인하지 않는다
const OnTrackBody = z.object({ onTrack: Entry.optional() }, BAD_ENTRY);

// 구간 이동 { position: 초, onTrack? }. "Infinity"(라이브 duration 0에서 클램프를 뚫는다)와 비숫자 문자열은 거부한다
const BAD_POSITION = { error: "bad-time" satisfies Code };
const SeekBody = z.object({ position: z.coerce.number(BAD_POSITION).min(0, BAD_POSITION), onTrack: Entry.optional() }, BAD_POSITION);

// 대기열 ID로 옮기기 { entry, before }. before 곡 앞으로 옮기고, null이면 맨 끝으로 옮긴다
const MoveEntryBody = z.object({ entry: Entry, before: Entry.nullable() }, BAD_ENTRY);

// 대기열 ID로 여러 곡 빼기 { entries }
const RemoveEntriesBody = z.object({ entries: z.array(Entry, BAD_ENTRY).min(1, BAD_ENTRY).max(QUEUE_WINDOW_MAX, BAD_ENTRY) }, BAD_ENTRY);

// 자동재생 { genre }. 장르 이름이면 켜고(바꾸고) null이면 끈다. 모르는 장르는 코어가 거절한다(unknown-genre)
const BAD_GENRE = { error: "bad-request" satisfies Code };
const AutoplayBody = z.object({ genre: z.string(BAD_GENRE).trim().min(1, BAD_GENRE).max(100, BAD_GENRE).nullable() }, BAD_GENRE);

// 대기열 구간 ?offset=&limit=
const BAD_OFFSET = { error: "bad-queue-range" satisfies Code };
const BAD_LIMIT = BAD_OFFSET;
const QueueWindowQuery = z.object({
  offset: z.coerce.number(BAD_OFFSET).int(BAD_OFFSET).min(0, BAD_OFFSET),
  limit: z.coerce.number(BAD_LIMIT).int(BAD_LIMIT).positive(BAD_LIMIT).max(QUEUE_WINDOW_MAX, BAD_LIMIT),
});

// 곡 추가 { query, single }. 제어 문자(CR/LF/NUL 등)는 공백으로 바꿔 로그 위조, 외부 도구 인자 오염을 막는다
const QUERY_MAX_LEN = 500;
const BAD_QUERY = { error: "bad-query" satisfies Code };
const AddBody = z.object(
  {
    query: z
      .string(BAD_QUERY)
      .max(QUERY_MAX_LEN, BAD_QUERY)
      .transform((raw) => raw.replace(/[\x00-\x1f\x7f]/g, " ").trim())
      .pipe(z.string().min(1, BAD_QUERY)),
    single: z
      .unknown()
      .optional()
      .transform((v) => v === true),
    // 대기열 맨 앞에 넣는다(/playfirst)
    first: z
      .unknown()
      .optional()
      .transform((v) => v === true),
  },
  BAD_QUERY,
);

// 곡 추가 입력란의 검색 ?q=. 곡 추가와 같이 다듬고, 길이 상한은 /search와 같다
const SearchQuery = z.object(
  {
    q: z
      .string(BAD_QUERY)
      .max(SEARCH_MAX_LEN, BAD_QUERY)
      .transform((raw) => raw.replace(/[\x00-\x1f\x7f]/g, " ").trim())
      .pipe(z.string().min(1, BAD_QUERY)),
  },
  BAD_QUERY,
);

// 재생목록 더 넣기의 곡 수(목록 상태는 usecases/playlist-more가 본다)
const MoreCount = z.number().int().min(1).max(MAX_COUNT);

// ── 서버 설정 ──

/**
 * 서버 설정 저장(PATCH)의 본문. 바꾸는 필드만 담고, 필드마다 화면이 읽은 값(from)과 바꿀 값(to)을 넣는다.
 * from은 타입만 본다(범위 밖이 된 저장값도 받는다. 값은 경로가 현재 값과 비교한다). 순서는 문제를 알리는 순서다.
 * 전용 채널, 재생목록 곡 수, 서버 언어의 to가 null이면 기본값으로 되돌린다. SponsorBlock 구간의 from이 null이면 운영자의 기본 구간을 따르던 것이다
 */
function settingsPatch({ min, max }: { min: number; max: number }) {
  const BAD_PLAYLIST_ADD = { error: "playlist-limit-out-of-range" satisfies Code };
  const BAD_CATEGORIES = { error: "bad-sponsor-categories" satisfies Code };
  const BAD_SPONSORBLOCK = { error: "bad-sponsorblock" satisfies Code };
  const BAD_ROLES = { error: "bad-dj-roles" satisfies Code };
  const BAD_CHANNEL = { error: "bad-bot-channel" satisfies Code };
  const BAD_AGE = { error: "bad-request" satisfies Code };
  const BAD_LANGUAGE = { error: "bad-request" satisfies Code };
  const change = <F extends z.ZodType, T extends z.ZodType>(from: F, to: T, error: { error: string }) => z.object({ from, to }, error);
  const categories = z.array(z.string(BAD_CATEGORIES), BAD_CATEGORIES);
  return z.object(
    {
      playlistAddMax: change(z.union([z.null(), z.number().int()], BAD_PLAYLIST_ADD), z.union([z.null(), z.number(BAD_PLAYLIST_ADD).int(BAD_PLAYLIST_ADD).min(min, BAD_PLAYLIST_ADD).max(max, BAD_PLAYLIST_ADD)], BAD_PLAYLIST_ADD), BAD_PLAYLIST_ADD).optional(),
      sponsorblock: z
        .object(
          {
            enabled: change(z.boolean(BAD_SPONSORBLOCK), z.boolean(BAD_SPONSORBLOCK), BAD_SPONSORBLOCK).optional(),
            categories: change(z.union([z.null(), categories], BAD_CATEGORIES), categories, BAD_CATEGORIES).optional(),
          },
          BAD_SPONSORBLOCK,
        )
        .optional(),
      djRoleIds: change(z.array(z.string(BAD_ROLES), BAD_ROLES), z.array(z.string(BAD_ROLES), BAD_ROLES), BAD_ROLES).optional(),
      botChannelId: change(z.union([z.null(), z.string()], BAD_CHANNEL), z.union([z.null(), z.string()], BAD_CHANNEL), BAD_CHANNEL).optional(),
      // 연령 제한 콘텐츠를 재생할 곳(store/guild-settings의 agePlace)
      agePlace: change(z.string(BAD_AGE), z.enum(AGE_PLACES, BAD_AGE), BAD_AGE).optional(),
      // 서버 언어(store/guild-settings의 language). null은 봇 기본 언어를 따른다. 지금 쓸 수 있는 언어인지는 라우트에서 검사한다
      language: change(z.union([z.null(), z.string()], BAD_LANGUAGE), z.union([z.null(), z.enum(KNOWN_TAGS)], BAD_LANGUAGE), BAD_LANGUAGE).optional(),
    },
    { error: "bad-settings" satisfies Code },
  );
}

/** 바로 켜고 끄는 카드(상주 모드, 볼륨 정규화)의 본문 { on }. 참, 거짓이 아니면 거절한다(끄기로 읽지 않는다) */
const ToggleBody = z.object({ on: z.boolean({ error: "bad-request" satisfies Code }) }, { error: "bad-request" satisfies Code });

/** 개인 언어 저장(PUT /api/me/language)의 본문 { language }. 언어 태그이거나 "auto". 쓸 수 있는 언어인지는 라우트에서 검사한다 */
// 서버 배치 저장(PUT /api/me/guild-layout). rev: 화면이 마지막으로 받은 배치의 rev. 모양과 상한은 규칙의 checkLayout
const GuildLayoutBody = z.custom<GuildLayout>((value) => checkLayout(value) !== null, { error: "bad-request" satisfies Code }).transform((value) => checkLayout(value)!);
const MyLanguageBody = z.object({ language: z.union([z.literal("auto"), z.enum(KNOWN_TAGS)], { error: "bad-request" satisfies Code }) }, { error: "bad-request" satisfies Code });
/** 운영자의 대행 삭제(POST /api/admin/users/lookup, /erase) { userId }. 디스코드 사용자 id(17 ~ 20자리 숫자 글자) */
const UserEraseBody = z.object({ userId: z.string({ error: "user-id-invalid" satisfies Code }).regex(/^\d{17,20}$/, { error: "user-id-invalid" satisfies Code }) }, { error: "bad-request" satisfies Code });
/** 내 청취 기록 바꾸기(PUT /api/me/listening) { action, agreed? }. agreed: 켤 때 만 14세 이상을 확인했다 */
const MyListeningBody = z.object({ action: z.enum(["on", "pause", "delete"], { error: "bad-request" satisfies Code }), agreed: z.boolean().optional() }, { error: "bad-request" satisfies Code });
/** 비공개 세션(PUT /api/me/listening/incognito) { minutes }. 고를 수 있는 길이(분)이거나 null(끄기) */
const IncognitoBody = z.object({ minutes: z.union([z.number().refine(isIncognitoMinutes), z.null()], { error: "bad-request" satisfies Code }) }, { error: "bad-request" satisfies Code });
/** 청취 기록을 켜라는 안내 닫기(PUT /api/me/listening/offer) { declined } */
const OfferCloseBody = z.object({ declined: z.boolean({ error: "bad-request" satisfies Code }) }, { error: "bad-request" satisfies Code });
/** 청취 기록 찾기 요청. q: 찾을 글(없으면 null), range: 기간(없으면 전체) */
const HistoryQuerySchema = z.object({ q: z.string().max(HISTORY_QUERY_MAX).nullable(), range: z.enum(HISTORY_RANGES).nullable() }, { error: "bad-request" satisfies Code });
/** 청취 기록 지우기(POST .../listening/recent/delete). ids: 고른 재생, 아니면 query에 맞는 것 모두(guild: 내 기록을 그 서버의 것만) */
const HistoryDeleteBody = z.union(
  [
    z.object({ ids: z.array(z.string().min(1).max(64)).min(1).max(HISTORY_PICK_MAX) }),
    z.object({
      query: HistoryQuerySchema,
      guild: z
        .string()
        .regex(/^\d{1,20}$/)
        .optional(),
    }),
  ],
  { error: "bad-request" satisfies Code },
);
/** 기록 보관 기간 저장(내 기록, 서버 기록) { months }. 13, 25개월이나 null(무기한) */
/** 리캡 알림 주기 저장(서버의 공지 주기, 내 대시보드 알림 주기)의 요청 본문 */
const RecapAnnounceBody = z.object({ cadence: z.enum(RECAP_CADENCES, { error: "bad-request" satisfies Code }) }, { error: "bad-request" satisfies Code });
const RetentionBody = z.object({ months: z.union([z.literal(RETENTIONS[0]), z.literal(RETENTIONS[1]), z.null()], { error: "bad-request" satisfies Code }) }, { error: "bad-request" satisfies Code });
/** 통계의 시간대 저장(내 통계, 서버 통계)의 본문 { timeZone }. IANA 이름이거나 null(봇 시스템의 시간대). 모양만 본다 */
const TimeZoneBody = z.object(
  {
    timeZone: z
      .string({ error: "bad-request" satisfies Code })
      .max(64, { error: "bad-request" satisfies Code })
      .nullable(),
  },
  { error: "bad-request" satisfies Code },
);

/** 서버 설정 저장(PATCH)의 본문(화면이 보내는 모양) */
type SettingsPatch = z.input<ReturnType<typeof settingsPatch>>;

// ── 파비콘 ──

const BAD_FAVICON = { error: "bad-request" satisfies Code };
// 기록의 이미지로 교체 { id }
const FaviconUseBody = z.object({ id: z.string(BAD_FAVICON).min(1, BAD_FAVICON).max(64, BAD_FAVICON) }, BAD_FAVICON);
// 링크로 추가 { url }. http, https인지, 내부 주소인지는 infra/safe-url이 본다
const FaviconLinkBody = z.object({ url: z.string(BAD_FAVICON).trim().min(1, BAD_FAVICON).max(2048, BAD_FAVICON) }, BAD_FAVICON);

// ── 로그인 배경 ──

const BAD_BACKGROUND = { error: "bad-request" satisfies Code };
const bgNumber = (min: number, max: number) => z.number(BAD_BACKGROUND).min(min, BAD_BACKGROUND).max(max, BAD_BACKGROUND);
// 원본에서 쓸 사각형(0 ~ 1). 넓이가 있고 원본 밖으로 나가지 않는다(소수 오차는 봐준다)
const BackgroundCrop = z.object({ x: bgNumber(0, 1), y: bgNumber(0, 1), w: bgNumber(0, 1).positive(BAD_BACKGROUND), h: bgNumber(0, 1).positive(BAD_BACKGROUND) }, BAD_BACKGROUND).refine((crop) => crop.x + crop.w <= 1 + 1e-6 && crop.y + crop.h <= 1 + 1e-6, BAD_BACKGROUND);
// 쓸 구간(초). 1초 이상(영상 길이 안인지는 경로가 본다)
const BackgroundRange = z.tuple([bgNumber(0, Number.MAX_SAFE_INTEGER), bgNumber(0, Number.MAX_SAFE_INTEGER)], BAD_BACKGROUND).refine(([from, to]) => to - from >= 1, BAD_BACKGROUND);
// 편집 적용 { crop, range, thumbAt, rotate, flip }. 썸네일 장면은 구간 안이어야 한다. rotate, flip이 없는 편집(백업)은 회전, 반전 없음으로 읽는다
const BackgroundEditBody = z.object({ crop: BackgroundCrop, range: BackgroundRange.nullable(), thumbAt: bgNumber(0, Number.MAX_SAFE_INTEGER).nullable(), rotate: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)], BAD_BACKGROUND).default(0), flip: z.boolean(BAD_BACKGROUND).default(false) }, BAD_BACKGROUND).refine((edit) => edit.thumbAt === null || edit.range === null || (edit.thumbAt >= edit.range[0] && edit.thumbAt <= edit.range[1]), BAD_BACKGROUND);
// 크기 추산 다시 세기 { crop, range }
const BackgroundEstimateBody = z.object({ crop: BackgroundCrop, range: BackgroundRange.nullable() }, BAD_BACKGROUND);
// 보일 위치 { x, y }(%)
const BackgroundPositionBody = z.object({ x: bgNumber(0, 100), y: bgNumber(0, 100) }, BAD_BACKGROUND);
// 화면에서 거는 값
const BackgroundOptionsBody = z.object(
  {
    blur: bgNumber(0, LOGIN_BG_BLUR_MAX),
    cover: bgNumber(0, LOGIN_BG_COVER_MAX),
    follow: z.boolean(BAD_BACKGROUND),
    seam: z.object({ kind: z.enum(SEAM_KINDS, BAD_BACKGROUND), seconds: z.literal(SEAM_SECONDS, BAD_BACKGROUND) }, BAD_BACKGROUND),
  },
  BAD_BACKGROUND,
);
// 기록, 저장 한도 { history, maxBytes }
const BackgroundLimitsBody = z.object({ history: bgNumber(0, LOGIN_BG_HISTORY_MAX).int(BAD_BACKGROUND), maxBytes: bgNumber(0, Number.MAX_SAFE_INTEGER).int(BAD_BACKGROUND) }, BAD_BACKGROUND);
// 기록의 배경으로 교체 { id }
const BackgroundUseBody = z.object({ id: z.string(BAD_BACKGROUND).regex(LOGIN_BG_ID, BAD_BACKGROUND) }, BAD_BACKGROUND);
// 링크로 추가 { url }. 다운로드하는 쪽(safe-url, yt-dlp)이 주소를 본다
const BackgroundLinkBody = z.object({ url: z.string(BAD_BACKGROUND).trim().min(1, BAD_BACKGROUND).max(2048, BAD_BACKGROUND) }, BAD_BACKGROUND);

// ── 큰 파일 업로드(dashboard/uploads) ──

// 업로드 id(32자 16진수). 모르는 id는 uploads가 upload-gone으로 응답한다
const UploadId = z.string().regex(/^[0-9a-f]{32}$/);
// 시작 { purpose, size }
const UploadStartBody = z.object({ purpose: z.enum(UPLOAD_PURPOSES), size: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER) });
// 백업 미리 보기 { upload }
const ArchivePreviewBody = z.object({ upload: UploadId });
// 로그인 배경 올리기 { upload, name: 보일 이름, type: 브라우저가 알린 종류(짐작만 한다) }
const BackgroundUploadBody = z.object({ upload: UploadId, name: z.string().max(1024), type: z.string().max(255) });

// ── 캐시 DB ──

// 조작의 모양만 본다. 주소가 쓸 수 있는지, 개수 상한, 지울 것이 있는지는 dashboard/track-cache가 조작 번호와 함께 본다
const BAD_TRACK_CACHE = { error: "bad-request" satisfies Code };
const tcText = (max: number) => z.string(BAD_TRACK_CACHE).min(1, BAD_TRACK_CACHE).max(max, BAD_TRACK_CACHE);
const tcUrl = tcText(2048);
const tcTime = z.number(BAD_TRACK_CACHE).int(BAD_TRACK_CACHE).min(0, BAD_TRACK_CACHE);
const tcOp = <O extends string, T extends z.ZodRawShape>(op: O, shape: T) => z.object({ op: z.literal(op, BAD_TRACK_CACHE), ...shape }, BAD_TRACK_CACHE);
const TrackCacheOpBody = z.discriminatedUnion(
  "op",
  [tcOp("pin", { requestKey: tcUrl, audioUrl: tcUrl, expect: tcUrl.nullable() }), tcOp("unpin", { requestKey: tcUrl, expect: tcUrl }), tcOp("clearResult", { requestKey: tcUrl, expect: tcUrl }), tcOp("deleteRequest", { requestKey: tcUrl, expect: z.object({ ledgerAudioUrl: tcUrl.nullable(), pinned: tcUrl.nullable() }, BAD_TRACK_CACHE) }), tcOp("deleteFile", { audioKey: tcText(2048), expect: tcTime.nullable() }), tcOp("clearAge", { videoId: tcText(64), expect: tcTime })],
  BAD_TRACK_CACHE,
);
const TrackCacheWriteBody = z.object({ ops: z.array(TrackCacheOpBody, BAD_TRACK_CACHE) }, BAD_TRACK_CACHE);
const TrackCacheInspectBody = z.object({ requestKey: tcUrl.optional(), audioUrl: tcUrl.optional() }, BAD_TRACK_CACHE);
const TrackCacheProbeBody = z.object({ audioUrls: z.array(tcUrl, BAD_TRACK_CACHE) }, BAD_TRACK_CACHE);

// ── 청취 기록 표 ──

// 조작의 모양만 본다. 값 검사는 dashboard/listening-db가 조작 번호와 함께 본다
const BAD_LISTENING = { error: "bad-request" satisfies Code };
const lsText = z.string(BAD_LISTENING).min(1, BAD_LISTENING).max(2048, BAD_LISTENING);
const lsNames = z.array(lsText, BAD_LISTENING).max(100, BAD_LISTENING);
const lsExpect = z.number(BAD_LISTENING).int(BAD_LISTENING).min(1, BAD_LISTENING).nullable();
const lsKind = z.enum(["artist", "song"], BAD_LISTENING);
const lsOp = <O extends string, T extends z.ZodRawShape>(op: O, shape: T) => z.object({ op: z.literal(op, BAD_LISTENING), ...shape }, BAD_LISTENING);
const ListeningFieldsBody = z.object({ kind: z.enum(EDITABLE_KINDS, BAD_LISTENING).optional(), artists: lsNames.optional(), title: lsText.nullable().optional(), work: lsText.nullable().optional() }, BAD_LISTENING);
const ListeningOpBody = z.union(
  [lsOp("set", { target: lsText, fields: ListeningFieldsBody, expect: lsExpect }), lsOp("confirm", { target: lsText, artists: lsNames, title: lsText, expect: lsExpect }), lsOp("link", { kind: z.literal("artist", BAD_LISTENING), a: lsText, b: lsText }), lsOp("link", { kind: z.literal("song", BAD_LISTENING), artists: lsNames, a: lsText, b: lsText }), lsOp("cut", { kind: lsKind, aKey: lsText, bKey: lsText }), lsOp("undo", { id: z.number(BAD_LISTENING).int(BAD_LISTENING).min(1, BAD_LISTENING) })],
  BAD_LISTENING,
);
const ListeningWriteBody = z.object({ ops: z.array(ListeningOpBody, BAD_LISTENING) }, BAD_LISTENING);

// ── 초기화 ──

const BAD_RESET = { error: "bad-request" satisfies Code };
const ResetBody = z.discriminatedUnion(
  "kind",
  [
    z.object({ kind: z.literal("audio-cache", BAD_RESET), parts: z.array(z.enum(AUDIO_CACHE_PARTS, BAD_RESET), BAD_RESET).min(1, { error: "nothing-to-save" satisfies Code }) }, BAD_RESET),
    z.object({ kind: z.literal("bot-settings", BAD_RESET) }, BAD_RESET),
    z.object({ kind: z.literal("guild-settings", BAD_RESET) }, BAD_RESET),
    z.object({ kind: z.literal("user-data", BAD_RESET) }, BAD_RESET),
    z.object({ kind: z.literal("listening", BAD_RESET) }, BAD_RESET),
    z.object({ kind: z.literal("display", BAD_RESET) }, BAD_RESET),
    z.object({ kind: z.literal("all", BAD_RESET), confirmName: z.string(BAD_RESET).max(200, BAD_RESET) }, BAD_RESET),
  ],
  BAD_RESET,
);

export {
  parse,
  RecapAnnounceBody,
  RetentionBody,
  IncognitoBody,
  OfferCloseBody,
  HistoryDeleteBody,
  OnTrackBody,
  SeekBody,
  MoveEntryBody,
  RemoveEntriesBody,
  AutoplayBody,
  QueueWindowQuery,
  AddBody,
  MoreCount,
  settingsPatch,
  ToggleBody,
  FaviconUseBody,
  FaviconLinkBody,
  BackgroundEditBody,
  BackgroundEstimateBody,
  BackgroundPositionBody,
  BackgroundOptionsBody,
  BackgroundLimitsBody,
  BackgroundUseBody,
  BackgroundLinkBody,
  UploadStartBody,
  ArchivePreviewBody,
  BackgroundUploadBody,
  TrackCacheWriteBody,
  TrackCacheInspectBody,
  TrackCacheProbeBody,
  ListeningWriteBody,
  ResetBody,
  UserEraseBody,
  MyLanguageBody,
  GuildLayoutBody,
  MyListeningBody,
  TimeZoneBody,
  QUERY_MAX_LEN,
  SearchQuery,
};
export type { SettingsPatch };
