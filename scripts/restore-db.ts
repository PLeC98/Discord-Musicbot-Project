// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 깨진 DB를 스냅샷으로 복원만 하고 끝난다(app/restore-db). `pnpm run restore-db`, 터미널이 없으면 `pnpm run restore-db --yes`.
// 봇 모듈을 import하면 로거가 콘솔을 가로채므로 콘솔이 아니라 로거로 남긴다(봇과 같은 모양)

import "../src/app/env-bootstrap.ts"; // 설정을 읽기 전에 .env를 읽는다(없으면 만든다)
import { PROJECT } from "../src/infra/project-paths.ts";
import { restoreDb } from "../src/app/restore-db.ts";

const yes = process.argv.slice(2).includes("--yes");
process.exit(await restoreDb(PROJECT.database, { terminal: process, now: Date.now, yes }));
