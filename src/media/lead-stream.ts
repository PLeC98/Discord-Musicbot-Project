// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 위치를 옮겨 연 청크 스트림 앞에 바이트를 붙여 내보낸다: 헤더(파일 앞부분, 고쳐 쓴 것), 그 뒤 0(mp4에서 건너뛴 mdat 앞부분).
// 붙인 바이트는 청크 스트림의 큐, 받은 위치, 이어받기 위치에 섞이지 않는다(청크 스트림은 첫 바이트 확인을 소비자 없이 끝낸다).

import { Readable } from "stream";

/** 0을 내보내는 단위(64KB). 같은 버퍼를 되풀이해 보낸다(받는 쪽은 고치지 않는다) */
const ZERO = Buffer.alloc(64 * 1024);

/**
 * head, zeros 바이트의 0, 그다음 stream을 차례로 내보낸다. 스트림 정보(stats)는 청크 스트림의 것이다.
 * 돌려준 스트림을 부수면 청크 스트림도 부서지고, 청크 스트림의 오류는 돌려준 스트림의 오류로 전달된다
 */
function withLead<S extends Readable & { stats?(): unknown }>(stream: S, head: Buffer, zeros: number): Readable & Pick<S, "stats"> {
  async function* parts() {
    try {
      if (head.length) yield head;
      for (let left = zeros; left > 0; left -= ZERO.length) yield left >= ZERO.length ? ZERO : ZERO.subarray(0, left);
      for await (const chunk of stream) yield chunk as Buffer;
    } finally {
      stream.destroy();
    }
  }
  const out = Readable.from(parts(), { objectMode: false });
  // 제너레이터가 청크 스트림을 읽기 전(헤더를 내보내는 중)에도 부수기와 오류가 오간다
  out.once("close", () => stream.destroy());
  stream.once("error", (error) => out.destroy(error));
  out.on("error", () => {
    /* 호출부가 자기 error 리스너를 붙이기 전에 난 오류가 uncaughtException이 되는 것만 막는다(스트림은 부서져 끝 판정이 본다) */
  });
  return Object.assign(out, stream.stats ? { stats: stream.stats.bind(stream) } : {}) as Readable & Pick<S, "stats">;
}

export { withLead };
