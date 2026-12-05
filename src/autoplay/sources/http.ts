// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 자동재생 소스가 같이 쓰는 요청 헬퍼. 요청은 서비스마다 공유 HTTP 클라이언트(infra/http)를 지나므로 호출 결과가 남는다

import { setTimeout as sleep } from "node:timers/promises";
import config from "../../config/index.ts";
import { httpFor, type HttpClient } from "../../infra/http.ts";
import { messageOf } from "../../rules/error-kind.ts";
import logger from "../../infra/log/logger.ts";
import { L } from "../../infra/log/text.ts";
import { logTextError } from "../../infra/log/log-text.ts";
const log = logger.child({ category: "autoplay" });

const userAgent = () => config.userAgents.bot;

const TIMEOUT_MS = 15000;

/** 자동재생 출처가 호출하는 서비스. anilist는 AnisongDB 곡의 표지 이미지 */
const SOURCE_SERVICES = ["lastfm", "listenbrainz", "animethemes", "anisongdb", "anilist", "vocadb", "utaitedb", "touhoudb"] as const;
type SourceService = (typeof SOURCE_SERVICES)[number];
const clients = new Map<SourceService, HttpClient>(SOURCE_SERVICES.map((service) => [service, httpFor(service)]));
const send = (service: SourceService, url: string, init: RequestInit) => clients.get(service)!.fetch(url, init);

// 테스트는 useFetch로 가짜를 넘긴다(null이면 진짜 fetch)
function useFetch(fake: typeof fetch | null) {
  for (const client of clients.values()) client.useFetch(fake);
}

const rand = (n: number) => Math.floor(Math.random() * n);

const pick = <T>(list: T[]): T | null => (list.length ? list[rand(list.length)] : null);

// T: 받는 쪽이 읽는 필드만 적은 응답 모양. 검사하지 않으므로 필드는 모두 없을 수 있게 적는다
async function getJson<T = unknown>(service: SourceService, url: string, headers: Record<string, string> = {}, timeoutMs = TIMEOUT_MS): Promise<T> {
  const res = await send(service, url, { headers: { Accept: "application/json", "User-Agent": userAgent(), ...headers }, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw logTextError(L.net.httpStatusFrom({ status: res.status, host: new URL(url).host, detail: "" }));
  return (await res.json()) as T;
}

/** 키 테스트용. 응답을 그대로 돌려주고, 닿지 못했으면(네트워크, 시간 초과) null */
async function probe(service: SourceService, url: string, headers: Record<string, string> = {}): Promise<Response | null> {
  try {
    return await send(service, url, { headers: { Accept: "application/json", "User-Agent": userAgent(), ...headers }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    // 주소에 키가 담겨 있어(Last.fm) 주소는 담지 않는다
    log.warn(L.autoplay.keyCheckRequestFailed({ service, error: messageOf(error) }));
    return null;
  }
}

// 필터를 본문으로 받는 API용 getJson.
// 422는 응답 본문을 같이 남긴다. 어느 값이 틀렸는지 저쪽이 적어 주는데, 상태 코드만 남기면
// 설정이 조용히 빈손이 되는 이유를 알 수 없다.
async function postJson<T = unknown>(service: SourceService, url: string, body: unknown, timeoutMs = TIMEOUT_MS): Promise<T> {
  const res = await send(service, url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json", "User-Agent": userAgent() },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    // 본문을 읽지 못해도 상태 오류는 그대로 던진다. 덧붙일 본문만 빠진다
    const detail = res.status === 422 ? await res.text().catch(() => "") : "";
    throw logTextError(L.net.httpStatusFrom({ status: res.status, host: new URL(url).host, detail: detail.slice(0, 200) }));
  }
  return (await res.json()) as T;
}

/**
 * GraphQL 질의(AnimeThemes, AniList). 응답의 data를 돌려준다. GraphQL은 실패해도 200에 errors를 담아 보내므로
 * errors가 있으면 그 메시지로 예외를 던진다(200이라고 성공으로 보면 오류 없이 빈 결과가 된다). T는 data에서 읽는 필드만 적은 모양이다
 */
async function postGraphql<T = unknown>(service: SourceService, url: string, query: string, variables: Record<string, unknown> = {}, timeoutMs = TIMEOUT_MS): Promise<T | null> {
  const body = await postJson<{ data?: T | null; errors?: Array<{ message?: string }> } | null>(service, url, { query, variables }, timeoutMs);
  if (body?.errors?.length)
    throw logTextError(
      L.net.graphqlErrors({
        host: new URL(url).host,
        errors: body.errors
          .map((one) => one.message ?? "")
          .join("; ")
          .slice(0, 300),
      }),
    );
  return body?.data ?? null;
}

// 배열 옵션은 이름 뒤에 []를 붙여야 듣는다. 안 붙이면 400도 아니고 조용히 무시된다
// VocaDB 계열에서 가장 흔한 함정이라 여기 한 곳에서 책임진다.
function query(params: Record<string, unknown>): string {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value == null || value === "") continue;
    if (Array.isArray(value)) {
      for (const one of value) q.append(`${key}[]`, String(one));
    } else q.append(key, String(value));
  }
  return q.toString();
}

/**
 * 저쪽에서 불러와 기억해 두는 값(화면의 입력란을 채우는 목록, 범위).
 *
 * load()는 값을 돌려주거나, 못 불러왔으면 직접 원인을 남기고 null을 돌려준다.
 * ttlMs 동안은 기억한 값을 쓴다. 지나면 새로 불러오되 waitMs까지만 기다리고, 늦으면 기억한 값(없으면 null)을 먼저 돌려준다.
 * 불러오기는 뒤에서 마저 한다. 못 불러왔으면 retryMs 동안 다시 호출하지 않는다. 저쪽이 죽어 있을 때 호출할 때마다 시간 초과를 기다리지 않게.
 */
function remembered<T>(load: () => Promise<T | null>, { ttlMs, retryMs, waitMs }: { ttlMs: number; retryMs: number; waitMs: number }) {
  let value: T | null = null;
  let at = 0;
  let failedAt = 0;
  let running: Promise<void> | null = null;
  const refresh = () =>
    (running ??= (async () => {
      try {
        const next = await load();
        if (next == null) failedAt = Date.now();
        else {
          value = next;
          at = Date.now();
        }
      } catch {
        failedAt = Date.now(); // load가 원인을 남긴다
      } finally {
        running = null;
      }
    })());
  return {
    async get(): Promise<T | null> {
      const fresh = value !== null && Date.now() - at < ttlMs;
      const resting = Date.now() - failedAt < retryMs;
      if (!fresh && !resting) await Promise.race([refresh(), sleep(waitMs, undefined, { ref: false })]);
      return value;
    },
    /** 테스트가 바깥으로 나가지 않게 값을 채운다. null이면 처음 상태로 되돌린다 */
    seed(next: T | null | undefined) {
      value = next ?? null;
      at = next ? Date.now() : 0;
      failedAt = 0;
    },
  };
}

export { getJson, postJson, postGraphql, probe, pick, rand, query, remembered, useFetch };
export type { SourceService };
