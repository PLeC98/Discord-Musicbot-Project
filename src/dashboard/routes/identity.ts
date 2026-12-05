// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 누구인가. 지금 로그인한 사용자(/api/me)와, 로그인 전 화면이 쓰는 봇의 공개 정보(/api/bot)

import express from "express";
import config from "../../config/index.ts";
import { isRealOwner } from "../owner.ts";
import { getViewAs, isOwner } from "../view-as.ts";
import type { BotInfo, LanguageChoice, Me, MyLanguageBody as MyLanguageReply } from "../contract/identity.ts";
import * as userSettings from "../../store/user-settings.ts";
import { botLanguage, languagesNow } from "../../ui/language.ts";
import { isAvailable, type Language } from "../../rules/languages.ts";
import { parse, MyLanguageBody } from "../request-schemas.ts";
import logger from "../../infra/log/logger.ts";

const log = logger.child({ category: "dashboard" });
import { avatarUrl } from "../images.ts";
import { faviconVersion } from "../appearance.ts";
import { canInvite } from "../invite.ts";
import { loggedInIntents } from "../../infra/gateway-intents.ts";
import { sendProblem } from "../problem.ts";
import { requireAuth } from "../middleware/require-auth.ts";
import { recentLogin, RECENT_LOGIN_MS } from "../middleware/recent-login.ts";
import { L } from "../../infra/log/text.ts";
import { myListeningRouter } from "./my-listening.ts";
import { createMyAccountRouter } from "./my-account.ts";

const identityRouter = express.Router();

// isOwner는 세션에 저장하지 않고 여기서 파생한다. UI 표시용이고 권한 판정은 서버가 매번 다시 한다.
// isOwner는 권한 수준 오버라이드가 반영된 값(UI가 그 계층으로 보이게), isRealOwner는 해제 수단을
// 계속 노출하기 위한 원래 값이다.
identityRouter.get("/me", (req, res) => {
  if (!req.session.user) return sendProblem(res, "login-required");
  // 세션 사용자를 펼치지 않고 필드를 골라 보낸다(세션에 무엇이 더 붙어도 화면으로 새지 않게)
  const { id, username, globalName, avatar } = req.session.user;
  const me: Me = { id, username, globalName, avatar, avatarUrl: avatarUrl(id, avatar), isOwner: isOwner(req), isRealOwner: isRealOwner(req), viewAs: getViewAs(req), canInvite: canInvite(id), intents: { ...loggedInIntents() }, language: userSettings.languageOf(id) };
  res.json(me);
});

// 개인 언어를 정한다(디스코드의 /language와 같은 값). 지금 쓸 수 없는 언어는 받지 않는다
identityRouter.put("/me/language", requireAuth, (req, res) => {
  const body = parse(MyLanguageBody, req.body);
  if (!body.ok) return sendProblem(res, body.code, {}, { errors: body.errors });
  const { language } = body.value;
  if (language !== "auto" && !isAvailable(language, languagesNow())) return sendProblem(res, "bad-request");
  const userId = req.session.user!.id;
  try {
    userSettings.setLanguage(userId, language as Language | "auto");
  } catch (error) {
    log.error(L.dashboard.languageSaveFailed({ userId }), error);
    return sendProblem(res, "settings-save-failed");
  }
  res.json({ language } satisfies MyLanguageReply);
});

// 내 청취 기록(개인 기록)의 상태, 바꾸기, 최근 들은 기록
identityRouter.use("/me/listening", myListeningRouter);

// 개인 데이터 받기와 계정 삭제
identityRouter.use("/me/account", createMyAccountRouter());

// 최근 로그인인지 확인한다(204). 화면이 위험한 작업의 확인 창을 열기 전에 요청하고, 오래됐으면 reauth-required로 응답한다.
// 로그인 여부만 본다(다른 기기 로그아웃은 일반 사용자도 쓴다). within은 그 작업의 로그인 후 허용 시간(ms)이고 기본값보다 길게는 받지 않는다(실제로 막는 것은 각 작업 경로다)
identityRouter.get("/me/recent-login", requireAuth, (req, res) => {
  const asked = Number(req.query.within);
  const within = Number.isFinite(asked) && asked > 0 ? Math.min(asked, RECENT_LOGIN_MS) : RECENT_LOGIN_MS;
  recentLogin(within)(req, res, () => res.status(204).end());
});

// 소스 저장소(AGPL 13조 고지)는 봇 준비와 무관하게 늘 준다. 이름, 프로필 이미지는 준비 전이면 null.
// 봇 프로필 이미지는 크게 받는다: 로그인 화면이 배경으로도 깐다(디스코드는 저장된 원본보다 크게 늘리지 않는다). 화면 곳곳이 같은 주소라 한 번 받는다
identityRouter.get("/bot", (req, res) => {
  const botUser = req.app.locals.bot.client.user;
  res.json({
    name: botUser?.username ?? null,
    avatarUrl: botUser?.avatarURL({ size: 1024, extension: "webp" }) || null,
    sourceRepo: config.bot.sourceRepo, // AGPL 소스 공개 (개조본 = SOURCE_REPO_URL, 미설정 시 projectRepo)
    projectRepo: config.bot.projectRepo, // 원본 프로젝트 저장소
    brandColor: config.bot.embedColor,
    faviconVersion: faviconVersion(),
    languages: languagesNow().map((one): LanguageChoice => ({ tag: one.tag as Language, name: one.name })),
    botLanguage: botLanguage(),
  } satisfies BotInfo);
});

export { identityRouter };
