// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/sources/direct-open.ts: 직접 링크를 GET 하나로 열어 판정하고, 읽은 앞부분은 되돌려 넣는다

import { Readable } from "node:stream";
import { test } from "node:test";
import assert from "node:assert/strict";
import { openLink, openFollowing, type AudioStream, type OpenOptions } from "../../src/sources/direct-open.ts";
import { taggedMp3 } from "../helpers/tagged-audio.ts";

/** 가짜 SafeUrl: 그 응답(헤더, 본문, 마지막 주소). endless면 다 보낸 뒤에도 닫지 않고 같은 청크를 계속 보낸다 */
function netOf(body: Buffer, headers: Record<string, unknown>, { url = "https://final.test/x", endless = false } = {}) {
  const asked: OpenOptions[] = [];
  const net = {
    getStream: async (_url: string, _deps?: undefined, opts: OpenOptions = {}) => {
      asked.push(opts);
      let at = 0;
      const stream = new Readable({
        read() {
          if (at >= body.length && !endless) return void this.push(null);
          const piece = body.subarray(at % body.length, (at % body.length) + 1000);
          at += piece.length;
          this.push(piece);
        },
      });
      return Object.assign(stream, { headers, status: 200, url }) as AudioStream;
    },
  };
  return { net, asked };
}

const read = async (stream: Readable) => {
  const chunks: Buffer[] = [];
  for await (const chunk of stream as AsyncIterable<Buffer>) chunks.push(chunk);
  return Buffer.concat(chunks);
};

test("음원: 앞부분을 읽어 판정하고 되돌려 넣는다(본문이 원본과 같다). 크기, 라디오가 아님", async (t) => {
  const mp3 = await taggedMp3();
  if (!mp3) return t.skip("ffmpeg로 픽스처를 만들 수 없음");
  const { net } = netOf(mp3, { "content-type": "application/octet-stream", "content-length": String(mp3.length) });
  const opened = await openLink("https://files.test/a", { net });
  assert.equal(opened.kind, "file");
  if (opened.kind !== "file") return;
  assert.deepEqual([opened.length, opened.radio], [mp3.length, false]);
  assert.equal(Buffer.compare(await read(opened.body), mp3), 0);
});

test("웹 페이지, 이미지는 음원이 아니다(확장자가 거짓이어도)", async () => {
  assert.deepEqual(await openLink("https://files.test/a.mp3", { net: netOf(Buffer.from("<!doctype html><p>없음</p>"), { "content-type": "text/html" }).net }), { kind: "page" });
  const png = Buffer.from("89504e470d0a1a0a0000000d494844520000000100000001080600000000", "hex");
  assert.deepEqual(await openLink("https://files.test/a.mp3", { net: netOf(png, { "content-type": "image/png" }).net }), { kind: "other" });
});

test("HLS, 단순 목록: 다 읽고, 상대 주소의 기준은 리다이렉트를 거친 마지막 주소", async () => {
  const hls = await openLink("https://short.test/live", { net: netOf(Buffer.from("#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\nseg1.ts\n"), { "content-type": "text/plain" }, { url: "https://cdn.test/radio/index.m3u8" }).net });
  assert.equal(hls.kind, "hls");
  if (hls.kind === "hls") assert.deepEqual([hls.url, hls.text.includes("seg1.ts")], ["https://cdn.test/radio/index.m3u8", true]);
  const pls = await openLink("https://site.test/listen.pls", { net: netOf(Buffer.from("[playlist]\nFile1=stream/128\n"), { "content-type": "audio/x-scpls" }, { url: "https://radio.test/x/listen.pls" }).net });
  assert.deepEqual(pls, { kind: "list", target: "https://radio.test/x/stream/128" });
  const huge = await openLink("https://site.test/big.m3u8", { net: netOf(Buffer.from(`#EXTM3U\n#EXT-X-VERSION:3\n${"#EXTINF:1,\nseg.ts\n".repeat(80_000)}`), { "content-type": "application/x-mpegurl" }).net });
  assert.deepEqual(huge, { kind: "other" }, "1MB 넘는 목록은 읽지 않는다");
});

test("인터넷 라디오(끝이 없는 응답): 앞부분만 읽고 바로 반환하고, 본문은 이어 흐른다", { timeout: 10_000 }, async (t) => {
  const mp3 = await taggedMp3();
  if (!mp3) return t.skip("ffmpeg로 픽스처를 만들 수 없음");
  const { net } = netOf(mp3.subarray(0, 8000), { "content-type": "audio/mpeg", "icy-name": "라디오" }, { endless: true });
  const opened = await openLink("https://radio.test/stream", { net });
  assert.equal(opened.kind, "file");
  if (opened.kind !== "file") return;
  assert.deepEqual([opened.radio, opened.length], [true, null]);
  let got = 0;
  for await (const chunk of opened.body as AsyncIterable<Buffer>) {
    got += chunk.length;
    if (got > 20_000) break;
  }
  assert.ok(got > 20_000);
});

test("구간으로 열면(이어받기) 판정 없이 그 응답을 그대로. 받는 형식은 모두(판정이 거절한다)", async () => {
  const { net, asked } = netOf(Buffer.from("anything"), { "content-type": "audio/mpeg" });
  const opened = await openLink("https://files.test/a.mp3", { net, from: 4096, ifRange: '"e1"' });
  assert.equal(opened.kind, "file");
  assert.deepEqual([asked[0].from, asked[0].ifRange, asked[0].accept?.contentType.test("text/html")], [4096, '"e1"', true]);
  if (opened.kind === "file") opened.body.destroy();
});

test("열리지 않으면 SafeUrl의 오류를 그대로 던진다(호출부가 숨긴다)", async () => {
  const net = {
    getStream: async () => {
      throw new Error("SSRF 차단: 10.0.0.1");
    },
  };
  await assert.rejects(openLink("https://files.test/a", { net }), /10\.0\.0\.1/);
});

/** ICY 본문: metaint 바이트마다 블록(첫 블록에만 제목, 나머지는 길이 0) */
function withIcyBlocks(audio: Buffer, metaint: number, title: string): Buffer {
  const meta = Buffer.from(`StreamTitle='${title}';`, "utf8");
  const size = Math.ceil(meta.length / 16);
  const first = Buffer.concat([Buffer.from([size]), meta, Buffer.alloc(size * 16 - meta.length)]);
  const parts: Buffer[] = [];
  for (let at = 0, n = 0; at < audio.length; at += metaint, n++) {
    parts.push(audio.subarray(at, at + metaint));
    if (at + metaint < audio.length) parts.push(n === 0 ? first : Buffer.from([0]));
  }
  return Buffer.concat(parts);
}

test("라디오 제목: onTitle을 주면 블록을 요청하고, 앞부분 판정 전에 첫 바이트부터 떼어 소리만 넘기고 제목을 알린다", async (t) => {
  const mp3 = await taggedMp3();
  if (!mp3) return t.skip("ffmpeg로 픽스처를 만들 수 없음");
  // audio/*가 아니라 앞부분을 읽어 판정하는 길(application/ogg로 답하는 방송도 블록을 보냈다)
  const { net, asked } = netOf(withIcyBlocks(mp3, 500, "가수 - 곡"), { "content-type": "application/octet-stream", "icy-name": "라디오", "icy-metaint": "500" });
  const titles: string[] = [];
  const opened = await openLink("https://radio.test/stream", { net, onTitle: (title) => titles.push(title.text) });
  assert.equal(opened.kind, "file");
  if (opened.kind !== "file") return;
  assert.equal((asked[0] as { icy?: boolean }).icy, true);
  assert.equal(Buffer.compare(await read(opened.body), mp3), 0, "블록이 빠진 소리가 원본과 같다");
  assert.deepEqual(titles, ["가수 - 곡"]);
});

test("라디오 제목: onTitle이 없거나 구간 요청이면 블록을 요청하지 않고 본문을 건드리지 않는다", async () => {
  const body = withIcyBlocks(Buffer.alloc(3000, 1), 500, "x");
  const plain = netOf(body, { "content-type": "audio/mpeg", "icy-name": "라디오", "icy-metaint": "500" });
  const opened = await openLink("https://radio.test/stream", { net: plain.net });
  assert.equal((plain.asked[0] as { icy?: boolean }).icy, undefined);
  if (opened.kind === "file") assert.equal(Buffer.compare(await read(opened.body), body), 0);
  const ranged = netOf(body, { "content-type": "audio/mpeg", "icy-metaint": "500" });
  const part = await openLink("https://radio.test/stream", { net: ranged.net, from: 10, onTitle: () => assert.fail("구간 요청에서 제목을 읽었다") });
  assert.equal((ranged.asked[0] as { icy?: boolean }).icy, undefined);
  if (part.kind === "file") part.body.destroy();
});

test("라디오 제목: 단순 목록(PLS)을 따라간 주소에도 블록을 요청한다", async () => {
  const asked: Array<{ url: string; icy?: boolean }> = [];
  const net = {
    getStream: async (url: string, _deps?: undefined, opts: { icy?: boolean } = {}) => {
      asked.push({ url, icy: opts.icy });
      const pls = url.endsWith(".pls");
      const body = pls ? Buffer.from("[playlist]\nFile1=https://radio.test/live\n") : Buffer.alloc(2000, 1);
      return Object.assign(Readable.from([body]), { headers: pls ? { "content-type": "audio/x-scpls" } : { "content-type": "audio/mpeg", "icy-name": "라디오" }, status: 200, url }) as AudioStream;
    },
  };
  const opened = await openFollowing("https://site.test/listen.pls", { net, onTitle: () => {} });
  assert.deepEqual(asked, [
    { url: "https://site.test/listen.pls", icy: true },
    { url: "https://radio.test/live", icy: true },
  ]);
  if (opened.kind === "file") opened.body.destroy();
});
