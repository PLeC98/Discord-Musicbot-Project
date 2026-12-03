// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 판정: 재생에 어떻게 공급하나. 답: { via: "url" | "pipe" | "file", live, cacheable, list? }.
//   url   ffmpeg에 주소를 준다. 받아서 파이프로 넘길 수 없는 것 전부다. HLS 재생목록과 DASH 세그먼트 목록은 안이
//         상대 경로라 ffmpeg가 기준 위치를 알아야 하고, 세그먼트도 직접 받아 와야 한다. list가 어느 목록인지 적는다
//   file  캐시 파일
//   pipe  한 번의 응답이 곧 음원인 것(yt-dlp의 http, https, 방식을 모르는 직접 링크, 인터넷 라디오)과 세그먼트 주소의 형식을 아는 세그먼트 목록
//         (유튜브 post_live의 DASH 세그먼트. media/fragment-stream). 우리가 받아서 파이프로 넣는다
// 라이브는 끝이 없어 캐시하지 않는다. 다운로드를 시작하면 파일이 무한히 분다.

// yt-dlp가 주는 스트림 정보. 여기서 보는 필드만 적는다(나머지 필드도 붙어 온다)
type StreamInfo = { protocol?: string | null; liveStatus?: string | null; fragments?: { base: string; count: number } | null; [field: string]: unknown };
type Transport = { via: "url" | "file" | "pipe"; live: boolean; cacheable: boolean; list?: "hls" | "dash" | "other" };

/** yt-dlp가 알려 주는 전송 방식이 HLS인가. `m3u8`, `m3u8_native` 둘 다 재생목록이라 주소로 열어야 한다 */
function isHlsStream(streamInfo: unknown): boolean {
  const protocol = streamInfo && typeof streamInfo === "object" && "protocol" in streamInfo ? streamInfo.protocol : null;
  return typeof protocol === "string" && protocol.startsWith("m3u8");
}

/** 받아서 파이프로 넘길 수 있나. 한 번의 HTTP 응답이 곧 음원인 것과 세그먼트 주소를 아는 세그먼트 목록. 방식을 모르면 된다고 본다 */
function pipeable(streamInfo: StreamInfo | null | undefined): boolean {
  if (streamInfo?.fragments) return true;
  const protocol = streamInfo?.protocol;
  return typeof protocol !== "string" || protocol === "https" || protocol === "http";
}

// 주소로 여는 것이 어느 목록인가. ffmpeg에 붙일 옵션과 필요한 능력이 다르다
function listOf(streamInfo: StreamInfo | null | undefined): "hls" | "dash" | "other" {
  if (isHlsStream(streamInfo)) return "hls";
  // 파이프로 못 넘기는 것(protocol이 문자열)만 여기 온다
  return String(streamInfo?.protocol).startsWith("http_dash_segments") ? "dash" : "other";
}

function transportOf({ file, streamUrl, streamInfo }: { file?: string | null; streamUrl?: string | null; streamInfo?: StreamInfo | null }): Transport {
  if (!file && typeof streamUrl === "string" && !pipeable(streamInfo)) {
    const live = streamInfo?.liveStatus === "is_live";
    return { via: "url", live, cacheable: !live, list: listOf(streamInfo) };
  }
  const live = !file && streamInfo?.liveStatus === "is_live";
  return { via: file ? "file" : "pipe", live, cacheable: !live };
}

export { transportOf, isHlsStream };
export type { Transport };
