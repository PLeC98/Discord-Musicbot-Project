// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 리캡 공유 이미지의 그림 프록시. CORS 헤더 없이 답하는 그림 서버의 그림은 화면이 이미지에 넣지 못해 봇이 대신 받아 같은 출처로 준다.
// 리캡 응답을 만들 때 그 리캡의 그림 주소 중 ART_HOSTS의 것마다 해당 사용자 전용 표(서명)를 붙이고, 표를 받으면 그 주소 하나만 받는다(아무 주소나 받는 프록시가 아니다).
// 주소는 출처 메타데이터라 남이 정할 수 있어 safe-url로만 받고, 첫 바이트가 JPEG, PNG, WebP인 것만 다시 인코딩해(sources/cover) 내보낸다

import crypto from "node:crypto";
import * as safeUrl from "../infra/safe-url.ts";
import { bakeCover, isRaster } from "../sources/cover.ts";
import { artSecret } from "../store/secrets.ts";
import { errorKind, messageOf } from "../rules/error-kind.ts";
import { repeatingFailure } from "../infra/repeating-failure.ts";
import logger from "../infra/log/logger.ts";
import { L } from "../infra/log/text.ts";
import { logTextError } from "../infra/log/log-text.ts";
const log = logger.child({ category: "dashboard" });
const failing = repeatingFailure({ error: (line) => log.warn(line), info: (line) => log.info(line) }, L.dashboard.recapArtLabel());

/** 대신 받는 그림 서버: CORS 헤더 없이 답하는 곳(치지직 다시보기 썸네일, 채널 그림). 그 밖의 썸네일 서버는 화면이 CORS로 직접 받는다 */
const ART_HOSTS = [/^[a-z0-9-]+\.pstatic\.net$/];
const isProxied = (url: URL) => url.protocol === "https:" && ART_HOSTS.some((pattern) => pattern.test(url.hostname));
/** 받는 조건: 래스터 이미지만, 크기 상한, 제한 시간, 주소(리다이렉트 홉마다) */
const ACCEPT: safeUrl.Accept = { contentType: /^\s*image\/(jpeg|png|webp)\s*(;|$)/i, maxBytes: 8 * 1024 * 1024, timeoutMs: 10_000, allowUrl: isProxied };
/** 표가 쓰일 수 있는 시간(ms). 소리 구간의 표와 같다 */
const TOKEN_MS = 2 * 60 * 60 * 1000;
/** 다시 인코딩한 그림을 기억해 두는 수(하나에 100KB 안팎). 넘으면 오래 안 쓴 것부터 버린다 */
const KEEP = 40;
/** 다시 받아도 같을 실패(4xx, 그림이 아님, 읽을 수 없음)를 기억해 다시 받지 않는 시간(ms). 공유 메뉴를 다시 열 때마다 같은 실패를 되풀이하지 않는다 */
const RETRY_MS = 10 * 60_000;
/** 다시 받으면 성공할 수 있는 실패를 한 번 더 받기 전에 기다리는 시간(ms) */
const AGAIN_MS = 1000;
/** 한 번 더 받아도 그런 실패면 기억하는 시간(ms). 그림 서버에 장애가 난 동안 요청마다 바깥 요청을 보내지 않는다 */
const PASSING_RETRY_MS = 30_000;

type Fetch = (url: string) => Promise<Buffer>;
type Kept = { jpeg: Buffer | null; at: number; retryMs: number };

let fetchImage: Fetch = (url) => safeUrl.getBuffer(url, ACCEPT);
let pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const kept = new Map<string, Kept>();
const making = new Map<string, Promise<Buffer | null>>();

const sign = (body: string) => crypto.createHmac("sha256", artSecret()).update(body).digest("base64url");

function tokenOf(userId: string, url: string, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ u: userId, a: url, e: now + TOKEN_MS })).toString("base64url");
  return `${body}.${sign(body)}`;
}

/** 표를 확인해 그림 주소를 돌려준다. 서명이 틀렸거나, 다른 사람의 것이거나, 만료됐으면 null */
function readArtToken(token: string, userId: string, now = Date.now()): string | null {
  const [body, mac] = token.split(".");
  if (!body || !mac) return null;
  const want = Buffer.from(sign(body));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
  try {
    const { u, a, e } = JSON.parse(Buffer.from(body, "base64url").toString()) as { u?: unknown; a?: unknown; e?: unknown };
    return u === userId && typeof a === "string" && typeof e === "number" && e > now ? a : null;
  } catch {
    return null;
  }
}

function proxied(raw: string): boolean {
  try {
    return isProxied(new URL(raw));
  } catch {
    return false;
  }
}

/** 리캡 응답의 값(recap, extras, clips) 안 그림 주소(thumbnail 칸) 가운데 대신 받을 것마다 userId의 표 */
function artTokens(userId: string, values: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (value: unknown) => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (!value || typeof value !== "object") return;
    for (const [key, inner] of Object.entries(value)) {
      if (key === "thumbnail" && typeof inner === "string") {
        if (!(inner in out) && proxied(inner)) out[inner] = tokenOf(userId, inner);
      } else walk(inner);
    }
  };
  walk(values);
  return out;
}

/** 4xx 응답(safe-url이 status를 단다) */
const isClientError = (error: unknown) => {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" && status >= 400 && status < 500;
};

/** 다시 받으면 성공할 수 있는 실패: 통신 오류(시간 초과 포함), 그림 서버의 5xx, 408, 429 */
const isPassing = (error: unknown) => {
  const status = (error as { status?: unknown } | null)?.status;
  if (typeof status === "number") return status >= 500 || status === 408 || status === 429;
  return errorKind(error) === "network-error";
};

function remember(url: string, jpeg: Buffer | null, retryMs = RETRY_MS) {
  kept.delete(url);
  kept.set(url, { jpeg, at: Date.now(), retryMs });
  if (kept.size > KEEP) kept.delete(kept.keys().next().value as string);
}

async function bake(url: string): Promise<Buffer> {
  const data = await fetchImage(url);
  if (!isRaster(data)) throw logTextError(L.commands.notRasterImage());
  const cover = await bakeCover(data);
  if (!cover) throw logTextError(L.dashboard.recapArtUnreadable());
  return cover.jpeg;
}

async function make(url: string): Promise<Buffer | null> {
  try {
    const jpeg = await bake(url).catch(async (error: unknown) => {
      if (!isPassing(error)) throw error;
      await pause(AGAIN_MS);
      return bake(url);
    });
    failing.ok();
    remember(url, jpeg);
    return jpeg;
  } catch (error) {
    const host = new URL(url).host;
    log.debug(L.dashboard.recapArtFailed({ url, error: messageOf(error) }));
    // 4xx(그 그림이 없어짐)가 아닌 실패는 통신, 그림 서버 문제일 수 있어 원인마다 처음 한 번 warn으로 남긴다
    if (!isClientError(error)) failing.fail(`${host} ${messageOf(error)}`);
    remember(url, null, isPassing(error) ? PASSING_RETRY_MS : RETRY_MS);
    return null;
  }
}

/** 표가 가리키는 그림(다시 인코딩한 JPEG). 받지 못하면 null. 같은 그림을 동시에 두 번 받지 않는다 */
function artImageOf(url: string): Promise<Buffer | null> {
  const known = kept.get(url);
  if (known && (known.jpeg || Date.now() - known.at < known.retryMs)) {
    // 최근에 쓴 순서만 갱신하고 받은 시각은 그대로 둔다(실패한 그림은 retryMs 뒤에 다시 받는다)
    kept.delete(url);
    kept.set(url, known);
    return Promise.resolve(known.jpeg);
  }
  let pending = making.get(url);
  if (!pending) {
    pending = make(url).finally(() => making.delete(url));
    making.set(url, pending);
  }
  return pending;
}

export { artTokens, readArtToken, artImageOf };
export const _internals = {
  useFetch(fake: Fetch, wait: (ms: number) => Promise<void> = () => Promise.resolve()) {
    fetchImage = fake;
    pause = wait;
    kept.clear();
    making.clear();
  },
  tokenOf,
};
