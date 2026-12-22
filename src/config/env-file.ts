// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// .env 읽기. 저절로 만들지 않는다. 미리 정해 두고 싶은 값이 있는 사람만 .env.example을 보고 만든다(없으면 첫 설정이 값을 묻는다).
// 진입 파일만 호출한다(설정 모듈은 process.env만 본다). 테스트는 진입 파일을 import하지 않으므로 .env를 읽지 않는다

import fs from "fs";
import { PROJECT } from "../infra/project-paths.ts";

/** 실행기(scripts/dev)나 셸만 넘기는 이름. .env에 적혀 있어도 올리지 않는다(.env로 켜 둔 채 잊으면 같은 PC의 다른 웹 페이지가 로그인한 대시보드 세션으로 요청할 수 있다) */
const LAUNCHER_ONLY = ["DASHBOARD_DEV_ORIGIN"];

/** .env가 있으면 process.env에 올린다. 이미 있는 환경 변수(셸이 준 값)는 덮지 않고, LAUNCHER_ONLY는 올리지 않는다. 읽었으면 true */
function loadEnv(target = PROJECT.env) {
  if (!fs.existsSync(target)) return false;
  const given = new Set(LAUNCHER_ONLY.filter((name) => name in process.env));
  process.loadEnvFile(target);
  for (const name of LAUNCHER_ONLY) if (!given.has(name)) delete process.env[name];
  return true;
}

export { loadEnv, LAUNCHER_ONLY };
