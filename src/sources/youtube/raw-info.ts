// 청취 기록의 원본 정보(유튜브). 추출할 때만 받을 수 있는 것을 받은 즉시 재생 항목 표에 쓴다(곡 정보 판정의 재료).
// 대기열의 곡 객체에는 담지 않는다. 한 번도 재생되지 않은 항목은 정리 작업이 지운다(store/listening-guilds).
// 줄여서 기억해 두기(recent-info의 remember)가 설명란, 태그, 챕터를 버리기 전의 정보를 받는다.
// 설명란은 크레딧 줄과 앞 1,000자만 남긴다(통째로는 5,000자까지 된다). 이미 받은 필드는 그대로 두고 빈 필드만 채운다

import logger from "../../infra/log/logger.ts";
const log = logger.child({ category: "youtube" });
import * as listening from "../../store/listening.ts";
import { itemKeyOf } from "../../rules/listening-keys.ts";
import { canonicalUrl } from "../../rules/canonical-url.ts";
import { youtubeArt } from "../../rules/track-art.ts";
import { codeOf, messageOf } from "../../rules/error-kind.ts";
import type { PageFacts } from "./watch-page.ts";
import { L } from "../../infra/log/text.ts";

/** 남기는 설명란 앞부분 글자 수 */
const DESCRIPTION_HEAD = 1000;
/** 남기는 크레딧 줄 수, 태그 수 */
const CREDIT_LINES = 40;
const TAGS = 40;

// 설명란의 크레딧 줄(작사, 작곡, 보컬, 원곡, 자동 생성 음원의 Released on: 같은 줄)
const CREDIT = /^.*(?:作詞|作曲|編曲|vocal|music|artist|title|original|composed|arrang|lyrics?|mix|mastering|illust|movie|associated performer|released on|℗|provided to youtube).*$/gim;

/** 유튜브 원본 정보. 필드 이름이 바뀌면 v를 올린다 */
type YoutubeRaw = {
  v: 1;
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
const chaptersOf = (list: unknown) => (Array.isArray(list) ? (list as Info[]).flatMap((c) => (num(c.start_time) !== null && num(c.end_time) !== null ? [{ start: num(c.start_time) as number, end: num(c.end_time) as number, title: str(c.title) ?? "" }] : [])) : []);

/** yt-dlp 정보와 시청 페이지에서 남길 것. 영상 하나의 정보가 아니면 null */
function youtubeRawOf(info: Info, page: PageFacts | null): YoutubeRaw | null {
  if (info._type === "playlist" || typeof info.id !== "string") return null;
  const description = typeof info.description === "string" ? info.description : "";
  return {
    v: 1,
    title: str(info.fulltitle) ?? str(info.title),
    channel: str(info.channel) ?? str(info.uploader),
    channelId: str(info.channel_id),
    category: Array.isArray(info.categories) ? str(info.categories[0]) : null,
    tags: Array.isArray(info.tags) ? (info.tags as unknown[]).flatMap((t) => (str(t) ? [str(t) as string] : [])).slice(0, TAGS) : [],
    descriptionHead: description ? description.slice(0, DESCRIPTION_HEAD) : null,
    credits: (description.match(CREDIT) ?? []).map((line) => line.trim()).slice(0, CREDIT_LINES),
    chapters: chaptersOf(info.chapters),
    music: { artist: str(info.artist) ?? str(info.creator), track: str(info.track), album: str(info.album), releaseYear: num(info.release_year) },
    liveStatus: str(info.live_status),
    uploadDate: str(info.upload_date),
    cards: page?.cards ?? [],
    cardHeaders: page?.headers ?? [],
  };
}

/** 추출 결과의 원본 정보를 재생 항목 표에 쓴다. 실패해도 추출은 그대로다(로그만 남긴다) */
function take(result: unknown, page: PageFacts | null, at = Date.now()) {
  if (!result || typeof result !== "object") return;
  const info = result as Info;
  const raw = youtubeRawOf(info, page);
  if (!raw) return;
  const url = canonicalUrl(str(info.webpage_url) ?? `https://www.youtube.com/watch?v=${String(info.id)}`);
  const key = itemKeyOf(url);
  if (!key) return;
  try {
    listening.putRaw({ key, platform: "youtube", title: raw.title, uploader: raw.channel, uploaderId: raw.channelId, thumbnail: youtubeArt(String(info.id)), lengthMs: num(info.duration) ? Math.round((num(info.duration) as number) * 1000) : null, kind: raw.liveStatus === "is_live" ? "live" : "track", seenAt: at }, raw, "yt-dlp", at);
  } catch (error) {
    // 저장소를 열지 않은 실행(테스트, 스크립트)은 남기지 않는다
    if (codeOf(error) === "DB_NOT_OPEN") return;
    log.warn(L.youtube.rawInfoSaveFailed({ key, error: messageOf(error) }));
  }
}

export { youtubeRawOf, take };
export type { YoutubeRaw };
