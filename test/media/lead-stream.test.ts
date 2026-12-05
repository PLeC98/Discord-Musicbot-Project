// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/media/lead-stream.ts: 청크 스트림 앞에 헤더와 0을 붙여 내보내고, 부수기와 오류, 스트림 정보는 청크 스트림과 연결한다

import { PassThrough } from "node:stream";
import { test } from "node:test";
import assert from "node:assert/strict";
import { withLead } from "../../src/media/lead-stream.ts";

const collect = async (stream: AsyncIterable<Buffer>) => {
  const parts: Buffer[] = [];
  for await (const part of stream) parts.push(part);
  return Buffer.concat(parts);
};

test("헤더, 0(64KB 단위를 넘는 양도), 받은 바이트 순서로 내보낸다. stats는 청크 스트림의 것이다", async () => {
  const inner = Object.assign(new PassThrough(), { stats: () => ({ received: 42 }) });
  inner.end(Buffer.from("BODY"));
  const out = withLead(inner, Buffer.from("HEAD"), 70_000);
  const all = await collect(out);
  assert.equal(all.length, 4 + 70_000 + 4);
  assert.equal(all.subarray(0, 4).toString(), "HEAD");
  assert.ok(all.subarray(4, 70_004).every((byte) => byte === 0));
  assert.equal(all.subarray(70_004).toString(), "BODY");
  assert.deepEqual(out.stats(), { received: 42 });
});

test("lead 스트림을 부수면 청크 스트림도 부서진다(헤더를 다 내보내기 전이라도)", async () => {
  const inner = new PassThrough();
  const out = withLead(inner, Buffer.alloc(1024 * 1024), 0);
  out.destroy();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(inner.destroyed, true);
});

test("청크 스트림의 오류는 lead 스트림의 오류로 전달된다", async () => {
  const inner = new PassThrough();
  const out = withLead(inner, Buffer.from("HEAD"), 0);
  const failed = new Promise((resolve) => out.once("error", resolve));
  out.resume();
  inner.destroy(new Error("ECONNRESET"));
  assert.match(String(((await failed) as Error).message), /ECONNRESET/);
});
