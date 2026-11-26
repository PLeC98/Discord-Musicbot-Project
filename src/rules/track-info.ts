// 판정: 재생 항목의 곡 정보(누구의 무엇으로 셀지). 재료는 재생 항목의 음원 메타데이터와 그 항목을 재생한 요청의 메타데이터뿐이고 외부 요청은 하지 않는다.
// 지금 규칙은 출처가 준 이름만 확인된 것으로 쓴다(파일 태그, 유튜브 자동 생성 음원, 사운드클라우드의 레이블 정보, Spotify 링크, 확신도가 high인 자동재생 후보).
// 그 밖의 항목은 근거 없음으로 두고 화면에는 영상 제목과 올린 사람을 그대로 보인다. 규칙이 바뀌면 RULE_VERSION을 올린다(저장된 판정을 다시 계산한다)

import type { PlayKind, RequestMeta } from "./listening.ts";

/** 곡 정보 규칙의 버전. 올리면 저장된 곡 정보를 한가할 때 다시 판정한다 */
const RULE_VERSION = 1;

/** song: 곡, broadcast: 라이브와 라디오(곡으로 세지 않는다), unknown: 아직 모른다 */
type TrackKind = "song" | "broadcast" | "unknown";
/** confirmed: 근거가 있는 가수, candidate: 제목에서 읽은 것뿐, none: 읽은 것이 없다 */
type Evidence = "confirmed" | "candidate" | "none";
/** 가수를 확인한 근거 */
type EvidenceSource = "file-tags" | "youtube-music" | "soundcloud-label" | "spotify" | "autoplay";

/** 곡 정보 한 행. songKey: 같은 곡을 합치는 키(확인된 것만) */
type TrackInfo = {
  target: string;
  kind: TrackKind;
  artists: string[];
  featured: string[];
  title: string | null;
  album: string | null;
  releaseYear: number | null;
  genres: string[];
  evidence: Evidence;
  evidenceSource: EvidenceSource | null;
  songKey: string | null;
};

/** 판정의 재료. raw: 음원 메타데이터, rawSource: 그것을 받은 곳, requests: 이 항목을 재생한 요청의 메타데이터(최근 것부터) */
type TrackInput = { key: string; kind: PlayKind; raw: Record<string, unknown> | null; rawSource: string | null; requests: RequestMeta[] };

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** 합치는 데 쓰는 이름. NFKC, 소문자, 띄어쓰기와 기호를 뺀다 */
const nameKey = (name: string) =>
  name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "");

// 쉼표, 、, ×, " x "로 이어진 가수 이름을 나눈다. &와 and는 그룹 이름일 수 있어 나누지 않는다
const splitNames = (names: string) =>
  names
    .split(/\s*[,、]\s*|\s+[x×]\s+|×/)
    .map((n) => n.trim())
    .filter(Boolean);

// "가수 feat. 다른 가수"의 앞과 뒤
function withFeatured(names: string): { artists: string[]; featured: string[] } {
  const [main, ...rest] = names.split(/\s+(?:feat\.?|ft\.?|featuring)\s+/i);
  return { artists: splitNames(main ?? ""), featured: rest.flatMap(splitNames) };
}

// 연도 네 자리로 시작하는 날짜(2003-06-02, 20030602, 2003)의 연도
const yearOf = (date: unknown) => {
  const m = typeof date === "string" ? /^(\d{4})/.exec(date) : null;
  return m ? Number(m[1]) : typeof date === "number" && date > 999 && date < 10000 ? date : null;
};

type Named = Pick<TrackInfo, "artists" | "featured" | "title" | "album" | "releaseYear" | "genres"> & { source: EvidenceSource };

// 파일 태그(직접 링크, 첨부 파일)
function fromFileTags(raw: Record<string, unknown>): Named | null {
  const artist = str(raw.artist);
  const title = str(raw.title);
  if (!artist || !title) return null;
  const genre = str(raw.genre);
  return { ...withFeatured(artist), title, album: str(raw.album), releaseYear: yearOf(raw.year), genres: genre ? [genre] : [], source: "file-tags" };
}

// 유튜브 자동 생성 음원(설명란에 Provided to YouTube 줄이 있다). 가수 목록에 작곡가가 섞여 들어오므로
// Associated Performer: 줄이 있으면 그 이름을, 없으면 첫 이름만 가수로 쓴다
function fromYoutubeMusic(raw: Record<string, unknown>): Named | null {
  const credits = Array.isArray(raw.credits) ? raw.credits.filter((c): c is string => typeof c === "string") : [];
  if (!credits.some((line) => /provided to youtube/i.test(line))) return null;
  const music = (raw.music ?? {}) as Record<string, unknown>;
  const artist = str(music.artist);
  const title = str(music.track);
  if (!artist || !title) return null;
  const performers = credits.flatMap((line) => {
    const m = /^associated\s+performer\s*:\s*(.+)$/i.exec(line);
    return m ? splitNames(m[1]) : [];
  });
  const released = credits.map((line) => /^released on\s*:\s*(\d{4})/i.exec(line)).find(Boolean);
  return { artists: performers.length ? [...new Set(performers)] : splitNames(artist).slice(0, 1), featured: [], title, album: str(music.album), releaseYear: released ? Number(released[1]) : null, genres: [], source: "youtube-music" };
}

// 사운드클라우드의 레이블, 유통사 정보(publisher_metadata)
function fromSoundcloud(raw: Record<string, unknown>): Named | null {
  const artists = Array.isArray(raw.artists) ? raw.artists.flatMap((a) => (str(a) ? [str(a) as string] : [])) : [];
  const title = str(raw.track) ?? str(raw.title);
  if (!artists.length || !title) return null;
  return { artists, featured: [], title, album: null, releaseYear: yearOf(raw.releaseDate), genres: [], source: "soundcloud-label" };
}

// Spotify 링크로 요청한 곡
function fromSpotify(request: RequestMeta): Named | null {
  const spotify = request.spotify;
  const title = str(spotify?.title);
  const artists = (spotify?.artists ?? []).flatMap((a) => (str(a) ? [str(a) as string] : []));
  if (!title || !artists.length) return null;
  return { artists, featured: [], title, album: str(spotify?.album), releaseYear: yearOf(spotify?.releaseDate), genres: [], source: "spotify" };
}

// 자동재생 후보. 유튜브에서 확신도 high로 찾았고 가수 이름이 실제 가수일 때만
function fromAutoplay(request: RequestMeta): Named | null {
  const a = request.autoplay;
  if (!a || a.confidence !== "high" || a.artistIs !== "artist") return null;
  const artist = str(a.artist);
  const title = str(a.title);
  if (!artist || !title) return null;
  return { ...withFeatured(artist), title, album: null, releaseYear: null, genres: [], source: "autoplay" };
}

// 출처가 준 이름. 그 음원이 직접 준 것(파일 태그, 자동 생성 음원, 레이블 정보)을 요청한 쪽이 준 것보다 먼저 본다
function namedOf(input: TrackInput): Named | null {
  const raw = input.raw ?? {};
  const own = input.rawSource === "file-tags" ? fromFileTags(raw) : (fromYoutubeMusic(raw) ?? fromSoundcloud(raw));
  if (own) return own;
  for (const request of input.requests) {
    const given = fromSpotify(request);
    if (given) return given;
  }
  for (const request of input.requests) {
    const given = fromAutoplay(request);
    if (given) return given;
  }
  return null;
}

/** 재생 항목 하나의 곡 정보 */
function judgeTrack(input: TrackInput): TrackInfo {
  const blank: TrackInfo = { target: input.key, kind: "unknown", artists: [], featured: [], title: null, album: null, releaseYear: null, genres: [], evidence: "none", evidenceSource: null, songKey: null };
  if (input.kind === "live" || input.kind === "radio") return { ...blank, kind: "broadcast" };
  const named = namedOf(input);
  if (!named) return blank;
  const { source, ...rest } = named;
  return { ...blank, ...rest, kind: "song", evidence: "confirmed", evidenceSource: source, songKey: `${named.artists.map(nameKey).join("|")}\u0000${nameKey(named.title ?? "")}` };
}

export { judgeTrack, nameKey, RULE_VERSION };
export type { TrackInfo, TrackInput, TrackKind, Evidence, EvidenceSource };
