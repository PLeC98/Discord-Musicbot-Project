// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 로그인 배경(운영자 패널). /api/admin/appearance/login-background. 상태 하나(LoginBackgroundState)를 읽고, 바꾸는 요청들도 그것으로 응답한다.
// 올리기는 청크로 다 올린 업로드(routes/uploads)를 가져온다(고정 상한 없이 남은 저장 공간으로만 막는다). 단계는 login-background/runner가 돌린다

import fs from "node:fs";
import express, { type Request, type Response } from "express";
import logger from "../../infra/log/logger.ts";
const log = logger.child({ category: "dashboard" });
import { requireOwner } from "../middleware/require-owner.ts";
import { ranBy } from "../ran-by.ts";
import { sendProblem } from "../problem.ts";
import * as uploads from "../uploads.ts";
import { assertSignedIn, sessionEnded } from "../session-requests.ts";
import { isHttpLink, isYouTubeURL } from "../../rules/links.ts";
import { formatBytes } from "../../ui/format.ts";
import { parse, BackgroundEditBody, BackgroundEstimateBody, BackgroundLimitsBody, BackgroundLinkBody, BackgroundOptionsBody, BackgroundPositionBody, BackgroundUseBody, BackgroundUploadBody } from "../request-schemas.ts";
import type { LoginBackgroundItem, LoginBackgroundState } from "../contract/login-background.ts";
import * as store from "../login-background/store.ts";
import * as runner from "../login-background/runner.ts";
import * as encoders from "../login-background/encoders.ts";
import { bakeNow } from "../login-background/encode.ts";
import { previewOf } from "../login-background/preview.ts";
import { stripOf } from "../login-background/strip.ts";
import { cropKeyOf, estimatedBytes } from "../../rules/background-estimate.ts";
import { L } from "../../infra/log/text.ts";
import type { LogText } from "../../infra/log/log-text.ts";

const loginBackgroundRouter = express.Router();
loginBackgroundRouter.use(requireOwner);

/** 기록 줄에 표시할 가장 작은 정지 이미지(공개 파일) */
const thumbOf = (one: store.Stored) => (one.media.stills.length ? `/login-background/${one.id}/still-${Math.min(...one.media.stills)}.webp` : null);

function itemOf(one: store.Stored): LoginBackgroundItem {
  const running = runner.isRunning(one.id);
  return {
    id: one.id,
    kind: one.kind,
    from: one.from,
    name: one.name,
    at: one.at,
    usedAt: one.usedAt,
    bytes: one.bytes,
    width: one.width,
    height: one.height,
    duration: one.duration,
    fps: one.fps,
    edit: one.edit,
    position: one.position,
    phase: store.phaseOf(one, running),
    stages: one.stages,
    stage: running ? one.stage : null,
    progress: runner.progressOf(one.id),
    done: one.done,
    resumed: one.resumed,
    shows: store.showsOf(one),
    thumb: thumbOf(one),
    strip: one.strip,
    problem: one.problem,
    // 무거운 초마다의 크기는 편집을 적용하기 전에만
    estimate: one.edit === null && one.estimate ? { ...one.estimate, counting: runner.isCounting(one.id) } : null,
  };
}

function stateOf(): LoginBackgroundState {
  const index = store.loaded();
  return {
    current: index.current,
    previous: store.previousId(),
    shows: store.showsOf(index.current ? store.find(index.current) : null),
    list: index.items.map(itemOf),
    options: index.options,
    limits: index.limits,
    usedBytes: index.items.reduce((sum, one) => sum + one.bytes, 0),
    freeBytes: store.freeBytes(),
    encoders: encoders.encoderList(),
    checking: encoders.isChecking(),
    bake: bakeNow(),
  };
}

const reply = (res: Response) => res.json(stateOf() satisfies LoginBackgroundState);
/** 경로의 배경. 없으면 route-not-found를 보내고 null */
function itemFor(req: Request<{ id: string }>, res: Response) {
  const one = store.find(req.params.id);
  if (!one) sendProblem(res, "route-not-found");
  return one;
}
/** 바꾼 것을 적고 로그를 남기고 상태로 응답한다 */
function changed<P>(req: Request<P>, res: Response, what: LogText) {
  store.save();
  log.info({ sub: "admin" }, L.dashboard.backgroundChanged({ what, by: ranBy(req) }));
  reply(res);
}

loginBackgroundRouter.get("/", (_req, res) => {
  reply(res);
});

// { upload, name: 보일 이름, type: 브라우저가 알린 종류 }. 다 올린 업로드의 폴더로 기록을 만든다(종류는 짐작만 한다, 다운로드 단계가 원본을 읽어 다시 정한다)
loginBackgroundRouter.post("/upload", (req, res) => {
  const body = parse(BackgroundUploadBody, req.body ?? {});
  if (!body.ok) return sendProblem(res, body.code);
  const name = store.cleanName(body.value.name) || "file";
  const type = body.value.type;
  const taken = uploads.take(body.value.upload, req.sessionID, "login-background");
  if (!taken.ok) return sendProblem(res, taken.why === "gone" ? "upload-gone" : "bad-request");
  const one = taken.upload;
  const id = one.target.ref;
  try {
    // 올리는 사이 세션이 끝났으면 기록을 만들지 않는다(받은 파일은 삭제한다)
    assertSignedIn(req);
    fs.renameSync(one.target.file, store.sourceOf(id));
  } catch (error) {
    uploads.close(one);
    uploads.release(one);
    if (sessionEnded(res, error)) return;
    throw error;
  }
  uploads.finish(one);
  const created = store.create({ id, kind: type.startsWith("video/") || type === "image/gif" ? "video" : "image", from: "upload", name });
  created.bytes = one.size;
  runner.kick();
  changed(req, res, L.dashboard.backgroundUploaded({ name, size: formatBytes(one.size) }));
});

// 링크로 추가. 유튜브는 다운로드 대행(고해상도는 편집을 적용한 뒤), 그 밖은 직접 링크의 이미지, 영상
loginBackgroundRouter.post("/link", (req, res) => {
  const body = parse(BackgroundLinkBody, req.body ?? {});
  if (!body.ok) return sendProblem(res, body.code);
  const url = body.value.url;
  if (!isHttpLink(url)) return sendProblem(res, "bad-request");
  const youtube = isYouTubeURL(url);
  store.create({ kind: youtube ? "video" : "image", from: youtube ? "youtube" : "link", name: url, link: url });
  runner.kick();
  changed(req, res, L.dashboard.backgroundLinkAdded({ url }));
});

// 편집 창의 미리보기(영상 480p, 이미지). 원본과 함께 삭제하므로 없으면 404. 배경마다 같은 파일이라 오래 캐시한다
loginBackgroundRouter.get("/:id/preview", (req, res) => {
  const one = itemFor(req, res);
  if (!one) return;
  const file = previewOf(one.id);
  if (!file) return sendProblem(res, "route-not-found");
  res.sendFile(file, { headers: { "Cache-Control": "private, max-age=31536000, immutable" } });
});

// 편집 창 시간 막대의 장면 띠(격자 WebP 한 장, 모양은 배경의 strip)
loginBackgroundRouter.get("/:id/strip", (req, res) => {
  const one = itemFor(req, res);
  if (!one) return;
  const file = stripOf(one.id);
  if (!file) return sendProblem(res, "route-not-found");
  res.sendFile(file, { headers: { "Cache-Control": "private, max-age=31536000, immutable" } });
});

// 크기 추산 다시 세기(편집 창에서 크롭을 정했을 때)
loginBackgroundRouter.put("/:id/estimate", (req, res) => {
  const one = itemFor(req, res);
  if (!one) return;
  if (store.phaseOf(one, runner.isRunning(one.id)) !== "editing") return sendProblem(res, "background-not-editable");
  const body = parse(BackgroundEstimateBody, req.body ?? {});
  if (!body.ok) return sendProblem(res, body.code);
  runner.recount(one, body.value.crop, body.value.range);
  reply(res);
});

// 편집 적용(편집을 기다리는 배경에 한 번만). 구간은 영상 길이 안, 이미지는 구간, 썸네일 장면이 없다
loginBackgroundRouter.put("/:id/edit", (req, res) => {
  const one = itemFor(req, res);
  if (!one) return;
  if (store.phaseOf(one, runner.isRunning(one.id)) !== "editing") return sendProblem(res, "background-not-editable");
  const body = parse(BackgroundEditBody, req.body ?? {});
  if (!body.ok) return sendProblem(res, body.code);
  const { crop, range, thumbAt, rotate, flip } = body.value;
  const video = one.kind === "video";
  if (video && range && range[1] > one.duration + 0.5) return sendProblem(res, "bad-request");
  // 추산이 남은 공간보다 크면 막는다(편집 창과 같은 계산. 추산이 없으면 남은 공간이 있는지만)
  const room = store.room();
  const need = estimatedBytes(one.estimate, cropKeyOf(crop), video ? range : null) ?? 0;
  if (room <= 0 || need > room) return sendProblem(res, "background-no-space", { size: Math.max(0, room) });
  one.edit = { crop, range: video ? range : null, thumbAt: video ? thumbAt : null, rotate, flip };
  one.appliedAt = Date.now();
  one.estimate = null;
  runner.stopCounting(one.id);
  runner.kick();
  changed(req, res, L.dashboard.backgroundEditApplied({ name: one.name }));
});

loginBackgroundRouter.put("/:id/position", (req, res) => {
  const one = itemFor(req, res);
  if (!one) return;
  const body = parse(BackgroundPositionBody, req.body ?? {});
  if (!body.ok) return sendProblem(res, body.code);
  one.position = body.value;
  changed(req, res, L.dashboard.backgroundPositionChanged({ name: one.name, x: body.value.x, y: body.value.y }));
});

// 편집 취소, 인코딩 취소: 배경을 버리고, 걸려 있던 배경이면 이전 배경으로 돌린다
loginBackgroundRouter.post("/:id/cancel", (req, res) => {
  const one = itemFor(req, res);
  if (!one) return;
  runner.discard(one.id);
  changed(req, res, L.dashboard.backgroundMakingStopped({ name: one.name }));
});

loginBackgroundRouter.put("/current", (req, res) => {
  const body = parse(BackgroundUseBody, req.body ?? {});
  if (!body.ok) return sendProblem(res, body.code);
  const one = store.find(body.value.id);
  if (!one) return sendProblem(res, "route-not-found");
  if (!store.isReady(one)) return sendProblem(res, "background-not-ready");
  if (store.loaded().current !== one.id) store.show(one.id);
  changed(req, res, L.dashboard.backgroundSwitched({ name: one.name }));
});

// 비우기(봇 프로필 이미지 배경으로). 기록은 남는다
loginBackgroundRouter.delete("/current", (req, res) => {
  store.show(null);
  changed(req, res, L.dashboard.backgroundCleared());
});

// 기록에서 삭제. 만드는 중이면 취소와 같다
loginBackgroundRouter.delete("/:id", (req, res) => {
  const one = itemFor(req, res);
  if (!one) return;
  runner.discard(one.id);
  changed(req, res, L.dashboard.backgroundRemoved({ name: one.name }));
});

// 인코더를 다시 테스트한다(드라이버를 바꾼 뒤 등). 끝나기를 기다리지 않고 checking으로 응답한다
loginBackgroundRouter.post("/encoders/check", (req, res) => {
  void encoders.recheck();
  changed(req, res, L.dashboard.backgroundEncoderRecheck());
});

loginBackgroundRouter.put("/options", (req, res) => {
  const body = parse(BackgroundOptionsBody, req.body ?? {});
  if (!body.ok) return sendProblem(res, body.code);
  const options = body.value;
  store.loaded().options = options;
  changed(req, res, L.dashboard.backgroundOptionsChanged({ blur: options.blur, cover: options.cover, follow: options.follow, seam: options.seam.kind, seconds: options.seam.seconds }));
});

// 한도를 바꾸면 바로 지킨다
loginBackgroundRouter.put("/limits", (req, res) => {
  const body = parse(BackgroundLimitsBody, req.body ?? {});
  if (!body.ok) return sendProblem(res, body.code);
  const limits = body.value;
  store.loaded().limits = limits;
  const removed = store.enforceLimits();
  changed(req, res, L.dashboard.backgroundLimitsChanged({ history: limits.history, max: limits.maxBytes ? formatBytes(limits.maxBytes) : null, removed: removed.join(", ") }));
});

export { loginBackgroundRouter };
