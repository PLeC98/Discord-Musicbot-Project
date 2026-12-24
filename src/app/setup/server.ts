// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 첫 설정 화면을 여는 서버. 누가 여는지 확인하기 전에 열리므로 이 기기에서만, 실행마다 다른 포트로 열고 일회용 코드를 요구한다.
// 코드 없이는 화면 파일 말고 아무것도 답하지 않는다. 다른 기기에서 여는 것은 터널(app/setup/tunnel)의 호스트 이름을 넣은 동안만 받는다.
// 리버스 프록시가 바깥 요청을 넘기는 대시보드 포트와 겹치지 않고, DB를 열지 않으며, 쿠키도 CORS도 없다

import crypto from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import express, { type NextFunction, type Request, type Response } from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import { faviconPng } from "../../dashboard/appearance.ts";
import { createServer } from "../../dashboard/binding.ts";
import { FAVICON_SIZES } from "../../dashboard/contract/appearance.ts";
import { RECOMMENDED, type Basics, type LanguageChoice, type Permissions, type Refusal, type SetupView } from "../../dashboard/contract/setup.ts";
import { securityHeaders } from "../../dashboard/middleware/security-headers.ts";
import { precompressed } from "../../dashboard/precompressed.ts";
import { acceptedTags, availableLanguages, matchLanguage, type Language } from "../../rules/languages.ts";
import type { Draft } from "./draft.ts";

/** 요청 본문의 상한. 가장 긴 값은 토큰(70자 안팎)과 주소다 */
const BODY_LIMIT = "8kb";
/** 틀린 코드가 이 횟수만큼 들어오면 터널을 닫는다 */
const WRONG_CODES_MAX = 20;
/** 한 사람이 1분에 보낼 수 있는 요청 수. 화면을 처음 열 때 받는 파일 수십 개와 상태 조회를 더해도 넉넉하다 */
const REQUESTS_MAX = 600;
/** 코드 없이 받는 화면 파일 */
const SCREEN_FILES = /^\/(?:assets\/(?!.*\.\.)[\w./-]+|theme-boot\.js)$/;

/**
 * draft: 정하는 중인 값. dist: 빌드한 화면. asked: 터미널에서 고른 진행 언어(고르지 않았으면 null), fallback: 브라우저 언어를 쓸 수 없을 때의 진행 언어.
 * languages, logLanguages: 봇 기본 언어와 로그 언어로 고를 언어, logSettled: 로그 언어를 환경 변수로 정했다, starts: 저장한 뒤 봇이 이어서 켜진다
 */
type ServerDeps = { draft: Draft; dist: string; asked: Language | null; fallback: Language; languages: readonly LanguageChoice[]; logLanguages: readonly LanguageChoice[]; logSettled: boolean; defaultPort: number; starts: boolean };
/** host: 터널의 호스트 이름, onAbuse: 틀린 코드가 WRONG_CODES_MAX번 왔다 */
type Tunnel = { host: string; onAbuse: () => void };

const hash = (text: string) => crypto.createHash("sha256").update(text).digest();
/** 봇 권한에서 바꿀 것. 불리언으로 적은 것만 남긴다 */
const wantOf = (body: Record<string, unknown>) => Object.fromEntries((Object.keys(RECOMMENDED) as (keyof Permissions)[]).filter((name) => typeof body[name] === "boolean").map((name) => [name, body[name] as boolean]));
const asText = (value: unknown) => (typeof value === "string" ? value : "");
/** 프록시를 거친 요청에 붙는 헤더. 이 기기의 브라우저가 바로 연 요청에는 없다 */
const forwarded = (req: Request) => Object.keys(req.headers).some((name) => name === "forwarded" || name === "cf-connecting-ip" || name.startsWith("x-forwarded-"));

const sendRefusal = (res: Response, status: number, refusal: Refusal) => void res.status(status).json(refusal);

/** 화면이 보낸 기본 설정. 고를 수 없는 언어면 첫 언어 */
function basicsOf(body: Record<string, unknown>, languages: readonly LanguageChoice[], logLanguages: readonly LanguageChoice[]): Basics {
  const pick = (choices: readonly LanguageChoice[], value: unknown) => (choices.find((one) => one.tag === value) ?? choices[0]).tag;
  return { bot: pick(languages, body.bot), log: pick(logLanguages, body.log), sponsorblock: body.sponsorblock === true, invite: body.invite === true };
}

/** 서버를 연다. 반환하는 code는 터미널에만 보인다(로그에 남기지 않는다) */
async function openSetupServer({ draft, dist, asked, fallback, languages, logLanguages, logSettled, defaultPort, starts }: ServerDeps) {
  const code = crypto.randomBytes(32).toString("base64url");
  const codeHash = hash(code);
  let port = 0;
  let tunnel: Tunnel | null = null;
  let wrongCodes = 0;

  const isRemote = (req: Request) => tunnel !== null && req.headers.host === tunnel.host;

  /** 이 서버로 바로 온 요청인가. 다른 이름으로 온 요청(DNS 리바인딩), 다른 사이트가 보낸 요청, 프록시를 거친 요청을 거절한다 */
  function guard(req: Request, res: Response, next: NextFunction) {
    const { host = "", origin } = req.headers;
    const remote = isRemote(req);
    const known = remote || host === `127.0.0.1:${port}` || host === `localhost:${port}`;
    if (!known || (!remote && forwarded(req)) || (origin !== undefined && origin !== `${remote ? "https" : "http"}://${host}`)) return void res.status(403).end();
    next();
  }

  /** 일회용 코드 확인. 본문을 읽기 전에 한다 */
  function requireCode(req: Request, res: Response, next: NextFunction) {
    const given = req.headers["x-setup-code"];
    if (typeof given === "string" && crypto.timingSafeEqual(hash(given), codeHash)) return next();
    sendRefusal(res, 403, { reason: "code" });
    if (tunnel && isRemote(req) && ++wrongCodes === WRONG_CODES_MAX) tunnel.onAbuse();
  }

  function viewFor(req: Request): SetupView {
    const list = availableLanguages();
    const { settled, progress, ...held } = draft.view();
    return {
      ...held,
      // 켜지 못한 까닭은 로그 한 줄이라 이 기기의 경로가 담길 수 있다. 터널 밖으로 보내지 않는다
      progress: progress && progress.failed !== null && isRemote(req) ? { ...progress, failed: "" } : progress,
      remote: isRemote(req),
      starts,
      settled: { ...settled, logLanguage: logSettled },
      language: { start: asked ?? matchLanguage(acceptedTags(req.headers["accept-language"]), list) ?? fallback, asked: asked !== null, choices: languages, logChoices: logLanguages },
      defaultPort,
    };
  }

  const app = express();
  app.disable("x-powered-by");
  app.disable("etag");
  app.use(securityHeaders);
  app.use(guard);
  // 터널로 온 요청은 모두 이 기기에서 온 것으로 보여, Cloudflare가 적어 주는 주소마다 센다
  const senderOf = (req: Request) => {
    const from = req.headers["cf-connecting-ip"];
    return isRemote(req) && typeof from === "string" ? ipKeyGenerator(from) : "local";
  };
  app.use(rateLimit({ windowMs: 60_000, limit: REQUESTS_MAX, standardHeaders: false, legacyHeaders: false, keyGenerator: senderOf, handler: (_req, res) => void res.status(429).end() }));

  const page = path.join(dist, "setup.html");
  app.get(["/", "/setup.html"], (_req, res) => res.sendFile(page, { headers: { "Cache-Control": "no-cache" } }));
  const cache = (res: Response) => res.setHeader("Cache-Control", "no-cache");
  app.get(SCREEN_FILES, precompressed(dist, cache), express.static(dist, { setHeaders: cache, index: false, redirect: false }));

  const api = express.Router();
  api.use(requireCode);
  api.use(express.json({ limit: BODY_LIMIT }));
  api.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  /** 됐으면 새 상태, 안 됐으면 까닭으로 답한다 */
  const step = (run: (body: Record<string, unknown>) => Promise<Refusal | null>) => async (req: Request, res: Response) => {
    const refusal = await run((req.body ?? {}) as Record<string, unknown>);
    if (refusal) sendRefusal(res, 422, refusal);
    else res.json(viewFor(req));
  };
  api.get("/", (req, res) => void res.json(viewFor(req)));
  api.post(
    "/token",
    step((body) => draft.token(asText(body.token))),
  );
  api.post(
    "/permissions",
    step((body) => draft.permissions(wantOf(body))),
  );
  api.post(
    "/address",
    step((body) => draft.address(asText(body.url), typeof body.port === "number" ? body.port : null)),
  );
  api.post(
    "/secret",
    step((body) => draft.secret(typeof body.secret === "string" ? body.secret : null)),
  );
  api.post(
    "/basics",
    step((body) => draft.basics(basicsOf(body, languages, logLanguages))),
  );
  api.post(
    "/start",
    step((body) => draft.start(languages.find((one) => one.tag === body.language)?.tag ?? null)),
  );
  app.use("/api/setup", api);

  app.get("/favicon/:size", async (req, res) => {
    const size = Number(req.params.size);
    const png = FAVICON_SIZES.some((one) => one === size) ? await faviconPng(size, null) : null;
    if (png) res.type("png").send(png);
    else res.status(404).end();
  });
  app.use((_req, res) => void res.status(404).end());
  // 읽지 못한 본문, 예상하지 못한 오류. 받은 값이 담길 수 있어 오류 내용을 응답하지 않는다
  app.use((error: { status?: number }, _req: Request, res: Response, next: NextFunction) => (res.headersSent ? next(error) : void res.status(error.status ?? 500).json({ reason: "incomplete" } satisfies Refusal)));

  const server: Server = createServer(app);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  port = (server.address() as AddressInfo).port;

  return {
    port,
    code,
    /** 이 기기에서 여는 주소 */
    url: `http://localhost:${port}/#${code}`,
    /** 터널의 호스트 이름으로 온 요청도 받는다. null이면 그만 받는다 */
    useTunnel(next: Tunnel | null) {
      tunnel = next;
      wrongCodes = 0;
    },
    close() {
      return new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    },
  };
}
type SetupServer = Awaited<ReturnType<typeof openSetupServer>>;

export { openSetupServer, REQUESTS_MAX, WRONG_CODES_MAX };
export type { SetupServer, ServerDeps };
