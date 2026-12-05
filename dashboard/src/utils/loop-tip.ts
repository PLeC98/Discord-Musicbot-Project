// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 반복 버튼의 툴팁: 지금 모드와 누르면 바뀔 모드(라벨은 디스코드 패널의 반복 버튼과 같다). 라이브가 있으면 못 누르는 이유를 적는다
import { nextLoopMode, type Loop } from "../../../src/rules/loop-cycle.ts";
import { noticeText } from "./problem.ts";
import { text } from "../text/index.ts";

export function loopTip(s: { loop?: Loop; hasLive?: boolean } | null | undefined): string {
  if (s?.hasLive) return noticeText("live-no-loop").title;
  const loop = s?.loop ?? "off";
  return text.player.loopTip(text.bot.panel.loopLabel(loop), text.bot.panel.loopLabel(nextLoopMode(loop)));
}
