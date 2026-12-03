// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { playCommand } from "./play.ts";
import { checkAddFirst } from "../../usecases/permissions.ts";

// 우선 추가(대기열 맨 앞 삽입)는 재생 순서를 바꾸는 조작. DJ 계층 필요
const exported = playCommand({
  help: { section: "play", tier: "dj" },
  name: "playfirst",
  permission: checkAddFirst,
  insertFirst: true,
});
export default exported;
