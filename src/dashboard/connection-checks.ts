// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 디스코드에 접속하고 대시보드를 여는 값의 확인: 봇 토큰, 클라이언트 시크릿, 대시보드 주소와 포트.
// 저장하기 전의 값을 받아 확인하고, 안 되면 까닭을 반환한다. 값을 저장하지도, 실행 중인 봇의 설정을 읽지도 않는다.
// 까닭에는 디스코드의 상태 코드와 연결 오류 코드만 담는다(토큰, 시크릿, 응답 본문은 담지 않는다)

import net from "node:net";
import { REST, Routes } from "discord.js";
import { nameOf, operatorsOf, overrideIds, readAppOwners } from "../rules/app-owners.ts";
import { codeOf } from "../rules/error-kind.ts";
import { callbackOf } from "../rules/login-callback.ts";
import { hostOf, isLoopbackName } from "../rules/net-address.ts";
import { needsApproval, switchesOf, type AppFlags } from "../infra/gateway-intents.ts";
import { planBind } from "./bind-plan.ts";
import { checkClientSecret } from "./client-secret-check.ts";
import { discordHttp, type DiscordHttp } from "./discord-api.ts";
import { changeSwitches, userInstallOf } from "./app-switches.ts";
import type { AppRest } from "./intent-enable.ts";
import { checkPublicUrl } from "./plaintext.ts";
import type { AddressView, AppView, IntentsView, Permissions, RedirectState, Refusal } from "./contract/setup.ts";

/** 디스코드 요청 하나의 제한 시간(ms) */
const TIMEOUT_MS = 10_000;

/**
 * 확인한 토큰의 앱. redirects: 개발자 포털에 등록한 돌아올 주소(디스코드가 알려 주지 않으면 null), operatorIds: 봇 운영자가 될 사람,
 * raw: 디스코드의 응답(봇이 켜질 때 이어서 쓴다)
 */
type FoundApp = { app: AppView; intents: IntentsView | null; userInstall: boolean | null; redirects: string[] | null; operatorIds: string[]; raw: AppFlags };

const refused = <Good extends object>(out: Good | Refusal): out is Refusal => "reason" in out;

/** 그 토큰으로 디스코드에 요청하는 클라이언트. 재시도하지 않는다(사람이 다시 누른다) */
const restOf = (token: string): AppRest => new REST({ version: "10", timeout: TIMEOUT_MS, retries: 0 }).setToken(token);

/** 디스코드 요청의 실패. 401은 토큰이 틀린 것이다 */
function discordRefusal(error: unknown): Refusal {
  const status = (error as { status?: unknown } | null)?.status;
  if (status === 401) return { reason: "token-wrong", status };
  if (typeof status === "number") return { reason: "discord", status };
  const code = codeOf(error) ?? codeOf((error as { cause?: unknown } | null)?.cause) ?? (error as { name?: unknown } | null)?.name;
  return { reason: "discord", ...(typeof code === "string" && { detail: code }) };
}

const textOf = (value: unknown) => (typeof value === "string" && value ? value : null);

/** 앱 응답(GET /applications/@me)에서 첫 설정이 쓰는 것을 고른다. 앱 ID가 없으면 null. ownerId: 운영자 덮어쓰기(OWNER_ID) */
function foundApp(raw: unknown, ownerId: string | null): FoundApp | null {
  const data = (raw ?? {}) as Record<string, unknown>;
  const id = textOf(data.id);
  if (!id) return null;
  const owners = readAppOwners(raw);
  const operators = overrideIds(ownerId) ?? (owners ? operatorsOf(owners, "owner") : []);
  const icon = textOf(data.icon);
  const switches = switchesOf(data);
  return {
    app: {
      id,
      name: textOf(data.name) ?? id,
      iconUrl: icon ? `https://cdn.discordapp.com/app-icons/${id}/${encodeURIComponent(icon)}.webp?size=256` : null,
      operator: operators.map((one) => (owners ? nameOf(owners, one) : one)).join(", ") || null,
      team: textOf((data.team as Record<string, unknown> | null | undefined)?.name),
    },
    intents: switches && { ...switches, approval: needsApproval(data) },
    userInstall: userInstallOf(data),
    redirects: Array.isArray(data.redirect_uris) ? data.redirect_uris.filter((one) => typeof one === "string") : null,
    operatorIds: operators,
    raw: data,
  };
}

/** 앱 설정을 읽는다. 디스코드가 거절하거나 앱 ID 없이 답하면 까닭 */
async function readFound(rest: AppRest, ownerId: string | null): Promise<FoundApp | Refusal> {
  try {
    return foundApp(await rest.get(Routes.currentApplication()), ownerId) ?? { reason: "discord" };
  } catch (error) {
    return discordRefusal(error);
  }
}

/**
 * 봇 토큰을 확인하고 앱을 반환한다. 다른 자리의 값(앱 ID, 클라이언트 시크릿)을 넣은 것은 디스코드에 보내지 않고 알린다.
 * appId: 이 앱의 토큰만 받는다(null이면 아무 앱이나). connect: 테스트가 넘긴다
 */
async function checkToken(token: string, { appId = null, ownerId = null, connect = restOf }: { appId?: string | null; ownerId?: string | null; connect?: (token: string) => AppRest } = {}): Promise<FoundApp | Refusal> {
  if (!token) return { reason: "empty" };
  if (/^\d{17,20}$/.test(token)) return { reason: "looks-id" };
  if (/^[\w-]{32}$/.test(token)) return { reason: "looks-secret" };
  // 요청 헤더에 넣지 못하는 글자가 있으면 fetch가 토큰이 담긴 오류를 던진다
  if (!/^[\x21-\x7e]+$/.test(token)) return { reason: "token-wrong" };
  const out = await readFound(connect(token), ownerId);
  if (!refused(out) && appId && out.app.id !== appId) return { reason: "other-app" };
  return out;
}

/** 앱 설정의 스위치를 바꾸고 앱을 다시 읽어 반환한다. 디스코드의 승인이 필요한 인텐트는 바꾸지 않는다 */
async function changePermissions(token: string, want: Partial<Permissions>, { ownerId = null, connect = restOf }: { ownerId?: string | null; connect?: (token: string) => AppRest } = {}): Promise<FoundApp | Refusal> {
  const rest = connect(token);
  try {
    await changeSwitches(rest, want);
  } catch (error) {
    return discordRefusal(error);
  }
  return readFound(rest, ownerId);
}

/** 클라이언트 시크릿이 그 앱의 것인지 확인한다. 맞으면 null */
async function checkSecret(secret: string, clientId: string, http: DiscordHttp = discordHttp): Promise<Refusal | null> {
  if (!secret) return { reason: "empty" };
  if (secret.split(".").length === 3) return { reason: "looks-token" };
  const verdict = await checkClientSecret(http, { clientId, secret });
  if (verdict.kind === "ok") return null;
  if (verdict.kind === "wrong") return { reason: "secret-wrong", status: 401 };
  return { reason: "discord", ...(verdict.status !== null && { status: verdict.status }), ...(verdict.error && { detail: verdict.error }) };
}

/** 대시보드의 돌아올 주소가 개발자 포털에 등록되어 있는지 */
const redirectState = (redirects: string[] | null, url: string): RedirectState => (redirects === null ? "unknown" : redirects.includes(callbackOf(url)) ? "ok" : "missing");

/** 대시보드 주소의 모양 확인. 비우면 이 기기에서만 여는 주소 */
function readAddress(raw: string, port: number): AddressView | Refusal {
  if (!raw) return { url: `http://localhost:${port}`, port, kind: "local" };
  if (!URL.canParse(raw)) return { reason: "address-bad" };
  const url = new URL(raw);
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) return { reason: "address-bad" };
  if (url.pathname !== "/" || /[?#]/.test(raw)) return { reason: "address-path" };
  const kind = isLoopbackName(hostOf(url)) ? "local" : url.protocol === "https:" ? "https" : "lan";
  return { url: url.origin, port, kind };
}

/** 그 주소, 포트를 열 수 있는지 잠깐 열어 본다. 이 기기에 없는 주소 체계(IPv6가 꺼진 기기의 ::1)는 넘어간다 */
function tryListen(host: string, port: number): Promise<Refusal | null> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", (error) => {
      const code = codeOf(error);
      if (code === "EADDRINUSE") resolve({ reason: "port-used" });
      else if (code === "EACCES") resolve({ reason: "port-denied" });
      else resolve(null);
    });
    server.listen({ host, port, exclusive: true }, () => server.close(() => resolve(null)));
  });
}

/** 여는 자리: DASHBOARD_HOST(없으면 null), 컨테이너 안인지, 인증서 파일이 있는지 */
type Place = { envHost: string | null; container: boolean; certs: boolean };

/** 대시보드 주소와 포트를 기동과 같은 기준으로 확인한다. raw가 비었으면 이 기기에서만 연다. port가 null이면 포트로 쓸 숫자가 아니라는 뜻이다 */
async function checkAddress(raw: string, port: number | null, place: Place, { listen = tryListen, publicUrl = checkPublicUrl }: { listen?: typeof tryListen; publicUrl?: (url: string) => ReturnType<typeof checkPublicUrl> } = {}): Promise<AddressView | Refusal> {
  if (port === null || !Number.isInteger(port) || port < 1 || port > 65535) return { reason: "port-bad" };
  const address = readAddress(raw, port);
  if (refused(address)) return address;
  if (place.certs && address.kind !== "https") return { reason: "address-needs-https" };
  const verdict = await publicUrl(address.url);
  if (!verdict.open) return { reason: "address-public-http", detail: verdict.detail };
  for (const host of planBind({ ...place, url: address.url }).hosts) {
    const problem = await listen(host, port);
    if (problem) return problem;
  }
  return address;
}

export { checkToken, changePermissions, checkSecret, checkAddress, readAddress, foundApp, redirectState, refused };
export type { FoundApp, Place };
