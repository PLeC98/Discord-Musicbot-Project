// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 청취 기록의 음원 메타데이터를 재생 항목 표에 쓴다. 실패해도 곡 찾기, 재생은 그대로다(로그만 남긴다)

import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "track" });
import * as listening from "../store/listening.ts";
import type { ItemRecord } from "../store/listening.ts";
import { codeOf, messageOf } from "../rules/error-kind.ts";
import { L } from "../infra/log/text.ts";

/** 음원 메타데이터를 쓴다. source: 어디서 받았나(yt-dlp, file-tags 등) */
function saveAudioMeta(item: ItemRecord, raw: Record<string, unknown>, source: string) {
  try {
    listening.putAudioMeta(item, raw, source, item.seenAt);
  } catch (error) {
    // 저장소를 열지 않은 실행(테스트, 스크립트)은 남기지 않는다
    if (codeOf(error) === "DB_NOT_OPEN") return;
    log.warn(L.track.audioMetaSaveFailed({ key: item.key, error: messageOf(error) }));
  }
}

export { saveAudioMeta };
