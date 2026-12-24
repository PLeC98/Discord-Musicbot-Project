// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// yt-dlp JSON 경계. 쓰는 필드만 읽고, 형식이 바뀐 필드는 곡을 통째로 버리지 않고 그 필드만 버린 뒤 한 번 알린다.

import { z } from "zod";
import logger from "../infra/log/logger.ts";
import { L } from "../infra/log/text.ts";
import type { LogText } from "../infra/log/log-text.ts";
const log = logger.child({ category: "youtube" });

const reported = new Set<string>();

function field<T extends z.ZodType>(name: string, schema: T) {
  return schema.nullish().catch((ctx: { input: unknown }) => {
    if (!reported.has(name)) {
      reported.add(name);
      log.warn(L.youtube.infoFieldTypeMismatch({ field: name, type: typeof ctx.input }));
    }
    return undefined;
  });
}

const str = z.string();
const num = z.number();

const SHAPE = {
  // 무엇인가. _type은 여러 곡이면 "playlist"(짧은 링크처럼 주소만으로는 모를 때 본다)
  _type: str,
  id: z.union([str, num]),
  ie_key: str,
  extractor: str,
  extractor_key: str,
  webpage_url: str,
  url: str,
  // 보여 줄 것
  title: str,
  fulltitle: str,
  uploader: str,
  uploader_id: str,
  channel: str,
  thumbnail: str,
  thumbnails: z.array(z.object({ url: str.optional() }).loose()),
  duration: num,
  modified_timestamp: num,
  // 라이브
  is_live: z.boolean(),
  live_status: str,
  // 스트림
  protocol: str,
  format_id: str,
  acodec: str,
  http_headers: z.record(str, str),
  available_at: num,
  // 세그먼트 목록으로만 주는 포맷(유튜브 post_live의 http_dash_segments). 세그먼트마다 주소
  fragments: z.array(z.object({ url: str.optional() }).loose()),
  // 막 끝난 방송은 세그먼트의 첫 주소와 끝 주소만 받는다(youtube/ended-live)
  fragment_ends: z.object({ first: str, last: str }),
  formats: z.array(z.unknown()),
  // 여러 곡(항목은 호출부가 하나씩 다시 읽는다)
  entries: z.array(z.unknown()),
  playlist_count: num,
};

const Info = z.object(Object.fromEntries(Object.entries(SHAPE).map(([name, schema]) => [name, field(name, schema)])));

/** yt-dlp가 준 정보에서 쓰는 필드. 형식이 틀린 필드는 없다(null은 yt-dlp가 준 그대로) */
type YtInfo = { [K in keyof typeof SHAPE]?: z.infer<(typeof SHAPE)[K]> | null };

/** yt-dlp가 준 객체 → 쓰는 필드만 든 객체. 객체가 아니면 null */
function readInfo(raw: unknown): YtInfo | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const data = Info.parse(raw);
  // 없던 필드는 없는 채로 둔다(undefined 필드를 만들지 않는다)
  return Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)) as YtInfo;
}

/** readInfo가 읽지 못한 출력이 무엇이었나(오류 문장에 담는다). JSON이 아닌 출력은 글자로 오므로 길이도 담는다 */
function answerShape(raw: unknown): LogText {
  if (typeof raw === "string") return L.youtube.infoShapeString({ length: raw.length });
  return L.youtube.infoShapeType({ type: raw === null ? "null" : Array.isArray(raw) ? "array" : typeof raw });
}

export { readInfo, answerShape };
export type { YtInfo };
