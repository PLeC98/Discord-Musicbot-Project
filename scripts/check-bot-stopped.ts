// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// pnpm install의 첫 단계(루트 preinstall). 이 폴더의 봇이 켜져 있거나 실행 잠금을 쥔 스크립트가 돌고 있으면 설치를 멈춘다.
// pnpm은 preinstall이 실패하면 node_modules와 잠금 파일을 건드리지 않으므로, 켜진 봇이 쓰는 모듈(네이티브 포함)이 바뀌지 않는다.
// 첫 설치에는 node_modules가 없으므로 Node 기본 모듈만 쓰는 파일만 불러온다

import "../src/infra/log/choose-at-start.ts"; // 다른 import보다 먼저 로그 언어를 고른다
import { acquireInstanceLock, heldByBot, holderText } from "../src/infra/instance-lock.ts";
import { PROJECT } from "../src/infra/project-paths.ts";
import { stopOnOldLayout } from "../src/infra/old-layout.ts";
import { scriptLine } from "../src/infra/script-line.ts";
import { L } from "../src/infra/log/text.ts";

stopOnOldLayout("install", 1); // 잠금이 userdata/에 폴더를 만들기 전에 본다

const held = await acquireInstanceLock(PROJECT.database, "scripts/check-bot-stopped.ts");
if (!held.ok) {
  scriptLine("install")("error", L.install.lockHeld({ holder: holderText(held), bot: heldByBot(held) }));
  process.exit(1);
}
await held.release();
