// 외부 서비스 키를 비밀 표에서 꺼내 설정 객체에 올린다. 기동 시 한 번(load), 대시보드에서 바꿀 때마다(save, remove).
// 값을 쓰는 곳(자동재생 소스, 스포티파이)은 설정 객체를 그대로 읽는다. 값은 메모리에만 있고 응답, 로그로 나가지 않는다.

import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "config" });
import config from "../config/index.ts";
import { codedError } from "../rules/error-kind.ts";
import { SERVICE_KEYS, SERVICE_IDS, secretName } from "../rules/service-keys.ts";
import type { ServiceId, SecretView, ServiceKeysView } from "../rules/service-keys.ts";
import * as secrets from "./secrets.ts";
import { L } from "../infra/log/text.ts";

// 필드 → 설정 객체의 경로
const SLOTS: { [S in ServiceId]: Record<(typeof SERVICE_KEYS)[S][number], (value: string | null) => void> } = {
  spotify: {
    clientId: (value) => (config.spotify.clientId = value),
    clientSecret: (value) => (config.spotify.clientSecret = value),
  },
  lastfm: { apiKey: (value) => (config.sources.lastfmKey = value) },
  listenbrainz: { token: (value) => (config.sources.listenbrainzToken = value) },
  acoustid: { userKey: (value) => (config.listening.acoustidUserKey = value) },
};

// 화면에 보이는 이름
const LABELS: Record<ServiceId, string> = { spotify: "Spotify", lastfm: "Last.fm", listenbrainz: "ListenBrainz", acoustid: "AcoustID" };

// 키를 설정 객체에 올린 뒤 부르는 것(기동, 저장, 삭제, 봇 설정 초기화). 값을 쓸 때마다 읽지 않고 켜고 끄는 기능(AcoustID 조회)이 듣는다
const listeners = new Set<(service: ServiceId) => void>();

/** 그 서비스의 키가 설정 객체에 다시 올라가면 부른다. 떼는 함수를 돌려준다 */
function onServiceKeysChanged(listener: (service: ServiceId) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const fieldsOf = (service: ServiceId): readonly string[] => SERVICE_KEYS[service];
const slotOf = (service: ServiceId, field: string) => (SLOTS[service] as Record<string, (value: string | null) => void>)[field];

/** 그 서비스의 필드를 꺼내 설정 객체에 올린다. 필드마다 꺼낸 상태 */
function apply(service: ServiceId) {
  const states = fieldsOf(service).map((field) => {
    const read = secrets.read(secretName(service, field));
    slotOf(service, field)(read.state === "ok" ? read.value : null);
    return read.state;
  });
  for (const listener of listeners) listener(service);
  return states;
}

/** 기동 시. 모두 꺼내 올리고, 다시 입력해야 하는 키, 없는 Spotify 키를 알린다 */
function load() {
  for (const service of SERVICE_IDS) {
    const states = apply(service);
    if (states.some((state) => state !== "ok" && state !== "none")) {
      log.warn(L.config.serviceKeyDecryptFailed({ service: LABELS[service] }));
    } else if (service === "spotify" && states.includes("none")) {
      log.warn(L.config.spotifyKeyMissing());
    }
  }
}

/** 저장. values는 그 서비스의 필드 중 바꿀 것만(빈 필드는 그대로 둔다). 모르는 필드가 있거나 바꿀 것이 없으면 예외를 던진다 */
function save(service: ServiceId, values: Record<string, unknown>) {
  const entries = Object.entries(values).filter(([, value]) => typeof value === "string" && value.trim());
  if (!entries.length || Object.keys(values).some((field) => !fieldsOf(service).includes(field))) {
    throw codedError("SECRET_INVALID", L.config.serviceKeyFieldsInvalid({ service: LABELS[service] }));
  }
  for (const [field, value] of entries) secrets.put(secretName(service, field), String(value).trim());
  apply(service);
}

/** 삭제. 그 서비스의 필드를 모두 */
function remove(service: ServiceId) {
  for (const field of fieldsOf(service)) secrets.remove(secretName(service, field));
  apply(service);
}

function viewOf(service: ServiceId, field: string): SecretView {
  const name = secretName(service, field);
  const status = secrets.status(name);
  if (!status.saved) return { state: "none", last4: null, updatedAt: null };
  return { state: secrets.read(name).state === "ok" ? "ok" : "again", last4: status.last4, updatedAt: status.updatedAt };
}

/** 화면용. 값은 없다 */
function view(): ServiceKeysView {
  return Object.fromEntries(SERVICE_IDS.map((service) => [service, Object.fromEntries(fieldsOf(service).map((field) => [field, viewOf(service, field)]))])) as ServiceKeysView;
}

export { load, save, remove, view, onServiceKeysChanged, LABELS };
