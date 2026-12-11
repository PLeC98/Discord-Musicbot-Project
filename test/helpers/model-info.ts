// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// AI 모델 정보(config/ai-models, ai-prices)의 받은 사본을 임시 폴더로 돌린다. 운영 폴더(database/)의 사본을 읽거나 쓰지 않는다.
// profiles면 테스트용 모델 프로필(test/fixtures/ai-models.json: 테스트가 쓰는 모델만 추린 레지스트리 사본)을 둔다. 가격표는 비어 있다
//
//   const dir = useModelInfo({ profiles: true });

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as models from "../../src/config/ai-models.ts";
import * as prices from "../../src/config/ai-prices.ts";

const FIXTURE = path.join(import.meta.dirname, "..", "fixtures", "ai-models.json");

// 이 헬퍼가 만든 폴더. 테스트 파일마다 프로세스가 따로라 끝날 때 지운다(넘겨받은 dir은 만든 쪽이 지운다)
const made: string[] = [];
process.once("exit", () => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});

function useModelInfo({ profiles = false, dir }: { profiles?: boolean; dir?: string } = {}) {
  if (!dir) {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "model-info-"));
    made.push(dir);
  }
  if (profiles) fs.copyFileSync(FIXTURE, path.join(dir, "ai-models.json"));
  models._setDir(dir);
  prices._setDir(dir);
  return dir;
}

export { useModelInfo };
