// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 외부 서비스 키(Spotify, Last.fm, ListenBrainz, AcoustID). 대시보드 API 키 탭에서 입력하고 비밀값 테이블(store/secrets)에 암호화해 둔다.
// 서비스마다 필드 이름. 화면과 봇이 같은 목록을 본다(화면도 import하므로 Node 없는 모듈이다)

const SERVICE_KEYS = {
  spotify: ["clientId", "clientSecret"],
  lastfm: ["apiKey"],
  listenbrainz: ["token"],
  acoustid: ["userKey"],
} as const;

type ServiceId = keyof typeof SERVICE_KEYS;
type ServiceField<S extends ServiceId = ServiceId> = (typeof SERVICE_KEYS)[S][number];

const SERVICE_IDS = Object.keys(SERVICE_KEYS) as ServiceId[];
const isServiceId = (value: unknown): value is ServiceId => typeof value === "string" && Object.hasOwn(SERVICE_KEYS, value);

/** 비밀값 하나의 상태(값은 없다). none: 없음, ok: 저장됨, again: 다시 입력해야 함(SECRETS_KEY가 바뀜, 예전 형식, 망가짐). last4는 짧은 값이면 없다 */
type SecretView = { state: "none" | "ok" | "again"; last4: string | null; updatedAt: number | null };
/** 외부 서비스 키. 서비스 → 필드 → 상태 */
type ServiceKeysView = { [S in ServiceId]: { [F in ServiceField<S>]: SecretView } };
/** AI 키의 상태. none: 없음, ok: 지금 주소에 쓸 수 있음, moved: 주소가 바뀌었음, again: 복호화할 수 없음(키가 바뀜, 예전 형식, 망가짐) */
type AiKeyState = "none" | "ok" | "moved" | "again";
/** 연결 테스트. missing: 저장된 키가 없다, rejected: 서비스가 키를 거절했다, unreachable: 서비스에 닿지 못했다 */
type KeyCheck = { ok: true } | { ok: false; reason: "missing" | "rejected" | "unreachable" };

/**
 * AcoustID 계정 연결의 진행. idle: 연결 중이 아님, pending: 운영자의 승인을 기다림(url, code를 표시한다), approved: 키를 저장했다,
 * declined, expired, revoked: AcoustID에서 거절됐거나 기한이 지났거나 끊겼다, failed: 연결 요청이나 저장에 실패했다
 */
type AcoustidLinkView = { state: "idle" | "pending" | "approved" | "declined" | "expired" | "revoked" | "failed"; url: string | null; code: string | null; expiresAt: number | null };

/** 비밀값 테이블의 키 이름 */
const secretName = (service: ServiceId, field: string) => `service.${service}.${field}`;

export { SERVICE_KEYS, SERVICE_IDS, isServiceId, secretName };
export type { ServiceId, ServiceField, SecretView, ServiceKeysView, KeyCheck, AiKeyState, AcoustidLinkView };
