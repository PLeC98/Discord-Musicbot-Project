// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 설정 내보내기, 불러오기(운영자 패널 백업 탭). /api/admin/settings-archive
// 내보내기, 불러오기는 최근 로그인이어야 한다(훔친 로그인 쿠키로 설정을 빼가거나 교체하지 못하게). 미리 보기는 아무것도 바꾸지 않아 운영자면 된다

import type { RuleProblem } from "../../rules/rule-problem.ts";
import crypto from "node:crypto";
import express from "express";
import logger from "../../infra/log/logger.ts";
const log = logger.child({ category: "dashboard" });
import { requireOwner } from "../middleware/require-owner.ts";
import { requireRecentLogin } from "../middleware/recent-login.ts";
import { sendProblem } from "../problem.ts";
import { ranBy } from "../ran-by.ts";
import { codeOf, errorProblem, messageOf } from "../../rules/error-kind.ts";
import { sinkOf, writeZip } from "../../infra/zip.ts";
import * as archive from "../settings-archive.ts";
import * as archiveUploads from "../archive-uploads.ts";
import * as uploads from "../uploads.ts";
import { parse, ArchivePreviewBody } from "../request-schemas.ts";
import * as snapshots from "../../store/snapshots.ts";
import { isArchiveItem, isArchiveKind, type ArchiveDownload, type ArchiveImported, type ArchiveItem, type ArchiveKind, type ArchivePreview } from "../contract/settings-archive.ts";
import type { Response } from "express";
import { assertSignedIn, sessionEnded } from "../session-requests.ts";
import { L } from "../../infra/log/text.ts";
import type { LogText } from "../../infra/log/log-text.ts";
import { signedIn } from "../middleware/require-auth.ts";
import { isAppOwner } from "../../usecases/app-owners.ts";

const settingsArchiveRouter = express.Router();
settingsArchiveRouter.use(requireOwner);

const KIND_LABEL: Record<ArchiveKind, LogText> = { settings: L.dashboard.archiveKindSettings(), favicon: L.dashboard.archiveKindFavicon(), "login-background": L.dashboard.archiveKindLoginBackground(), "audio-cache": L.dashboard.archiveKindAudioCache() };
const CLIENT_CLOSED = new Set<unknown>(["ERR_STREAM_PREMATURE_CLOSE", "EPIPE", "ECONNRESET"]);

// 읽지 못한 파일(ZIP이 깨졌거나 이 봇의 내보내기가 아님)은 그 원인과 함께 400으로 응답한다
function unreadable(res: Response, error: unknown) {
  if (codeOf(error) === "BAD_ZIP" || codeOf(error) === "BAD_ARCHIVE") {
    sendProblem(res, "bad-archive", {}, { errors: [{ code: "bad-archive", rule: errorProblem(error) }] });
    return true;
  }
  return false;
}

/** 일회용 다운로드 티켓: 티켓 → 종류, 캐시 파일 포함 여부(오디오 캐시), 발급한 사용자, 발급한 세션, 만료 시각 */
const tickets = new Map<string, { kind: ArchiveKind; withFiles: boolean; by: string; sid: string; until: number }>();
const TICKET_MS = 60_000;
const TICKET = /^[0-9a-f]{32}$/;

// kind: settings(봇 설정만), favicon(파비콘), login-background(로그인 배경), audio-cache(오디오 캐시, files=0이면 캐시 파일 없이).
// 최근 로그인을 보고 한 번 쓰는 다운로드 주소를 준다. 담을 수 없으면(캐시 파일이 너무 많다) 여기서 거절한다(다운로드 주소는 브라우저가 바로 열어 화면이 알릴 수 없다)
settingsArchiveRouter.post("/export", requireRecentLogin, (req, res) => {
  const kind = String(req.query.kind ?? "");
  if (!isArchiveKind(kind)) return sendProblem(res, "nothing-to-save");
  const withFiles = req.query.files !== "0";
  const problem = kind === "audio-cache" ? archive.exportProblem(withFiles) : null;
  if (problem) return sendProblem(res, problem.code, { max: problem.max });
  const now = Date.now();
  for (const [key, one] of tickets) if (one.until < now) tickets.delete(key);
  const ticket = crypto.randomBytes(16).toString("hex");
  tickets.set(ticket, { kind, withFiles, by: ranBy(req), sid: req.sessionID, until: now + TICKET_MS });
  res.json({ url: `${req.baseUrl}/download/${ticket}` } satisfies ArchiveDownload);
});

// 다운로드(티켓은 한 번만). 만드는 대로 스트리밍한다(로그인 배경은 수백 MB)
settingsArchiveRouter.get("/download/:ticket", async (req, res) => {
  const found = TICKET.test(req.params.ticket) ? tickets.get(req.params.ticket) : undefined;
  // 발급한 세션만 다운로드할 수 있다(다른 세션이 연 것으로는 티켓을 쓰지 않는다)
  const ticket = found?.sid === req.sessionID ? found : undefined;
  if (ticket) tickets.delete(req.params.ticket);
  // 없거나 지난 티켓: 브라우저가 바로 연 주소라 화면 안내 없이 404
  if (!ticket || ticket.until < Date.now()) return sendProblem(res, "route-not-found");
  const { kind, withFiles } = ticket;
  const { inputs, release } = archive.build(kind, { withFiles });
  // 다 보냈거나 받던 쪽이 끊었을 때 담을 파일의 지킴을 푼다
  res.once("close", release);
  log.warn({ sub: "admin" }, L.dashboard.settingsExported({ kind: KIND_LABEL[kind], noFiles: kind === "audio-cache" && !withFiles, by: ticket.by }));
  res.setHeader("Content-Type", "application/zip");
  res.setHeader("Content-Disposition", `attachment; filename="${archive.fileName(kind)}"`);
  try {
    await writeZip(inputs, sinkOf(res));
    res.end();
  } catch (error) {
    // 받던 쪽이 끊었거나 쓰는 동안 파일이 삭제됐다(헤더를 이미 보냈으니 응답을 끊는다)
    if (res.destroyed || CLIENT_CLOSED.has(codeOf(error))) log.debug({ sub: "admin" }, L.dashboard.exportAborted({ error: messageOf(error) }));
    else log.error({ sub: "admin" }, L.dashboard.exportStreamFailed({ kind: KIND_LABEL[kind], error: messageOf(error) }));
    res.destroy();
  } finally {
    release();
  }
});

// { upload }: 다 올린 업로드(routes/uploads)를 가져온다. 읽을 수 있으면 올린 파일을 두고 그 토큰(업로드 id)과 미리 보기로 응답하고, 못 읽으면 삭제한다
settingsArchiveRouter.post("/preview", async (req, res) => {
  const body = parse(ArchivePreviewBody, req.body ?? {});
  if (!body.ok) return sendProblem(res, body.code);
  const taken = uploads.take(body.value.upload, req.sessionID, "archive");
  if (!taken.ok) return sendProblem(res, taken.why === "gone" ? "upload-gone" : "bad-request");
  const token = taken.upload.id;
  let file: string;
  try {
    file = archiveUploads.adopt(token, req.sessionID);
    uploads.finish(taken.upload);
  } catch (error) {
    uploads.close(taken.upload);
    uploads.release(taken.upload);
    throw error;
  }
  try {
    res.json({ ...(await archive.preview(file, { keepScope: !isAppOwner(signedIn(req).id) })), token } satisfies ArchivePreview);
  } catch (error) {
    archiveUploads.drop(token);
    if (!unreadable(res, error)) throw error;
  }
});

// token: 미리 보기의 토큰, items: 덮어쓸 항목(쉼표로). 불러오면 올린 파일을 삭제한다(검사에 걸리면 다시 선택할 수 있게 둔다)
settingsArchiveRouter.post("/import", requireRecentLogin, async (req, res) => {
  const token = String(req.query.token ?? "");
  const items = String(req.query.items ?? "")
    .split(",")
    .filter(Boolean);
  if (!items.length || !items.every(isArchiveItem)) return sendProblem(res, "nothing-to-save");
  const file = archiveUploads.fileOf(token);
  if (!file) return sendProblem(res, "upload-gone");
  try {
    // 쓰기 직전에 지금 설정을 스냅샷으로 남긴다(검사에 걸리면 뜨지 않는다, 설정 DB 항목을 불러올 때만)
    // 오래된 스냅샷 삭제는 불러오기를 반영한 뒤에 한다(스냅샷을 뜨는 사이 세션이 끝나 중단되면 이전 복원점을 남긴다)
    let snapshot = false;
    const imported = await archive.apply(file, [...new Set(items)] as ArchiveItem[], {
      before: async () => {
        await snapshots.take("before-import", undefined, { tidy: false });
        snapshot = true;
      },
      go: () => assertSignedIn(req),
      keepScope: !isAppOwner(signedIn(req).id),
    });
    if (snapshot) snapshots.tidy();
    archiveUploads.drop(token);
    log.warn({ sub: "admin" }, L.dashboard.settingsImported({ items: imported.imported.join(", "), restart: imported.restart, by: ranBy(req) }));
    res.json(imported satisfies ArchiveImported);
  } catch (error) {
    if (sessionEnded(res, error)) return;
    if (unreadable(res, error)) return;
    if (codeOf(error) === "CONFIG_INVALID") return sendProblem(res, "config-invalid", {}, { errors: ((error as { problems?: RuleProblem[] }).problems ?? []).map((rule) => ({ code: "config-invalid", rule })) });
    log.error({ sub: "admin" }, L.dashboard.importFailed({ error: messageOf(error) }));
    sendProblem(res, "config-save-failed", {}, { errors: [{ code: "config-save-failed", rule: errorProblem(error) }] });
  }
});

// 불러오기 창을 닫았다: 올린 파일을 삭제한다
settingsArchiveRouter.delete("/upload/:token", (req, res) => {
  archiveUploads.drop(req.params.token);
  res.status(204).end();
});

export { settingsArchiveRouter };
