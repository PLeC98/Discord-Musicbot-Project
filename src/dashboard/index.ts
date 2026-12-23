// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

import config from "../config/index.ts";
import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "dashboard" });
import express, { type Express as App, type RequestHandler, type Response } from "express";
import type { BotContext } from "../app/bot-context.ts";
import session from "express-session";
import cors from "cors";
import path from "path";
import fs from "fs";

import { createCorsOptions } from "./cors.ts";
import { bodyLimit, closeOnUnreadBody, continueBody } from "./body-limit.ts";
import { SqliteSessionStore } from "./session-store.ts";
import { dropDuplicateCookie, sessionCookieName } from "./cookies.ts";
import * as sessionRequests from "./session-requests.ts";
import { onOperatorsChanged } from "../usecases/app-owners.ts";
import { requireSameAccount } from "./middleware/same-account.ts";
import { issueCsrfToken, requireCsrfToken } from "./middleware/csrf.ts";
import { securityHeaders } from "./middleware/security-headers.ts";
import { bootMark } from "./middleware/boot-mark.ts";
import { errorHandler, notFoundJson } from "./middleware/error-handler.ts";
import type { Server } from "node:http";
import type { X509Certificate } from "node:crypto";
import { createServer, listenAll } from "./binding.ts";
import { codeOf, messageOf } from "../rules/error-kind.ts";
import { createAuthRouter } from "./routes/auth.ts";
import { clientFreshness, freshnessWarning } from "./client-freshness.ts";
import { withGuildName } from "./routes/ai-log.ts";
import { ADMIN_MOUNTS } from "./routes/admin-mounts.ts";
import { requireOwner } from "./middleware/require-owner.ts";
import * as aiLogStream from "./ai-log-stream.ts";
import * as aiRequests from "../store/ai-requests.ts";
import { sessionSecret } from "../store/secrets.ts";
import { startClientSecretCheck } from "./client-secret-check.ts";
import { onTunablesChanged } from "../config/tunables-changed.ts";
import { createGuildsRouter } from "./routes/guilds.ts";
import { identityRouter } from "./routes/identity.ts";
import { appEmojisRouter } from "./routes/app-emojis.ts";
import { createLoginDevicesRouter, endAllSessions } from "./routes/login-devices.ts";
import { createGuildLayoutRouter } from "./routes/guild-layout.ts";
import { noteDevice } from "./login-devices.ts";
import * as geoip from "./geoip.ts";
import { publicAppearanceRouter } from "./routes/appearance.ts";
import { publicLoginBackgroundRouter } from "./routes/login-background-public.ts";
import * as loginBackground from "./login-background/runner.ts";
import { startEncoderCheck } from "./login-background/encoders.ts";
import { registerStages } from "./login-background/stages.ts";
import { createInviteRouter } from "./routes/invite.ts";
import { sweepUploads } from "./archive-uploads.ts";
import type { PlayerStream } from "./player-stream.ts";
import { problemsRouter, sendProblem } from "./problem.ts";
import { isShuttingDown } from "../infra/shutdown-state.ts";
import { CSRF_TOKEN_MAX, limiter, signedInLogout, unlimited } from "./rate-limits.ts";
import { startStatus } from "./status/index.ts";
import { countServer } from "../infra/upload-meter.ts";
import { PROJECT } from "../infra/project-paths.ts";
import { precompressed } from "./precompressed.ts";
import { requestTurns } from "./request-turns.ts";
import { clientIp, trustProxy } from "./client-ip.ts";
import { warnGate } from "./warn-gate.ts";
import { browserSide, strictTransport } from "./browser-side.ts";
import { hostCheck } from "./host-check.ts";
import { checkPublicUrl, plaintextGate, siblingCookieNote } from "./plaintext.ts";
import { htmlPage } from "./html-page.ts";
import { bindLine, bindNotes, inContainer, planBind, reachableAddresses, scopeOf, widenedNote, type BindPlan } from "./bind-plan.ts";
import { isLoopbackName } from "../rules/net-address.ts";
import { callbackOf } from "../rules/login-callback.ts";
import { beginTrial, openBundle, openUrls, trialOpened, trialUrl } from "./address-trial.ts";
import { checkTls, findTlsFiles, rotateTicketKeys, tlsOptions, watchExpiry, worldReadable, type TlsFiles } from "./tls-files.ts";
import { L } from "../infra/log/text.ts";
import type { LogText } from "../infra/log/log-text.ts";

/** 조립이 넘기는 것. sessionMiddleware, clientDist(빌드한 화면)는 테스트가 바꿔 넘긴다 */
type AppDeps = { stream: PlayerStream; deployCommands: Express.Locals["deployCommands"]; restart?: Express.Locals["restart"]; sessionMiddleware?: RequestHandler; clientDist?: string };

/** 신뢰하는 프록시를 설정한다(dashboard/client-ip). 내부 주소는 자동으로, 공인 IP의 원격 프록시는 DASHBOARD_TRUST_PROXY로 신뢰한다. 거부한 값과 필요 없는 값은 기동 로그용으로 반환한다 */
function applyTrustProxy(app: App, value: string) {
  const { trust, accepted, inside, rejected } = trustProxy(value);
  app.set("trust proxy", (addr: string) => trust(addr));
  return { accepted, inside, rejected };
}

/** 신뢰하는 프록시 설정 결과의 기동 로그 */
function logTrustProxy({ accepted, inside, rejected }: Pick<ReturnType<typeof trustProxy>, "accepted" | "inside" | "rejected">) {
  if (rejected.length) log.warn(L.dashboard.trustProxyRejected({ values: rejected.join(", ") }));
  if (inside.length) log.info(L.dashboard.trustProxyInsideRedundant({ addresses: inside.join(", ") }));
  if (accepted.length) log.info(L.dashboard.trustProxyAccepted({ proxies: accepted.join(", ") }));
}

// 로그인 세션. SQLite 저장소이고 서명 비밀은 SECRETS_KEY에서 파생하므로 다시 시작해도 로그인이 유지된다.
// 쿠키 이름이 요청마다 달라(HTTPS면 __Host-) 같은 저장소를 쓰는 express-session 미들웨어 둘을 만들어 고른다.
// express-session은 만들 때마다 저장소의 generate를 덮어쓰므로 두 미들웨어의 설정은 이름 말고는 같아야 한다.
// 쿠키의 Secure와 createdOverHttps는 세션을 만들 때 브라우저 쪽 판정(req.secure)으로 정한다. "auto"는 소켓이 TLS면 프록시가 http라고 알려도 Secure를 붙여 평문 브라우저가 쿠키를 받지 않는다.
// 다른 쪽 이름으로 만든 세션은 받지 않는다(평문에서 가로챈 id를 HTTPS 요청에 쓰지 못하게). 받지 않은 세션은 지우고 새 세션으로 바꾼다. createdOverHttps가 없는 세션은 평문으로 만든 것으로 본다
// store, secret은 테스트가 넘긴다
function createSessionMiddleware({ store = new SqliteSessionStore(), secret = sessionSecret() }: { store?: SqliteSessionStore; secret?: string } = {}): RequestHandler {
  const options = {
    secret,
    store,
    resave: false,
    saveUninitialized: false,
    // 세션이 있는 응답마다 만료 기한을 늘린 쿠키를 다시 보낸다. 세션을 바꾸지 않는 요청만 오는 동안에도 쿠키가 만료되지 않게 한다
    rolling: true,
    cookie: {
      httpOnly: true,
      // 세션을 만들 때 브라우저 쪽 판정으로 덮어쓴다(아래 generate). http://localhost 같은 평문에서는 Secure가 빠져서 로컬 테스트가 그대로 된다
      secure: "auto" as const,
      sameSite: "lax" as const,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    },
  };
  const secure = session({ ...options, name: sessionCookieName(true) });
  const plain = session({ ...options, name: sessionCookieName(false) });
  const generate = store.generate;
  store.generate = (req) => {
    generate.call(store, req);
    req.session.cookie.secure = req.secure;
    req.session.createdOverHttps = req.secure;
  };
  // 같은 이름의 세션 쿠키가 둘 이상이면 받지 않는다(dashboard/cookies). 심은 쪽이 할 수 있는 것은 피해자를 로그아웃시키는 것까지다
  const duplicates = warnGate();
  return (req, res, next) => {
    if (dropDuplicateCookie(req, sessionCookieName(req.secure))) {
      const verdict = duplicates(clientIp(req));
      if (verdict === "warn") log.warn(L.dashboard.duplicateSessionCookie({ ip: clientIp(req) }));
      else if (verdict === "cap") log.warn(L.dashboard.duplicateSessionCookieMuted());
    }
    return (req.secure ? secure : plain)(req, res, (err?: unknown) => {
      if (err || !req.session || (req.session.createdOverHttps === true) === req.secure) return next(err);
      const how = req.secure ? L.dashboard.sessionPlainToHttps() : L.dashboard.sessionHttpsToPlain();
      log.info(L.dashboard.sessionSchemeDropped({ how, user: req.session.user?.id ?? null }));
      req.session.regenerate((e) => next(e));
    });
  };
}

// 상태를 바꾸지 않는 메서드
const READ_ONLY = new Set(["GET", "HEAD", "OPTIONS"]);

// 빌드한 화면 파일(assets/ 아래)은 이름이나 경로에 내용 해시, 버전이 붙어 바뀌면 이름도 바뀐다. 한 해 동안 재검증 없이 쓰게 한다(글꼴, 스크립트, 스타일, 이모지 이미지).
// index.html처럼 이름이 고정된 파일은 매번 바뀌었는지 서버에 확인한다(그래야 새 빌드의 새 이름을 받는다)
const ASSETS = /[\\/]assets[\\/]/;
// 공개 요청 제한에서 건너뛰는 경로(아래에서 따로 센다)와, 그중 세션 미들웨어 앞에서 응답하는 공개 경로. Express처럼 대소문자와 끝의 /를 가리지 않는다
const COUNTED_LATER = /^\/(?:api|auth)(?:\/|$)/i;
const PUBLIC_API = /^\/api\/login-background\/?$/i;
function cacheAssets(res: Response, file: string) {
  res.setHeader("Cache-Control", ASSETS.test(file) ? "public, max-age=31536000, immutable" : "no-cache");
}

/**
 * 화면 파일과 SPA 폴백. 세션보다 앞에 둔다. 세션 스토어(SQLite)가 죽어도 앱 껍데기는 떠서 오류를 화면에 표시할 수 있어야 한다(세션 뒤에 두면 CSS, JS까지 500이라 백지가 된다).
 * 빌드가 있는지는 요청 때 본다. 봇을 켠 뒤 빌드해도 다시 시작하지 않고 보인다
 */
function serveScreen(app: App, clientDist: string) {
  const indexHtml = path.join(clientDist, "index.html");
  // 첫 설정 화면은 설정 서버(app/setup)만 연다. 끝난 뒤 옛 주소를 새로고침하면 여기로 온다
  app.get("/setup.html", (_req, res) => res.redirect("/"));
  // 빌드할 때 만들어 둔 압축본(.br, .gz)을 먼저 내고, 없거나 받을 수 없으면 원본을 낸다
  const files = [precompressed(clientDist, cacheAssets), express.static(clientDist, { setHeaders: cacheAssets })];
  // /api, /auth에는 화면 파일이 없다. 디스크 확인(비동기)을 거치면 requestTurns가 나눈 요청이 다시 한 차례에 몰린다
  for (const serve of files) app.use((req, res, next) => (COUNTED_LATER.test(req.path) ? next() : serve(req, res, next)));
  app.get("/{*path}", (req, res, next) => {
    if (COUNTED_LATER.test(req.path)) return next();
    if (!fs.existsSync(indexHtml)) return res.type("html").send(htmlPage(req, (T) => T.pages.notBuilt));
    res.sendFile(indexHtml, { headers: { "Cache-Control": "no-cache" } });
  });
}

/** 공개 주소를 기준으로 판단하는 미들웨어를 만든다. 새 주소의 시험이 끝나 공개 주소가 바뀌면 다시 만든다 */
function followUrls(make: (urls: readonly string[]) => RequestHandler): RequestHandler {
  let made = "";
  let run: RequestHandler;
  return (req, res, next) => {
    const urls = openUrls();
    const key = `${trialUrl() ?? ""} ${urls.join(" ")}`;
    if (key !== made) [made, run] = [key, make(urls)];
    return run(req, res, next);
  };
}

// 시험하는 동안에는 HSTS를 붙이지 않는다. 원래 주소가 같은 호스트의 http면 되돌린 뒤 브라우저가 그리로 가지 못한다
const hsts = ([url]: readonly string[]): RequestHandler => (trialUrl() ? (_req, _res, next) => next() : strictTransport(url));

// 미들웨어 등록만 하고 listen은 하지 않는다. 등록 순서 자체를 지켜야 해서(정적 에셋이
// 세션보다 앞, 오류 핸들러가 맨 뒤) 테스트가 실제 앱을 임의 포트에 열어 검증한다.
// sessionMiddleware: 로그인 세션. 기본은 SQLite 세션이고, 테스트가 저장소가 죽은 상태를 넘긴다
// deployCommands: 슬래시 명령 등록(운영자의 재등록 버튼), restart: 봇 다시 시작(실행기로 켰을 때만). 조립이 넘긴다
function createApp(bot: BotContext, { stream, deployCommands, restart = null, sessionMiddleware = createSessionMiddleware(), clientDist = PROJECT.dashboardDist }: AppDeps) {
  const app = express();

  // X-Forwarded-*는 신뢰하는 홉이 보낸 것만 읽는다(내부 주소, DASHBOARD_TRUST_PROXY). 사용자 IP는 dashboard/client-ip의 clientIp
  applyTrustProxy(app, openBundle().trustProxy);
  // req.secure, req.protocol을 브라우저 쪽 판정으로 바꾼다. 이것을 읽는 쿠키, 세션, 평문 경고보다 앞에 둔다
  app.use(followUrls(browserSide));
  app.disable("x-powered-by"); // 서버 스택을 광고하지 않는다

  // 본문을 다 받지 않은 채 응답하면 연결을 닫는다(응답 헤더를 쓸 때 판단하므로 맨 앞에 둔다)
  app.use(closeOnUnreadBody);
  // 소켓의 마지막 요청을 기록한다(세션이 끝나 소켓을 닫을 때 keep-alive의 다음 요청을 건드리지 않게 한다). 정적 파일 미들웨어보다 앞에 둔다
  app.use(sessionRequests.noteSocket);
  // 몰려온 요청을 나눠 처리한다. 부하가 큰 미들웨어보다 앞에 둔다
  app.use(requestTurns());
  app.use(securityHeaders);
  app.use(bootMark);
  app.use(followUrls(hsts));
  // 허용하지 않은 호스트로 온 요청(DNS 리바인딩)을 막는다. 정적 파일, 세션보다 앞에 둔다
  app.use(followUrls(hostCheck));
  // 인터넷 평문 접속은 모든 응답을 안내로 바꾼다(DASHBOARD_ALLOW_PLAINTEXT로만 푼다). 정적 파일, 세션보다 앞에 둔다
  app.use(plaintextGate(config.dashboard.allowPlaintext));
  // 로그인 없이 받는 경로(오류 설명, 파비콘, 로그인 배경, 화면 폴백)의 요청 제한. 세션 전이라 IP로 센다. /api, /auth는 아래에서 따로 센다
  // (세션 앞에서 응답하는 /api의 공개 경로와, 아래 CORS가 먼저 응답하는 OPTIONS는 여기서 센다). 빌드한 화면 파일(assets/)은 브라우저가 캐시하고 이모지 선택기가 이미지를 한 장씩 많이 다운로드하므로 세지 않는다
  app.use(limiter(() => config.dashboard.rateLimit.publicMax, { byIp: true, skip: (req) => (COUNTED_LATER.test(req.path) && !PUBLIC_API.test(req.path) && req.method !== "OPTIONS") || ASSETS.test(req.path) }));

  // 오류 코드의 설명(type의 주소). 화면(SPA) 폴백보다 앞에 둔다
  app.use(problemsRouter);
  // 파비콘, 매니페스트(로그인 없이). 화면 폴백보다 앞에 둔다
  app.use(publicAppearanceRouter);
  // 로그인 배경 정보, 파일(로그인 없이). 화면 폴백보다 앞에 둔다
  app.use(publicLoginBackgroundRouter);

  serveScreen(app, clientDist);

  app.use(followUrls(([url]) => cors(createCorsOptions(url, { allowDevOrigin: config.dashboard.devOrigin }))));
  app.use(sessionMiddleware);
  // 로그인한 요청을 그 세션에 묶는다(세션이 끝나면 진행 중인 요청을 멈춘다, 끝난 세션과 로그인하지 않은 세션은 저장하지 않는다)
  app.use(sessionRequests.bind);

  // 요청 제한. 사용자별로 세려고 세션 뒤에 두고, 기기 기록, CSRF 검사, 본문 읽기보다는 앞에 둔다(제한에 걸린 요청은 뒤쪽 처리를 하지 않는다)
  const rl = config.dashboard.rateLimit;
  // 일반 API. 정상 사용(폴링 12/분, 플레이리스트 1요청)을 넉넉히 넘는 값. 로그인한 요청의 SSE 연결, 볼륨, 곡 추가 입력란의 검색, 앨범 아트, CSRF 토큰 발급은 뺀다(rate-limits)
  app.use(
    "/api",
    limiter(() => rl.apiMax, { skip: unlimited }),
  );
  // CSRF 토큰 발급은 따로 센다(일반 한도가 차도 발급하되 무제한은 아니게 한다)
  app.use(
    "/api/csrf-token",
    limiter(() => CSRF_TOKEN_MAX),
  );
  // 로그인/OAuth. IP로 센다. 로그인한 사용자의 로그아웃은 뺀다
  app.use(
    "/auth",
    limiter(() => rl.authMax, { windowOf: () => rl.authWindowMs, byIp: true, skip: signedInLogout }),
  );

  // 로그인한 기기 기록(마지막 활동, IP). 몇 분 간격으로만 기기 기록 표에 다시 쓴다
  app.use(noteDevice);
  // 탭이 알고 있는 사용자와 세션의 사용자가 다르면 409를 반환한다(다른 탭에서 다른 계정으로 로그인한 경우). CSRF 검사보다 앞에 둔다
  app.use(requireSameAccount);
  app.get("/api/csrf-token", issueCsrfToken);
  app.use(requireCsrfToken);
  // 종료 중이면 상태를 바꾸는 요청을 받지 않는다(새 재생, 참가를 시작하지 않는다). 로그인, CSRF 검사가 먼저다
  app.use("/api", (req, res, next) => (isShuttingDown() && !READ_ONLY.has(req.method) ? sendProblem(res, "bot-shutting-down") : next()));
  // 운영자 패널 공통 권한 검사. 하위 라우터마다 운영자 검사를 하지만, 누락된 라우터가 없도록 여기서도 한 번 막는다. 본문을 읽기 전에 둔다(큰 본문 경로는 모두 운영자 패널이다)
  app.use("/api/admin", requireOwner);
  // 앱 이모지 쓰기(GET이 아닌 요청)도 운영자 전용이므로 본문을 읽기 전에 검사한다(라우트의 검사는 그대로 유지한다)
  app.use("/api/app-emojis", (req, res, next) => (["GET", "HEAD", "OPTIONS"].includes(req.method) ? next() : requireOwner(req, res, next)));
  // 검사를 모두 통과한 요청만 본문을 받는다: 100-continue를 기다리면 이제 100을 보내고, JSON을 파싱한다
  app.use(continueBody);
  app.use(bodyLimit());

  // 라우트에서 디스코드 클라이언트, 플레이어, 패널을 쓸 수 있게 한다
  app.locals.bot = bot;
  app.locals.deployCommands = deployCommands;
  app.locals.stream = stream;
  app.locals.restart = restart;

  // 로그인 관련(/auth/login, /auth/callback, /auth/logout)
  app.use("/auth", createAuthRouter());

  // API 라우트. 운영자 패널은 ADMIN_MOUNTS 목록대로 마운트한다
  for (const [at, router] of ADMIN_MOUNTS) app.use(at, router);
  app.use("/api/guilds", createGuildsRouter({ stream }));
  app.use("/api/invite", createInviteRouter());
  app.use("/api/app-emojis", appEmojisRouter);

  // 지금 로그인한 사용자(/api/me), 로그인 전 화면이 쓰는 봇의 공개 정보(/api/bot)
  app.use("/api/me/devices", createLoginDevicesRouter({ places: geoip }));
  app.use("/api", createGuildLayoutRouter({ stream }), identityRouter);

  app.use(notFoundJson);
  app.use(errorHandler);

  return app;
}

/** 이전 실행에 연 범위(dashboard/bind-plan의 scopeOf)를 적어 두는 파일. 넓어졌으면 기동 로그가 알린다 */
const SCOPE_FILE = path.join(PROJECT.database, "dashboard-scope.json");

function readScope(file: string): string | null {
  try {
    const saved = JSON.parse(fs.readFileSync(file, "utf8")) as { scope?: unknown };
    return typeof saved.scope === "string" ? saved.scope : null;
  } catch (error) {
    if (codeOf(error) !== "ENOENT") log.warn(L.dashboard.exposureReadFailed({ file, error: messageOf(error) }));
    return null;
  }
}

function writeScope(file: string, scope: string) {
  try {
    fs.writeFileSync(file, JSON.stringify({ scope }));
  } catch (error) {
    log.warn(L.dashboard.exposureWriteFailed({ error: messageOf(error) }));
  }
}

/**
 * 대시보드를 연다: 인터넷 평문 공개 주소면 열지 않고, 열 주소를 정해(dashboard/bind-plan) 열고, 연 주소와 진단을 남긴다.
 * 못 열면 봇은 대시보드 없이 돈다. 연 서버를 반환한다. scopeFile: 연 범위를 적는 파일(테스트가 임시 폴더로 바꾼다)
 */
async function openDashboard(app: App, { scopeFile = SCOPE_FILE, container = inContainer(), certsDir = PROJECT.certs }: { scopeFile?: string; container?: boolean; certsDir?: string } = {}): Promise<Server[]> {
  const { allowPlaintext } = config.dashboard;
  const { url, port, host } = openBundle();
  const tls = loadTls(certsDir);
  if (tls === "error") return [];
  // 인증서 파일로 열면 봇 포트는 TLS만 받아 그 포트로 오는 평문이 없고, 공개 주소도 https다
  if (!tls && !(await plainUrlAllowed(url, allowPlaintext))) return [];
  const plan = planBind({ envHost: host || null, url, container, certs: Boolean(tls) });
  const opened = await listenAll(() => createServer(app, tls ? tls.options : undefined), plan.hosts, port);
  if (!opened.servers.length) return [];
  // 봇 상태 탭의 업로드에 대시보드가 보낸 양을 넣는다
  for (const server of opened.servers) countServer(server);
  log.info(bindLine(plan, opened.hosts, port, tls ? "https" : "http"));
  try {
    if (tls) {
      logTls(tls);
      rotateTicketKeys(opened.servers);
    }
    logOpened(plan, scopeFile, container, tls ? "https" : "http");
  } catch (error) {
    log.warn(L.dashboard.bootDiagnosisWriteFailed({ error: messageOf(error) }));
  }
  return opened.servers;
}

/** 기동 시 공개 주소 검사(dashboard/plaintext). 인터넷 평문이면 error를 남기고 false. 평문 도메인 이름의 쿠키 심기 안내는 평문 허용과 상관없이 남긴다 */
async function plainUrlAllowed(url: string, allowPlaintext: boolean) {
  const sibling = siblingCookieNote(url);
  if (sibling) log.warn(sibling);
  if (allowPlaintext) {
    log.warn(L.dashboard.plaintextAllowed());
    return true;
  }
  const verdict = await checkPublicUrl(url);
  if (!verdict.open) {
    log.error(L.dashboard.plaintextRefused({ url, detail: verdict.detail }));
    return false;
  }
  if (verdict.note) log.warn(verdict.note);
  return true;
}

type LoadedTls = { files: TlsFiles; options: ReturnType<typeof tlsOptions>; leaf: X509Certificate; notes: Array<{ level: "info" | "warn"; text: LogText }> };

/** 연 뒤: 쓴 인증서와 기한, 확인에서 나온 warn. 하루 한 번 남은 기한을 다시 계산한다 */
function logTls(tls: LoadedTls) {
  log.info(L.dashboard.tlsInUse({ cert: tls.files.from === "env" ? tls.files.cert : null, validTo: tls.leaf.validTo }));
  for (const note of tls.notes) log[note.level](note.text);
  watchExpiry(tls.leaf, tls.files.from);
}

/** 인증서 파일을 찾아 확인한다(dashboard/tls-files). 없으면 null, 문제가 있으면 원인을 error로 남기고 "error"(대시보드를 열지 않는다) */
function loadTls(certsDir: string): LoadedTls | null | "error" {
  const { tlsCert, tlsKey } = config.dashboard;
  const { url } = openBundle();
  const found = findTlsFiles({ envCert: tlsCert, envKey: tlsKey, root: PROJECT.userData, certsDir });
  if (found.error) {
    log.error(L.dashboard.tlsFilesRefused({ reason: found.error }));
    return "error";
  }
  if (!found.files) return null;
  const parsed = new URL(url);
  // 끝의 점까지 제거하고 검사한다(https://localhost.도 이 기기 주소다)
  const host = parsed.hostname
    .replace(/^\[(.*)\]$/, "$1")
    .replace(/\.$/, "")
    .toLowerCase();
  if (parsed.protocol !== "https:" || isLoopbackName(host)) {
    log.error(L.dashboard.tlsWithoutHttpsUrl({ url }));
    return "error";
  }
  let certPem: string;
  let keyPem: string;
  try {
    certPem = fs.readFileSync(found.files.cert, "utf8");
    keyPem = fs.readFileSync(found.files.key, "utf8");
  } catch (error) {
    log.error(L.dashboard.tlsReadFailed({ error: messageOf(error) }));
    return "error";
  }
  const checked = checkTls({ certPem, keyPem, urlHost: host, keyWorldReadable: worldReadable(found.files.key) });
  if (!checked.ok) {
    for (const why of checked.errors) log.error(L.dashboard.tlsCertificate({ why }));
    log.error(L.dashboard.tlsProblemRefused());
    return "error";
  }
  return { files: found.files, options: tlsOptions(certPem, keyPem), leaf: checked.leaf, notes: checked.notes };
}

/** 연 뒤의 기동 진단: 넓어진 범위, 연 범위에 따른 안내, 콜백 주소, 화면 빌드, 개발 모드 */
function logOpened(plan: BindPlan, scopeFile: string, container: boolean, scheme: "http" | "https") {
  const { url, port, host } = openBundle();
  const widened = widenedNote(readScope(scopeFile), plan);
  for (const note of [...(widened ? [widened] : []), ...bindNotes(plan, { url, port, envHost: host || null, container, scheme, reachable: reachableAddresses() })]) log[note.level](note.text);
  writeScope(scopeFile, scopeOf(plan));
  // 로그인이 디스코드 승인 화면에서 막히면(콜백 주소 미등록) 봇은 알 길이 없다. 등록할 주소를 늘 보여 준다
  log.info(L.dashboard.oauthRedirectHint({ url: callbackOf(url) }));
  // 기동 준비(app/startup-prepare) 단계에서 빌드하지 못했으면 기존 화면이 새 서버와 어긋난다
  const stale = freshnessWarning(clientFreshness(PROJECT.dashboardDist, PROJECT.root));
  if (stale) log.warn(stale);
  // 평상시 실행과 다른 상태로 떠 있다는 것은 드러나 있어야 한다
  if (config.dashboard.devOrigin) log.warn(L.dashboard.devOriginAllowed());
}

/** 대시보드를 띄운다. app과 함께 대시보드 밖(계정 삭제)이 쓰는 훅을 반환한다. endSessions: 해당 사용자의 모든 로그인 세션을 끝내고 끝낸 수 */
function startDashboard(bot: BotContext, { stream, deployCommands, restart = null }: AppDeps) {
  // 저장해 둔 새 주소가 있으면 이번 실행은 그 주소로 연다
  beginTrial(restart);
  const sessionStore = new SqliteSessionStore();
  const app = createApp(bot, { stream, deployCommands, restart, sessionMiddleware: createSessionMiddleware({ store: sessionStore }) });
  // 봇 상태 탭의 측정, 최근 15분, 게이트웨이 재연결은 화면을 열기 전부터 모은다
  startStatus(bot);
  // 로그인 배경: 쓸 수 있는 인코더를 뒤에서 테스트하고, 봇이 꺼질 때 하던 단계, 남은 단계를 이어서 한다
  startEncoderCheck();
  registerStages();
  loginBackground.resume();
  // 백업 불러오기: 꺼지기 전에 올려 두고 불러오지 않은 파일을 치운다
  sweepUploads();
  // AI 리퀘스트 로그: 새 기록을 SSE 연결로 보낸다(서버 이름을 붙여). 저장 용량을 줄이면 곧바로 맞춘다
  aiLogStream.start(withGuildName((id) => bot.client.guilds.cache.get(id)?.name ?? id));
  // IP 위치 DB: 자동 업데이트면 새 버전을 다운로드한다(로그인한 기기의 위치)
  geoip.start();
  // 운영자에서 빠진 사람의 운영자 스트림(실시간 로그, AI 로그)을 끊는다
  onOperatorsChanged(() => sessionRequests.closeRevokedStreams());
  onTunablesChanged(() => {
    aiLogStream.syncHeartbeat();
    if (aiRequests.isOpen()) aiRequests.rotate(config.aiLog.maxBytes);
  });

  logTrustProxy(trustProxy(openBundle().trustProxy));
  // CLIENT_SECRET이 맞는지 디스코드에 확인한다(틀리면 아무도 로그인하지 못한다). 기다리지 않는다
  void startClientSecretCheck();
  openDashboard(app).then(
    (servers) => trialOpened(servers.length > 0),
    (error: unknown) => {
      log.error(L.dashboard.startFailed({ error: messageOf(error) }));
      trialOpened(false);
    },
  );

  return { app, endSessions: (userId: string) => endAllSessions(sessionStore, userId) };
}

export { startDashboard, openDashboard, createApp, createSessionMiddleware };
