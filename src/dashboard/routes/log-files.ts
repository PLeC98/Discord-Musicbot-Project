// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 로그 파일 보기(/api/admin/logs/files, /file, /file/download). 운영자만 쓴다. 형식은 contract/log-files, 읽기는 log-file-reader.
// 파일 이름은 목록의 이름만 받는다(경로를 받지 않는다). 파일 로그를 껐으면 목록이 비고 읽기는 log-file-not-found

import path from "path";
import { Readable } from "stream";
import { pipeline } from "stream/promises";
import express, { type Request, type Response } from "express";
import config from "../../config/index.ts";
import logger from "../../infra/log/logger.ts";
import { codeOf, messageOf } from "../../rules/error-kind.ts";
import { requireOwner } from "../middleware/require-owner.ts";
import { isEnded } from "../session-requests.ts";
import { sendProblem } from "../problem.ts";
import { filteredLines, formatLogLine, listLogFiles, readNamedLogPage, resolveLogFile } from "../log-file-reader.ts";
import { isLevel } from "../../infra/log/levels.ts";
import { FILE_PAGE_LINES, FILE_PAGE_MAX, LOG_SEARCH_MAX, type FileLine, type FilePage, type LogFileList, type LogFilter } from "../contract/log-files.ts";
import { L } from "../../infra/log/text.ts";
const log = logger.child({ category: "dashboard" });

const logFilesRouter = express.Router();
// 운영자 전용이다. 경로마다 따로 달지 않고 여기서 한 번에 건다(라우터를 어디에 붙이든 보호된다)
logFilesRouter.use(requireOwner);

function intOf(raw: unknown): number | undefined {
  const n = Number(raw);
  return raw !== undefined && raw !== "" && Number.isFinite(n) ? Math.trunc(n) : undefined;
}
const textOf = (raw: unknown) => (typeof raw === "string" ? raw : "");

/** 필터. levels가 없으면 모든 레벨, 빈 글이면 아무 레벨도 아니다(화면에서 레벨을 모두 끈 것) */
function filterOf(req: Request): LogFilter {
  const levels = req.query.levels;
  return {
    ...(typeof levels === "string" ? { levels: new Set(levels.split(",").filter(isLevel)) } : {}),
    category: textOf(req.query.category),
    tag: textOf(req.query.tag),
    q: textOf(req.query.q).slice(0, LOG_SEARCH_MAX),
  };
}

/** 읽을 파일(파일 로그를 껐거나 없는 이름이면 null) */
async function targetOf(req: Request) {
  if (!config.logging.fileEnabled) return null;
  return resolveLogFile(config.logging.file, textOf(req.query.name), intOf(req.query.since));
}

/**
 * 오래 읽는 작업을 중단할지 확인한다. left는 클라이언트가 연결을 끊었는지(응답하지 않는다), stop은 연결이 끊겼거나 현재 로그인 세션이 끝났는지를 나타낸다
 * (세션이 끝난 GET 요청의 응답은 세션 미들웨어가 401로 바꾼다)
 */
function watchLeave(req: Request, res: Response) {
  let gone = false;
  res.once("close", () => (gone = true));
  const left = () => gone;
  return { left, stop: () => gone || isEnded(req) };
}

logFilesRouter.get("/files", async (req, res) => {
  const enabled = config.logging.fileEnabled;
  const { left, stop } = watchLeave(req, res);
  const files = enabled ? await listLogFiles(config.logging.file, stop) : [];
  if (left()) return;
  res.json({ enabled, files } satisfies LogFileList);
});

logFilesRouter.get("/file", async (req, res) => {
  const limit = Math.min(Math.max(intOf(req.query.limit) ?? FILE_PAGE_LINES, 1), FILE_PAGE_MAX);
  const { left, stop } = watchLeave(req, res);
  const query = { before: intOf(req.query.before), after: intOf(req.query.after), at: intOf(req.query.at), limit, filter: filterOf(req) };
  const page = config.logging.fileEnabled ? await readNamedLogPage(config.logging.file, textOf(req.query.name), intOf(req.query.since), query, stop) : null;
  if (left()) return;
  if (!page) return sendProblem(res, "log-file-not-found");
  res.json(page satisfies FilePage);
});

/** 필터링한 줄의 배치를 문자열 청크로 변환한다 */
async function* downloadText(batches: AsyncGenerator<FileLine[]>, offset: number): AsyncGenerator<string> {
  for await (const lines of batches) yield lines.map((line) => `${formatLogLine(line, offset)}\n`).join("");
}

// 다운로드: 화면에 표시하는 필드만 현재 적용된 필터 그대로 내보낸다. 원본은 서버의 로그 폴더에 있다.
// 받는 쪽이 읽는 만큼만 읽어 보내고, 끊기면(로그인이 끝나 끊은 것도) 멈추고 파일을 닫는다
logFilesRouter.get("/file/download", async (req, res) => {
  const target = await targetOf(req);
  if (!target) return sendProblem(res, "log-file-not-found");
  const offset = intOf(req.query.tz) ?? 0;
  const name = `${path.basename(target.name, path.extname(target.name))}.txt`;
  res.type("text/plain; charset=utf-8").attachment(name);
  try {
    // 바이트 단위 스트림으로 만든다: 버퍼에 쌓아 두는 양을 청크 수가 아니라 바이트로 센다
    await pipeline(Readable.from(downloadText(filteredLines(target, filterOf(req)), offset), { objectMode: false }), res);
  } catch (error) {
    // 중간에 끊긴 응답은 pipeline이 스트림을 강제로 닫으므로 받는 쪽이 덜 받은 것을 안다
    if (codeOf(error) === "ERR_STREAM_PREMATURE_CLOSE") log.debug(L.dashboard.logFileDownloadAborted({ name: target.name }));
    else log.warn(L.dashboard.logFileDownloadFailed({ name: target.name, error: messageOf(error) }));
  }
});

export { logFilesRouter };
