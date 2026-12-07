// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 서버와 화면이 주고받는 모양: 로그인 배경. 운영자가 디스플레이 탭에서 이미지, 영상을 올려 다듬고, 봇이 단계(폭별 이미지, 코덱별 HLS)를 인코딩해 로그인 화면이 받는다
// 브라우저도 읽으므로 Node를 import하지 않는다
// 파일은 봇이 사람이 건드리지 않는 저장 위치(database/dashboard/login-background)에 배경마다 따로 둔다. 원본은 단계를 다 인코딩하면 삭제한다

import type { Code } from "../../rules/problems.ts";
import type { RuleProblem } from "../../rules/rule-problem.ts";

/** 정지 이미지(이미지 배경, 영상의 썸네일)를 내는 폭(WebP). 원본(크롭)보다 큰 폭은 만들지 않고, 원본이 가장 작은 폭보다 작으면 원본 폭 하나 */
const LOGIN_BG_WIDTHS = [1280, 1920, 2560, 3840] as const;
/** 영상 코덱. 기기는 이 순서로 하나를 선택하고 재생 중에는 바꾸지 않는다(재생이 실패하면 다음 코덱, 다 실패하면 정지 이미지) */
const LOGIN_BG_CODECS = ["av1", "vp9", "h264"] as const;
type LoginBackgroundCodec = (typeof LOGIN_BG_CODECS)[number];

/** 반복 이음매를 넘기는 효과(재생에서 건다): 없음, 마지막 프레임 겹치기, 페이드(테마 색), 페이드(검정), 블러 전환 */
const SEAM_KINDS = ["cut", "freeze", "cover", "black", "blur"] as const;
type SeamKind = (typeof SEAM_KINDS)[number];
/** 넘기는 효과의 길이(초) */
const SEAM_SECONDS = [0.5, 1, 2] as const;
type SeamSeconds = (typeof SEAM_SECONDS)[number];

/** 블러 상한(화면 폭의 %). 앨범 아트 배경 정도 */
const LOGIN_BG_BLUR_MAX = 1.6;
/** 오버레이 진하기 상한(%). 배경 불투명도 20%까지 */
const LOGIN_BG_COVER_MAX = 80;
/**
 * 화면에서 거는 값의 처음 값. 블러는 지금 로그인 화면(봇 프로필 이미지 배경)과 같다.
 * 오버레이 35%는 지금 로그인 화면이 봇 프로필 이미지의 밝기를 띠 안으로 모으는 정도와 가깝다
 */
const LOGIN_BG_OPTIONS_DEFAULT: LoginBackgroundOptions = { blur: 0.5, cover: 35, follow: true, seam: { kind: "cut", seconds: 1 } };
/** 기록, 저장 한도의 처음 값. maxBytes 0이면 무제한 */
const LOGIN_BG_LIMITS_DEFAULT: LoginBackgroundLimits = { history: 5, maxBytes: 10 * 1024 ** 3 };
/** 기록 보관 개수의 상한 */
const LOGIN_BG_HISTORY_MAX = 50;
/** 인코딩 전 추산을 넉넉히 잡는 배율(넘을 것 같으면 알리기만, 인코딩한 뒤 실제 크기로 지킨다) */
const LOGIN_BG_ESTIMATE_MARGIN = 1.3;

/**
 * 만드는 단계. 앞의 셋은 편집 전, 나머지는 편집을 적용한 뒤다. 배경마다 해당하는 것만 한다.
 * receive 다운로드와 검사(형식, 해상도, 길이, fps, 종류도 여기서 정한다, 유튜브는 480p), preview 편집 창의 미리보기와 크기 추산, strip 시간 막대 장면 띠(영상만),
 * highRes 고해상도 다운로드(유튜브만, 영상 전체), thumb 썸네일(가장 작은 폭)과 대표색, stills 나머지 폭, tones 장면 바뀜과 장면 색(영상만),
 * h264 H.264 720p(영상만), encode AV1, VP9 단계 전부(영상만), drop 원본 삭제와 한도 지키기.
 * 인코딩(h264, encode)은 봇 전체에서 한 번에 하나라 다른 배경을 인코딩하는 동안 그 단계에서 순서를 기다린다. 나머지는 순서와 상관없이 한다
 */
const LOGIN_BG_STAGES = ["receive", "preview", "strip", "highRes", "thumb", "stills", "tones", "h264", "encode", "drop"] as const;
type LoginBackgroundStage = (typeof LOGIN_BG_STAGES)[number];
/** 편집 전 단계 */
const LOGIN_BG_BEFORE_EDIT: readonly LoginBackgroundStage[] = ["receive", "preview", "strip"];
/** 순서를 기다리는 인코딩 단계 */
const LOGIN_BG_ENCODE_STAGES: readonly LoginBackgroundStage[] = ["h264", "encode"];
/** 배경 id(봇이 만드는 맞히기 어려운 값). 경로의 :id는 이 형식만 받는다 */
const LOGIN_BG_ID = /^[a-z0-9]{24}$/;

/** 화면에서 거는 값(CSS). blur는 화면 폭의 %(기기마다 같은 정도로), cover는 오버레이 진하기 %, follow는 영상 따라 테마 색(장면이 바뀔 때만) */
type LoginBackgroundOptions = { blur: number; cover: number; follow: boolean; seam: { kind: SeamKind; seconds: SeamSeconds } };
/** 꽉 채울 때 남길 곳(가로, 세로 %, 0 ~ 100). 배경마다 */
type LoginBackgroundPosition = { x: number; y: number };

// ── 로그인 화면(로그인 전, 공개) ──

/** 폭별 이미지 하나 */
type LoginBackgroundStill = { width: number; url: string };
/** HLS 단계 하나. codecs는 RFC 6381 코덱 문자열, bandwidth는 2초 최대(bps). 기기 판정(decodingInfo)에 그대로 넘긴다. HLS 목록의 값과 같은 기록에서 만든다 */
type LoginBackgroundRung = { width: number; height: number; codecs: string; bandwidth: number; frameRate: number };
/** 코덱 하나의 HLS 목록(url, 단계는 낮은 것부터). 코덱을 섞은 목록은 두지 않는다 */
type LoginBackgroundStream = { codec: LoginBackgroundCodec; url: string; rungs: LoginBackgroundRung[] };
/** 장면 하나. at은 인코딩한 영상의 처음부터 초, color는 그 장면의 색(화면 색 체계의 바탕색을 만드는 기준 색상, #RRGGBB. 쓸 만한 색이 없으면 null = 회색 테마) */
type LoginBackgroundScene = { at: number; color: string | null };
/** 로그인 화면에 쓰는 것. 화면에서 거는 값과 지금 배경의 보일 위치 */
type LoginBackgroundLook = LoginBackgroundOptions & { position: LoginBackgroundPosition };
/**
 * GET /api/login-background(로그인 전, 캐시하지 않음, ETag). none이면 봇 프로필 이미지 배경.
 * 파일 주소는 /login-background/:id/…이고 id는 배경마다 다르다. 폭별 이미지, 세그먼트는 1년 immutable이고 HLS 목록(.m3u8)은 캐시하지 않는다.
 * 인코딩 중이면 생긴 것만 담는다(썸네일 → H.264 → AV1, VP9). 보고 있는 화면은 받은 그대로 두고 다음 방문부터 더한 것을 쓴다.
 * stills는 이미지면 그 이미지, 영상이면 운영자가 선택한 썸네일(첫 화면, 마지막 폴백). color는 대표색(장면 색과 같은 형식, 없으면 null).
 * 원본, 기록 목록, 올린 파일 이름, 받은 링크는 담지 않는다
 */
type LoginBackground = { kind: "none" } | { kind: "image"; id: string; stills: LoginBackgroundStill[]; color: string | null; look: LoginBackgroundLook } | { kind: "video"; id: string; stills: LoginBackgroundStill[]; color: string | null; scenes: LoginBackgroundScene[]; streams: LoginBackgroundStream[]; look: LoginBackgroundLook };

// ── 운영자 패널 ──

/** 원본에서 쓸 사각형(0 ~ 1, x + w, y + h는 1 이하) */
type LoginBackgroundCrop = { x: number; y: number; w: number; h: number };
/**
 * 편집 창에서 정한 것. range는 쓸 구간(초, 영상만), thumbAt은 썸네일로 쓸 장면(초, 영상만, 구간 안).
 * rotate, flip: 자른 뒤 시계 방향으로 돌리고(도) 그다음 좌우로 뒤집는다. 없으면 그대로(이 값이 없던 때의 편집, 백업)
 */
type LoginBackgroundEdit = { crop: LoginBackgroundCrop; range: [number, number] | null; thumbAt: number | null; rotate?: 0 | 90 | 180 | 270; flip?: boolean };
/**
 * 세트 크기 추산(편집 창의 예상 파일 크기, 예상 인코딩 시간). 편집 전에만 담는다.
 * 원본을 받을 때 원본 전체를 한 번 빠르게 인코딩해 초마다의 세트 크기(perSecond, 이미지는 빈다)를 둔다. 구간을 바꾸면 그 초를 더하기만 한다.
 * 크롭을 정하면 그 크롭, 구간만 다시 센다: crop, counted는 perSecond를 잰 크롭과 구간(처음은 전체), counting은 세는 중.
 * 선택한 크롭이 crop과 다르거나 구간이 counted 밖이면 화면이 다시 세게 한다. stillBytes는 정지 이미지 세트.
 * encodeRatio는 영상 1초를 인코딩하는 데 드는 초(이 기기에서 잰 추산의 속도에 미리 잰 세트 비율을 곱한 것).
 * rough는 원본이 아닌 것으로 잰 추산(유튜브: 480p로 재고 고해상도는 적용한 뒤에 다운로드한다)
 */
type LoginBackgroundEstimate = { perSecond: number[]; stillBytes: number; crop: LoginBackgroundCrop; counted: [number, number] | null; counting: boolean; encodeRatio: number; rough: boolean };
/**
 * 배경이 있는 곳: preparing 편집 전 단계, editing 편집을 기다림, queued 인코딩 순서를 기다림, encoding 적용 뒤 단계, ready 인코딩 완료,
 * failed 실패(problem에 원인, 만든 것은 삭제하고 다시 올리게 한다)
 */
type LoginBackgroundPhase = "preparing" | "editing" | "queued" | "encoding" | "ready" | "failed";
/** 로그인 화면에 걸 수 있는 것: none 아직 없음, thumb 썸네일, partial 저화질 영상까지, full 다 */
type LoginBackgroundShows = "none" | "thumb" | "partial" | "full";
/**
 * 배경 하나. from은 올린 곳(유튜브는 다운로드 대행), name은 올린 파일 이름, 링크, at은 올린 때, usedAt은 마지막으로 로그인 화면에 쓴 때(ms, 걸 때와 내릴 때 적는다).
 * bytes는 지금 가진 파일 전부, width, height, duration, fps는 원본(이미지는 duration, fps 0).
 * stages는 이 배경에 해당하는 단계, stage는 지금 하는 단계(없으면 null), progress는 그 단계의 0 ~ 1, done은 끝난 단계.
 * resumed는 봇이 다시 시작해 끝난 단계는 두고 이어서 인코딩하는 중. thumb은 기록 줄에 표시할 가장 작은 정지 이미지(아직 없으면 null).
 * strip은 시간 막대 장면 띠(GET /:id/strip의 WebP 한 장): count 장을 every 초 간격으로(장면은 그 구간의 가운데 즈음), columns 열 격자, 한 셀 width × height. estimate는 미리보기 단계가 끝나고 편집을 적용하기 전까지 담는다
 */
type LoginBackgroundItem = {
  id: string;
  kind: "image" | "video";
  from: "upload" | "youtube" | "link";
  name: string;
  at: number;
  usedAt: number;
  bytes: number;
  width: number;
  height: number;
  duration: number;
  fps: number;
  edit: LoginBackgroundEdit | null;
  position: LoginBackgroundPosition;
  phase: LoginBackgroundPhase;
  stages: LoginBackgroundStage[];
  stage: LoginBackgroundStage | null;
  progress: number;
  done: LoginBackgroundStage[];
  resumed: boolean;
  shows: LoginBackgroundShows;
  thumb: string | null;
  strip: LoginBackgroundStrip | null;
  problem: Code | null;
  estimate: LoginBackgroundEstimate | null;
};
/** 시간 막대 장면 띠의 모양(LoginBackgroundItem.strip) */
type LoginBackgroundStrip = { count: number; every: number; columns: number; width: number; height: number };
/** 기록, 저장 한도. history는 지금 배경 말고 남겨 둘 다 인코딩한 기록 수(0 ~ LOGIN_BG_HISTORY_MAX, 0이면 지금 배경만), maxBytes는 쓰는 배경과 기록을 합친 크기(0이면 무제한) */
type LoginBackgroundLimits = { history: number; maxBytes: number };
/**
 * 코덱 하나로 인코딩하는 인코더(봇이 켜질 때 작은 테스트로 선택한다). encoder는 ffmpeg의 인코더 이름(없으면 null, 그 코덱으로는 인코딩하지 않는다), hardware는 GPU 인코더인가,
 * why는 장치는 있는데 실패한 앞 후보의 원인(더 나은 인코더를 못 쓰거나 그 코덱으로 인코딩하지 못한 이유. 규칙 문제, ffmpeg 출력은 plain). 장치가 없어 못 쓴 것뿐이면 null
 */
type LoginBackgroundEncoder = { codec: LoginBackgroundCodec; encoder: string | null; hardware: boolean; why: RuleProblem | null };
/**
 * 지금 도는 인코딩 하나(H.264, 인코딩 단계의 ffmpeg, 봇 전체에서 한 번에 하나). id는 배경, rungs는 함께 인코딩하는 단계(나눠 인코딩하면 여럿),
 * lp는 AV1의 병렬 단계(남은 메모리에 맞춰 선택한 것, AV1이 없으면 null), cores는 CPU 선호도로 지정한 코어 수(설정하지 못하는 환경이면 null), 논리 코어 수,
 * speed는 실시간의 몇 배(인코딩한 영상 초 ÷ 걸린 초, 시작하고 3초 동안은 null). 메모리, 루프 지연은 봇 상태 탭이 보여 준다
 */
type LoginBackgroundBake = { id: string; rungs: Array<{ codec: LoginBackgroundCodec; short: number }>; lp: number | null; cores: { bound: number | null; total: number }; speed: number | null };
/**
 * GET /api/admin/appearance/login-background와 바꾸는 요청들의 응답. 진행은 인코딩하는 동안 이것을 다시 읽어 본다(운영자 패널의 상태 읽기와 같은 주기).
 * current는 로그인 화면에 쓰는 배경. 새 배경은 썸네일이 생기면 current가 되고, 그 전에는 쓰던 배경이 그대로다(없으면 봇 프로필 이미지 배경).
 * previous는 로그인 화면에 걸었던 것 중 current를 빼고 마지막으로 쓴 것(인코딩 취소 때 돌아갈 곳).
 * shows는 로그인 화면에 지금 걸린 것, list는 만드는 배경, 쓰는 배경, 기록(새것부터). usedBytes는 list 전부, freeBytes는 저장 위치 디스크의 남은 크기.
 * encoders는 코덱마다의 인코더, checking은 인코더를 테스트하는 중, bake는 지금 도는 인코딩(없으면 null).
 * 한도는 인코딩을 마칠 때, 한도를 바꿀 때 지킨다: 다 인코딩한 기록 중 current를 뺀 것을 마지막으로 쓴 지 오래된 것부터 삭제한다(previous는 맨 마지막).
 *
 * POST /upload?name=(본문은 파일 그대로), POST /link { url }은 새 배경을 만든다(편집 전 단계가 끝나면 editing).
 * GET /:id/preview는 편집 창의 미리보기(영상 480p, 이미지, 원본과 함께 삭제한다), GET /:id/strip은 시간 막대 장면 띠.
 * 기록 카드는 공개 파일(썸네일, H.264 720p)이 생기면 그것을, 그 전에는 미리보기를 표시한다.
 * PUT /:id/estimate { crop, range }은 그 크롭, 구간으로 다시 센다. PUT /:id/edit LoginBackgroundEdit는 편집을 적용해 인코딩한다(editing일 때만, 한 번만).
 * PUT /:id/position LoginBackgroundPosition. POST /:id/cancel은 편집 취소, 인코딩 취소이고, DELETE /:id(기록에서 삭제)도 만드는 중이면 같다.
 * PUT /current { id }는 다 인코딩한 기록으로 교체하고, DELETE /current는 비운다(기록은 남김).
 * PUT /options LoginBackgroundOptions, PUT /limits LoginBackgroundLimits.
 * 백업은 백업 탭의 내보내기 종류로 둔다(settings-archive)
 */
type LoginBackgroundState = {
  current: string | null;
  previous: string | null;
  shows: LoginBackgroundShows;
  list: LoginBackgroundItem[];
  options: LoginBackgroundOptions;
  limits: LoginBackgroundLimits;
  usedBytes: number;
  freeBytes: number;
  encoders: LoginBackgroundEncoder[];
  checking: boolean;
  bake: LoginBackgroundBake | null;
};

export { LOGIN_BG_WIDTHS, LOGIN_BG_CODECS, SEAM_KINDS, SEAM_SECONDS, LOGIN_BG_BLUR_MAX, LOGIN_BG_COVER_MAX, LOGIN_BG_OPTIONS_DEFAULT, LOGIN_BG_LIMITS_DEFAULT, LOGIN_BG_HISTORY_MAX, LOGIN_BG_ESTIMATE_MARGIN, LOGIN_BG_STAGES, LOGIN_BG_BEFORE_EDIT, LOGIN_BG_ENCODE_STAGES, LOGIN_BG_ID };
export type {
  LoginBackgroundCodec,
  SeamKind,
  SeamSeconds,
  LoginBackgroundOptions,
  LoginBackgroundPosition,
  LoginBackgroundStill,
  LoginBackgroundRung,
  LoginBackgroundStream,
  LoginBackgroundScene,
  LoginBackgroundLook,
  LoginBackground,
  LoginBackgroundCrop,
  LoginBackgroundEdit,
  LoginBackgroundEstimate,
  LoginBackgroundPhase,
  LoginBackgroundShows,
  LoginBackgroundStage,
  LoginBackgroundItem,
  LoginBackgroundStrip,
  LoginBackgroundLimits,
  LoginBackgroundEncoder,
  LoginBackgroundBake,
  LoginBackgroundState,
};
