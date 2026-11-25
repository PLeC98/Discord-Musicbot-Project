// 청취 기록의 원본 정보를 재생 항목 표에 쓴다(출처마다의 raw-info가 부른다). 실패해도 곡 찾기, 재생은 그대로다(로그만 남긴다)

import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "track" });
import * as listening from "../store/listening.ts";
import type { ItemRecord } from "../store/listening.ts";
import { codeOf, messageOf } from "../rules/error-kind.ts";
import { L } from "../infra/log/text.ts";

/** 원본 정보를 쓴다. source: 어디서 받았나(yt-dlp, file-tags 등) */
function saveRaw(item: ItemRecord, raw: Record<string, unknown>, source: string) {
  try {
    listening.putRaw(item, raw, source, item.seenAt);
  } catch (error) {
    // 저장소를 열지 않은 실행(테스트, 스크립트)은 남기지 않는다
    if (codeOf(error) === "DB_NOT_OPEN") return;
    log.warn(L.track.rawInfoSaveFailed({ key: item.key, error: messageOf(error) }));
  }
}

export { saveRaw };
