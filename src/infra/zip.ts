// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// ZIP 읽기, 쓰기. Node의 zlib만 쓴다(deflate, crc32). 이 봇이 만든 파일과 흔한 압축 프로그램이 만든 파일을 읽는다.
// 쓰기는 스트림으로(writeZip, 파일, 응답) 쓴다: 바이트로 준 항목은 줄어들면 deflate, 파일로 준 항목은 그대로 담는다(영상 세그먼트, 이미지는 이미 압축됐다).
// 4GB를 넘는 항목, 위치, 중앙 디렉터리, 65535 개를 넘는 항목은 ZIP64로 적는다.
// 읽기는 읽을 곳(메모리, 파일)만 다르고 중앙 디렉터리 읽기, 항목 풀기는 같다. 읽을 때는 항목 수, 풀린 크기에 상한을 두고,
// 경로가 폴더 밖을 가리키거나(.., 절대 경로) 암호, 모르는 압축이면 거절한다. 풀린 내용은 크기, CRC를 맞춰 본다

import fs from "node:fs";
import path from "node:path";
import { once } from "node:events";
import { pipeline as pipelineAsync } from "node:stream/promises";
import { Readable, Transform, pipeline, type Writable } from "node:stream";
import zlib from "node:zlib";
import { L } from "./log/text.ts";
import { logTextError, type LogText } from "./log/log-text.ts";

/** 항목 하나. name은 / 로 나눈 경로 */
type ZipEntry = { name: string; data: Buffer };
/**
 * 쓸 항목: 바이트 그대로, 파일(스트림으로 담는다. optional이면 그사이 사라진 파일은 건너뛴다),
 * 쓸 때 만드는 바이트(build는 앞에서 담은 이름들을 받는다. 마지막에 두면 실제로 담은 것만 적는 목록을 만든다)
 */
type ZipInput = ZipEntry | { name: string; file: string; optional?: boolean } | { name: string; build: (written: ReadonlySet<string>) => Buffer };

const SIG = { local: 0x04034b50, central: 0x02014b50, end: 0x06054b50, end64: 0x06064b50, locator64: 0x07064b50 } as const;
const UTF8 = 1 << 11;
const ENCRYPTED = 1;
const STORE = 0;
const DEFLATE = 8;
/** 32비트 필드에 들지 않으면 ZIP64 */
const MAX32 = 0xffffffff;
const MAX16 = 0xffff;
const ZIP64_EXTRA = 0x0001;

// ZIP의 시각(MS-DOS). 2초 단위, 로컬 시각
function dosTime(at: Date) {
  const time = (at.getHours() << 11) | (at.getMinutes() << 5) | Math.floor(at.getSeconds() / 2);
  const date = ((at.getFullYear() - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate();
  return { time, date };
}

// ── 쓰기 ──

/** 받는 곳: 청크를 순서대로 받는다(흐름 조절은 받는 곳이) */
type Sink = (chunk: Buffer) => Promise<void>;

/** 흐름(파일, 응답)을 받는 곳으로. 버퍼가 차면 비워질 때까지 기다린다. 그 사이 닫히면(다운로드하던 쪽이 끊었다) 실패로 멈춘다 */
function sinkOf(out: Writable): Sink {
  const closed = () => logTextError(L.zip.receiverClosed());
  return async (chunk) => {
    if (out.destroyed) throw closed();
    if (out.write(chunk)) return;
    const stop = new AbortController();
    try {
      await Promise.race([once(out, "drain", { signal: stop.signal }), once(out, "close", { signal: stop.signal }).then(() => Promise.reject(closed()))]);
    } finally {
      stop.abort();
    }
  };
}

/** 항목 하나의 본문: 방식, CRC, 담은 크기, 풀린 크기 */
type Body = { method: number; crc: number; packed: number; size: number };

/** 바이트로 준 항목: 줄어들면 deflate */
function dataBody(data: Buffer): Body & { body: Buffer } {
  const deflated = zlib.deflateRawSync(data);
  const [method, body] = deflated.length < data.length ? [DEFLATE, deflated] : [STORE, data];
  return { method, crc: zlib.crc32(data), packed: body.length, size: data.length, body };
}

/** 파일로 준 항목: 그대로 담는다. 한 번 읽어 CRC를 재고(헤더에 먼저 적는다), 담을 때 다시 스트림으로 읽는다 */
async function fileBody(file: string): Promise<Body> {
  let crc = 0;
  for await (const chunk of fs.createReadStream(file)) crc = zlib.crc32(chunk as Buffer, crc);
  const size = fs.statSync(file).size;
  return { method: STORE, crc, packed: size, size };
}

/** ZIP64 확장 필드(풀린 크기, 담은 크기, 위치 중 32비트를 넘는 것만, 이 순서로) */
function zip64Extra(fields: number[]): Buffer {
  if (!fields.length) return Buffer.alloc(0);
  const extra = Buffer.alloc(4 + fields.length * 8);
  extra.writeUInt16LE(ZIP64_EXTRA, 0);
  extra.writeUInt16LE(fields.length * 8, 2);
  fields.forEach((value, i) => extra.writeBigUInt64LE(BigInt(value), 4 + i * 8));
  return extra;
}

type When = { time: number; date: number };

/** 항목의 헤더(본문 앞). big이면 크기를 ZIP64 확장 필드에 */
function localHeader(nameBytes: Buffer, body: Body, { time, date }: When, big: boolean): Buffer {
  const local = Buffer.alloc(30);
  local.writeUInt32LE(SIG.local, 0);
  local.writeUInt16LE(big ? 45 : 20, 4); // 풀 때 필요한 버전(ZIP64는 4.5)
  local.writeUInt16LE(UTF8, 6);
  local.writeUInt16LE(body.method, 8);
  local.writeUInt16LE(time, 10);
  local.writeUInt16LE(date, 12);
  local.writeUInt32LE(body.crc, 14);
  local.writeUInt32LE(big ? MAX32 : body.packed, 18);
  local.writeUInt32LE(big ? MAX32 : body.size, 22);
  local.writeUInt16LE(nameBytes.length, 26);
  const extra = big ? zip64Extra([body.size, body.packed]) : Buffer.alloc(0);
  local.writeUInt16LE(extra.length, 28);
  return Buffer.concat([local, nameBytes, extra]);
}

/** 중앙 디렉터리 레코드 하나. big이면 크기를, far면 헤더의 위치를 ZIP64 확장 필드에 */
function centralHeader(nameBytes: Buffer, body: Body, localAt: number, { time, date }: When, { big, far }: { big: boolean; far: boolean }): Buffer {
  const extra = zip64Extra([...(big ? [body.size, body.packed] : []), ...(far ? [localAt] : [])]);
  const version = extra.length ? 45 : 20;
  const central = Buffer.alloc(46);
  central.writeUInt32LE(SIG.central, 0);
  central.writeUInt16LE(version, 4);
  central.writeUInt16LE(version, 6);
  central.writeUInt16LE(UTF8, 8);
  central.writeUInt16LE(body.method, 10);
  central.writeUInt16LE(time, 12);
  central.writeUInt16LE(date, 14);
  central.writeUInt32LE(body.crc, 16);
  central.writeUInt32LE(big ? MAX32 : body.packed, 20);
  central.writeUInt32LE(big ? MAX32 : body.size, 24);
  central.writeUInt16LE(nameBytes.length, 28);
  central.writeUInt16LE(extra.length, 30);
  central.writeUInt32LE(far ? MAX32 : localAt, 42);
  return Buffer.concat([central, nameBytes, extra]);
}

/** 항목 하나의 헤더와 중앙 디렉터리 레코드(32비트를 넘는 것은 ZIP64, force64면 늘) */
function headersOf(name: string, body: Body, localAt: number, when: When, force64 = false): { local: Buffer; central: Buffer } {
  const nameBytes = Buffer.from(name, "utf8");
  const big = force64 || body.size >= MAX32 || body.packed >= MAX32;
  const far = force64 || localAt >= MAX32;
  return { local: localHeader(nameBytes, body, when, big), central: centralHeader(nameBytes, body, localAt, when, { big, far }) };
}

/** 중앙 디렉터리 뒤의 끝 레코드. 항목 수, 중앙 디렉터리 위치, 크기가 32비트(항목 수는 16비트)를 넘으면 ZIP64 끝 레코드와 로케이터를 앞에 붙인다 */
function endOf(count: number, directoryAt: number, directoryLength: number, force64 = false): Buffer {
  const needs64 = force64 || count > MAX16 || directoryAt >= MAX32 || directoryLength >= MAX32;
  const parts: Buffer[] = [];
  if (needs64) {
    const end64At = directoryAt + directoryLength;
    const end64 = Buffer.alloc(56);
    end64.writeUInt32LE(SIG.end64, 0);
    end64.writeBigUInt64LE(44n, 4); // 이 레코드에서 이 필드 뒤의 크기
    end64.writeUInt16LE(45, 12);
    end64.writeUInt16LE(45, 14);
    end64.writeBigUInt64LE(BigInt(count), 24);
    end64.writeBigUInt64LE(BigInt(count), 32);
    end64.writeBigUInt64LE(BigInt(directoryLength), 40);
    end64.writeBigUInt64LE(BigInt(directoryAt), 48);
    const locator = Buffer.alloc(20);
    locator.writeUInt32LE(SIG.locator64, 0);
    locator.writeBigUInt64LE(BigInt(end64At), 8);
    locator.writeUInt32LE(1, 16);
    parts.push(end64, locator);
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(SIG.end, 0);
  end.writeUInt16LE(needs64 ? MAX16 : count, 8);
  end.writeUInt16LE(needs64 ? MAX16 : count, 10);
  end.writeUInt32LE(needs64 ? MAX32 : directoryLength, 12);
  end.writeUInt32LE(needs64 ? MAX32 : directoryAt, 16);
  return Buffer.concat([...parts, end]);
}

/** 스트림으로 묶는다. 파일로 준 항목은 그대로 스트림으로 담는다. 쓴 바이트 수를 돌려준다. zip64는 작아도 ZIP64 형식으로 적는다(테스트, 호환 확인) */
async function writeZip(inputs: ZipInput[], sink: Sink, { at = new Date(), zip64 = false }: { at?: Date; zip64?: boolean } = {}): Promise<number> {
  const when = dosTime(at);
  const centrals: Buffer[] = [];
  let offset = 0;
  const put = async (chunk: Buffer) => {
    await sink(chunk);
    offset += chunk.length;
  };
  const written = new Set<string>();
  for (const input of inputs) {
    if ("file" in input && input.optional && !fs.existsSync(input.file)) continue;
    const data = "data" in input ? input.data : "build" in input ? input.build(written) : null;
    const body = data ? dataBody(data) : await fileBody((input as { file: string }).file);
    const { local, central } = headersOf(input.name, body, offset, when, zip64);
    centrals.push(central);
    await put(local);
    if (data) await put((body as Body & { body: Buffer }).body);
    else for await (const chunk of fs.createReadStream((input as { file: string }).file)) await put(chunk as Buffer);
    written.add(input.name);
  }
  const directoryAt = offset;
  const directory = Buffer.concat(centrals);
  await put(directory);
  await put(endOf(centrals.length, directoryAt, directory.length, zip64));
  return offset;
}

// ── 읽기 ──

// 기반 층이라 오류 도구(rules)를 import하지 않는다. 코드는 같은 형식(code 필드)
const bad = (why: LogText) => Object.assign(logTextError(L.zip.readFailed({ why })), { code: "BAD_ZIP" });

/** 읽을 곳: 크기, 그 위치의 바이트, 그 위치부터 스트림 읽기 */
type Source = { size: number; read(at: number, length: number): Buffer; stream(at: number, length: number): Readable };

const bufferSource = (buf: Buffer): Source => ({ size: buf.length, read: (at, length) => buf.subarray(at, at + length), stream: (at, length) => Readable.from(length ? [buf.subarray(at, at + length)] : []) });

function fileSource(file: string, fd: number): Source {
  const size = fs.fstatSync(fd).size;
  return {
    size,
    read(at, length) {
      const out = Buffer.alloc(Math.max(0, Math.min(length, size - at)));
      if (out.length) fs.readSync(fd, out, 0, out.length, at);
      return out;
    },
    // end는 마지막 바이트를 포함한다. 길이 0이면 end가 start보다 작아 createReadStream이 예외를 던진다
    stream: (at, length) => (length ? fs.createReadStream(file, { start: at, end: at + length - 1 }) : Readable.from([])),
  };
}

// 폴더 밖을 가리키는 경로는 받지 않는다(파일로 풀어 쓰는 곳이 없어도 이름을 믿지 않는다). NUL, 콜론(드라이브, Windows의 대체 데이터 스트림)도 받지 않는다. 역슬래시는 읽을 때 /로 바꿨다
function safeName(name: string) {
  return !name.startsWith("/") && !/[\0:]/.test(name) && !name.split("/").includes("..");
}

/** 중앙 디렉터리 레코드 하나. mode는 유닉스에서 만든 항목의 파일 모드(형식과 권한 비트), 그 밖에서 만들었으면 null */
type Central = { name: string; flags: number; method: number; crc: number; packed: number; size: number; localAt: number; mode: number | null };

/** 만든 OS(version made by의 위 바이트)가 유닉스. 외부 속성의 위 16비트가 파일 모드다 */
const UNIX_HOST = 3;
const S_IFMT = 0o170000;
const S_IFREG = 0o100000;

/** 중앙 디렉터리의 위치, 크기, 항목 수. 끝 레코드(EOCD)는 맨 뒤 22바이트에 주석(최대 65535)이 붙을 수 있고, ZIP64면 그 앞의 로케이터가 ZIP64 끝 레코드를 가리킨다 */
function directoryOf(src: Source): { at: number; count: number } {
  if (src.size < 22) throw bad(L.zip.notZip());
  const tail = src.read(Math.max(0, src.size - 22 - MAX16), Math.min(src.size, 22 + MAX16));
  const tailAt = src.size - tail.length;
  let end = -1;
  for (let at = tail.length - 22; at >= 0; at--) {
    if (tail.readUInt32LE(at) === SIG.end) {
      end = at;
      break;
    }
  }
  if (end < 0) throw bad(L.zip.notZip());
  const count = tail.readUInt16LE(end + 10);
  const at = tail.readUInt32LE(end + 16);
  if (count !== MAX16 && at !== MAX32) return { at, count };
  // ZIP64: 끝 레코드 바로 앞 20바이트가 로케이터
  const locatorAt = tailAt + end - 20;
  const locator = locatorAt >= 0 ? src.read(locatorAt, 20) : Buffer.alloc(0);
  if (locator.length < 20 || locator.readUInt32LE(0) !== SIG.locator64) throw bad(L.zip.zip64NoLocator());
  const end64 = src.read(Number(locator.readBigUInt64LE(8)), 56);
  if (end64.length < 56 || end64.readUInt32LE(0) !== SIG.end64) throw bad(L.zip.zip64EndBroken());
  return { at: Number(end64.readBigUInt64LE(48)), count: Number(end64.readBigUInt64LE(32)) };
}

/** 중앙 디렉터리 레코드 하나를 읽고 받을 수 없는 형식을 거절한다(ZIP64 확장 필드에서 큰 값을 읽는다). 다음 레코드의 위치도 */
function centralAt(src: Source, at: number): { entry: Central; next: number } {
  const head = src.read(at, 46);
  if (head.length < 46 || head.readUInt32LE(0) !== SIG.central) throw bad(L.zip.directoryBroken());
  const nameLength = head.readUInt16LE(28);
  const extraLength = head.readUInt16LE(30);
  const rest = src.read(at + 46, nameLength + extraLength);
  const flags = head.readUInt16LE(8);
  const method = head.readUInt16LE(10);
  const crc = head.readUInt32LE(16);
  let packed = head.readUInt32LE(20);
  let size = head.readUInt32LE(24);
  let localAt = head.readUInt32LE(42);
  // Windows PowerShell 5.1의 Compress-Archive는 경로를 \ 로 나눈다
  const name = rest.toString("utf8", 0, nameLength).replaceAll("\\", "/");
  // ZIP64 확장 필드: 32비트 필드가 가득 찬 것만, 풀린 크기, 담은 크기, 위치 순서로
  for (let x = nameLength; x + 4 <= nameLength + extraLength;) {
    const id = rest.readUInt16LE(x);
    const length = rest.readUInt16LE(x + 2);
    if (id === ZIP64_EXTRA) {
      let field = x + 4;
      const next = () => {
        const value = Number(rest.readBigUInt64LE(field));
        field += 8;
        return value;
      };
      if (size === MAX32) size = next();
      if (packed === MAX32) packed = next();
      if (localAt === MAX32) localAt = next();
    }
    x += 4 + length;
  }
  if (flags & ENCRYPTED) throw bad(L.zip.entryEncrypted({ name }));
  if (!safeName(name)) throw bad(L.zip.badPath({ name }));
  const mode = head.readUInt16LE(4) >> 8 === UNIX_HOST ? head.readUInt32LE(38) >>> 16 : null;
  return { entry: { name, flags, method, crc, packed, size, localAt, mode }, next: at + 46 + nameLength + extraLength + head.readUInt16LE(32) };
}

/** 중앙 디렉터리(폴더 항목은 뺀다). maxEntries를 넘으면 BAD_ZIP */
function entriesOf(src: Source, maxEntries: number): Central[] {
  const { at, count } = directoryOf(src);
  if (count > maxEntries) throw bad(L.zip.tooManyEntries({ count }));
  const out: Central[] = [];
  let cursor = at;
  for (let i = 0; i < count; i++) {
    const { entry, next } = centralAt(src, cursor);
    if (!entry.name.endsWith("/")) out.push(entry);
    cursor = next;
  }
  return out;
}

/** 항목 본문의 위치 */
function bodyAt(src: Source, { name, localAt }: Central): number {
  const local = src.read(localAt, 30);
  if (local.length < 30 || local.readUInt32LE(0) !== SIG.local) throw bad(L.zip.entryBroken({ name }));
  return localAt + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
}

// 항목의 본문을 풀고 크기, CRC를 맞춰 본다(메모리로)
function bodyOf(src: Source, entry: Central): Buffer {
  const { name, method, crc, packed, size } = entry;
  const body = src.read(bodyAt(src, entry), packed);
  if (body.length !== packed) throw bad(L.zip.entryTruncated({ name }));
  let data: Buffer;
  if (method === STORE) data = Buffer.from(body);
  else if (method === DEFLATE) {
    try {
      data = zlib.inflateRawSync(body, { maxOutputLength: size });
    } catch {
      throw bad(L.zip.inflateFailed({ name }));
    }
  } else throw bad(L.zip.unknownMethod({ name }));
  if (data.length !== size || zlib.crc32(data) !== crc) throw bad(L.zip.contentMismatch({ name }));
  return data;
}

/** 항목을 스트림으로 읽는다(큰 항목). 끝에서 크기, CRC가 맞지 않으면 BAD_ZIP으로 끊는다 */
function bodyStream(src: Source, entry: Central): Readable {
  const { name, method, crc, packed, size } = entry;
  if (method !== STORE && method !== DEFLATE) throw bad(L.zip.unknownMethod({ name }));
  const raw = src.stream(bodyAt(src, entry), packed);
  let sum = 0;
  let seen = 0;
  const check = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      sum = zlib.crc32(chunk, sum);
      seen += chunk.length;
      done(seen > size ? bad(L.zip.sizeMismatch({ name })) : null, chunk);
    },
    flush(done) {
      done(seen !== size || sum !== crc ? bad(L.zip.contentMismatch({ name })) : null);
    },
  });
  // 어느 쪽의 오류든 받는 쪽(check)으로 전달되고, 받는 쪽이 끊으면 원본 읽기와 압축 해제 스트림도 닫는다
  const settled = () => {
    /* 오류는 check가 받는 쪽에 넘긴다 */
  };
  return method === DEFLATE ? pipeline(raw, zlib.createInflateRaw(), check, settled) : pipeline(raw, check, settled);
}

/** 푼다(메모리의 작은 아카이브). maxEntries, maxBytes를 넘으면 BAD_ZIP */
function unzip(buf: Buffer, { maxEntries = 64, maxBytes = 64 * 1024 * 1024 }: { maxEntries?: number; maxBytes?: number } = {}): ZipEntry[] {
  const src = bufferSource(buf);
  let left = maxBytes;
  return entriesOf(src, maxEntries).map((entry) => {
    if (entry.size > left) throw bad(L.zip.unpackedTooBig());
    left -= entry.size;
    return { name: entry.name, data: bodyOf(src, entry) };
  });
}

/** 파일의 ZIP을 연다(큰 아카이브). 중앙 디렉터리와, 항목을 메모리로(작은 것), 스트림으로 읽기. 다 쓰면 close */
function openZip(file: string, { maxEntries = 100_000 }: { maxEntries?: number } = {}) {
  const fd = fs.openSync(file, "r");
  try {
    const src = fileSource(file, fd);
    const entries = entriesOf(src, maxEntries);
    return {
      entries,
      read(entry: Central, maxBytes: number): Buffer {
        if (entry.size > maxBytes) throw bad(L.zip.entryTooBig({ name: entry.name }));
        return bodyOf(src, entry);
      },
      stream: (entry: Central) => bodyStream(src, entry),
      close: () => fs.closeSync(fd),
    };
  } catch (error) {
    fs.closeSync(fd);
    throw error;
  }
}

// Windows는 이 이름(확장자가 붙어도)을 어느 폴더에서나 장치로 연다
const DEVICE_NAME = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i;

/**
 * 파일의 ZIP을 폴더로 푼다. dir은 없어야 하고 여기서 만든다(이미 있는 폴더 안의 링크를 타고 밖에 쓰지 않게).
 * 폴더 항목은 쓰지 않고 파일의 상위 폴더만 만든다(빈 폴더는 생기지 않는다). 유닉스에서 만든 항목은 일반 파일만 받고, 실행 비트가 있으면 0o755, 없으면 0o644로 쓴다.
 * 항목 수, 풀린 크기가 상한을 넘거나 받을 수 없는 항목이면 BAD_ZIP(같은 이름이 두 번이면 파일 오류). 실패하면 푼 것을 남긴 채 예외를 던진다(dir은 호출부가 지운다)
 */
async function extractZip(file: string, dir: string, { maxEntries, maxBytes }: { maxEntries: number; maxBytes: number }): Promise<void> {
  const zip = openZip(file, { maxEntries });
  try {
    let total = 0;
    for (const { name, mode, size } of zip.entries) {
      const type = mode === null ? 0 : mode & S_IFMT;
      if (type !== 0 && type !== S_IFREG) throw bad(L.zip.notRegularFile({ name }));
      if (name.split("/").some((part) => DEVICE_NAME.test(part))) throw bad(L.zip.badName({ name }));
      total += size;
    }
    // 스트림이 항목마다 선언한 크기를 넘지 않게 끊으므로 선언한 크기의 합이 쓰는 양의 상한이다
    if (total > maxBytes) throw bad(L.zip.unpackedTooBig());
    fs.mkdirSync(dir);
    const root = path.resolve(dir);
    for (const entry of zip.entries) {
      const to = path.resolve(root, ...entry.name.split("/"));
      const inside = path.relative(root, to);
      if (!inside || inside === ".." || inside.startsWith(`..${path.sep}`) || path.isAbsolute(inside)) throw bad(L.zip.badPath({ name: entry.name }));
      fs.mkdirSync(path.dirname(to), { recursive: true });
      const runnable = entry.mode !== null && (entry.mode & 0o111) !== 0;
      await pipelineAsync(zip.stream(entry), fs.createWriteStream(to, { flags: "wx", mode: runnable ? 0o755 : 0o644 }));
    }
  } finally {
    zip.close();
  }
}

export { writeZip, sinkOf, unzip, openZip, extractZip };
export type { ZipEntry, ZipInput, Central as ZipItem };
