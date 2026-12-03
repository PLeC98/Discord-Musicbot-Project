// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 청취 기록의 음원 메타데이터(사운드클라우드). yt-dlp가 곡 정보와 함께 주는 가수, 곡, 장르, 태그, 발매일을 재생 항목 표에 쓴다(빈 필드만 채운다)

import { saveAudioMeta } from "../audio-meta.ts";
import { itemKeyOf } from "../../rules/listening-keys.ts";
import { canonicalUrl } from "../../rules/canonical-url.ts";
import { artOf } from "../../rules/track-art.ts";

/** 사운드클라우드 음원 메타데이터. 필드 이름이 바뀌면 v를 올린다 */
type SoundcloudMeta = {
  v: 1;
  title: string | null;
  uploader: string | null;
  uploaderId: string | null;
  /** 레이블 정보(publisher_metadata)의 가수와 곡. 없으면 빈 목록, null */
  artists: string[];
  track: string | null;
  genres: string[];
  tags: string[];
  /** YYYYMMDD */
  releaseDate: string | null;
  descriptionHead: string | null;
};

type Info = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const strs = (v: unknown) => (Array.isArray(v) ? v.flatMap((x) => (str(x) ? [str(x) as string] : [])) : []);

/** yt-dlp의 사운드클라우드 곡 정보에서 남길 것. 곡 하나의 정보가 아니면 null */
function soundcloudMetaOf(info: Info): SoundcloudMeta | null {
  if (info._type === "playlist" || info.id == null) return null;
  const description = str(info.description);
  return {
    v: 1,
    title: str(info.title),
    uploader: str(info.uploader),
    uploaderId: info.uploader_id == null ? null : String(info.uploader_id),
    artists: strs(info.artists),
    track: str(info.track),
    genres: strs(info.genres),
    tags: strs(info.tags).slice(0, 40),
    releaseDate: str(info.release_date),
    descriptionHead: description ? description.slice(0, 1000) : null,
  };
}

/** 곡 정보에서 음원 메타데이터를 골라 재생 항목 표에 쓴다 */
function take(result: unknown, at = Date.now()) {
  if (!result || typeof result !== "object") return;
  const info = result as Info;
  const raw = soundcloudMetaOf(info);
  const page = str(info.webpage_url);
  const key = page ? itemKeyOf(canonicalUrl(page)) : null;
  if (!raw || !key) return;
  const seconds = typeof info.duration === "number" ? info.duration : 0;
  saveAudioMeta({ key, platform: "soundcloud", title: raw.title, uploader: raw.uploader, uploaderId: raw.uploaderId, thumbnail: artOf(str(info.thumbnail)) ?? null, lengthMs: seconds > 0 ? Math.round(seconds * 1000) : null, kind: "track", seenAt: at }, raw, "yt-dlp");
}

export { soundcloudMetaOf, take };
export type { SoundcloudMeta };
