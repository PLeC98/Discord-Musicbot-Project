// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 폴더 안의 항목 이름(정렬). 폴더 잠금(infra/instance-lock)이 만드는 잠금 파일은 뺀다(정리 대상이 아니다)

import fs from "node:fs";
import { LOCK_FILES } from "../../src/infra/instance-lock.ts";

const locks = new Set<string>(LOCK_FILES);

const folderNames = (dir: string) =>
  fs
    .readdirSync(dir)
    .filter((name) => !locks.has(name))
    .sort();

export { folderNames };
