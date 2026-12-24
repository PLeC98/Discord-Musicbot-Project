// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// NDJSON 파일 destination. LogSink.destinations에 얹히는 소비자 하나.
//
// 파일 쓰기는 facade(logger.ts)가 아니라 destination에 둔다. pino transport와 같은 자리라 로거를 바꿔도 호출부는 그대로다.
//
// 한 줄에 레코드 하나. 가공은 ANSI 제거뿐이다(색은 터미널 사정이고, 파일에 남으면 grep이 깨진다).
// 로그는 한 파일에 모은다. 분석하려고 파일 여러 개를 여는 것은 손해다.
//
// 쓰기는 동기다. 사후 분석이 목적이라 죽는 순간의 마지막 줄이 가장 중요한데, 스트림 버퍼는
// process.exit()이나 치명적 종료에서 그대로 날아간다. 우리 로그량에서 writeSync 비용은 무시할 수준이다.

import fs from "fs";
import path from "path";
import { repeatingFailure } from "../repeating-failure.ts";
import { codeOf, messageOf } from "../error-text.ts";
import type { LogRecord } from "./sink.ts";
import { L } from "./text.ts";
import { renderLogText, type LogText } from "./log-text.ts";

const ANSI_RE = /\x1B(?:[@-Z\-_]|\[[0-?]*[ -/]*[@-~])/g;

// 파일명에 박을 시각. 로컬 시간이고 파일명에 못 쓰는 `:`는 `-`로 바꾼다.
//   2026-09-10T14-23-05.123
function stamp(d: Date = new Date()): string {
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

// logs/bot.log → logs/bot-2026-09-10T14-23-05.123.log (확장자가 없으면 뒤에 붙인다)
//
// 번호(bot.1.log)가 아니라 그 파일에 마지막으로 쓴 시각을 붙인다. 회전할 때 이름 바꾸기가 한 번이고, 이름순이 곧 시간순이며,
// 보관 기간(그 파일의 가장 최근 줄의 시각)을 이름만 보고 정한다. 기록을 시작한 시각은 다시 시작해 이어 쓰면 알 수 없다.
function backupPath(file: string, at: Date | string = new Date()): string {
  const ext = path.extname(file);
  const tag = typeof at === "string" ? at : stamp(at);
  return ext ? `${file.slice(0, -ext.length)}-${tag}${ext}` : `${file}-${tag}`;
}

/**
 * 비어 있는 분리본 경로. 같은 밀리초에 두 번 회전하면 이름이 겹치므로 시각을 1ms씩 민다.
 * 번호를 붙이면(`…407-2.log`) `-`(0x2D)가 `.`(0x2E)보다 작아 원본보다 앞으로 정렬돼 이름순=시간순이 깨진다.
 */
function nextBackupPath(file: string, exists: (target: string) => boolean = fs.existsSync, at: Date = new Date()): string {
  let when = at;
  let target = backupPath(file, when);
  while (exists(target)) {
    when = new Date(when.getTime() + 1);
    target = backupPath(file, when);
  }
  return target;
}

/** file에서 떼어 낸 파일들의 이름(같은 폴더). 이름순이 곧 시간순이다(파일명이 로컬 시각이라). 폴더를 못 읽으면 빈 목록 */
function rotatedFilesOf(file: string, report?: { caller: LogText; line: (text: LogText) => unknown }): string[] {
  const base = path.basename(file);
  const ext = path.extname(base);
  const stem = ext ? base.slice(0, -ext.length) : base;
  const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`^${esc(stem)}-\\d{4}-\\d{2}-\\d{2}T[\\d.-]+${esc(ext)}$`);
  try {
    return fs
      .readdirSync(path.dirname(file))
      .filter((n) => re.test(n))
      .sort();
  } catch (error) {
    const code = codeOf(error);
    if (report && code !== "ENOENT") report.line(L.log.rotatedListFailed({ dir: path.dirname(file), caller: report.caller, error: messageOf(error), code: String(code) }));
    return [];
  }
}

function stripAnsi(s: unknown): unknown {
  return typeof s === "string" ? s.replace(ANSI_RE, "") : s;
}

/** 파일에 쓰는 한 줄의 상한(바이트, 줄바꿈 포함). 로그 파일 보기는 이보다 긴 줄을 깨진 줄로 보고 건너뛴다 */
const LINE_MAX = 1024 * 1024;
// 줄인 레코드에 남기는 필드: 로그 파일 보기가 쓰는 것과 문구 코드(event). 글 값은 싱크가 잘라 두고 뺀 필드 이름은 몇 개만 적어, 줄인 레코드는 상한을 넘지 않는다
const KEPT_ON_REDUCE = ["category", "sub", "event", "msg"];

/** 최상위 글 필드 가운데 줄여도 남기는 것 */
const keptFields = (rec: LogRecord): Record<string, unknown> => Object.fromEntries(KEPT_ON_REDUCE.filter((key) => typeof rec[key] === "string").map((key) => [key, stripAnsi(rec[key])]));
// 줄인 레코드에 적는 뺀 필드 이름의 수와 이름 하나의 글자 수
const DROPPED_NAMES = 10;
const DROPPED_NAME_CHARS = 40;

/** 레코드 한 줄(줄바꿈 포함). 상한을 넘으면 시각, 레벨과 글 값 몇 개만 남기고 뺀 필드를 msg 뒤에 적는다 */
function lineOf(rec: LogRecord): string {
  let line: string;
  try {
    line = `${JSON.stringify({ ...rec, msg: stripAnsi(rec.msg) })}\n`;
  } catch {
    // 순환 참조 등으로 직렬화가 안 되면 메시지와 분류, 문구 코드는 남긴다.
    return `${JSON.stringify({ time: rec.time, level: rec.level, ...keptFields(rec), msg: String(stripAnsi(rec.msg)) })}\n`;
  }
  // UTF-8은 UTF-16 한 단위에 3바이트를 넘지 않는다. 그 안이면 바이트를 세지 않는다
  if (line.length * 3 <= LINE_MAX) return line;
  const bytes = Buffer.byteLength(line);
  if (bytes <= LINE_MAX) return line;
  const kept: Record<string, unknown> = { time: rec.time, level: rec.level, ...keptFields(rec) };
  const dropped = Object.keys(rec).filter((key) => !(key in kept));
  const names = dropped.slice(0, DROPPED_NAMES).map((key) => key.slice(0, DROPPED_NAME_CHARS));
  const note = renderLogText(L.log.lineReduced({ bytes, names: names.join(", "), extra: Math.max(0, dropped.length - DROPPED_NAMES) }));
  kept.msg = `${(kept.msg as string | undefined) ?? ""} | ${note}`;
  return `${JSON.stringify(kept)}\n`;
}

// 멈춘 파일 로그를 다시 열어 보는 간격
const RETRY_MS = 30_000;
// 날짜가 바뀌었나, 오래된 파일이 있나 살피는 간격(쓰는 줄이 없어도)
const TIDY_MS = 60 * 60_000;
const DAY_MS = 24 * 60 * 60_000;

// 로컬 날짜(날짜가 바뀌면 파일을 뗀다)
const dayOf = (ms: number) => {
  const at = new Date(ms);
  return `${at.getFullYear()}-${at.getMonth()}-${at.getDate()}`;
};
const STAMP_RE = /-(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})\.(\d{3})[^-]*$/;
/** 떼어 낸 파일 이름의 시각(그 파일에 마지막으로 쓴 시각, 로컬 시각 ms). 이름 형식이 맞지 않으면 null */
function stampOf(name: string): number | null {
  const m = STAMP_RE.exec(name);
  if (!m) return null;
  const [, y, mo, d, h, mi, sec, ms] = m.map(Number);
  return new Date(y, mo - 1, d, h, mi, sec, ms).getTime();
}

// 떼어 낸 파일 하나를 지운다. 삭제하지 못해도 기록은 계속하고 다음 정리에서 다시 시도한다. 지웠으면 true
function removeRotated(file: string, name: string, notice: (line: string) => unknown): boolean {
  try {
    fs.unlinkSync(path.join(path.dirname(file), name));
    return true;
  } catch (err) {
    if (codeOf(err) !== "ENOENT")
      notice(`[logFile] ${renderLogText(L.log.oldFileDeleteFailed({ name, error: messageOf(err) }))}
`);
    return false;
  }
}

// 떼어 낸 파일을 경과 기간(이름의 시각)으로, 그다음 현재 파일(size)까지 합친 크기로 지운다(오래된 것부터)
function pruneRotated({ file, size, maxAgeDays, totalBytes, now, notice }: { file: string; size: number; maxAgeDays: number; totalBytes: number; now: number; notice: (line: string) => unknown }) {
  if (maxAgeDays <= 0 && totalBytes <= 0) return;
  let old = rotatedFilesOf(file, {
    caller: L.log.pruneLabel(),
    line: (text) =>
      notice(`[logFile] ${renderLogText(text)}
`),
  });
  if (maxAgeDays > 0) {
    const cutoff = now - maxAgeDays * DAY_MS;
    old = old.filter((name) => !((stampOf(name) ?? Infinity) < cutoff && removeRotated(file, name, notice)));
  }
  if (totalBytes <= 0) return;
  const sizes = old.map((name) => fs.statSync(path.join(path.dirname(file), name), { throwIfNoEntry: false })?.size ?? 0);
  let total = size + sizes.reduce((sum, one) => sum + one, 0);
  for (const [i, name] of old.entries()) {
    if (total <= totalBytes) break;
    if (removeRotated(file, name, notice)) total -= sizes[i];
  }
}

/** 파일 destination의 설정. 값마다 0이면 그 제한이 없다 */
type FileOptions = {
  /** 기록할 파일 경로(절대) */
  file: string;
  /** 이 크기(바이트)가 차면 뗀다. 날짜가 바뀌어도 뗀다 */
  maxBytes: number;
  /** 떼어 낸 파일의 보관 일수(마지막으로 쓴 때부터). 사용자 이름, id가 든 줄을 이보다 오래 두지 않는다 */
  maxAgeDays: number;
  /** 현재 파일과 떼어 낸 파일을 합친 상한(바이트). 넘으면 오래된 떼어 낸 파일부터 지운다(디스크 보호) */
  totalBytes: number;
  /** 파일 로그가 중단되거나 재개될 때 한 줄 알리는 곳(기본은 표준 오류). 로거로 알리면 이 destination으로 다시 들어온다 */
  notice?: (line: string) => unknown;
  /** 다시 열어 보는 간격, 현재 시각 함수, 정리 간격(테스트가 넘긴다) */
  retryMs?: number;
  now?: () => number;
  tidyMs?: number;
};

/** 파일 destination. 크기가 차거나 로컬 날짜가 바뀌면 현재 파일을 떼고, 떼어 낸 파일은 경과 기간과 전체 크기를 기준으로 지운다 */
function createFileDestination({ file, maxBytes, maxAgeDays, totalBytes, notice = (line: string) => process.stderr.write(line), retryMs = RETRY_MS, now = Date.now, tidyMs = TIDY_MS }: FileOptions): { write: (rec: LogRecord) => void; close: () => void; path: string } {
  let fd: number | null = null;
  let size = 0;
  // 현재 파일에 마지막으로 쓴 시각(떼어 낸 파일의 이름이 된다)
  let lastWrite = now();
  let closed = false;
  // 멈춘 때, 마지막으로 열어 본 때, 그동안 남기지 못한 줄 수. 멈추지 않았으면 down이 null
  let down: number | null = null;
  let lastTry = 0;
  let lost = 0;
  // 처음 한 번 알리고, 같은 원인은 세기만 하고, 풀리면 표준 오류로 한 줄 알린다
  const failures = repeatingFailure({ error: (line) => notice(`[logFile] ${renderLogText(line)}\n`), info: (line) => notice(`[logFile] ${renderLogText(line)}\n`) }, L.log.fileLog({ file }));

  // 멈춘다. 그동안의 줄은 버리고 retryMs마다 다시 열어 본다. 여기서 logger를 호출하면 이 destination으로 되돌아온다.
  function fail(what: LogText, err: unknown) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        /* 이미 닫혔거나 못 닫음. 어차피 다시 연다 */
      }
      fd = null;
    }
    down ??= now();
    lastTry = now();
    failures.fail(`${renderLogText(what)}: ${messageOf(err)}`);
  }

  function open() {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const stat = fs.statSync(file, { throwIfNoEntry: false });
      size = stat?.size ?? 0;
      lastWrite = size > 0 && stat ? stat.mtimeMs : now();
      // 며칠 꺼져 있다 켰으면 이전 날짜의 파일을 먼저 뗀다(쓸 때만 떼므로 열 때도 확인한다)
      if (size > 0 && dayOf(lastWrite) !== dayOf(now())) {
        fs.renameSync(file, nextBackupPath(file, fs.existsSync, new Date(lastWrite)));
        size = 0;
        lastWrite = now();
        prune();
      }
      fd = fs.openSync(file, "a");
      prune();
      return true;
    } catch (err) {
      fail(L.log.openFailed(), err);
      return false;
    }
  }

  // 멈춘 동안이면 때가 됐을 때 다시 열어 본다. 열리면 멈췄던 동안을 파일에도 한 줄 남긴다(사후 분석은 파일만 본다)
  function ready() {
    if (fd !== null) return true;
    if (closed || down === null || now() - lastTry < retryMs) return false;
    lastTry = now();
    if (!open()) return false;
    failures.ok();
    const resumed = L.log.fileResumed({ seconds: Math.round((now() - down) / 1000), lost });
    const gap = `${JSON.stringify({ time: now(), level: 40, category: "log", msg: renderLogText(resumed), event: resumed.event, args: resumed.args })}\n`;
    down = null;
    lost = 0;
    writeLine(gap);
    return fd !== null;
  }

  const prune = () => pruneRotated({ file, size, maxAgeDays, totalBytes, now: now(), notice });

  // 회전: fd를 먼저 닫는다. Windows는 열려 있는 파일을 rename하지 못한다.
  function rotate() {
    try {
      fs.closeSync(fd as number); // 기록 중에만 회전한다. 그때는 열려 있다
      fd = null;
      fs.renameSync(file, nextBackupPath(file, fs.existsSync, new Date(lastWrite)));
    } catch (err) {
      return fail(L.log.rotateFailed(), err);
    }
    prune();
    open();
  }

  // 한 줄 쓴다. 실패하면 멈춘다
  function writeLine(line: string) {
    // 날짜가 바뀌었으면 어제까지 쓴 파일을 먼저 뗀다
    if (size > 0 && dayOf(now()) !== dayOf(lastWrite)) {
      rotate();
      if (fd === null) return;
    }
    try {
      fs.writeSync(fd as number, line);
    } catch (err) {
      return fail(L.log.writeFailed(), err);
    }
    size += Buffer.byteLength(line);
    lastWrite = now();
    if (maxBytes > 0 && size >= maxBytes) rotate();
  }

  function write(rec: LogRecord) {
    if (!ready()) {
      if (!closed && down !== null) lost++;
      return;
    }
    writeLine(lineOf(rec));
  }

  // 쓰는 줄이 없어도 날짜가 바뀌면 떼고 오래된 파일을 지운다
  const tidy = setInterval(() => {
    if (fd !== null && size > 0 && dayOf(now()) !== dayOf(lastWrite)) rotate();
    else prune();
  }, tidyMs);
  tidy.unref();

  function close() {
    clearInterval(tidy);
    closed = true;
    if (fd === null) return;
    try {
      fs.closeSync(fd);
    } catch {
      /* 종료 중이므로 무시 */
    }
    fd = null;
  }

  open();
  return { write, close, path: file };
}

/** 파일이 하나라도 남아 있는가(파일 로그를 껐어도 이전에 쓴 것이 보관 기간 동안 남는다) */
const hasLogFiles = (file: string): boolean => fs.existsSync(file) || rotatedFilesOf(file).length > 0;

/**
 * 파일 로그를 끈 동안의 정리. 새로 쓰지는 않고, 이전에 쓴 파일을 보관 일수와 전체 크기 기준으로 지운다(시작할 때와 tidyMs마다).
 * 현재 파일도 이름에 시각을 붙여 떼어 낸다. 그대로 두면 이름에 시각이 없어 지워지지 않는다
 */
function startFileCleanup({ file, maxAgeDays, totalBytes, notice = (line: string) => process.stderr.write(line), now = Date.now, tidyMs = TIDY_MS }: Omit<FileOptions, "maxBytes" | "retryMs">): { close: () => void } {
  const failures = repeatingFailure({ error: (line) => notice(`[logFile] ${renderLogText(line)}\n`), info: (line) => notice(`[logFile] ${renderLogText(line)}\n`) }, L.log.fileLog({ file }));
  const clean = () => {
    let size = 0;
    try {
      const stat = fs.statSync(file, { throwIfNoEntry: false });
      size = stat?.size ?? 0;
      if (stat) fs.renameSync(file, nextBackupPath(file, fs.existsSync, stat.mtime));
      size = 0;
      failures.ok();
    } catch (err) {
      failures.fail(`${renderLogText(L.log.rotateFailed())}: ${messageOf(err)}`);
    }
    pruneRotated({ file, size, maxAgeDays, totalBytes, now: now(), notice });
  };
  clean();
  const timer = setInterval(clean, tidyMs);
  timer.unref();
  return { close: () => clearInterval(timer) };
}

export { createFileDestination, startFileCleanup, hasLogFiles, backupPath, nextBackupPath, rotatedFilesOf, stampOf, stripAnsi, stamp, LINE_MAX };
export type { FileOptions };
