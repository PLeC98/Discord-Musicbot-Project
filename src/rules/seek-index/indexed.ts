// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 앞부분에 인덱스가 있는 파일(webm Cues, fMP4의 sidx): 유튜브와 같은 해석(rules/container-index)에 파일이 적은 곡 길이를 쓴다.

import { L } from "../../infra/log/text.ts";
import { readIndex, headerOf, startPoint, FIRST_BYTES, MAX_HEAD_BYTES } from "../container-index.ts";
import { fail, headTo, pastEnd, type Plan, type PlanContext } from "./common.ts";

function* planIndexed(first: Buffer, ctx: PlanContext): Plan {
  let head = first;
  for (;;) {
    const read = readIndex(head, ctx.totalBytes);
    if (!read.ok && "need" in read) {
      const more = yield* headTo(head, read.need, ctx.totalBytes, MAX_HEAD_BYTES);
      if (!more) return fail(L.player.seekIndexBeyondHead());
      head = more;
      continue;
    }
    if (!read.ok) return fail(read.why);
    const { index } = read;
    if (index.durationMs === null) return fail(L.player.seekNoLength());
    if (pastEnd(ctx, index.durationMs)) return fail(L.player.seekPastEnd());
    const point = startPoint(index, { targetMs: ctx.targetMs, durationMs: index.durationMs, chunkBytes: ctx.chunkBytes });
    if ("why" in point) return fail(point.why);
    return { ok: true, layout: { format: index.kind, head: headerOf(head, index), zeros: 0, startByte: point.byte, endByte: ctx.totalBytes, startedAtMs: point.startedAtMs, inputSeek: false, expectStart: { bytes: FIRST_BYTES[index.kind], check: point.expectStart }, durationMs: index.durationMs } };
  }
}

export { planIndexed };
