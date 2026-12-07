// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 직접 링크 파일의 먼 위치에서 받기 시작할 위치를 형식마다 구한다(통신 없음).
// 계획은 제너레이터다: 더 읽을 파일 구간을 내고(yield) 그 바이트를 받아 이어 간다. 요청, 한도, 응답 확인은 호출부(media/seek-start)가 맡는다.
// 시작 시각을 정확히 아는 형식만 이 경로를 탄다. 직접 링크는 나란히 받은 캐시로 "시작 위치 + 내보낸 시간"에서 갈아타므로 시각이 틀리면 그만큼 되풀이되거나 빠진다.

import { L } from "../../infra/log/text.ts";
import { fail, near, startTarget, type Layout, type Plan, type PlanContext } from "./common.ts";
import { planWav } from "./wav.ts";
import { planFlac } from "./flac.ts";
import { planOgg } from "./ogg.ts";
import { planMp4, planFaststart } from "./mp4.ts";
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
  if (!outcome.ok) return outcome;
  if (!sane(outcome.layout, ctx)) return fail(L.player.seekLayoutBad());
  if (outcome.layout.startByte < 2 * ctx.chunkBytes) return near();
  return outcome;
}

/** 형식이 낸 결과가 쓸 수 있는 값인가(조작한 파일의 계산이 넘치거나 뒤집혀도 ffmpeg에 엉뚱한 것을 보내지 않게): 파일 안의 정수 구간, 목표보다 앞인 유한한 시각 */
function sane(l: Layout, ctx: PlanContext): boolean {
  const ints = [l.startByte, l.endByte, l.zeros].every((n) => Number.isSafeInteger(n) && n >= 0);
  return ints && l.startByte < l.endByte && l.endByte <= ctx.totalBytes && l.zeros + l.head.length <= ctx.totalBytes && Number.isFinite(l.startedAtMs) && l.startedAtMs >= 0 && l.startedAtMs < ctx.targetMs && Number.isFinite(l.durationMs);
}

/** moov가 뒤에 있는 mp4를 처음부터 틀 스트림(moov를 앞으로 옮긴 헤더 + 원본 mdat 내용). mp4가 아니거나 그 배치가 아니면 이유 */
function* planFromStart(head: Buffer, ctx: PlanContext): Plan {
  if (head.length < 12 || head.toString("latin1", 4, 8) !== "ftyp") return fail(L.player.mp4Layout());
  const outcome = yield* planFaststart(head, ctx);
  if (!outcome.ok) return outcome;
  const l = outcome.layout;
  const ok = [l.startByte, l.endByte].every((n) => Number.isSafeInteger(n) && n >= 0) && l.startByte < l.endByte && l.endByte <= ctx.totalBytes;
  return ok ? outcome : fail(L.player.seekLayoutBad());
}

export { planDirectSeek, planFromStart };
export type { Need, Expect, Layout, Clock, Outcome, Plan, PlanContext } from "./common.ts";
