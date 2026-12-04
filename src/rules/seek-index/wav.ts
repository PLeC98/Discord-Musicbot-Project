// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// wav(PCM, float): 시각 → 바이트가 계산 한 번이다. 헤더의 RIFF, data 길이를 남은 오디오 길이로 고쳐 쓰고, 받기는 data 끝에서 멈춘다(그 뒤의 LIST 등을 오디오로 읽지 않게).

import { L } from "../../infra/log/text.ts";
import { fail, near, headTo, nearByEstimate, pastEnd, startTarget, type Outcome, type Plan, type PlanContext } from "./common.ts";

/** data 앞 헤더의 상한(1MB). 이 안에서 data를 못 찾으면 처음부터 받는다 */
const MAX_HEADER_BYTES = 1024 * 1024;
const PCM = 1;
const FLOAT = 3;
const EXTENSIBLE = 0xfffe;
const GUID_TAIL = Buffer.from([0x00, 0x00, 0x00, 0x00, 0x10, 0x00, 0x80, 0x00, 0x00, 0xaa, 0x00, 0x38, 0x9b, 0x71]);

type Format = { rate: number; align: number };

/** fmt 청크(at은 청크 헤더). PCM, float(확장 형식의 하위 형식 포함)이고 블록 정렬이 채널 × 비트 / 8일 때만 */
function formatOf(head: Buffer, at: number, size: number): Format | null {
  if (size < 16) return null;
  const tag = head.readUInt16LE(at + 8);
  // 확장 형식은 하위 형식 GUID 전체가 PCM, IEEE float의 표준 GUID여야 한다(앞 2바이트 뒤가 00000000-0010-8000-00AA00389B71)
  if (tag === EXTENSIBLE && (size < 40 || head.length < at + 8 + 40 || !head.subarray(at + 8 + 26, at + 8 + 40).equals(GUID_TAIL))) return null;
  const sub = tag === EXTENSIBLE ? head.readUInt16LE(at + 8 + 24) : tag;
  const channels = head.readUInt16LE(at + 10);
  const rate = head.readUInt32LE(at + 12);
  const align = head.readUInt16LE(at + 20);
  const bits = head.readUInt16LE(at + 22);
  if ((sub !== PCM && sub !== FLOAT) || !channels || !rate || !bits || align !== (channels * bits) / 8) return null;
  return { rate, align };
}

function* planWav(first: Buffer, ctx: PlanContext): Plan {
  let head = first;
  let fmt: Format | null = null;
  for (let at = 12; ;) {
    // 청크 헤더, fmt는 확장 형식의 하위 형식 GUID까지(40바이트)
    const want = at + 8 + (head.toString("latin1", at, at + 4) === "fmt " ? 40 : 0);
    if (want > head.length) {
      const more = yield* headTo(head, Math.max(want, head.length * 2), ctx.totalBytes, MAX_HEADER_BYTES);
      if (!more) return fail(L.player.wavNoData());
      head = more;
      continue;
    }
    const id = head.toString("latin1", at, at + 4);
    const size = head.readUInt32LE(at + 4);
    if (id === "data") {
      if (!fmt) return fail(L.player.wavNoFormat());
      const dataStart = at + 8;
      // 크기를 모르고 쓴 파일(0, 0xFFFFFFFF)이나 파일보다 큰 값은 파일 끝까지
      const dataEnd = size === 0 || size === 0xffffffff || dataStart + size > ctx.totalBytes ? ctx.totalBytes : dataStart + size;
      return layoutOf(head.subarray(0, dataStart), fmt, dataStart, dataEnd, ctx);
    }
    if (id === "fmt ") {
      fmt = formatOf(head, at, size);
      if (!fmt) return fail(L.player.wavNotPcm());
    }
    at += 8 + size + (size & 1);
  }
}

function layoutOf(header: Buffer, fmt: Format, dataStart: number, dataEnd: number, ctx: PlanContext): Outcome {
  const frames = Math.floor((dataEnd - dataStart) / fmt.align);
  const durationMs = (frames / fmt.rate) * 1000;
  if (pastEnd(ctx, durationMs)) return fail(L.player.seekPastEnd());
  if (nearByEstimate(ctx, durationMs, dataStart, dataEnd)) return near();
  const frame = Math.floor(((startTarget(ctx) ?? 0) / 1000) * fmt.rate);
  const startByte = dataStart + frame * fmt.align;
  const remain = dataStart + frames * fmt.align - startByte;
  const head = Buffer.from(header);
  head.writeUInt32LE(dataStart - 8 + remain, 4); // RIFF
  head.writeUInt32LE(remain, dataStart - 4); // data
  return { ok: true, layout: { format: "wav", head, zeros: 0, startByte, endByte: startByte + remain, startedAtMs: (frame / fmt.rate) * 1000, inputSeek: false, expectStart: null, durationMs } };
}

export { planWav };
