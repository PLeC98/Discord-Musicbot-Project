// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 사용자 데이터가 예전 위치(봇 폴더 바로 아래)에 남아 있으면 멈춘다. 그대로 켜면 userdata/에 빈 DB와 새 비밀 키가 생긴다.
// .env를 만들거나 실행 잠금을 쥐기 전에 호출한다(둘 다 userdata/에 파일을 만든다). 옮기는 것은 사람이 한다.
// 설치 전 확인(scripts/check-bot-stopped)이 node_modules 없이 호출하므로 Node 기본 모듈만 쓴다

import fs from "node:fs";
import path from "node:path";
import { PROJECT } from "./project-paths.ts";
import { scriptLine } from "./script-line.ts";
import { L } from "./log/text.ts";

/** 봇 폴더 바로 아래에 있던 이름. userdata/ 안에서도 같은 이름이다 */
const MOVED = ["database", ".env", "certs", "logs", "audio_cache", "vendor"] as const;

const has = (dir: string, pattern: RegExp) => fs.existsSync(dir) && fs.readdirSync(dir).some((name) => pattern.test(name));

/**
 * 예전 위치에 남은 것 가운데 옮겨야 할 이름들. 없으면 빈 배열을 반환한다.
 * 잃으면 안 되는 것(DB, .env, 인증서, 감사 기록)이 하나라도 있을 때만 알린다. 이때 다시 받을 수 있는 audio_cache, vendor도 포함한다.
 * userdata/에 같은 것이 있어도 알린다(설치만 해도 생기는 파일이라 이미 옮겼다는 뜻이 아니다)
 */
function leftBehind(root: string = PROJECT.root): string[] {
  const at = (...parts: string[]) => path.join(root, ...parts);
  const matters = has(at("database"), /\.db$/) || fs.existsSync(at(".env")) || has(at("certs"), /\.pem$/) || fs.existsSync(at("logs", "audit"));
  return matters ? MOVED.filter((name) => fs.existsSync(at(name))) : [];
}

/** 예전 위치에 남았으면 옮길 것을 알리고 종료 코드 code로 끝낸다. 로그 언어를 고른 뒤에 호출한다 */
function stopOnOldLayout(category: string, code: number): void {
  const names = leftBehind();
  if (!names.length) return;
  scriptLine(category)("error", L.core.oldLayoutLeft({ names: names.join(", "), to: PROJECT.userData }));
  process.exit(code);
}

export { leftBehind, stopOnOldLayout };
