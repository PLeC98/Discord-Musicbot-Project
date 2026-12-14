// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * 사용자가 준 URL을 봇 서버가 대신 요청할 때의 SSRF 방어. DirectLink의 HEAD, GET과 파비콘의 링크로 추가가 여기를 지난다.
 *
 *  - 스키마 화이트리스트(http/https만)
 *  - 내부, 예약 IP 대역 차단 (infra/public-address: 공인 unicast만 통과, IPv4 매핑 주소는 안의 IPv4로 본다)
 *  - IP 우회표기 정규화 (10진/16진/8진/매핑 모두 판정이 쓰는 ipaddr.parse가 해석)
 *  - DNS 리바인딩 차단 (해석 1회 → 그 IP로 핀 접속, 소켓 재해석 불가)
 *  - 리다이렉트 홉별 재검증 (http.request는 따라가지 않는다. 수동 루프, IP-리터럴 리다이렉트까지 검사)
 *  - 프록시 환경 변수를 따르지 않는다 (고정 에이전트는 NODE_USE_ENV_PROXY에도 프록시를 타지 않는다)
 *  - Content-Type 화이트리스트 + 파일 크기 상한 + 타임아웃 (호출부가 Accept로 정한다, 기본은 직접 링크의 음원)
 *
 * 차단 사유는 서버 로그에만 남기고 사용자에게는 일반화된 오류만 준다.
 * 어느 IP가 막혔는지 알려 주면 봇이 내부망 탐지 도구가 된다.
 */

import type { Readable } from "stream";
import { promises as dns } from "dns";
import net from "net";
import http from "http";
import https from "https";
import { pipeline, Transform } from "stream";
import { isPublicIp } from "./public-address.ts";
import { codeOf, messageOf, timeoutError } from "./error-text.ts";
import config from "../config/index.ts";
import { L } from "./log/text.ts";
import { logTextError, renderLogText, type LogText } from "./log/log-text.ts";

// 보안 상수. 잘못 설정해 방어가 꺼지지 않게 설정으로 빼지 않는다
const ALLOWED_SCHEMES = new Set(["http:", "https:"]);
const MAX_REDIRECTS = 3;
const HEAD_TIMEOUT_MS = 10000;
const GET_TIMEOUT_MS = 30000;
const MAX_BYTES = 500 * 1024 * 1024;
const ALLOWED_CONTENT_TYPE = /^\s*(audio\/|video\/|application\/octet-stream|binary\/octet-stream)/i;

// DNS 조회. 테스트가 가짜를 넘긴다
type LookupFn = (host: string, options: { all: true; verbatim: boolean }) => Promise<Array<{ address: string; family: number }>>;
/** 요청 하나. 접속은 agent(고정 IP)로만 한다 */
type Outgoing = { method: "HEAD" | "GET"; url: URL; agent: http.Agent; timeoutMs: number; headers: Record<string, string>; signal?: AbortSignal };
/** 응답. 본문은 스트림이고 다 쓰거나 부숴야 한다 */
type Incoming = { status: number; headers: Record<string, unknown>; body: Readable };
/** 요청 함수. 테스트가 가짜를 넘긴다 */
type HttpRequest = (request: Outgoing) => Promise<Incoming>;
/** 외부 경계. 생략하면 send와 dns.lookup */
type RequestDeps = { request?: HttpRequest; lookup?: LookupFn };
/** 받을 것의 조건: Content-Type, 크기 상한, 시간 한도(홉마다의 응답 대기, getBuffer는 다운로드 전체에도), 받아도 되는 주소(리다이렉트 홉마다 본다. 생략하면 공인 IP이면 어디든) */
type Accept = { contentType: RegExp; maxBytes: number; timeoutMs: number; allowUrl?: (url: URL) => boolean };
/** 직접 링크(음원)의 조건 */
const DIRECT_LINK: Accept = { contentType: ALLOWED_CONTENT_TYPE, maxBytes: MAX_BYTES, timeoutMs: GET_TIMEOUT_MS };

/** 받지 않는 주소, 응답이라 막은 요청. 메시지는 로그 언어로 변환한 글이고 디스크립터(logText)를 함께 갖는다 */
class SsrfError extends Error {
  readonly logText: LogText;
  constructor(message: LogText) {
    super(renderLogText(message));
    this.name = "SsrfError";
    this.logText = message;
  }
}

/** 받은 것이 최대 크기를 넘었다는 오류 코드(호출하는 쪽이 공간 부족 같은 자기 이유로 바꿔 알린다) */
const TOO_LARGE = "TOO_LARGE";
const tooLarge = <E extends Error>(error: E) => Object.assign(error, { code: TOO_LARGE });

// DNS가 붙인 이름(ENOTFOUND, EAI_AGAIN 등), 없으면 메시지. 원인으로 달지 않는다(오류 종류가 네트워크로 바뀐다)
const dnsReason = (error: unknown) => codeOf(error) ?? messageOf(error);

/** 공인(global unicast) IP가 아니면 막는다. 판정은 infra/public-address에 기댄다 */
const isBlockedIp = (ip: string) => !isPublicIp(ip);

/** Content-Type 화이트리스트. 헤더가 없으면 통과(일부 CDN이 빠뜨린다). 주 방어는 IP 차단이고 이것은 심층 방어다 */
function isAllowedContentType(contentType: unknown, allowed = ALLOWED_CONTENT_TYPE): boolean {
  if (!contentType) return true;
  return allowed.test(String(contentType));
}

/** URL 파싱 + 스키마 검증(allowUrl이 있으면 그 주소만). @throws {SsrfError} */
function parseAllowed(rawUrl: string, allowUrl?: (url: URL) => boolean): URL {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new SsrfError(L.net.badUrl({ rawUrl }));
  }
  if (!ALLOWED_SCHEMES.has(url.protocol)) throw new SsrfError(L.net.schemeNotAllowed({ protocol: url.protocol }));
  if (allowUrl && !allowUrl(url)) throw new SsrfError(L.net.hostNotAllowed({ host: url.host }));
  return url;
}

/**
 * URL 파싱 + 스키마/호스트 검증 + 접속할 IP 결정.
 * 호스트명은 모든 A/AAAA를 해석해 하나라도 내부면 거부하고, 통과 시 접속할 IP를 핀한다. allowUrl이 있으면 DNS 해석 전에 그 주소만 받는다.
 * @throws {SsrfError}
 */
async function validateAndResolve(rawUrl: string, lookup: LookupFn = dns.lookup.bind(dns), allowUrl?: (url: URL) => boolean): Promise<{ url: URL; pinnedIp: string; family: number }> {
  const url = parseAllowed(rawUrl, allowUrl);

  // URL.hostname은 IPv6 리터럴을 대괄호 포함으로 준다('[::1]'). net.isIP 판정 전에 벗긴다.
  // (안 벗기면 모든 IPv6 리터럴이 DNS 경로로 빠져 공인 IPv6 주소도 사용 불가)
  const rawHost = url.hostname;
  const host = rawHost.startsWith("[") && rawHost.endsWith("]") ? rawHost.slice(1, -1) : rawHost;

  // 호스트가 IP 리터럴이면 net이 DNS lookup을 건너뛰므로(=핀 에이전트 우회) 여기서 직접 검사
  if (net.isIP(host)) {
    if (isBlockedIp(host)) throw new SsrfError(L.net.blockedIpLiteral({ host }));
    return { url, pinnedIp: host, family: net.isIPv6(host) ? 6 : 4 };
  }

  let addrs;
  try {
    addrs = await lookup(host, { all: true, verbatim: true });
  } catch (error) {
    throw new SsrfError(L.net.dnsFailed({ host, reason: dnsReason(error) }));
  }
  if (!addrs || addrs.length === 0) throw new SsrfError(L.net.dnsEmpty({ host }));
  for (const a of addrs) {
    if (isBlockedIp(a.address)) throw new SsrfError(L.net.blockedIp({ address: a.address, host }));
  }
  const chosen = addrs[0];
  return { url, pinnedIp: chosen.address, family: chosen.family };
}

/**
 * 검증된 IP로만 접속하는 에이전트. lookup을 무시하고 항상 핀 IP를 반환해
 * 소켓 레벨의 DNS 재해석(리바인딩)을 차단한다. autoSelectFamily(Node20+)가
 * all:true로 호출하는 경우까지 처리.
 */
function createPinnedAgent(protocol: string, pinnedIp: string, family: number) {
  const Agent = protocol === "https:" ? https.Agent : http.Agent;
  return new Agent({
    keepAlive: false,
    lookup(_hostname, options, callback) {
      if (options && options.all) {
        callback(null, [{ address: pinnedIp, family }]);
      } else {
        callback(null, pinnedIp, family);
      }
    },
  });
}

/**
 * 요청 하나를 보낸다. 리다이렉트를 따라가지 않고, 프록시를 타지 않고, 주어진 에이전트(고정 IP)로만 접속한다.
 * 소켓이 제한 시간 동안 조용하면 연결을 끊는다(응답을 기다릴 때도, 본문을 받는 중에도). signal은 응답 헤더가 올 때까지만 본다(그 사유로 끊는다)
 */
function send({ method, url, agent, timeoutMs, headers, signal }: Outgoing): Promise<Incoming> {
  const client = url.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    const req = client.request(url, { method, agent, headers, timeout: timeoutMs }, (res) => {
      signal?.removeEventListener("abort", stop);
      resolve({ status: res.statusCode ?? 0, headers: res.headers, body: res });
    });
    const stop = () => req.destroy(signal?.reason instanceof Error ? signal.reason : logTextError(L.net.requestCancelled()));
    signal?.addEventListener("abort", stop, { once: true });
    req.on("timeout", () => req.destroy(timeoutError(L.net.noResponse({ ms: timeoutMs }))));
    req.on("error", (error) => {
      signal?.removeEventListener("abort", stop);
      reject(error);
    });
    if (signal?.aborted) return stop();
    req.end();
  });
}

/** 홉 하나를 보낸다. 실패하거나 응답 헤더가 오기 전에 signal이 끊었으면 소켓을 정리하고 예외를 던진다(끊었으면 그 사유를 던진다) */
async function sendHop(request: HttpRequest, outgoing: Outgoing): Promise<Incoming> {
  const { agent, signal } = outgoing;
  let response;
  try {
    response = await request(outgoing);
  } catch (err) {
    agent.destroy();
    throw signal?.aborted ? signal.reason : err;
  }
  if (signal?.aborted) {
    response.body.destroy();
    agent.destroy();
    throw signal.reason;
  }
  return response;
}

/**
 * 가드된 요청 + 수동 리다이렉트 루프. 각 홉을 재검증, 핀 접속한다.
 * 호출부가 응답 본문을 다 쓰거나 파기한 뒤 agent.destroy() 한다.
 * headers: 덧붙일 헤더(Range). signal: 응답 헤더가 오기 전에 취소되면 그 사유로 예외를 던진다
 */
async function guardedRequest(method: "HEAD" | "GET", rawUrl: string, { request = send, lookup }: RequestDeps = {}, { timeoutMs = method === "HEAD" ? HEAD_TIMEOUT_MS : GET_TIMEOUT_MS, headers = {}, signal, allowUrl }: { timeoutMs?: number; headers?: Record<string, string>; signal?: AbortSignal; allowUrl?: (url: URL) => boolean } = {}) {
  let currentUrl = rawUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    signal?.throwIfAborted();
    const { url, pinnedIp, family } = await validateAndResolve(currentUrl, lookup, allowUrl);
    signal?.throwIfAborted();
    const agent = createPinnedAgent(url.protocol, pinnedIp, family);
    // 덧붙인 헤더는 홉마다 다시 보낸다
    const response = await sendHop(request, { method, url, agent, timeoutMs, headers: { "User-Agent": config.userAgents.browser, ...headers }, signal });

    if (response.status >= 300 && response.status < 400) {
      // 리다이렉트: 본문과 소켓을 정리하고 다음 홉에서 재검증
      response.body.destroy();
      agent.destroy();
      const location = response.headers.location;
      if (!location) throw new SsrfError(L.net.redirectNoLocation());
      currentUrl = new URL(String(location), url).href; // 상대 주소는 이 홉의 주소를 기준으로 푼다
      continue;
    }
    if (response.status < 200 || response.status >= 300) {
      response.body.destroy();
      agent.destroy();
      // 받는 쪽이 상태로 구분한다(416은 받을 구간이 없음, 4xx는 재시도해도 같다)
      throw Object.assign(logTextError(L.net.httpFailed({ status: response.status })), { status: response.status });
    }

    return { response, agent, finalUrl: url.href };
  }

  throw new SsrfError(L.net.tooManyRedirects({ max: MAX_REDIRECTS }));
}

/** 최대 크기를 넘으면 오류로 스트림을 끊는 통과 Transform이다. 재시도해도 같으니 permanent를 단다 */
function byteCap(maxBytes: number) {
  let total = 0;
  return new Transform({
    transform(chunk, _enc, cb) {
      total += chunk.length;
      if (total > maxBytes) {
        cb(Object.assign(tooLarge(logTextError(L.net.downloadTooBig({ maxBytes }))), { permanent: true }));
        return;
      }
      cb(null, chunk);
    },
  });
}

/** 응답 헤더의 Content-Type, Content-Length 검사(심층 방어). @throws {SsrfError} */
function assertResponseAllowed(responseHeaders: object, accept = DIRECT_LINK) {
  const headers = responseHeaders as Record<string, unknown>;
  const ct = headers["content-type"] || "";
  if (!isAllowedContentType(ct, accept.contentType)) {
    throw new SsrfError(L.net.contentTypeNotAllowed({ type: String(ct) }));
  }
  const len = headers["content-length"];
  if (len && Number(len) > accept.maxBytes) {
    throw tooLarge(new SsrfError(L.net.tooBigDeclared({ maxBytes: accept.maxBytes, length: String(len) })));
  }
}

/**
 * 가드된 HEAD. 마지막 응답의 상태, 헤더를 반환한다(Content-Type, 크기도 검사한다). @throws
 * deps: { request, lookup } 외부 경계. 생략하면 send와 dns.lookup
 */
async function head(rawUrl: string, deps: RequestDeps = {}) {
  const { response, agent } = await guardedRequest("HEAD", rawUrl, deps);
  try {
    assertResponseAllowed(response.headers);
    return { status: response.status, headers: response.headers };
  } finally {
    response.body.destroy();
    agent.destroy();
  }
}

const BODY_CHECK_MS = 1000;

/**
 * 본문 무응답 감시. 받는 쪽이 받으려는데 idleMs 동안 아무것도 오지 않으면 스트림을 오류로 닫는다.
 * 받는 쪽이 멈춰(일시정지 등) 흐름을 막은 동안은 서버가 조용한 것이 정상이라 세지 않는다.
 * 소켓의 시간 제한은 이 둘을 구분하지 못해 오래 멈춘 재생을 끊는다. 그래서 응답이 오면 소켓 쪽은 끄고 이것으로 바꾼다.
 * pipeline 뒤에 건다. 먼저 걸면 data 리스너가 흐름을 먼저 열어 받는 쪽 없이 데이터를 내보낸다
 */
function watchBodyIdle(source: Readable & { setTimeout?(ms: number): unknown }, idleMs: number) {
  source.setTimeout?.(0);
  let last = Date.now();
  source.on("data", () => (last = Date.now()));
  const timer = setInterval(
    () => {
      if (source.readableFlowing !== true) last = Date.now();
      else if (Date.now() - last >= idleMs) source.destroy(timeoutError(L.net.bodyStalled({ ms: idleMs })));
    },
    Math.min(BODY_CHECK_MS, idleMs),
  );
  timer.unref?.();
  source.once("close", () => clearInterval(timer));
}

/**
 * 가드된 GET 스트림. Content-Type을 검사하고 크기 상한을 건 Readable을 반환한다. deps는 head와 같다. @throws
 * bodyIdleMs: 받는 쪽이 받으려는데 본문이 이만큼 안 오면 끊는다(재생은 짧게 잡아 플레이어보다 먼저 결론 낸다).
 * accept: 받을 것의 조건(Content-Type, 크기 상한, 홉마다의 응답 대기). 기본은 음원(직접 링크)
 * from, to: 이 바이트 구간을 받는다(Range, to는 끝 바이트를 포함하고 없으면 끝까지). 서버가 따르지 않을 수 있어 받는 쪽이 상태, 헤더로 확인한다(servedFrom).
 * ifRange: 처음 응답의 강한 ETag나 Last-Modified. 파일이 바뀌었으면 서버가 구간 대신 전체를 준다(200)
 * signal: 응답 헤더를 기다리는 동안 취소되면 그 사유로 예외를 던진다. 본문은 받는 쪽이 닫는다
 * icy: 인터넷 라디오에 곡 제목 블록을 함께 보내 달라고 한다(Icy-MetaData: 1). 받으면 본문에 블록이 끼어 오므로 받는 쪽에서 떼어 내야 한다
 */
async function getStream(rawUrl: string, deps: RequestDeps = {}, { bodyIdleMs = GET_TIMEOUT_MS, accept = DIRECT_LINK, from, to, ifRange, signal, icy = false }: { bodyIdleMs?: number; accept?: Accept; from?: number; to?: number; ifRange?: string; signal?: AbortSignal; icy?: boolean } = {}) {
  const headers = { ...rangeHeaders(from, to, ifRange), ...(icy ? { "Icy-MetaData": "1" } : {}) };
  const { response, agent, finalUrl } = await guardedRequest("GET", rawUrl, deps, { timeoutMs: accept.timeoutMs, headers, signal, allowUrl: accept.allowUrl });
  const source = response.body;
  try {
    assertResponseAllowed(response.headers, accept);
  } catch (err) {
    source.destroy();
    agent.destroy();
    throw err;
  }

  // 받는 쪽이 음원의 버전(ETag 등), 이어 받기가 됐는지(상태), 리다이렉트를 거친 마지막 주소(재생목록의 상대 주소 기준)를 읽는다
  const capped = Object.assign(byteCap(accept.maxBytes), { headers: response.headers, status: response.status, url: finalUrl });
  pipeline(source, capped, () => {
    agent.destroy(); // 스트림 정상 종료/오류 어느 쪽이든 소켓 정리
  });
  watchBodyIdle(source, bodyIdleMs);
  return capped;
}

/**
 * 가드된 GET을 끝까지 받아 버퍼로(작은 파일). accept의 Content-Type, 크기 상한을 지키고, 다운로드 전체가 timeoutMs를 넘으면 끊는다. deps는 head와 같다. @throws
 */
async function getBuffer(rawUrl: string, accept: Accept, deps: RequestDeps = {}): Promise<Buffer> {
  const { response, agent } = await guardedRequest("GET", rawUrl, deps, { timeoutMs: accept.timeoutMs, allowUrl: accept.allowUrl });
  const source = response.body;
  const deadline = setTimeout(() => source.destroy(logTextError(L.net.downloadTimedOut({ ms: accept.timeoutMs }))), accept.timeoutMs);
  try {
    assertResponseAllowed(response.headers, accept);
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of source as AsyncIterable<Buffer>) {
      total += chunk.length;
      if (total > accept.maxBytes) throw tooLarge(new SsrfError(L.net.tooBig({ maxBytes: accept.maxBytes })));
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  } finally {
    clearTimeout(deadline);
    source.destroy();
    agent.destroy();
  }
}

/** 구간 요청의 헤더(from이 없으면 없음). If-Range는 구간과 함께일 때만 뜻이 있다 */
function rangeHeaders(from: number | undefined, to: number | undefined, ifRange: string | undefined): Record<string, string> {
  if (from === undefined) return {};
  return { Range: `bytes=${from}-${to ?? ""}`, ...(ifRange ? { "If-Range": ifRange } : {}) };
}

/** 받은 응답이 몇 바이트째부터인가: 206이면 Content-Range의 시작(없거나 깨졌으면 null), 그 밖은 처음부터(0) */
function servedFrom({ status, headers }: { status: number; headers: Record<string, unknown> }): number | null {
  if (status !== 206) return 0;
  const range = /^\s*bytes\s+(\d+)-\d+\/(?:\d+|\*)\s*$/i.exec(String(headers["content-range"] ?? ""));
  return range ? Number(range[1]) : null;
}

export { SsrfError, TOO_LARGE, head, getStream, getBuffer, servedFrom, watchBodyIdle, isBlockedIp, isAllowedContentType, validateAndResolve, MAX_BYTES, DIRECT_LINK, HEAD_TIMEOUT_MS };
// 테스트가 진짜 소켓으로 보는 것
export const _internals = { send, createPinnedAgent };
export type { Accept, LookupFn, HttpRequest, RequestDeps, Outgoing, Incoming };
