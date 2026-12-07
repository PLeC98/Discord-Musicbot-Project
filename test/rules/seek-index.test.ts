// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/rules/seek-index/plan.ts: 직접 링크 파일의 형식마다 받기 시작할 위치를 선택하는 계획. 실제 파일(ffmpeg로 만든 것)을 고쳐 깨뜨린 것, 조작한 색인,
// 이 경로로 열지 않을 파일(VBR, 체인, 편집 목록)을 넣어 처음부터 받게 하는지, 계획이 끝나는지(요청 수)를 본다. 소리가 맞는지는 test/media/direct-seek

import path from "node:path";
import os from "node:os";
import fs from "node:fs";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { planDirectSeek, type Outcome } from "../../src/rules/seek-index/plan.ts";
import { spawnFfmpeg } from "../../src/media/ffmpeg/process.ts";
import { asText } from "../../src/infra/log/log-text.ts";

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "musicbot-seek-index-"));
after(() => fs.rmSync(DIR, { recursive: true, force: true }));

function ffmpeg(args: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawnFfmpeg(["-hide_banner", "-loglevel", "error", ...args], "probe", { killOnStdoutClose: false });
    } catch {
      return resolve(false);
    }
    child.stdout.resume();
    child.on("error", () => resolve(false));
    child.on("exit", (code) => resolve(code === 0));
  });
}

const tone = ["-f", "lavfi", "-i", "aevalsrc=0.4*sin(2*PI*(200+3*t)*t):s=44100:d=120"];
const MAKE: Record<string, string[]> = {
  "a.flac": [...tone, "-c:a", "flac"],
  "a.ogg": [...tone, "-c:a", "libopus", "-b:a", "96k", "-f", "ogg"],
  "v.ogg": [...tone, "-c:a", "libvorbis", "-q:a", "4", "-f", "ogg"],
  "front.m4a": [...tone, "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart"],
  "cbr.mp3": [...tone, "-c:a", "libmp3lame", "-b:a", "128k"],
};
const files: Record<string, Buffer | null> = {};
before(async () => {
  for (const [name, args] of Object.entries(MAKE)) files[name] = (await ffmpeg([...args, "-y", path.join(DIR, name)])) ? fs.readFileSync(path.join(DIR, name)) : null;
});

/** 계획을 파일 바이트로 끝까지 돌린다. 요청한 구간 수도 센다 */
function run(file: Buffer, { targetMs = 90_500, head = 64 * 1024, chunkBytes = 16 * 1024 } = {}): { outcome: Outcome; asked: number } {
  const plan = planDirectSeek(file.subarray(0, head), { totalBytes: file.length, targetMs, chunkBytes });
  let asked = 0;
  for (let step = plan.next(); ;) {
    if (step.done) return { outcome: step.value, asked };
    const { from, to } = step.value;
    assert.ok(from >= 0 && to <= file.length && from < to, `구간 ${from}-${to}`);
    asked++;
    assert.ok(asked < 40, "계획이 끝나야 한다");
    step = plan.next(file.subarray(from, to));
  }
}
const why = (o: Outcome) => (o.ok ? "ok" : asText(o.why));

/** RIFF/WAVE PCM 16비트 스테레오 44.1 kHz. dataSize를 주면 그 값을 적는다 */
function wav({ seconds = 120, tag = 1, dataSize, before = Buffer.alloc(0) }: { seconds?: number; tag?: number; dataSize?: number; before?: Buffer } = {}) {
  const data = Buffer.alloc(seconds * 44100 * 4);
  const fmt = Buffer.alloc(24);
  fmt.write("fmt ", 0, "latin1");
  fmt.writeUInt32LE(16, 4);
  fmt.writeUInt16LE(tag, 8);
  fmt.writeUInt16LE(2, 10);
  fmt.writeUInt32LE(44100, 12);
  fmt.writeUInt32LE(44100 * 4, 16);
  fmt.writeUInt16LE(4, 20);
  fmt.writeUInt16LE(16, 22);
  const dataHead = Buffer.alloc(8);
  dataHead.write("data", 0, "latin1");
  dataHead.writeUInt32LE(dataSize ?? data.length, 4);
  const body = Buffer.concat([before, fmt, dataHead, data]);
  const riff = Buffer.alloc(12);
  riff.write("RIFF", 0, "latin1");
  riff.writeUInt32LE(body.length + 4, 4);
  riff.write("WAVE", 8, "latin1");
  return Buffer.concat([riff, body]);
}

test("모르는 형식, 곡 처음 근처는 열지 않는다(가까우면 near)", () => {
  assert.match(why(run(Buffer.alloc(100_000, 7)).outcome), /지원하지 않는 형식/);
  const near = run(wav(), { targetMs: 800 }).outcome;
  assert.ok(!near.ok && near.near === true);
  const first = run(wav(), { targetMs: 2000, chunkBytes: 1024 * 1024 }).outcome;
  assert.ok(!first.ok && first.near === true, "첫 두 청크 안");
});

test("wav: 시작 바이트는 블록 정렬, 헤더의 RIFF, data 길이를 남은 오디오 크기로 고쳐 쓰고 data 끝에서 멈춘다. 크기 모름(0xFFFFFFFF)은 파일 끝까지", () => {
  for (const dataSize of [undefined, 0xffffffff]) {
    const file = wav({ dataSize });
    const { outcome, asked } = run(file);
    assert.ok(outcome.ok, why(outcome));
    const { head, startByte, endByte, startedAtMs } = outcome.layout;
    assert.equal(asked, 0);
    assert.equal((startByte - 44) % 4, 0);
    assert.equal(startedAtMs, ((startByte - 44) / 4 / 44100) * 1000);
    assert.equal(endByte, file.length);
    assert.equal(head.readUInt32LE(40), endByte - startByte, "data 길이");
    assert.equal(head.readUInt32LE(4), 36 + endByte - startByte, "RIFF 길이");
  }
});

test("wav: PCM이 아니면, fmt가 data 앞에 없으면, data가 헤더 상한(1MB) 밖이면 열지 않는다", () => {
  assert.match(why(run(wav({ tag: 0x55 })).outcome), /PCM이 아님/);
  const noFmt = wav();
  noFmt.write("junk", 12, "latin1");
  assert.match(why(run(noFmt).outcome), /fmt가 data 앞에 없음/);
  const pad = Buffer.alloc(8 + 2 * 1024 * 1024);
  pad.write("LIST", 0, "latin1");
  pad.writeUInt32LE(pad.length - 8, 4);
  assert.match(why(run(wav({ before: pad })).outcome), /data가 헤더 상한 안에 없음/);
});

test("flac: 블록 크기가 고정이 아니면 열지 않고, 오디오 데이터가 깨졌으면 정해진 횟수 안에 중단한다", (t) => {
  const file = files["a.flac"];
  if (!file) return t.skip("ffmpeg로 픽스처를 만들 수 없음");
  const ok = run(file);
  assert.ok(ok.outcome.ok && ok.asked <= 4, `${why(ok.outcome)} 요청 ${ok.asked}`);
  const variable = Buffer.from(file);
  variable.writeUInt16BE(variable.readUInt16BE(8) * 2, 8 + 2); // 최대 블록 크기를 최소와 다르게
  assert.match(why(run(variable).outcome), /고정 블록이 아니거나/);
  const garbage = Buffer.from(file);
  garbage.fill(0x5a, 8192);
  const broken = run(garbage);
  assert.ok(!broken.outcome.ok && broken.asked <= 13, `${why(broken.outcome)} 요청 ${broken.asked}`);
});

/** ogg 페이지들(위치, 크기, granule) */
function oggPages(b: Buffer) {
  const pages: Array<{ at: number; size: number; granule: number }> = [];
  for (let at = 0; at + 27 <= b.length && b.toString("latin1", at, at + 4) === "OggS";) {
    let size = 27 + b[at + 26];
    for (let k = 0; k < b[at + 26]; k++) size += b[at + 27 + k];
    pages.push({ at, size, granule: Number(b.readBigInt64LE(at + 6)) });
    at += size;
  }
  return pages;
}

/** 고친 ogg 페이지의 CRC를 다시 계산해 적는다(계획이 CRC로 걸러내지 않고 고친 내용을 읽도록) */
function rewriteCrc(b: Buffer, page: { at: number; size: number }) {
  b.writeUInt32LE(0, page.at + 22);
  let c = 0;
  for (let i = page.at; i < page.at + page.size; i++) {
    c ^= b[i] << 24;
    for (let k = 0; k < 8; k++) c = c & 0x80000000 ? (c << 1) ^ 0x04c11db7 : c << 1;
  }
  b.writeUInt32LE(c >>> 0, page.at + 22);
}

test("ogg Vorbis: 시작 시각은 디코딩되는 첫 샘플(앞 페이지의 granule 뒤, 그 페이지의 granule 이하)이고, 마지막 페이지(EOS) 표시가 있는 페이지에서는 시작하지 않는다", (t) => {
  const file = files["v.ogg"];
  if (!file) return t.skip("ffmpeg로 픽스처를 만들 수 없음");
  const ok = run(file).outcome;
  assert.ok(ok.ok, why(ok));
  assert.equal(ok.layout.clock, "samples");
  const pages = oggPages(file);
  const k = pages.findIndex((p) => p.at === ok.layout.startByte);
  const first = (ok.layout.startedAtMs / 1000) * 44100;
  assert.ok(k > 0 && first > pages[k - 1].granule && first <= pages[k].granule, `${pages[k - 1]?.granule} < ${first} <= ${pages[k]?.granule}`);
  const eos = Buffer.from(file);
  eos[pages[k].at + 5] |= 4;
  rewriteCrc(eos, pages[k]);
  const moved = run(eos).outcome;
  assert.ok(moved.ok, why(moved));
  assert.ok(moved.layout.startByte < ok.layout.startByte, `${moved.layout.startByte}`);
});

test("ogg Vorbis: 설정 헤더의 모드 표를 읽지 못하면 열지 않는다", (t) => {
  const file = files["v.ogg"];
  if (!file) return t.skip("ffmpeg로 픽스처를 만들 수 없음");
  const broken = Buffer.from(file);
  // 설정 헤더는 마지막 헤더 페이지에서 끝난다. 끝의 모드 표를 1로 채우면 windowtype이 0이 아니게 된다
  const setupEnd = oggPages(broken)
    .filter((p) => p.granule === 0)
    .at(-1)!;
  broken.fill(0xff, setupEnd.at + setupEnd.size - 8, setupEnd.at + setupEnd.size);
  rewriteCrc(broken, setupEnd);
  assert.match(why(run(broken).outcome), /헤더 페이지가 깨짐/);
});

test("ogg: 이어 붙인 체인(끝 페이지의 serial이 다름), 끝이 깨져 길이를 모르면 열지 않는다", async (t) => {
  const file = files["a.ogg"];
  if (!file) return t.skip("ffmpeg로 픽스처를 만들 수 없음");
  const second = (await ffmpeg([...tone, "-c:a", "libopus", "-f", "ogg", "-y", path.join(DIR, "b.ogg")])) ? fs.readFileSync(path.join(DIR, "b.ogg")) : null;
  if (!second) return t.skip("ffmpeg로 픽스처를 만들 수 없음");
  assert.match(why(run(Buffer.concat([file, second])).outcome), /논리 스트림이 둘 이상/);
  const tail = Buffer.from(file);
  tail.fill(0, tail.length - 70_000);
  assert.match(why(run(tail).outcome), /마지막 페이지를 찾지 못함/);
});

/** b 안의 상자 type의 위치(헤더 시작). 처음 것 */
const boxAtType = (b: Buffer, type: string) => b.indexOf(Buffer.from(type, "latin1")) - 4;

test("mp4: 편집 목록이 하나가 아니면, 테이블이 상자보다 크면, 청크 위치가 mdat 밖이면, mdat이 둘이면 열지 않는다", (t) => {
  const file = files["front.m4a"];
  if (!file) return t.skip("ffmpeg로 픽스처를 만들 수 없음");
  assert.ok(run(file).outcome.ok, why(run(file).outcome));
  const edits = Buffer.from(file);
  edits.writeUInt32BE(2, boxAtType(edits, "elst") + 12);
  assert.match(why(run(edits).outcome), /편집 목록/);
  const stts = Buffer.from(file);
  stts.writeUInt32BE(0xffffffff, boxAtType(stts, "stts") + 12);
  assert.match(why(run(stts).outcome), /테이블이 깨짐/);
  const stco = Buffer.from(file);
  const at = boxAtType(stco, "stco");
  for (let c = 0; c < stco.readUInt32BE(at + 12); c++) stco.writeUInt32BE(file.length + 10, at + 16 + c * 4);
  assert.match(why(run(stco).outcome), /테이블이 깨짐/);
  const extra = Buffer.from([0, 0, 0, 16, ...Buffer.from("mdat", "latin1"), 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.match(why(run(Buffer.concat([file, extra])).outcome), /moov 하나, mdat 하나/);
});

test("mp3: 인코더 지연을 모르면(LAME, Lavf, Lavc가 아님), Info의 바이트 수가 맞지 않으면 열지 않는다", (t) => {
  const file = files["cbr.mp3"];
  if (!file) return t.skip("ffmpeg로 픽스처를 만들 수 없음");
  const ok = run(file);
  assert.ok(ok.outcome.ok && ok.asked <= 1, `${why(ok.outcome)} 요청 ${ok.asked}`);
  const encoder = Buffer.from(file);
  // Info 태그 뒤의 인코더 이름
  const info = encoder.indexOf("Info", 0, "latin1");
  const name = [encoder.indexOf("Lavc", info, "latin1"), encoder.indexOf("LAME", info, "latin1")].filter((at) => at > info).sort((a, b) => a - b)[0];
  encoder.write("XXXX", name, "latin1");
  assert.match(why(run(encoder).outcome), /인코더 지연을 모름/);
  const bytes = Buffer.from(file);
  const tag = bytes.indexOf("Info", 0, "latin1");
  bytes.writeUInt32BE(bytes.readUInt32BE(tag + 12) + 100_000, tag + 12);
  assert.match(why(run(bytes).outcome), /바이트 수가 프레임 수와 맞지 않음/);
});

test("flac: 조작한 파일이 구간마다 프레임 헤더 패턴을 심어도(최대 프레임 크기도 키워) 정해진 횟수만 시도하고 그만둔다", (t) => {
  const file = files["a.flac"];
  if (!file) return t.skip("ffmpeg로 픽스처를 만들 수 없음");
  const evil = Buffer.from(file);
  evil.writeUIntBE(1024 * 1024, 4 + 4 + 7, 3); // STREAMINFO 최대 프레임 크기 1MB(탐색 구간과 다음 프레임 찾기 범위가 가장 커진다)
  const channels = ((evil[4 + 4 + 12] >> 1) & 7) + 1;
  const block = evil.readUInt16BE(8);
  const crc8 = (b: Buffer) => {
    let c = 0;
    for (const x of b) {
      c ^= x;
      for (let k = 0; k < 8; k++) c = c & 0x80 ? ((c << 1) ^ 0x07) & 0xff : (c << 1) & 0xff;
    }
    return c;
  };
  // 16바이트마다 헤더 CRC-8은 맞고 번호가 하나씩 증가하는 가짜 프레임(CRC-16은 틀림). 블록 크기는 헤더 뒤 16비트로
  for (let at = 200_000, n = 0; at + 16 <= evil.length; at += 16, n = (n + 1) % 100) {
    const head = Buffer.from([0xff, 0xf8, 0x70, (channels - 1) << 4, n, (block - 1) >> 8, (block - 1) & 0xff]);
    head.copy(evil, at);
    evil[at + head.length] = crc8(head);
  }
  const started = Date.now();
  const { outcome } = run(evil);
  assert.ok(!outcome.ok, why(outcome));
  assert.ok(Date.now() - started < 3000, `${Date.now() - started}ms`);
});

test("mp3: 패딩이 한쪽에 몰린 CBR 은 반올림한 프레임 번호가 어긋날 수 있어 받지 않는다(고르게 퍼진 LAME 은 받고 시각이 맞다)", () => {
  // MPEG-1 Layer III 128k 44.1 kHz: 평균 417.96 바이트, 417(패딩 없음)과 418(패딩)
  const avg = (1152 * 125 * 128) / 44100;
  const frames = 11_000;
  const make = (padded: (k: number) => boolean) => {
    const tag = Buffer.alloc(417);
    tag.set([0xff, 0xfb, 0x90, 0]);
    tag.write("Info", 36, "latin1");
    tag.writeUInt32BE(3, 40);
    tag.writeUInt32BE(frames, 44);
    tag.write("LAME3.100", 52, "latin1");
    const offsets: number[] = [];
    const parts = [tag];
    let at = tag.length;
    for (let k = 0; k < frames; k++) {
      const pad = padded(k);
      const frame = Buffer.alloc(pad ? 418 : 417);
      frame.set([0xff, 0xfb, pad ? 0x92 : 0x90, 0]);
      offsets.push(at);
      parts.push(frame);
      at += frame.length;
    }
    const file = Buffer.concat(parts);
    file.writeUInt32BE(file.length, 48);
    return { file, offsets };
  };
  const cases = { 고르게: (k: number) => Math.floor((k + 1) * avg) - Math.floor(k * avg) === 418, 몰림: (k: number) => k >= Math.round(frames * (418 - avg)) };
  for (const [name, padded] of Object.entries(cases)) {
    const { file, offsets } = make(padded);
    for (let targetMs = 15_000; targetMs < 35_000; targetMs += 1000) {
      const { outcome } = run(file, { targetMs });
      if (!outcome.ok) {
        assert.equal(name, "몰림", why(outcome));
        continue;
      }
      const k = offsets.indexOf(outcome.layout.startByte);
      assert.ok(k >= 0, `${name} ${targetMs}: 프레임 경계`);
      assert.ok(Math.abs(outcome.layout.startedAtMs - ((k * 1152 - 529) / 44100) * 1000) < 0.001, `${name} ${targetMs}: 시각`);
    }
  }
});

test("mp4: 모든 샘플이 같은 크기라며 샘플 수를 수십억으로 적은 테이블도 곱으로 계산해 바로 끝난다", (t) => {
  const file = files["front.m4a"];
  if (!file) return t.skip("ffmpeg로 픽스처를 만들 수 없음");
  const evil = Buffer.from(file);
  const stsz = boxAtType(evil, "stsz");
  evil.writeUInt32BE(1, stsz + 12); // 고정 크기 1
  evil.writeUInt32BE(0xffffffff, stsz + 16); // 샘플 수
  const stsc = boxAtType(evil, "stsc");
  evil.writeUInt32BE(1, stsc + 12); // 항목 하나
  evil.writeUInt32BE(1, stsc + 16); // 첫 청크 1
  evil.writeUInt32BE(0xffffffff, stsc + 20); // 청크당 샘플 수
  const started = Date.now();
  run(evil);
  assert.ok(Date.now() - started < 1000, `${Date.now() - started}ms`);
});

test("flac: STREAMINFO 길이가 34가 아니면 열지 않는다", (t) => {
  const file = files["a.flac"];
  if (!file) return t.skip("ffmpeg로 픽스처를 만들 수 없음");
  const broken = Buffer.from(file);
  broken.writeUIntBE(16, 5, 3);
  assert.match(why(run(broken).outcome), /메타데이터가 깨짐/);
});
