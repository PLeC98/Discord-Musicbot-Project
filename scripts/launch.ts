// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 봇 실행. `pnpm start`, `pnpm run dev`.
// 봇(src/index.ts)을 자식으로 실행하고 대시보드에서 다시 시작하면 다시 실행한다(app/launcher). pm2, systemd, 도커도 이것을 실행한다.

import "../src/infra/log/choose-at-start.ts"; // 다른 import보다 먼저 로그 언어를 고른다
import childProcess from "node:child_process";
import path from "node:path";
import { launch } from "../src/app/launcher.ts";
import { asText } from "../src/infra/log/log-text.ts";

launch(path.join(import.meta.dirname, "..", "src", "index.ts"), {
  spawn: (command, args, options) => childProcess.spawn(command, args, options),
  proc: process,
  exit: (code) => process.exit(code),
  say: (line) => console.log(asText(line)),
});
