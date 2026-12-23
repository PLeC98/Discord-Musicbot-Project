// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 막 끝난 방송(post_live)의 정보를 줄여서 받는다. 유튜브가 다시보기를 다 만들기 전에는 yt-dlp의 전체 JSON이 포맷마다 모든 세그먼트의 주소를 담아
// 몇 시간짜리면 100MB를 넘고, 더 길면 문자열의 최대 길이(약 512MB)를 넘어 읽지 못한다.
// 막 끝난 방송인지는 추출해 봐야 알아서, 전체 JSON을 받는 실행은 post_live면 출력하기 전에 멈추게 하고(STOP_AT_ENDED_LIVE) 필요한 필드만 한 번 더 받는다

import type { YtDlpFlags } from "../ytdlp-exec.ts";

/** 전체 JSON을 받는 실행에 붙인다. post_live면 yt-dlp가 아무것도 출력하지 않고 끝난다. `?`는 live_status를 모르는 영상을 통과시킨다 */
const STOP_AT_ENDED_LIVE: YtDlpFlags = { breakMatchFilters: "live_status!=?post_live" };

// --break-match-filters에 걸려 멈춘 yt-dlp의 종료 코드
const STOPPED = 101;
const stoppedAtEndedLive = (error: unknown) => (error as { exitCode?: unknown } | null)?.exitCode === STOPPED;

// 곡 정보, 재생 주소(ytdlp-info), 음원 메타데이터(audio-meta)가 읽는 필드. 쓰는 필드가 늘면 여기에도 더한다
const FIELDS = [...["id", "webpage_url", "url", "title", "fulltitle", "uploader", "uploader_id", "channel", "channel_id", "thumbnail", "duration", "is_live", "live_status"], ...["protocol", "format_id", "acodec", "vcodec", "http_headers", "available_at"], ...["description", "tags", "categories", "chapters", "artist", "creator", "track", "album", "release_year", "upload_date"]];

/** 필요한 필드만 JSON 한 줄로 받는 출력 템플릿. 세그먼트는 첫 주소와 끝 주소만 받는다 */
const ENDED_LIVE_PRINT = `{"info":%(.{${FIELDS.join(",")}})j,"formats":%(formats.:.{format_id,url,acodec,vcodec}|null)j,"first":%(fragments.0.url|null)j,"last":%(fragments.-1.url|null)j}`;

/** ENDED_LIVE_PRINT로 받은 것을 전체 JSON과 같은 모양으로 바꾼다. 세그먼트 목록 대신 fragment_ends를 단다. 모양이 다르면 받은 그대로 반환한다 */
function endedLiveInfo(raw: unknown): unknown {
  const { info, formats, first, last } = (raw ?? {}) as { info?: unknown; formats?: unknown; first?: unknown; last?: unknown };
  if (!info || typeof info !== "object") return raw;
  return { ...info, formats: Array.isArray(formats) ? formats : [], ...(first && last ? { fragment_ends: { first, last } } : {}) };
}

export { STOP_AT_ENDED_LIVE, stoppedAtEndedLive, ENDED_LIVE_PRINT, endedLiveInfo };
