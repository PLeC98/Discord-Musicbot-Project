// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 유튜브 쿠키(로그인된 세션 그 자체). 비밀 표(store/secrets)에 암호화해 두고, yt-dlp를 한 번 돌릴 때만 복호화해 파일로 쓴다.
//
// yt-dlp는 `--cookies FILE`을 읽고 끝나면서 고친 쿠키를 그 파일에 되쓴다. 그래서 실행마다 따로 파일을 주고(checkout),
// 끝나면 바뀐 내용을 되담은 뒤 파일을 삭제한다(release). 그사이 대시보드에서 새 쿠키를 입력했으면 되담지 않는다(새것을 옛것으로 덮지 않게).
// 파일은 봇 전용 임시 폴더(database/tmp)에 본인만 읽게(0600) 둔다. Windows는 이 비트를 안 보고 사용자 폴더 권한을 따른다.
// 꺼지다 남은 파일은 기동 시 치운다(sweep).

import fs from "fs";
import path from "path";
import crypto from "crypto";
import logger from "../infra/log/logger.ts";
import { codeOf, messageOf } from "../rules/error-kind.ts";
const log = logger.child({ category: "youtube" });
import { PROJECT } from "../infra/project-paths.ts";
import * as secrets from "./secrets.ts";
import { settingsDb } from "./settings-db.ts";
import { L } from "../infra/log/text.ts";

const NAME = "youtube.cookies";
const PREFIX = "cookies-";
/** yt-dlp 옵션의 cookies 필드에 이 값이 오면 실행 때 복호화한 쿠키 파일로 바꾼다(sources/youtube/ytdlp-run) */
const JAR = "cookie-jar:youtube";

// 파일을 둘 경로. 테스트가 교체한다
let dir = path.join(PROJECT.database, "tmp");

// 줄바꿈만 맞추고 내용은 손대지 않는다(Netscape 형식은 탭으로 필드를 나눈다. 브라우저 확장에서 붙여넣어도 탭은 그대로 온다)
const normalize = (text: unknown) =>
  String(text ?? "")
    .replace(/\r\n/g, "\n")
    .trim();

/** 교체한다. 빈 문자열이면 삭제한다. 저장했으면 true */
function save(text: unknown): boolean {
  const body = normalize(text);
  if (!body) {
    secrets.remove(NAME);
    return false;
  }
  secrets.put(NAME, `${body}\n`);
  return true;
}

/**
 * 쓸 수 있는 쿠키가 있는가(저장했고 지금 키로 복호화된다).
 * DB를 열기 전(기동 전, 테스트)에는 없는 것으로 본다. 곡 찾기 실패의 안내에도 쓰는 판정이라 예외를 던지면 원래 오류를 덮는다
 */
function ready() {
  return settingsDb.isOpen() && secrets.read(NAME).state === "ok";
}

/** 실행 하나에 줄 쿠키 파일. 쿠키가 없으면 null */
function checkout(): { file: string; text: string; since: number | null } | null {
  const got = secrets.read(NAME);
  if (got.state !== "ok") return null;
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${PREFIX}${process.pid}-${crypto.randomBytes(6).toString("hex")}.txt`);
  fs.writeFileSync(file, got.value, { flag: "wx", mode: 0o600 });
  return { file, text: got.value, since: secrets.status(NAME).updatedAt };
}

/** 실행이 끝났다. yt-dlp가 고친 쿠키를 되담고(그사이 새로 입력한 것이 없을 때만) 파일을 삭제한다 */
function release(held: { file: string; text: string; since: number | null }) {
  try {
    const now = fs.readFileSync(held.file, "utf8");
    if (normalize(now) && normalize(now) !== normalize(held.text) && secrets.status(NAME).updatedAt === held.since) save(now);
  } catch (error) {
    // 되담지 못했으면 쿠키는 그대로다
    if (codeOf(error) !== "ENOENT") log.warn(L.youtube.refreshedCookiesSaveFailed({ error: messageOf(error) }));
  } finally {
    fs.rmSync(held.file, { force: true });
  }
}

/** 꺼지다 남은 쿠키 파일을 치운다. 기동 시 한 번 */
function sweep() {
  let left: string[];
  try {
    left = fs.readdirSync(dir).filter((name) => name.startsWith(PREFIX));
  } catch (error) {
    // 폴더가 없으면 치울 것도 없다
    if (codeOf(error) !== "ENOENT") log.warn(L.youtube.leftoverCookieFilesListFailed({ error: messageOf(error) }));
    return;
  }
  for (const name of left) fs.rmSync(path.join(dir, name), { force: true });
  if (left.length) log.info(L.youtube.leftoverCookieFilesRemoved({ count: left.length }));
}

/** 옛 쿠키 파일(config/cookies.txt)이 남아 있으면 기동 시 한 줄. 읽지도 삭제하지도 않는다 */
function warnLegacyFile(configDir = PROJECT.config) {
  const file = path.join(configDir, "cookies.txt");
  if (fs.existsSync(file) && fs.statSync(file).size > 0) {
    log.warn(L.youtube.cookiesFileIgnored());
  }
}

// 테스트: 파일을 둘 경로를 바꾼다
function _setDir(next: string) {
  dir = next;
}

export { save, ready, checkout, release, sweep, warnLegacyFile, JAR, _setDir };
