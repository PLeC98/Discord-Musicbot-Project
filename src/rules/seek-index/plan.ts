// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 직접 링크 파일의 먼 위치에서 받기 시작할 위치를 형식마다 구한다(통신 없음).
// 계획은 제너레이터다: 더 읽을 파일 구간을 내고(yield) 그 바이트를 받아 이어 간다. 요청, 한도, 응답 확인은 호출부(media/seek-start)가 맡는다.
// 시작 시각을 정확히 아는 형식만 이 경로를 탄다. 직접 링크는 나란히 받은 캐시로 "시작 위치 + 내보낸 시간"에서 갈아타므로 시각이 틀리면 그만큼 되풀이되거나 빠진다.

import { L } from "../../infra/log/text.ts";
import { fail, near, startTarget, type Plan, type PlanContext } from "./common.ts";
import { planWav } from "./wav.ts";
import { planFlac } from "./flac.ts";
import { planOgg } from "./ogg.ts";
import { planMp4 } from "./mp4.ts";
import { planMp3 } from "./mp3.ts";
import { planIndexed } from "./indexed.ts";

type Format = (head: Buffer, ctx: PlanContext) => Plan;

/** 앞부분의 시그니처로 형식을 판별한다. 모르면 null */
function formatOf(head: Buffer): Format | null {
  if (head.length < 12) return null;
  const tag = head.toString("latin1", 0, 4);
  if (tag === "fLaC") return planFlac;
  if (tag === "OggS") return planOgg;
  if (tag === "RIFF" && head.toString("latin1", 8, 12) === "WAVE") return planWav;
  if (head.readUInt32BE(0) === 0x1a45dfa3) return planIndexed;
  if (head.toString("latin1", 4, 8) === "ftyp") return planMp4;
  if (tag.startsWith("ID3") || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0)) return planMp3;
  return null;
}

/** head는 파일 앞부분(첫 응답에서 읽은 것). 형식을 판별해 그 계획을 돌리고, 선택한 위치가 첫 두 청크 안이면 처음부터 받게 한다 */
function* planDirectSeek(head: Buffer, ctx: PlanContext): Plan {
  const format = formatOf(head);
  if (!format) return fail(L.player.seekFormatUnknown());
  if (startTarget(ctx) === null) return near();
  const outcome = yield* format(head, ctx);
  if (outcome.ok && outcome.layout.startByte < 2 * ctx.chunkBytes) return near();
  return outcome;
}

export { planDirectSeek };
export type { Need, Expect, Layout, Outcome, Plan, PlanContext } from "./common.ts";
