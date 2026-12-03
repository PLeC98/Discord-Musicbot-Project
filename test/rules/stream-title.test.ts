// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/rules/stream-title.ts: ICY 블록을 떼어 소리만 남기고 제목을 읽는다, Ogg 주석 헤더에서 곡마다 제목을 읽는다

import { test } from "node:test";
import assert from "node:assert/strict";
import { icyReader, oggTitleReader, type StreamTitle } from "../../src/rules/stream-title.ts";

/** 바이트를 n바이트씩(마지막은 남은 만큼) 나눈다 */
const pieces = (bytes: Buffer, n: number) => Array.from({ length: Math.ceil(bytes.length / n) }, (_, i) => bytes.subarray(i * n, i * n + n));

/** ICY 블록: 길이 바이트(16바이트 단위)와 0으로 채운 메타데이터 */
function icyBlock(meta: string | Buffer): Buffer {
  const body = typeof meta === "string" ? Buffer.from(meta, "utf8") : meta;
  const size = Math.ceil(body.length / 16);
  return Buffer.concat([Buffer.from([size]), body, Buffer.alloc(size * 16 - body.length)]);
}

function readIcy(stream: Buffer, metaint: number, n: number) {
  const reader = icyReader(metaint);
  const audio: Buffer[] = [];
  const titles: StreamTitle[] = [];
  let lost = 0;
  for (const piece of pieces(stream, n)) {
    const read = reader.feed(piece);
    audio.push(...read.audio);
    titles.push(...read.titles);
    if (read.lost) lost++;
  }
  return { audio: Buffer.concat(audio), titles, lost };
}

test("ICY: 간격마다 블록을 떼어 소리만 남기고, 바뀐 제목만 알린다(어떻게 잘려 와도)", () => {
  const metaint = 32;
  const a = Buffer.alloc(metaint, 1);
  const b = Buffer.alloc(metaint, 2);
  const c = Buffer.alloc(metaint, 3);
  const d = Buffer.alloc(10, 4);
  const stream = Buffer.concat([a, icyBlock("StreamTitle='가수 - 곡';StreamUrl='';"), b, Buffer.from([0]), c, icyBlock("StreamTitle='가수 - 곡';"), d]);
  for (const n of [1, 3, 7, 32, 33, 1000]) {
    const { audio, titles, lost } = readIcy(stream, metaint, n);
    assert.equal(Buffer.compare(audio, Buffer.concat([a, b, c, d])), 0, `${n}바이트씩`);
    assert.deepEqual(titles, [{ text: "가수 - 곡", raw: null }], `${n}바이트씩`);
    assert.equal(lost, 0);
  }
});

test("ICY: 빈 제목도 알린다. UTF-8이 아니면 latin1로 읽고 원본 바이트를 남긴다. 따옴표가 든 제목", () => {
  const latin = Buffer.concat([Buffer.from("StreamTitle='Beyonc", "latin1"), Buffer.from([0xe9]), Buffer.from(" - Halo';", "latin1")]);
  const stream = Buffer.concat([Buffer.alloc(8), icyBlock(latin), Buffer.alloc(8), icyBlock("StreamTitle='';"), Buffer.alloc(8), icyBlock("StreamTitle='Guns N' Roses - Don't Cry';"), Buffer.alloc(8)]);
  const { titles } = readIcy(stream, 8, 5);
  assert.deepEqual(
    titles.map((t) => [t.text, t.raw?.toString("hex") ?? null]),
    [
      ["Beyoncé - Halo", Buffer.from("Beyoncé - Halo", "latin1").toString("hex")],
      ["", null],
      ["Guns N' Roses - Don't Cry", null],
    ],
  );
});

test("ICY: 블록 자리에 블록이 아닌 것이 있으면(간격이 어긋남) 떼기를 그만두고 나머지를 그대로 넘긴다", () => {
  const metaint = 16;
  const head = Buffer.alloc(metaint, 1);
  // 길이 바이트 2(32바이트)인데 그 자리는 소리다
  const rest = Buffer.concat([Buffer.from([2]), Buffer.alloc(32, 9), Buffer.alloc(40, 7), icyBlock("StreamTitle='x';")]);
  const { audio, titles, lost } = readIcy(Buffer.concat([head, rest]), metaint, 6);
  assert.equal(lost, 1);
  assert.deepEqual(titles, []);
  assert.equal(Buffer.compare(audio, Buffer.concat([head, rest.subarray(1)])), 0, "길이 바이트 하나만 빠지고 나머지는 그대로");
});

/** Ogg 페이지 하나. 패킷마다 레이싱 표를 만든다(255바이트 단위, 255 미만인 조각이 패킷 끝). open: 마지막 패킷이 다음 페이지로 이어진다(길이가 255의 배수여야 한다) */
function oggPage(serial: number, { bos = false, open = false }: { bos?: boolean; open?: boolean }, ...packets: Buffer[]): Buffer {
  const lacing: number[] = [];
  packets.forEach((p, i) => {
    let left = p.length;
    while (left >= 255) {
      lacing.push(255);
      left -= 255;
    }
    if (!(open && i === packets.length - 1)) lacing.push(left);
  });
  const head = Buffer.alloc(27);
  head.write("OggS", 0, "latin1");
  head[5] = bos ? 2 : 0;
  head.writeUInt32LE(serial, 14);
  head[26] = lacing.length;
  return Buffer.concat([head, Buffer.from(lacing), ...packets]);
}

/** 주석 목록(vendor, 이름=값) */
function comments(...entries: string[]): Buffer {
  const parts = [Buffer.alloc(4), Buffer.from("vendor"), Buffer.alloc(4)];
  parts[0].writeUInt32LE(6);
  parts[2].writeUInt32LE(entries.length);
  for (const e of entries) {
    const len = Buffer.alloc(4);
    const text = Buffer.from(e, "utf8");
    len.writeUInt32LE(text.length);
    parts.push(len, text);
  }
  return Buffer.concat(parts);
}
const opusTags = (...entries: string[]) => Buffer.concat([Buffer.from("OpusTags", "latin1"), comments(...entries)]);

function readOgg(stream: Buffer, n: number) {
  const reader = oggTitleReader();
  return pieces(stream, n).flatMap((p) => reader.feed(p).map((t) => t.text));
}

test("Ogg: 곡마다 새 논리 스트림의 주석 헤더에서 '가수 - 곡'(가수가 여럿이면 쉼표), 곡 제목만 있으면 그것", () => {
  const audio = Buffer.alloc(300, 5);
  const stream = Buffer.concat([oggPage(1, { bos: true }, Buffer.from("OpusHead00000000000")), oggPage(1, {}, opusTags("ARTIST=가수 A", "artist=가수 B", "TITLE=곡 하나")), oggPage(1, {}, audio), oggPage(2, { bos: true }, Buffer.from("OpusHead00000000000")), oggPage(2, {}, opusTags("title=곡 둘")), oggPage(2, {}, audio), oggPage(3, { bos: true }, Buffer.from("OpusHead00000000000")), oggPage(3, {}, opusTags("TITLE=곡 둘"))]);
  for (const n of [1, 13, 4096]) assert.deepEqual(readOgg(stream, n), ["가수 A, 가수 B - 곡 하나", "곡 둘"], `${n}바이트씩. 같은 제목이 이어지면 다시 알리지 않는다`);
});

test("Ogg: 여러 페이지에 걸친 큰 주석 헤더, Vorbis와 FLAC의 주석, 소리 패킷은 주석으로 읽지 않는다", () => {
  const big = opusTags(`COMMENT=${"x".repeat(600)}`, "ARTIST=a", "TITLE=b");
  const vorbis = Buffer.concat([Buffer.from("\x03vorbis", "latin1"), comments("ARTIST=v", "TITLE=w"), Buffer.from([1])]);
  const flacHead = Buffer.alloc(4);
  flacHead[0] = 0x84;
  const flac = Buffer.concat([flacHead, comments("ARTIST=f", "TITLE=g")]);
  const stream = Buffer.concat([oggPage(1, { bos: true }, Buffer.from("OpusHead")), oggPage(1, { open: true }, big.subarray(0, 510)), oggPage(1, {}, big.subarray(510)), oggPage(1, {}, opusTags("ARTIST=소리", "TITLE=패킷")), oggPage(2, { bos: true }, Buffer.from("\x01vorbis", "latin1")), oggPage(2, {}, vorbis), oggPage(3, { bos: true }, Buffer.from("\x7fFLAC", "latin1")), oggPage(3, {}, flac)]);
  assert.deepEqual(readOgg(stream, 7), ["a - b", "v - w", "f - g"]);
});

test("Ogg가 아닌 본문(MP3)은 읽지 않는다", () => {
  const reader = oggTitleReader();
  assert.deepEqual(reader.feed(Buffer.from("ID3\x04\x00", "latin1")), []);
  assert.deepEqual(reader.feed(oggPage(1, { bos: true }, opusTags("TITLE=x"))), [], "처음이 Ogg가 아니면 뒤에 나와도 보지 않는다");
});

test("ICY: StreamTitle이 아닌 이름=값 블록도 블록으로 받는다(제목이 없으면 알리지 않는다)", () => {
  const { audio, titles, lost } = readIcy(Buffer.concat([Buffer.alloc(8, 1), icyBlock("StreamUrl='https://x';"), Buffer.alloc(8, 2)]), 8, 3);
  assert.deepEqual([audio.length, titles, lost], [16, [], 0]);
});
