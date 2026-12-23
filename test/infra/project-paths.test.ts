// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/infra/project-paths.ts: 실행 중에 쓰는 경로는 모두 userdata 안에 있고, 저장소에 담긴 데이터와 화면 빌드 결과는 밖에 있다

import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { PROJECT } from "../../src/infra/project-paths.ts";

test("쓰는 경로는 모두 userdata 안이고, 저장소에 담긴 것은 밖이다", () => {
  const { root, userData, data, dashboardDist, ...written } = PROJECT;
  assert.equal(path.relative(root, userData), "userdata");
  const outside = Object.entries(written).filter(([, dir]) => !dir.startsWith(userData + path.sep));
  assert.deepEqual(outside, []);
  for (const dir of [data, dashboardDist]) assert.ok(!dir.startsWith(userData + path.sep), dir);
});
