// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// tar.gz에서 파일 하나 꺼내기. 받은 것이 맞는지(SHA-256, 서명)는 호출하는 쪽이 확인한다

import zlib from "node:zlib";

/** tar의 블록 크기. 헤더가 한 블록이고 내용은 블록 단위로 채워져 있다 */
const TAR_BLOCK = 512;
/** 압축을 푼 크기의 상한 */
const UNPACKED_MAX = 300 * 1024 * 1024;

/** 고정 폭 헤더의 필드 하나. 남는 자리를 채운 NUL과 공백은 뺀다 */
const fieldOf = (buf: Buffer, from: number, to: number) => buf.subarray(from, to).toString("latin1").replace(/\0.*$/s, "").trim();

function unpack(packed: Buffer): Buffer | null {
  try {
    return zlib.gunzipSync(packed, { maxOutputLength: UNPACKED_MAX });
  } catch {
    // gzip이 아니거나 잘렸거나 상한보다 크다
    return null;
  }
}

/** tar.gz 안의 일반 파일 하나. file: /로 시작하는 경로("/usr/bin/x"). 형식이 다르거나 잘렸거나 그 파일이 없으면 null */
function fileInTarGz(packed: Buffer, file: string): Buffer | null {
  const tar = unpack(packed);
  if (!tar) return null;
  for (let at = 0; at + TAR_BLOCK <= tar.length;) {
    const name = fieldOf(tar, at, at + 100);
    if (!name) return null;
    const size = Number.parseInt(fieldOf(tar, at + 124, at + 136), 8);
    const from = at + TAR_BLOCK;
    if (!(size >= 0) || from + size > tar.length) return null;
    const regular = tar[at + 156] === 0x30 || tar[at + 156] === 0;
    if (regular && name.replace(/^\.?\/?/, "/") === file) return tar.subarray(from, from + size);
    at = from + Math.ceil(size / TAR_BLOCK) * TAR_BLOCK;
  }
  return null;
}

export { fileInTarGz, fieldOf };
