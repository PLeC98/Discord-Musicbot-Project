// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 접속 정보 카드(운영자 패널 일반 탭): 봇 토큰, 클라이언트 시크릿, 대시보드 주소 묶음, 로그 언어. /api/admin/connection
// 토큰과 시크릿은 쓰기만 한다. 어느 응답으로도 내려가지 않고 저장한 시각과 끝 네 글자만 간다. 바꾸려면 최근 로그인이어야 하고, 토큰과 시크릿은 암호화된 화면에서만 받는다.
// 시크릿은 저장하면 바로, 토큰은 다시 시작한 뒤, 주소 묶음은 다시 시작한 뒤의 시험을 거쳐 적용된다(dashboard/address-trial)

import { isIP } from "node:net";
import express, { type NextFunction, type Request, type Response } from "express";
import config from "../../config/index.ts";
import { connectionProblem, isPreset, savedConnection } from "../../config/connection.ts";
import { updateConnection, withValues } from "../../config/connection-save.ts";
import { appIdOf } from "../../infra/app-id.ts";
import type { Connection } from "../../infra/connection-file.ts";
import { LOG_LANGUAGES, logLanguage } from "../../infra/log/language.ts";
import { asText } from "../../infra/log/log-text.ts";
import { isShuttingDown } from "../../infra/shutdown-state.ts";
import logger from "../../infra/log/logger.ts";
import { L } from "../../infra/log/text.ts";
import { PROJECT } from "../../infra/project-paths.ts";
import { messageOf } from "../../rules/error-kind.ts";
import { hostOf, isLoopbackName, parseCidrList } from "../../rules/net-address.ts";
import { bundlePreset, revertTrial, trialState } from "../address-trial.ts";
import { afterResponse } from "../after-response.ts";
import { inContainer } from "../bind-plan.ts";
import { checkAddress, checkSecret, checkToken, redirectState, refused, type FoundApp } from "../connection-checks.ts";
import type { Bundle, ConnectionRefusal, ConnectionView, SavedSecret } from "../contract/connection.ts";
import type { Refusal } from "../contract/setup.ts";
import { requireOwner } from "../middleware/require-owner.ts";
import { requireRecentLogin } from "../middleware/recent-login.ts";
import { checkPublicUrl } from "../plaintext.ts";
import { sendProblem } from "../problem.ts";
import { ranBy } from "../ran-by.ts";
import { tokenRejected } from "../status/gateway.ts";
import { findTlsFiles } from "../tls-files.ts";

const log = logger.child({ category: "dashboard" });

/** 디스코드와 네트워크에 물어 확인하는 함수. 테스트가 바꿔 넘긴다 */
type Checks = {
  token: (token: string, only: { appId: string }) => Promise<FoundApp | Refusal>;
  secret: (secret: string, clientId: string) => Promise<Refusal | null>;
  address: typeof checkAddress;
};
const REAL: Checks = { token: checkToken, secret: checkSecret, address: checkAddress };

type SecretName = "DISCORD_TOKEN" | "CLIENT_SECRET";

const bundleNow = (): Bundle => ({ url: config.dashboard.url, port: config.dashboard.port, host: config.dashboard.host ?? "", trustProxy: config.dashboard.trustProxy ?? "" });

function savedSecret(name: SecretName): SavedSecret | null {
  const saved = savedConnection();
  const value = saved?.values[name];
  return value && !isPreset(name) ? { last4: value.slice(-4), updatedAt: saved.savedAt[name] ?? null } : null;
}

/** 비밀을 보낸 화면이 암호화됐거나 이 기기에서 열렸는가. 브라우저가 연 주소를 그대로 알려 주는 Origin으로 정한다(Host는 프록시가 바꾼다). Origin이 없으면 받지 않는다 */
function sentSafely(req: Request): boolean {
  const from = URL.parse(req.get("origin") ?? "");
  return from !== null && (from.protocol === "https:" || isLoopbackName(hostOf(from)));
}
const requireSafe = (req: Request, res: Response, next: NextFunction) => (sentSafely(req) ? next() : void sendProblem(res, "connection-insecure"));

/** 새 주소를 시험하는 동안에는 다른 값을 바꾸지 않는다(되돌릴 때 무엇이 원래 값인지 흐려지지 않게) */
const requireSettled = (_req: Request, res: Response, next: NextFunction) => (trialState() ? void sendProblem(res, "connection-locked") : next());

const refuse = (res: Response, refusal: ConnectionRefusal) => sendProblem(res, "connection-check-failed", {}, { refusal });
const textIn = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** 인증서, 컨테이너처럼 이 기기에서 정해지는 것 */
const placeOf = (host: string) => ({
  envHost: host || null,
  container: inContainer(),
  certs: findTlsFiles({ envCert: config.dashboard.tlsCert, envKey: config.dashboard.tlsKey, root: PROJECT.userData, certsDir: PROJECT.certs }).files !== null,
});

/** 저장한다. 못 하면 까닭을 로그에 남기고 거절로 답한 뒤 false. 사용하지 못하는 연결 파일(다른 키로 잠김, 손상)은 되돌릴 수 있게 덮어쓰지 않는다 */
function store(res: Response, change: (saved: Connection) => Connection): boolean {
  // 디스코드에 확인하는 동안 봇이 꺼지기 시작했을 수 있다
  if (isShuttingDown()) {
    sendProblem(res, "bot-shutting-down");
    return false;
  }
  const locked = connectionProblem();
  try {
    if (!locked) {
      updateConnection(change);
      return true;
    }
    log.error({ sub: "admin" }, L.dashboard.connectionSaveFailed({ error: asText(locked) }));
  } catch (error) {
    log.error({ sub: "admin" }, L.dashboard.connectionSaveFailed({ error: messageOf(error) }));
  }
  sendProblem(res, "connection-save-failed");
  return false;
}

/** 응답을 보낸 뒤 봇을 다시 시작한다. 실행기 없이 켰으면 사람이 다시 시작해야 한다 */
function restartAfter(req: Request, res: Response) {
  const { restart } = req.app.locals;
  const by = ranBy(req);
  if (restart) afterResponse(res, () => restart(by, { announce: true }));
}

/** 묶음의 모양을 확인한다. 됐으면 저장할 모양으로 다듬은 묶음 */
async function readBundle(body: Record<string, unknown>, checks: Checks): Promise<Bundle | ConnectionRefusal> {
  const now = bundleNow();
  const host = textIn(body.host);
  const trustProxy = textIn(body.trustProxy);
  if (host && host !== "localhost" && !isIP(host)) return { reason: "host-bad" };
  const { rejected } = parseCidrList(trustProxy);
  if (rejected.length) return { reason: "proxy-bad", detail: rejected.join(", ") };
  const port = typeof body.port === "number" ? body.port : null;
  // 지금 이 봇이 열고 있는 포트는 열어 볼 수 없다
  const listen = port === now.port ? { listen: async () => null } : {};
  const publicUrl = config.dashboard.allowPlaintext ? async () => ({ open: true }) as const : checkPublicUrl;
  const address = await checks.address(textIn(body.url), port, placeOf(host), { ...listen, publicUrl });
  if (refused(address)) return address;
  return { url: address.url, port: address.port, host, trustProxy };
}

/** 새 주소의 돌아올 주소가 디스코드에 등록되지 않은 것이 분명한가. 디스코드가 답하지 않거나 목록을 알려 주지 않으면 넘어간다(시험이 가려낸다) */
async function redirectMissing(url: string, checks: Checks): Promise<boolean> {
  if (url === config.dashboard.url) return false;
  const app = await checks.token(config.discord.token, { appId: appIdOf() });
  return !refused(app) && redirectState(app.redirects, url) === "missing";
}

function createConnectionRouter(checks: Checks = REAL) {
  const router = express.Router();
  router.use(requireOwner);
  /** 봇이 이번 실행에서 접속한 뒤 토큰을 바꿨다(실행기가 없으면 사람이 다시 시작할 때까지 남는다) */
  let tokenWaiting = false;

  const view = (req: Request): ConnectionView => ({
    appId: appIdOf(),
    token: savedSecret("DISCORD_TOKEN"),
    secret: savedSecret("CLIENT_SECRET"),
    bundle: bundleNow(),
    preset: { token: isPreset("DISCORD_TOKEN"), secret: isPreset("CLIENT_SECRET"), bundle: bundlePreset(), logLanguage: isPreset("LOG_LANGUAGE") },
    tokenRejected: tokenRejected() && !tokenWaiting,
    tokenWaiting,
    canRestart: Boolean(req.app.locals.restart),
    trial: trialState(),
    logLanguage: { saved: savedConnection()?.values.LOG_LANGUAGE ?? null, now: logLanguage() },
  });

  router.get("/", (req, res) => res.json(view(req)));

  // 확인하는 동안 다른 요청이 새 주소를 저장했을 수 있어 저장하기 직전에 다시 본다
  const saveSecret = (res: Response, name: SecretName, value: string) => {
    if (trialState()) return void sendProblem(res, "connection-locked");
    return store(res, (saved) => ({ ...saved, appId: appIdOf(), values: withValues(saved.values, { [name]: value }), savedAt: { ...saved.savedAt, [name]: Date.now() } }));
  };

  router.put("/token", requireRecentLogin, requireSafe, requireSettled, async (req, res) => {
    if (isPreset("DISCORD_TOKEN")) return sendProblem(res, "connection-locked");
    const token = textIn(req.body?.value);
    const found = await checks.token(token, { appId: appIdOf() });
    if (refused(found)) return refuse(res, found);
    if (!saveSecret(res, "DISCORD_TOKEN", token)) return;
    tokenWaiting = true;
    log.warn({ sub: "admin" }, L.dashboard.connectionTokenSaved({ by: ranBy(req) }));
    restartAfter(req, res);
    res.json(view(req));
  });

  router.put("/secret", requireRecentLogin, requireSafe, requireSettled, async (req, res) => {
    if (isPreset("CLIENT_SECRET")) return sendProblem(res, "connection-locked");
    const secret = textIn(req.body?.value);
    const problem = await checks.secret(secret, appIdOf());
    if (problem) return refuse(res, problem);
    if (!saveSecret(res, "CLIENT_SECRET", secret)) return;
    log.warn({ sub: "admin" }, L.dashboard.connectionSecretSaved({ by: ranBy(req) }));
    res.json(view(req));
  });

  router.put("/bundle", requireRecentLogin, requireSettled, async (req, res) => {
    if (bundlePreset()) return sendProblem(res, "connection-locked");
    const bundle = await readBundle((req.body ?? {}) as Record<string, unknown>, checks);
    if ("reason" in bundle) return refuse(res, bundle);
    const now = bundleNow();
    if ((Object.keys(now) as (keyof Bundle)[]).every((key) => now[key] === bundle[key])) return sendProblem(res, "nothing-to-save");
    if (await redirectMissing(bundle.url, checks)) return refuse(res, { reason: "redirect-missing" });
    if (trialState()) return sendProblem(res, "connection-locked");
    const by = ranBy(req);
    if (!store(res, (saved) => ({ ...saved, trial: { bundle, by, begun: false } }))) return;
    log.warn({ sub: "admin" }, L.dashboard.connectionBundleSaved({ url: bundle.url, port: bundle.port, by }));
    restartAfter(req, res);
    res.json(view(req));
  });

  // 되돌리기는 원래 주소로 돌아가는 쪽이라 최근 로그인을 보지 않는다
  router.delete("/trial", (req, res) => {
    if (trialState() && !revertTrial(L.dashboard.addressTrialCancelled({ by: ranBy(req) }), (restart) => afterResponse(res, restart))) return void sendProblem(res, "connection-save-failed");
    res.json(view(req));
  });

  router.put("/log-language", requireSettled, (req, res) => {
    const language = textIn(req.body?.value);
    if (!(LOG_LANGUAGES as readonly string[]).includes(language)) return sendProblem(res, "nothing-to-save");
    if (isPreset("LOG_LANGUAGE")) return sendProblem(res, "connection-locked");
    if (!store(res, (saved) => ({ ...saved, values: withValues(saved.values, { LOG_LANGUAGE: language }) }))) return;
    log.info({ sub: "admin" }, L.dashboard.connectionLogLanguageSaved({ language, by: ranBy(req) }));
    res.json(view(req));
  });

  return router;
}

const connectionRouter = createConnectionRouter();

export { connectionRouter, createConnectionRouter };
export type { Checks };
