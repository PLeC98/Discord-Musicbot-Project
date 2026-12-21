// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 곡 앨범 아트 주소. 출처가 주는 이미지는 너무 작거나 크거나 띠가 있어 출처마다 쓸 크기의 주소로 바꾼다.
// 저장된 옛 주소도 그릴 때 바꾼다. Node를 import하지 않는다
//   유튜브         영상 ID로 만든다. 작은 칸은 mqdefault(320×180, 늘 있고 위아래 띠가 없다), 큰 칸은 maxresdefault(1280×720, 옛 영상에는 없다),
//                  standard는 hqdefault(480×360, 늘 있고 4:3이라 위아래 띠가 있다). 큰 이미지가 없을 때 쓴다
//   사운드클라우드  크기 접미사를 t500x500(500×500)으로 바꾼다
//   그 밖          그대로

type ArtSize = "small" | "large" | "standard";
const YOUTUBE_SIZE = { small: "mqdefault", large: "maxresdefault", standard: "hqdefault" } as const satisfies Record<ArtSize, string>;

const YOUTUBE_ART = /^https?:\/\/(?:i\d?\.ytimg\.com|img\.youtube\.com)\/vi(?:_webp)?\/([\w-]{11})\//;
const SOUNDCLOUD_ART = /^(https?:\/\/i\d*\.sndcdn\.com\/(?:artworks|avatars)-[^/?#]+?)-(?:mini|tiny|small|badge|large|crop|original|t\d+x\d+)(\.(?:jpe?g|png|webp))$/i;

/** 유튜브 영상의 썸네일 주소 */
const youtubeArt = (videoId: string, size: ArtSize = "small") => `https://i.ytimg.com/vi/${videoId}/${YOUTUBE_SIZE[size]}.jpg`;

/** 유튜브 썸네일 주소의 영상 ID(유튜브 썸네일이 아니면 null) */
const youtubeIdOf = (url: string | null | undefined) => (url ? (YOUTUBE_ART.exec(url)?.[1] ?? null) : null);

/** 그릴 이미지 주소(없으면 null) */
function artOf(url: string | null | undefined, size: ArtSize = "small"): string | null {
  if (!url) return null;
  const videoId = youtubeIdOf(url);
  if (videoId) return youtubeArt(videoId, size);
  const soundcloud = SOUNDCLOUD_ART.exec(url);
  if (soundcloud) return `${soundcloud[1]}-t500x500${soundcloud[2]}`;
  return url;
}

export { artOf, youtubeArt, youtubeIdOf };
export type { ArtSize };
