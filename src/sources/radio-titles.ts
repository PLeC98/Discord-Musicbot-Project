// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 인터넷 라디오 본문에서 곡 제목을 읽는다(rules/stream-title). ICY 블록은 떼고 소리만 넘기며, Ogg 주석은 바이트를 바꾸지 않고 읽는다

import { Transform, type Readable } from "node:stream";
import { icyReader, oggTitleReader, type StreamTitle } from "../rules/stream-title.ts";
import logger from "../infra/log/logger.ts";
import { L } from "../infra/log/text.ts";
const log = logger.child({ category: "link" });

type AudioStream = Readable & { headers?: Record<string, unknown>; status?: number; url?: string };

/** 응답의 icy-metaint(소리 바이트 수). 없거나 올바르지 않으면 null */
function metaintOf(headers: Record<string, unknown> | undefined): number | null {
  const value = Number(headers?.["icy-metaint"]);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

/**
 * 받은 응답 그대로(첫 바이트부터) 감싼다. 본문을 파기하면 원본(연결)도 파기한다. 헤더, 상태, 주소를 그대로 단다.
 * onTitle은 받은 차례대로 호출한다(같은 제목이 이어지면 호출하지 않는다)
 */
function withStreamTitles(source: AudioStream, onTitle: (title: StreamTitle) => void, url: string): AudioStream {
  const metaint = metaintOf(source.headers);
  const icy = metaint === null ? null : icyReader(metaint);
  const ogg = oggTitleReader();
  const through = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      const titles: StreamTitle[] = [];
      let audio = [chunk];
      if (icy) {
        const read = icy.feed(chunk);
        audio = read.audio;
        titles.push(...read.titles);
        if (read.lost) log.warn(L.link.icyBlockLost({ url }));
      }
      for (const piece of audio) {
        titles.push(...ogg.feed(piece));
        this.push(piece);
      }
      for (const title of titles) onTitle(title);
      callback();
    },
    destroy(error, callback) {
      source.destroy();
      callback(error);
    },
  });
  source.once("error", (error) => through.destroy(error));
  source.pipe(through);
  return Object.assign(through, { headers: source.headers, status: source.status, url: source.url });
}

export { withStreamTitles };
