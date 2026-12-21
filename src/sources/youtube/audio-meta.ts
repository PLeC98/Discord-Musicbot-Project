// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 청취 기록의 음원 메타데이터(유튜브). 추출할 때만 받을 수 있는 것을 받은 즉시 재생 항목 표에 쓴다(곡 정보 판정의 재료).
// 대기열의 곡 객체에는 담지 않는다. 줄여서 기억해 두기(recent-info의 remember)가 설명란, 태그, 챕터를 버리기 전의 정보를 받는다

import { saveAudioMeta } from "../audio-meta.ts";
import { itemKeyOf } from "../../rules/listening-keys.ts";
import { canonicalUrl } from "../../rules/canonical-url.ts";
import { youtubeArt } from "../../rules/track-art.ts";
import type { PageFacts } from "./watch-page.ts";

/** 남기는 설명란 앞부분 글자 수 */
const DESCRIPTION_HEAD = 1000;
/** 남기는 크레딧 줄 수, 태그 수 */
const CREDIT_LINES = 40;
const TAGS = 40;

// 설명란의 크레딧 줄(작사, 작곡, 보컬, 원곡, 자동 생성 음원의 Released on: 같은 줄, 배경음악 라이브러리의 Track: 곡 줄).
// Track: 줄 앞 공백은 줄바꿈을 넘지 않게 둔다. 공백을 받는 패턴이 여럿 이어지면 빈 줄이 많은 설명에서 백트래킹이 세제곱으로 늘어 봇이 멈춘다
const CREDIT = /^.*(?:作詞|作曲|編曲|vocal|music|artist|title|original|composed|arrang|lyrics?|mix|mastering|illust|movie|associated performer|released on|℗|provided to youtube).*$|^[^\S\n]*(?:[^\w\s]{1,2}[^\S\n]*)?(?:track|song)(?:\s*name)?\s*[:：].*$/gim;

/** 유튜브 음원 메타데이터. 필드 이름이나 구조, 뜻이 바뀌면 v를 올린다(v가 다르면 저장된 것을 통째로 바꾼다). v3부터 chapters는 업로더가 설명란에 적은 챕터뿐이다 */
type YoutubeMeta = {
  v: 3;
  title: string | null;
  channel: string | null;
  channelId: string | null;
  category: string | null;
  tags: string[];
  descriptionHead: string | null;
  credits: string[];
  chapters: Array<{ start: number; end: number; title: string }>;
  /** 자동 생성 음원(Provided to YouTube)에 yt-dlp가 채우는 필드 */
  music: { artist: string | null; track: string | null; album: string | null; releaseYear: number | null };
  liveStatus: string | null;
  uploadDate: string | null;
  cards: PageFacts["cards"];
  cardHeaders: string[];
};

type Info = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

// yt-dlp의 챕터(시작, 끝 초와 제목). 시각이 없는 것은 뺀다
const chaptersOf = (list: unknown): YoutubeMeta["chapters"] => (Array.isArray(list) ? (list as Info[]).flatMap((c) => (num(c.start_time) !== null && num(c.end_time) !== null ? [{ start: num(c.start_time) as number, end: num(c.end_time) as number, title: str(c.title) ?? "" }] : [])) : []);

// 설명란의 시각(1:02, 1:02:03)을 초로
const STAMP = /(?<![\d:])(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?![\d:])/g;
// yt-dlp가 제목 없는 챕터에 붙이는 이름(YoutubeDL의 chapters 정리)
const UNTITLED = /^<Untitled Chapter \d+>$/;
// 설명란에 적힌 순서대로 모은 시각(초)
const stampsOf = (description: string) => [...description.matchAll(STAMP)].map((m) => Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]));

// 업로더가 설명란에 적은 챕터만 남긴다. yt-dlp는 유튜브가 자동으로 만든 챕터(key moments)도 같은 칸에 주고 출처를 알리지 않아,
// 모든 챕터의 시작이 설명란의 시각과 맞을 때만 업로더의 것으로 본다(하나라도 안 맞으면 섞였거나 자동이라 모두 버린다).
// 챕터 시작 시각이 설명란에 시간 순서대로 적혀 있지 않으면 곡 길이 목록("곡 – 6:20")을 yt-dlp가 시작 시각으로 읽은 것이라 버린다.
// yt-dlp가 채워 넣은 제목 없는 챕터("<Untitled Chapter 1>", 첫 챕터가 0초에서 시작하지 않으면 0초에 끼운다)는 먼저 뺀다
function uploaderChapters(list: unknown, description: string): YoutubeMeta["chapters"] {
  const chapters = chaptersOf(list).filter((c) => !UNTITLED.test(c.title));
  if (!chapters.length) return [];
  const stamps = stampsOf(description);
  let at = -1;
  for (const c of chapters) {
    at = stamps.indexOf(Math.round(c.start), at + 1);
    if (at < 0) return [];
  }
  return chapters;
}

/** yt-dlp 정보와 시청 페이지에서 남길 것. 영상 하나의 정보가 아니면 null */
function youtubeMetaOf(info: Info, page: PageFacts | null): YoutubeMeta | null {
  if (info._type === "playlist" || typeof info.id !== "string") return null;
  const description = typeof info.description === "string" ? info.description : "";
  return {
    v: 3,
    title: str(info.fulltitle) ?? str(info.title),
    channel: str(info.channel) ?? str(info.uploader),
    channelId: str(info.channel_id),
    category: Array.isArray(info.categories) ? str(info.categories[0]) : null,
    tags: Array.isArray(info.tags) ? (info.tags as unknown[]).flatMap((t) => (str(t) ? [str(t) as string] : [])).slice(0, TAGS) : [],
    descriptionHead: description ? description.slice(0, DESCRIPTION_HEAD) : null,
    credits: (description.match(CREDIT) ?? []).map((line) => line.trim()).slice(0, CREDIT_LINES),
    chapters: uploaderChapters(info.chapters, description),
    music: { artist: str(info.artist) ?? str(info.creator), track: str(info.track), album: str(info.album), releaseYear: num(info.release_year) },
    liveStatus: str(info.live_status),
    uploadDate: str(info.upload_date),
    cards: page?.cards ?? [],
    cardHeaders: page?.headers ?? [],
  };
}

/** 추출 결과의 음원 메타데이터를 재생 항목 표에 쓴다 */
function take(result: unknown, page: PageFacts | null, at = Date.now()) {
  if (!result || typeof result !== "object") return;
  const info = result as Info;
  const raw = youtubeMetaOf(info, page);
  if (!raw) return;
  const url = canonicalUrl(str(info.webpage_url) ?? `https://www.youtube.com/watch?v=${String(info.id)}`);
  const key = itemKeyOf(url);
  if (!key) return;
  saveAudioMeta({ key, platform: "youtube", title: raw.title, uploader: raw.channel, uploaderId: raw.channelId, thumbnail: youtubeArt(String(info.id)), lengthMs: num(info.duration) ? Math.round((num(info.duration) as number) * 1000) : null, kind: raw.liveStatus === "is_live" ? "live" : "track", seenAt: at }, raw, "yt-dlp");
}

export { youtubeMetaOf, take };
export type { YoutubeMeta };
