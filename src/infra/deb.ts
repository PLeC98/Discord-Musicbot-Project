// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 데비안 패키지(.deb)에서 파일 하나 꺼내기. 패키지는 ar 아카이브이고 그 안의 data.tar.gz에 설치할 파일이 있다.
// 내용의 확인(SHA-256)은 호출하는 쪽이 먼저 한다. 모르는 형식이면 거절한다

import zlib from "node:zlib";
import { L } from "./log/text.ts";
import { logTextError } from "./log/log-text.ts";

const AR_MAGIC = "!<arch>\n";
/** ar 항목의 헤더 크기. 이름 16, 크기는 48번째부터 10진수 10자, 항목은 짝수 바이트에서 시작한다 */
const AR_HEADER = 60;
/** tar의 블록 크기. 헤더가 한 블록이고 내용은 블록 단위로 채워져 있다 */
const TAR_BLOCK = 512;
/** 압축을 푼 크기의 상한 */
const UNPACKED_MAX = 300 * 1024 * 1024;

const broken = () => logTextError(L.zip.debBroken());
const fieldOf = (buf: Buffer, from: number, to: number) => buf.subarray(from, to).toString("latin1").replace(/\0.*$/s, "").trim();

function arEntry(deb: Buffer, name: string): Buffer {
  if (deb.subarray(0, AR_MAGIC.length).toString("latin1") !== AR_MAGIC) throw broken();
  for (let at = AR_MAGIC.length; at + AR_HEADER <= deb.length;) {
    const size = Number(fieldOf(deb, at + 48, at + 58));
    const from = at + AR_HEADER;
    if (!Number.isSafeInteger(size) || size < 0 || from + size > deb.length) throw broken();
    if (fieldOf(deb, at, at + 16).replace(/\/$/, "") === name) return deb.subarray(from, from + size);
    at = from + size + (size % 2);
  }
  throw broken();
}

/** deb 안의 일반 파일 하나. file: 설치되는 절대 경로("/usr/bin/x") */
function fileInDeb(deb: Buffer, file: string): Buffer {
  const tar = zlib.gunzipSync(arEntry(deb, "data.tar.gz"), { maxOutputLength: UNPACKED_MAX });
  for (let at = 0; at + TAR_BLOCK <= tar.length;) {
    const name = fieldOf(tar, at, at + 100);
    if (!name) break;
    const size = Number.parseInt(fieldOf(tar, at + 124, at + 136), 8);
    const from = at + TAR_BLOCK;
    if (!(size >= 0) || from + size > tar.length) throw broken();
    const regular = tar[at + 156] === 0x30 || tar[at + 156] === 0;
    if (regular && name.replace(/^\.?\/?/, "/") === file) return tar.subarray(from, from + size);
    at = from + Math.ceil(size / TAR_BLOCK) * TAR_BLOCK;
  }
  throw broken();
}

export { fileInDeb };
