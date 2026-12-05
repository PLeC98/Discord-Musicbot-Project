// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 저장소에서 되읽는 행의 모양. 밖(디스크)에서 들어오는 값이라 트랙으로 바꾸기 전에 한 번 본다.
// 모양이 틀린 행은 버리고 한 줄 남긴다. 한 행 때문에 대기열 전체를 복원하지 못하면 안 된다.

import { z } from "zod";
import logger from "../infra/log/logger.ts";
import { L } from "../infra/log/text.ts";
import type { LogText } from "../infra/log/log-text.ts";
const log = logger.child({ category: "cache" });

const text = z.string().min(1);
const maybe = <T extends z.ZodType>(schema: T) => schema.nullable();

/** 세션 표의 트랙 한 행. 되읽을 때 이 스키마로 검사한 뒤 QueuedTrack으로 바꾼다. 음원 주소는 스포티파이가 영상을 찾기 전이면 없다 */
const SessionTrackRow = z.object({
  guild_id: text,
  slot: z.enum(["current", "queue", "history"]),
  seq: z.number().int(),
  track_id: maybe(z.string()),
  page_url: text,
  request_key: text,
  audio_url: maybe(text),
  title: maybe(z.string()),
  artist: maybe(z.string()),
  album: maybe(z.string()),
  duration_sec: maybe(z.number()),
  thumbnail: maybe(z.string()),
  platform: maybe(z.string()),
  is_live: z.number().int(),
  requester_id: maybe(z.string()),
  entry: maybe(z.number().int().positive()),
  audio_found_by: maybe(z.string()),
});

/** 오디오 링크 데이터 한 행 */
const LookupRow = z.object({
  request_key: text,
  page_url: text,
  audio_url: text,
  platform: text,
  display_title: maybe(z.string()),
  display_artist: maybe(z.string()),
  display_thumbnail: maybe(z.string()),
  title_verified: z.number().int(),
});

/** 맞으면 그 행, 틀리면 null(한 줄 남긴다) */
function checked<T extends z.ZodType>(schema: T, row: unknown, what: LogText): z.infer<T> | null {
  if (!row) return null;
  const result = schema.safeParse(row);
  if (result.success) return result.data;
  const where = result.error.issues.map((i) => i.path.join(".")).join(", ");
  const key = (row as { request_key?: unknown }).request_key;
  log.warn(L.cache.rowShapeInvalid({ what, where, key: key == null ? null : String(key) }));
  return null;
}

export { SessionTrackRow, LookupRow, checked };

type SessionTrackRow = z.infer<typeof SessionTrackRow>;
type LookupRow = z.infer<typeof LookupRow>;
