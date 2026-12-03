// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 인터넷 라디오가 스트림에 담아 보내는 곡 제목을 읽는다.
//   ICY     요청에 Icy-MetaData: 1을 붙이면 응답의 icy-metaint 바이트마다 길이 바이트 하나(16바이트 단위)와 메타데이터 블록이 끼어 온다.
//           소리로 넘기기 전에 떼어 내야 한다(코덱과 상관없다. Ogg FLAC 방송도 보낸다)
//   Ogg     곡마다 새 논리 스트림이 시작하고 그 주석 헤더(Vorbis, Opus, FLAC의 VORBIS_COMMENT)에 ARTIST, TITLE이 온다. 바이트는 바꾸지 않는다

/** text: 곡 제목(빈 문자열이면 제목 없음). raw: UTF-8이 아니어서 latin1로 읽은 원본 바이트, UTF-8이면 null */
type StreamTitle = { text: string; raw: Buffer | null };

const UTF8 = new TextDecoder("utf-8", { fatal: true });

function decodeTitle(bytes: Buffer): StreamTitle {
  try {
    return { text: UTF8.decode(bytes).trim(), raw: null };
  } catch {
    return { text: bytes.toString("latin1").trim(), raw: Buffer.from(bytes) };
  }
}

const TITLE_START = Buffer.from("StreamTitle='", "latin1");
const TITLE_END = Buffer.from("';", "latin1");
/** 메타데이터 블록의 시작(키=값). 그 형식이 아니면 간격이 어긋난 것이다 */
const ICY_BLOCK = /^[A-Za-z][A-Za-z0-9_]*=/;

/** ICY 블록에서 StreamTitle 값. 없으면 null */
function icyTitleOf(block: Buffer): StreamTitle | null {
  const start = block.indexOf(TITLE_START);
  if (start < 0) return null;
  const from = start + TITLE_START.length;
  const end = block.indexOf(TITLE_END, from);
  return decodeTitle(block.subarray(from, end < 0 ? block.length : end));
}

/** audio: 소리 바이트. titles: 바뀐 제목. lost: 이번에 간격이 어긋나 떼어 내기를 그만뒀다(그 뒤로 받는 바이트는 모두 audio다) */
type IcyRead = { audio: Buffer[]; titles: StreamTitle[]; lost: boolean };

/** 응답 본문의 첫 바이트부터 넣어야 한다. 같은 제목이 이어지면 다시 알리지 않는다 */
function icyReader(metaint: number) {
  let left = metaint;
  let need = -1;
  let block: Buffer[] = [];
  let stopped = false;
  let last: string | null = null;
  return {
    feed(chunk: Buffer): IcyRead {
      const read: IcyRead = { audio: [], titles: [], lost: false };
      let rest = chunk;
      while (rest.length) {
        if (stopped) {
          read.audio.push(rest);
          break;
        }
        if (need < 0 && left > 0) {
          const take = Math.min(left, rest.length);
          read.audio.push(rest.subarray(0, take));
          left -= take;
          rest = rest.subarray(take);
        } else if (need < 0) {
          need = rest[0] * 16;
          rest = rest.subarray(1);
          if (need === 0) {
            need = -1;
            left = metaint;
          }
        } else {
          const take = Math.min(need, rest.length);
          block.push(rest.subarray(0, take));
          need -= take;
          rest = rest.subarray(take);
          if (need > 0) continue;
          const whole = Buffer.concat(block);
          block = [];
          need = -1;
          left = metaint;
          if (!ICY_BLOCK.test(whole.subarray(0, 32).toString("latin1"))) {
            // 블록이 아닌 것을 블록으로 읽었다. 떼던 것을 소리로 돌려주고 이 응답의 나머지는 손대지 않는다
            stopped = true;
            read.lost = true;
            read.audio.push(whole);
            continue;
          }
          const title = icyTitleOf(whole);
          if (title && title.text !== last) {
            last = title.text;
            read.titles.push(title);
          }
        }
      }
      return read;
    },
  };
}

/** 주석 헤더를 찾을 때 모으는 패킷의 상한(바이트). 큰 이미지 태그는 건너뛴다 */
const COMMENT_MAX_BYTES = 256 * 1024;
/** 페이지 헤더를 찾지 못한 채 쌓아 둘 상한(바이트). 넘으면 Ogg가 아니라고 보고 그만둔다 */
const UNSYNCED_MAX_BYTES = 128 * 1024;
const OGG_PAGE = Buffer.from("OggS", "latin1");

/** 주석 헤더의 바이트 위치. Vorbis는 "\x03vorbis", Opus는 "OpusTags", FLAC은 메타데이터 블록 종류 4 뒤 3바이트 길이 */
function commentStart(packet: Buffer): number {
  const head = packet.subarray(0, 8).toString("latin1");
  if (head.startsWith("\x03vorbis")) return 7;
  if (head === "OpusTags") return 8;
  if (packet.length > 4 && (packet[0] & 0x7f) === 4) return 4;
  return -1;
}

/** 주석 목록(vendor, 이름=값)에서 "가수 - 곡". 곡 제목이 없으면 빈 제목 */
function titleOfComments(packet: Buffer, at: number): StreamTitle | null {
  try {
    let p = at + 4 + packet.readUInt32LE(at);
    const count = packet.readUInt32LE(p);
    p += 4;
    const artists: string[] = [];
    let title = "";
    for (let i = 0; i < count; i++) {
      const length = packet.readUInt32LE(p);
      const entry = packet.subarray(p + 4, p + 4 + length).toString("utf8");
      p += 4 + length;
      const eq = entry.indexOf("=");
      const name = entry.slice(0, eq).toUpperCase();
      const value = entry.slice(eq + 1).trim();
      if (name === "ARTIST" && value) artists.push(value);
      else if (name === "TITLE") title = value;
    }
    return { text: title && artists.length ? `${artists.join(", ")} - ${title}` : title, raw: null };
  } catch {
    // 길이가 패킷 밖을 가리킨다(잘린 헤더)
    return null;
  }
}

/** 논리 스트림 하나에서 모으는 중인 상태. index: 몇 번째 패킷인지(0 식별 헤더, 1 주석 헤더) */
type Logical = { index: number; parts: Buffer[]; size: number };

/** 응답 본문을 차례로 넣는다. Ogg로 시작하지 않으면 아무것도 하지 않는다. 같은 제목이 이어지면 다시 알리지 않는다 */
function oggTitleReader() {
  let state: "start" | "on" | "off" = "start";
  let rest: Buffer = Buffer.alloc(0);
  const streams = new Map<number, Logical>();
  let last: string | null = null;

  function packet(stream: Logical, piece: Buffer, ends: boolean, out: StreamTitle[]) {
    if (stream.index > 1) return;
    if (stream.size + piece.length <= COMMENT_MAX_BYTES) stream.parts.push(piece);
    stream.size += piece.length;
    if (!ends) return;
    const whole = stream.size <= COMMENT_MAX_BYTES ? Buffer.concat(stream.parts) : null;
    stream.parts = [];
    stream.size = 0;
    stream.index++;
    const at = whole ? commentStart(whole) : -1;
    if (!whole || stream.index !== 2 || at < 0) return;
    const title = titleOfComments(whole, at);
    if (title && title.text !== last) {
      last = title.text;
      out.push(title);
    }
  }

  function page(at: number, out: StreamTitle[]): number {
    const segments = rest[at + 26];
    const head = at + 27 + segments;
    if (head > rest.length) return -1;
    const table = rest.subarray(at + 27, head);
    let end = head;
    for (const length of table) end += length;
    if (end > rest.length) return -1;
    const serial = rest.readUInt32LE(at + 14);
    // 새 논리 스트림(BOS)이면 처음부터 센다
    if (rest[at + 5] & 2) streams.set(serial, { index: 0, parts: [], size: 0 });
    const stream = streams.get(serial);
    let p = head;
    for (const length of table) {
      if (stream) packet(stream, rest.subarray(p, p + length), length < 255, out);
      p += length;
    }
    return end;
  }

  return {
    feed(chunk: Buffer): StreamTitle[] {
      if (state === "off") return [];
      rest = rest.length ? Buffer.concat([rest, chunk]) : chunk;
      if (state === "start") {
        if (rest.length < OGG_PAGE.length) return [];
        state = rest.subarray(0, OGG_PAGE.length).equals(OGG_PAGE) ? "on" : "off";
        if (state === "off") {
          rest = Buffer.alloc(0);
          return [];
        }
      }
      const out: StreamTitle[] = [];
      for (;;) {
        const at = rest.indexOf(OGG_PAGE);
        if (at < 0 || at + 27 > rest.length) {
          if (rest.length > UNSYNCED_MAX_BYTES) {
            state = "off";
            rest = Buffer.alloc(0);
          }
          break;
        }
        const end = page(at, out);
        if (end < 0) {
          rest = rest.subarray(at);
          break;
        }
        rest = rest.subarray(end);
      }
      // 끝난 논리 스트림의 것은 버린다(곡마다 새 일련번호)
      if (streams.size > 4) for (const serial of [...streams.keys()].slice(0, streams.size - 4)) streams.delete(serial);
      return out;
    },
  };
}

export { icyReader, oggTitleReader, decodeTitle };
export type { StreamTitle, IcyRead };
