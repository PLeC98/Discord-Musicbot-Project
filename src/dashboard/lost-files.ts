// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 목록(index.json)을 믿을 수 없을 때 목록에 없는 파일을 삭제하지 않고 같은 저장 폴더의 lost/로 옮긴다. 운영자가 되찾거나, 디스플레이 설정 초기화가 삭제한다

import fs from "node:fs";
import path from "node:path";
import logger from "../infra/log/logger.ts";
import { messageWithCode } from "../infra/error-text.ts";
import { L } from "../infra/log/text.ts";
const log = logger.child({ category: "dashboard" });

const LOST = "lost";

// dir 안의 항목들(파일, 폴더)을 lost/로 옮긴다. 옮기지 못한 것은 그 자리에 둔다
function moveToLost(dir: string, names: string[]) {
  if (!names.length) return;
  const to = path.join(dir, LOST);
  let moved = 0;
  for (const name of names) {
    try {
      fs.mkdirSync(to, { recursive: true });
      fs.renameSync(path.join(dir, name), path.join(to, `${Date.now()}-${name}`));
      moved++;
    } catch (error) {
      log.warn(L.dashboard.lostFileMoveFailed({ name, error: messageWithCode(error) }));
    }
  }
  if (moved) log.warn(L.dashboard.lostFilesKept({ count: moved, folder: to }));
}

/**
 * 목록에 없지만 삭제하면 안 되는 것(lost)을 옮긴다. 깨진 목록은 함께 옮기고,
 * 읽은 목록(ok)은 형식 검사에서 떨어진 기록이 다음 저장에 덮이므로 사본을 함께 남긴다
 */
function keepLost({ dir, index, state, lost }: { dir: string; index: string; state: "ok" | "none" | "broken"; lost: string[] }) {
  const copy = `${index}.bak`;
  const copied = state === "ok" && lost.length > 0;
  if (copied) {
    try {
      fs.copyFileSync(path.join(dir, index), path.join(dir, copy));
    } catch (error) {
      log.warn(L.dashboard.lostFileMoveFailed({ name: copy, error: messageWithCode(error) }));
    }
  }
  moveToLost(dir, [...lost, ...(state === "broken" ? [index] : []), ...(copied && fs.existsSync(path.join(dir, copy)) ? [copy] : [])]);
}

/** 올리다 끊긴 것처럼 목록에 이름이 없는 것을 삭제한다. 삭제하지 못한 것은 다음에 읽을 때 다시 한다 */
function dropOrphans(dir: string, names: string[]) {
  for (const name of names) {
    try {
      fs.rmSync(path.join(dir, name), { recursive: true, force: true });
    } catch (error) {
      log.warn(L.dashboard.orphanRemoveFailed({ name, error: messageWithCode(error) }));
    }
  }
}

/** lost/를 삭제한다 */
const removeLost = (dir: string) => fs.rmSync(path.join(dir, LOST), { recursive: true, force: true, maxRetries: 3 });

export { keepLost, dropOrphans, removeLost };
