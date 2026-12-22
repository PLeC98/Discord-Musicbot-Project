// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 판정: 재생 항목의 곡 정보(누구의 무엇으로 셀지). 재료는 재생 항목의 음원 메타데이터와 그 항목을 재생한 요청의 메타데이터뿐이고 외부 요청은 하지 않는다.
// 출처가 준 이름을 먼저 쓰고, 없으면 제목과 카드에서 추출한다. 규칙이나 목록이 바뀌면 RULE_VERSION을 올린다

import type { PlayKind, RequestMeta } from "./listening.ts";
import { NameGroups, type NameLink } from "./name-groups.ts";
import { genreGroupOf } from "./genre-groups.ts";
import type { TrackGenre } from "./lookup-data.ts";
import { ALBUM, DERIVED, nameKey, nameAndAliases, readTitle, cleanRecordingTitle, marksOf, channelArtist, channelParts, isAlias, channelForms, nameForms, variants, same, norm, trim, stripVersion, withoutEcho, withoutVideoTail, mergeTitle, keptVersionOf, keptVersionsOf, chapterSongOf, splitArtists, splitFeat, VOCAL_SYNTH, COVER_DESC, WORK_WORD, MUSIC_WORD, type TitleRead, type Marks } from "./track-title.ts";

/** 곡 정보 규칙의 버전. 올리면 저장된 곡 정보를 한가할 때 다시 판정한다 */
const RULE_VERSION = 42;

/**
 * song: 곡, cover: 커버(부른 사람의 곡), derivative: 파생(리믹스, nightcore, AI 곡, 패러디. 만든 사람의 곡),
 * broadcast: 라이브와 라디오(곡으로 집계하지 않는다), mix: 챕터마다 곡이 든 긴 영상(챕터의 곡을 집계한다), not-music: 음악이 아니거나 곡으로 집계할 수 없는 영상, unknown: 모름(모음 포함)
 */
type TrackKind = "song" | "cover" | "derivative" | "broadcast" | "mix" | "not-music" | "unknown";
/** confirmed: 근거가 있는 가수, candidate: 제목에서 추출한 것뿐, none: 추출한 것이 없다 */
type Evidence = "confirmed" | "candidate" | "none";
/** 가수를 확인한 근거 */
type EvidenceSource = "file-tags" | "youtube-music" | "soundcloud-label" | "spotify" | "autoplay" | "card" | "title-channel" | "cover-mark" | "derived-mark" | "vocal-synth" | "credits" | "label-channel" | "person-card" | "composer-card" | "channel-artist" | "original-song" | "known-song" | "known-artist" | "acoustid" | "radio-title" | "album" | "edit";

/**
 * 곡 정보 한 행. songKey: 같은 곡을 하나로 모으는 정규화 키(이름 그룹을 적용하기 전. 후보도 제목에서 추출한 이름으로 둔다), work: 작품(애니, 게임, 영화의 곡이면 그 작품. 종류는 곡이다), original: 원곡 정보(커버, 파생).
 * 확인되지 않은 행의 artists, title은 제목에서 추출한 후보다
 */
type TrackInfo = {
  target: string;
  kind: TrackKind;
  artists: string[];
  featured: string[];
  title: string | null;
  album: string | null;
  releaseYear: number | null;
  /** 장르와 그 출처(파일 태그, 외부 조회). 한 출처의 것만 둔다 */
  genres: TrackGenre[];
  evidence: Evidence;
  evidenceSource: EvidenceSource | null;
  songKey: string | null;
  work: string | null;
  original: string | null;
  /** 분리 버전 표기(Remix, Instrumental 등). 통합 버전(Live, Remaster 등)은 남기지 않는다 */
  version: string | null;
  /** 작품의 곡을 가수 없이 모으는 정규화 키(작품과 곡 제목) */
  workKey: string | null;
  /** 보컬 합성 곡으로 보이는지. 판정 틱 안에서만 쓰고 저장하지 않는다 */
  vocalSynth?: boolean;
  /** 판정이 외부 조회에 묻는 (이름, 곡 제목) 짝(제목에서 추출한 문자열). 판정 틱 안에서만 쓰고 저장하지 않는다 */
  asks?: Ask[];
  /** 이 항목이 남기는 이름 짝(같은 가수, 같은 곡의 다른 표기). 곡 정보 표가 아니라 이름 짝 표에 쓴다 */
  links: NameLink[];
};

/**
 * 봇 전체의 정보. groups: 이름 그룹, knownSong: 정규화 키별로 자기 근거로 확인된 곡들의 길이(ms, 모르면 null), knownArtist: 자기 근거로 확인된 가수의 대표 키인지,
 * recorded: 저장된 외부 조회로 본, name의 앞부분인 가수가 녹음한 title의 앞부분(아니면 false, 모르면 undefined). how가 itunes면 iTunes 검색 결과도 보고, text면 name을 iTunes에서 그대로 검색해 가수와 곡 이름이 둘 다 name 안에 든 곡을 찾는다.
 * 이미 확인된 곡과 대조해 확인한 항목(known-song, known-artist)은 여기에 다시 넣지 않는다(판정 순서에 따라 결과가 달라지지 않게)
 */
type JudgeContext = { groups: NameGroups; knownSong(key: string): ReadonlyArray<number | null> | undefined; knownArtist(key: string): boolean; recorded?(name: string, title: string, how?: "itunes" | "text"): Recorded | false | undefined };

/** 판정이 묻는 (이름, 곡 제목) 짝. "itunes"가 붙으면 MusicBrainz에서 찾지 못해도 iTunes 검색에서 한 번 더 찾는다 */
type Ask = [name: string, title: string, how?: "itunes" | "text"];
/** 외부 조회가 본 녹음: 맞은 가수 이름과 곡 제목(둘 다 물은 문자열의 앞부분), 그 녹음의 가장 이른 발매일(YYYY-MM-DD 앞부분, 모르면 null) */
type Recorded = { artist: string; title: string; since: string | null };
const EMPTY_CONTEXT: JudgeContext = { groups: new NameGroups([]), knownSong: () => undefined, knownArtist: () => false };

/**
 * 판정의 재료. raw: 음원 메타데이터, rawSource: 그것을 받은 곳, requests: 이 항목을 재생한 요청의 메타데이터(최근 것부터),
 * lengthMs, title, uploader: 재생 항목 행의 길이, 제목, 업로더(음원 메타데이터가 없는 항목도 있다), heard: 그 항목의 소리로 찾은 녹음(AcoustID)
 */
/** segment: 곡 구간의 제목(라디오가 보낸 제목, 믹스의 챕터 제목)이다. 챕터는 raw에 그 영상의 음악 카드가 들어온다 */
type TrackInput = { key: string; kind: PlayKind; raw: Record<string, unknown> | null; rawSource: string | null; requests: RequestMeta[]; lengthMs?: number | null; title?: string | null; uploader?: string | null; edit?: TrackEdit | null; heard?: Heard | null; segment?: "radio" | "chapter" | "album" };

/** 소리로 찾은 녹음의 가수와 곡 제목. featured: 객원(녹음 조회의 이음말로 나눈 것), lengthMs: 녹음 길이(모르면 null) */
type Heard = { artists: string[]; featured?: string[]; title: string; lengthMs: number | null };

/** 사람이 고친 필드(없는 필드는 판정 결과 그대로). 판정 결과를 덮어쓴다 */
type TrackEditFields = { kind?: Exclude<TrackKind, "broadcast" | "mix">; artists?: string[]; title?: string | null; work?: string | null };
/**
 * 대상 하나에 걸린 사람의 수정. set: 고친 필드, confirm: 후보를 맞다고 확인할 때 본 가수와 곡 제목(판정 결과가 그대로일 때만 확인된 것으로 바꾼다).
 * 둘 다 있으면 고친 필드가 앞선다
 */
type TrackEdit = { set?: TrackEditFields; confirm?: { artists: string[]; title: string } };

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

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
  // 태그의 장르는 자유롭게 적은 글이라 장르 그룹 목록에 있는 것만 쓴다
  const genre = str(raw.genre);
  const genres = genre && genreGroupOf(genre) !== "other" ? [{ name: genre, count: null, source: "file-tags" as const }] : [];
  return { ...withFeatured(artist), title, album: str(raw.album), releaseYear: yearOf(raw.year), genres, source: "file-tags" };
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
  // 연주자 줄은 가수 줄의 이름을 거르는 데만 쓴다. 밴드는 멤버가 연주자로 적혀 있어 그대로 쓰면 밴드 이름이 사라진다
  // 시리즈 이름으로 함께 적힌 이름("A COLORS SERIES"의 COLORS)은 가수가 아니다
  const series = (n: string) => new RegExp(String.raw`\bA\s+${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\s+(?:SERIES|SHOW|SESSIONS?)\b`, "i").test(title);
  const listed = splitNames(artist);
  const names = listed.filter((n) => !series(n)).length ? listed.filter((n) => !series(n)) : listed;
  const played = names.filter((n) => performers.some((p) => nameKey(p) === nameKey(n)));
  return { artists: played.length ? played : names.slice(0, 1), featured: [], title, album: str(music.album), releaseYear: released ? Number(released[1]) : null, genres: [], source: "youtube-music" };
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

// 자동재생 후보. 가수 이름이 실제 가수이고, 유튜브에서 확신도 high로 찾았거나 출처가 준 음원 파일(file)을 그대로 튼 것일 때만 쓴다
function fromAutoplay(request: RequestMeta, file: boolean): Named | null {
  const a = request.autoplay;
  if (!a || a.artistIs !== "artist" || !(a.confidence === "high" || file)) return null;
  const artist = str(a.artist);
  const title = str(a.title);
  if (!artist || !title) return null;
  return { ...withFeatured(artist), title: withoutEcho(title), album: null, releaseYear: null, genres: [], source: "autoplay" };
}

// 출처가 준 이름. 그 음원이 직접 준 것(파일 태그, 자동 생성 음원, 레이블 정보)을 요청 측이 준 것보다 먼저 본다
function namedOf(input: TrackInput): Named | null {
  const raw = input.raw ?? {};
  const own = input.rawSource === "file-tags" ? fromFileTags(raw) : (fromYoutubeMusic(raw) ?? fromSoundcloud(raw));
  if (own) return own;
  for (const request of input.requests) {
    const given = fromSpotify(request);
    if (given) return given;
  }
  for (const request of input.requests) {
    const given = fromAutoplay(request, input.kind === "file");
    if (given) return given;
  }
  return null;
}

// 글자 체계(한글, 한자와 가나, 키릴 문자, 나머지는 라틴 문자). 체계가 다른 두 이름은 글자로 비교할 수 없다(로마자 표기와 원문 표기, 한국어 음역과 원문)
const scriptClass = (s: string) => (/[가-힣]/.test(s) ? "ko" : /[぀-ヿ一-鿿]/.test(s) ? "cjk" : /[Ѐ-ӿ]/.test(s) ? "cyr" : "latin");
// 두 이름 목록이 같은 사람인지 본다: 하나라도 같으면 true, 글자 체계가 모두 달라 비교할 수 없으면 null, 아니면 false
function samePerson(a: readonly string[], b: readonly string[]): boolean | null {
  if (a.some((x) => b.some((y) => same(variants(x), variants(y))))) return true;
  return a.some((x) => b.some((y) => scriptClass(x) === scriptClass(y))) ? false : null;
}
/** 두 곡 제목이 같은지 본다(버전 표기를 떼고 한쪽이 다른 쪽을 포함한다). 글자 체계가 달라 비교할 수 없으면 null */
const sameTitle = (a: string, b: string): boolean | null => (overlaps(a, b) ? true : scriptClass(a) === scriptClass(b) ? false : null);

// 자동재생 후보가 준 이름: 곡 제목, 가수(가수 자리가 실제 가수일 때), 작품(가수 자리가 작품일 때)
type Given = { title: string; names: { artists: string[]; featured: string[] } | null; work: string | null };
function autoplayNames(input: TrackInput): Given | null {
  const a = input.requests.map((r) => r.autoplay).find((x) => x && str(x.title));
  const title = str(a?.title);
  if (!a || !title) return null;
  const artist = str(a.artist);
  return { title: withoutEcho(title), names: a.artistIs === "artist" && artist ? withFeatured(artist) : null, work: a.artistIs === "work" ? (str(a.work) ?? artist) : null };
}

// 녹음이 후보의 곡 제목, 가수와 어긋나지 않는지 본다(찾은 영상이 커버일 수 있다)
const fitsGiven = (heard: Heard, given: Given | null) => !given || (sameTitle(heard.title, given.title) !== false && (!given.names || samePerson(heard.artists, given.names.artists) !== false));

// 자동재생 후보의 이름은 소리로 찾은 녹음이 어긋나지 않으면 녹음의 이름으로 쓴다(후보는 로마자 표기가 많고 녹음은 원문 표기라 같은 곡의 다른 영상과 합쳐진다)
function heardOverAutoplay(input: TrackInput, named: Named | null): Named | null {
  if (named?.source !== "autoplay") return named;
  const heard = usableRecording(input);
  return heard && fitsGiven(heard, autoplayNames(input)) ? { artists: heard.artists, featured: heard.featured ?? [], title: heard.title, album: null, releaseYear: null, genres: [], source: "acoustid" } : named;
}

// 제목이 없는 항목(다른 플랫폼에서 요청한 곡의 영상, 출처가 준 음원 파일): 소리로 찾은 녹음을 쓰고, 없거나 어긋나면 자동재생 후보의 이름을 쓴다(후보는 확인하지 않는다)
function requested(input: TrackInput, base: TrackInfo): TrackInfo {
  const given = autoplayNames(input);
  const heard = usableRecording(input);
  const work = given?.work ?? null;
  if (heard && fitsGiven(heard, given)) return confirmed(base, { kind: "song", artists: heard.artists, title: heard.title, source: "acoustid", extra: { work, featured: heard.featured ?? [] } });
  if (!given) return base;
  if (work) return candidate(base, { kind: "song", artists: [], title: given.title, extra: { work } });
  return candidate(base, { kind: "song", artists: given.names?.artists ?? [], title: given.title, extra: { featured: given.names?.featured ?? [] } });
}

// 제목과 카드에서 추출(유튜브처럼 출처가 이름을 주지 않는 항목)

/** 레이블 채널과 가수 본인이 아닌 채널. 이 채널이 올린 뮤직비디오 모양의 영상은 제목의 가수를 확인한다 */
const LABELS =
  /^(?:hybe labels|smtown|1thek.*|kq entertainment|jyp entertainment|yg entertainment|stone music entertainment|genie music|mnet k-pop|starshipttv|cube entertainment|woollim|rbw|wakeone|kakao m|ambition musik|groovl1n|ap alchemy|poclanos|more vision|sony music.*|universal music.*|warner.*|avex.*|toysfactoryjp|kadokawaanime|aniplex.*|lantis.*|toho animation|victor entertainment|king records.*|ponycanyon.*|flying dog.*|nuclear blast records|fearless records|eclipse records|frontiers music.*|fueled by ramen|spinnin' records|88rising|t-series|def jam.*|deutsche grammophon.*|warner classics)$/i;
// 레이블 채널에서 가수를 확인하는 제목 형식
const MV_SHAPE = /^\s*\[MV\]|['‘’][^'‘’]+['‘’]\s*(?:official\s*)?(?:mv|m\/v|music video)|「[^」]+」\s*(?:mv|music video|アニメmv)|\s[-–—]\s.+\((?:official\s*)?(?:music\s*)?video\)|official\s*(?:music\s*)?video|\bm\/v\b|\bmv\b/i;
// 음악과 먼 카테고리(카드도 제목 형식도 없을 때만 음악이 아니라고 본다)
const FAR_CATEGORY = /science|education|news|howto|sports|travel|autos|pets|nonprofit/i;
// 재즈, 스탠더드: 작곡가 카드가 있어도 연주한 사람의 곡이다
const JAZZ = /jazz|재즈|ジャズ|\bswing\b|bossa/i;
// 제목의 "Original Song": 제목에 가수가 없으면 업로더가 만든 곡이다
const ORIGINAL_SONG = /original\s+(?:\S+\s+){0,3}song|オリジナル曲|オリジナルソング|自作曲|作詞作曲|작사\s?작곡|오리지널\s?곡|자작곡/i;
// 사람 카드의 설명(카드 종류가 없는 음원 메타데이터용)
// 설명의 직업명은 소문자로 온다("Japanese singer"). 대소문자를 구분해 가수 이름(BAND-MAID)을 직업명으로 해석하지 않는다
const PERSON_DESC = /\b(?:singer|rapper|actress|actor|musician|songwriter|composer|producer|vocalist|band|group|politician|DJ|idol|voice actor|voice actress|youtuber|pianist|violinist|guitarist|conductor|entertainer|filmmaker|director|model|educator|artist|organist)\b|\(born\b|\(\d{4}\s*[–-]\s*\d{4}\)/;
// 리믹스한 사람: "(Klutch Dubstep Trap Remix)", "(Deficio Remix)", "(X Bootleg)", "(X Bootleg Remix)", "(Phonk Remix by X)". 장르 이름뿐이면 사람이 아니다
const REMIXER = /[(（[]\s*([^)）\]]+?)\s+(?:bootleg\s+)?(?:remix|bootleg)\b[^)）\]]*[)）\]]/i;
const REMIX_BY = /\bremix(?:ed)?\s+by\s+([^)）\]|]+)/i;
const remixerOf = (title: string) => {
  const name = (REMIX_BY.exec(title)?.[1] ?? REMIXER.exec(title)?.[1])?.trim();
  return name && !GENRE_WORDS.test(name) ? name : null;
};
const GENRE_WORDS = /^(?:(?:city\s?pop|synthwave|bossa\s?nova|disco|funk|lo-fi|\d0['’]?s|style|trap|dubstep|edm|phonk|rock|metal|orchestral|piano|extended|official|insane|club|house|techno|drill|lofi|jazz|epic|hard|bass|dance|tiktok|remix|version|ver\.?)\s*)+$/i;

type Card = { title: string | null; subtitle: string | null; secondary: string | null; kind?: string };
const cardsOf = (raw: Record<string, unknown>): Card[] => (Array.isArray(raw.cards) ? (raw.cards as Card[]).filter((c) => c && typeof c === "object") : []);
// 카드 종류: 남겨 둔 종류가 있으면 그것을 쓰고, 없으면(옛 음원 메타데이터) 설명이 사람 설명인지로 판별한다
// 옛 음원 메타데이터에서는 가수 필드가 빈 카드를 곡 카드로 치지 않는다(설명이 빈 사람 카드가 많다)
const isSongCard = (c: Card) => Boolean(c.title) && (c.kind ? c.kind === "song" : Boolean(c.subtitle) && !PERSON_DESC.test(c.subtitle ?? "") && !/^\d{4}$/.test(c.subtitle ?? ""));
const isEntityCard = (c: Card) => Boolean(c.title) && (c.kind ? c.kind === "entity" : !c.subtitle || PERSON_DESC.test(c.subtitle) || /^\d{4}$/.test(c.subtitle));
const isComposerCard = (c: Card) => isEntityCard(c) && /\bcomposer\b|작곡가|作曲家/i.test(c.subtitle ?? "");
// 사람 카드: 작품 카드(설명이 연도뿐인 게임 이름 같은 것)는 뺀다
const isPersonCard = (c: Card) => isEntityCard(c) && !/^\s*\d{4}\s*$/.test(c.subtitle ?? "");
// 편곡한 사람: "(X 편곡)", "arr. X", "arranged by X"
const ARRANGER = /[(（]\s*([^)）]+?)\s*편곡\s*[)）]|\barr(?:anged)?\.?\s+(?:by\s+)?([^)）\]|,]+)/i;
// 유튜브가 만든 가수 채널
const TOPIC = /\s-\sTopic$/;
// 영화, 애니 카테고리
const FILM = /film|animation/i;
// 두 곡 제목이 겹치는지 본다(버전 표기는 떼고)
const overlaps = (a: string | null, b: string | null) => {
  const x = norm(stripVersion(a));
  const y = norm(stripVersion(b));
  return Boolean(x && y && (x.includes(y) || y.includes(x)));
};
// 곡 카드의 곡이 영상 제목에 있나. 카드 제목 끝의 (From "작품")은 떼고, 콜론이나 대시로 나뉜 앞 세그먼트("Symphony No. 5: I. Allegro")도 본다
const cardInTitle = (card: Card, title: string) => {
  const song = stripVersion(card.title).replace(/\s*[(（]\s*from\s[^)）]*[)）]\s*$/i, "");
  const head = song.split(/\s*[:：]\s*|\s[-–—]\s/)[0] ?? "";
  // 괄호를 뗀 곡 이름("Snowman (Sing-A-Long)"의 Snowman)
  const bare = nameAndAliases(song, { scripts: false }).name;
  const whole = norm(title);
  return [song, head, bare].some((part) => norm(part).length >= 4 && whole.includes(norm(part))) || (norm(song).length >= 2 && whole.includes(norm(song)));
};

/** 곡 카드의 가수 목록. 보컬 합성 음원 이름과 빈칸 표시는 뺀다. 가수 필드가 따옴표로 시작하면 다른 표기의 곡 제목이라 가수가 아니다 */
function cardArtists(card: Card, knownForms: string[] = []): string[] {
  const sub = trim(card.subtitle);
  if (!sub || /^[“"'‘]/.test(sub)) return [];
  // 쉼표가 든 이름("Tyler, The Creator")은 통째로 사람 카드나 채널이면 나누지 않는다
  if (/,/.test(sub) && nameForms(trim(splitFeat(sub).main)).some((f) => knownForms.includes(f))) return [trim(splitFeat(sub).main)];
  // 피처링한 가수는 뗀다. 변형 키워드뿐인 이름("sped up + slowed")은 가수가 아니다
  return sub
    .split(/\s*(?:,|、|\|)\s*/)
    .map((n) => trim(splitFeat(n).main))
    .filter((n) => n && !/^[―─—\-–_.\s]+$/.test(n) && !VOCAL_SYNTH.test(n) && !/^(?:sped\s?up|speed\s?up|slowed|reverb|nightcore|daycore|lo-?fi|[+&]|and|\s)+$/i.test(n));
}

// 업로더가 권리자가 아니라고 밝힌 고지
const FAN_UPLOAD = /(?:no|not)\s+(?:copyright\s+)?infringement\s+intended|(?:don.?t|do not)\s+(?:intend\s+to\s+infringe|own\s+(?:the|this|any)\b)|all\s+(?:rights|credits)\s+(?:go|goes|belong|reserved\s+to)\s+(?:to\s+)?(?:the\s+)?(?:original|respective)|copyright\s+disclaimer|저작권은?\s*(?:원작자|원곡자)|著作権は.{0,10}(?:帰属|原作者)/i;

// 이름 하나에 둘이 이어진 것("GIMS & INDILA", "Feryquitous vs Laur"): 이어진 이름은 모르는 이름이고 나눈 이름이 모두 아는 이름(사람 카드, 카드의 가수, 채널)일 때만 나눈다.
// Simon & Garfunkel처럼 &가 든 그룹 이름은 그 이름이 카드에 있어 그대로 둔다
function splitKnown(names: string[], knownForms: string[]): string[] {
  const known = (name: string) => nameForms(name).some((f) => knownForms.includes(f));
  return names.flatMap((name) => {
    const parts = name
      .split(/\s+(?:&|＆|vs\.?|and)\s+/i)
      .map(trim)
      .filter(Boolean);
    return parts.length > 1 && !known(name) && parts.every(known) ? parts : [name];
  });
}

// 카드의 가수가 "멤버 of 그룹"이고 그 그룹이 채널과 똑같으면 그룹이다("LUNA of SKY9"). 이름 전체가 채널이면 of가 든 이름이다(Cradle Of Stars)
const groupOf = (name: string, Uforms: string[]) => {
  const group = /^.+?\s+of\s+(.+)$/i.exec(name)?.[1];
  const exact = (s: string) => nameForms(s).some((f) => Uforms.includes(f));
  return group && exact(group) && !exact(name) ? trim(group) : name;
};

/** 정규화 키: 종류(곡이 아니면 붙인다), 가수, 버전을 정리한 곡 제목. 다른 표기는 여기서 잇지 않는다 */
const songKeyOf = (kind: TrackKind, artists: string[], title: string | null) => (artists.length && title ? `${kind === "song" ? "" : `${kind}:`}${artists.map(nameKey).join("|")}\u0000${nameKey(mergeTitle(title))}` : null);

type Read = { input: TrackInput; raw: Record<string, unknown>; title: string; channel: string; head: string; credits: string[]; category: string; tags: string[]; lengthMs: number | null; chapters: number };

function readOf(input: TrackInput): Read | null {
  const raw = input.raw ?? {};
  const title = str(raw.title) ?? str(input.title);
  if (!title) return null;
  const channel = str(raw.channel) ?? str(input.uploader) ?? "";
  const credits = Array.isArray(raw.credits) ? raw.credits.filter((c): c is string => typeof c === "string") : [];
  const tags = Array.isArray(raw.tags) ? raw.tags.filter((c): c is string => typeof c === "string") : [];
  return { input, raw, title, channel, head: str(raw.descriptionHead) ?? "", credits, category: str(raw.category) ?? "", tags, lengthMs: input.lengthMs ?? null, chapters: Array.isArray(raw.chapters) ? raw.chapters.length : 0 };
}

/** 쇼츠: #shorts 표시가 있거나 1분 이하인 영상 */
const isShort = (r: Read) => (r.lengthMs !== null && r.lengthMs > 0 && r.lengthMs <= 60_000) || /#shorts?\b/i.test(`${r.title}\n${r.head}\n${r.tags.join(" ")}`);
const blankOf = (key: string): TrackInfo => ({ target: key, kind: "unknown", artists: [], featured: [], title: null, album: null, releaseYear: null, genres: [], evidence: "none", evidenceSource: null, songKey: null, work: null, original: null, version: null, workKey: null, links: [] });

/** 판정 하나: 종류, 가수, 곡 제목, 확인한 근거(없으면 확인되지 않음), 그 밖의 필드 */
type Verdict = { kind: TrackKind; artists: string[]; title: string | null; source?: EvidenceSource; extra?: Partial<TrackInfo> };

const MUSIC_KINDS = new Set<TrackKind>(["song", "cover", "derivative"]);

// 곡 이름에 남은 해시태그, @채널, " @ 장소" 꼬리를 지운다. 괄호 안의 장소("Live @ 장소")는 남긴다. 제목이 밑줄이 들어간 해시태그 하나뿐이면 밑줄을 띄어 곡 이름으로 쓴다
function withoutTags(title: string): string {
  const t = title
    .replace(/\s+@\s[^()]*$/u, "")
    .replace(/(?<=^|\s)@[\p{L}\p{N}][^\s|]*/gu, " ")
    .replace(/(?<=\s)(?:#[^\s|#]+)+/gu, " ")
    .replace(/(?<=\s)#(?=\s|$)/gu, " ")
    .replace(/^#(?=[^\s#]*_)([^\s#]+)$/u, (_, tag: string) => tag.replace(/_/g, " "))
    // 지운 자리에 겹쳐 남은 구분자("| |")와 끝에 남은 구분자, 밑줄을 정리한다
    .replace(/\|(?:\s*\|)+/g, "|")
    .replace(/\s{2,}/g, " ")
    .replace(/(?:\s*[,|_]|\s+[-–—])+\s*$/u, "");
  return trim(t) || title;
}

const untagged = <V extends Verdict>(v: V): V => (v.title && MUSIC_KINDS.has(v.kind) ? { ...v, title: withoutTags(v.title) } : v);

/** 확인된 판정 */
function confirmed(base: TrackInfo, verdict: Verdict & { source: EvidenceSource }): TrackInfo {
  const v = untagged(verdict);
  const names = [...new Set(v.artists.map(trim).filter(Boolean))];
  return { ...base, ...v.extra, kind: v.kind, artists: names, title: v.title ? trim(v.title) : null, version: keptVersionOf(v.title), evidence: "confirmed", evidenceSource: v.source, songKey: songKeyOf(v.kind, names, v.title) };
}

/** 확인되지 않은 판정. 제목에서 추출한 가수가 있으면 후보, 없으면 근거 없음 */
function candidate(base: TrackInfo, verdict: Verdict): TrackInfo {
  const v = untagged(verdict);
  const names = [...new Set(v.artists.map(trim).filter(Boolean))];
  return { ...base, ...v.extra, kind: v.kind, artists: names, title: v.title ? trim(v.title) : null, evidence: names.length ? "candidate" : "none", songKey: songKeyOf(v.kind, names, v.title) };
}

// " | "로 나뉜 곡 이름에서 곡 세그먼트를 고른다. 곡 카드 제목과 겹치는 세그먼트를, 없으면 나머지 세그먼트가 각각 이 영상에 나온 이름(가수, 원곡자, 채널, 카드의 가수, 사람 카드)이거나 #, @로 시작할 때 첫 세그먼트를 고른다.
// 근거가 없으면 그대로 둔다. 첫 세그먼트가 곡이 아닌 제목도 있다
function withSongPiece(c: Ctx, info: TrackInfo): TrackInfo {
  if (!info.title || !MUSIC_KINDS.has(info.kind)) return info;
  const parts = info.title
    .split(/\s*\|\s*/)
    .map(trim)
    .filter(Boolean);
  if (parts.length < 2) return info;
  const byCard = parts.find((p) => norm(stripVersion(p)).length >= 3 && c.songCards.some((card) => overlaps(p, card.title ?? null)));
  const names = [...info.artists, ...(info.original ? splitArtists(info.original) : []), c.U, ...c.C, ...c.persons.map((p) => trim(p.title))].filter(Boolean).flatMap((n) => nameForms(n));
  const piece = byCard ?? (parts.slice(1).every((p) => /^[#@]/.test(p) || nameForms(p).some((f) => names.includes(f))) ? parts[0] : null);
  if (!piece) return info;
  return { ...info, title: piece, version: info.evidence === "confirmed" ? keptVersionOf(piece) : info.version, songKey: songKeyOf(info.kind, info.artists, piece) };
}

// 설명란 크레딧의 가수: Artist:, Vocal:, Associated Performer: 줄, 또는 첫 줄이 "곡 / 가수"이고 그 곡이 제목의 곡과 같을 때의 가수
function creditArtist(r: Read, songTitle: string | null): string[] {
  const text = `${r.head}\n${r.credits.join("\n")}`;
  const line = (re: RegExp) => re.exec(text)?.[1]?.trim();
  const artist = line(/^[^\S\n]*(?:[★☆*\-•]\s*)?(?:artist|vocal(?:\s*&\s*chorus)?|associated performer|sung by|歌唱|ボーカル)\s*[:：]\s*(.+)$/im);
  // "Artist: Audioknap.": 문장 끝 마침표는 뗀다(R.E.M. 같은 약자는 둔다)
  if (artist) return splitArtists(artist.replace(/\s*[/／].*$/, "").replace(/(?<=\p{Ll}{2})\.$/u, ""));
  const first = r.head.split(/\r?\n/)[0] ?? "";
  const m = /^(.+?)\s+[/／]\s+(.+)$/.exec(first);
  if (m && songTitle && same(variants(m[1] as string), variants(songTitle))) return [trim(m[2])];
  return [];
}
// 설명란의 "Track: 곡", "Title: 곡" 줄. 영상 제목에 그 이름이 있을 때만 쓴다
function creditTitleOf(r: Read): string | null {
  const m = /^[^\S\n]*(?:[★☆*\-•]\s*)?(?:track|song|title)(?:\s*(?:name|title))?\s*[:：]+[-\s]*["'“‘]?(.+?)["'”’]?\.?\s*$/im.exec(`${r.head}\n${r.credits.join("\n")}`);
  const named = trim(m?.[1]);
  return norm(named).length >= 2 && norm(r.title).includes(norm(named)) ? named : null;
}
// 크레딧의 곡 이름이 파싱한 제목과 겹치지 않으면 그것이 곡이다("설명 문구 // 곡")
function creditTitleIn(r: Read, parsed: string): string {
  const named = creditTitleOf(r);
  const a = norm(named);
  const b = norm(parsed);
  return named && !a.includes(b) && !b.includes(a) ? named : parsed;
}
// 크레딧의 곡 이름이 제목에서 가수로 파싱한 쪽과 같고 반대쪽이 크레딧의 작곡가나 가수면 제목은 "곡 - 만든 사람" 순서다("ALiCE - seibin | DJMAX")
function creditFlip(t: TitleRead, r: Read): TitleRead {
  // "곡 - 작곡가 feat. 채널": feat. 뒤가 채널이고 대시 뒤쪽이 크레딧의 작곡가일 때만 뒤집는다("가수 - 곡 feat. 채널"은 피처링한 사람의 업로드다)
  if (t.title && t.artists.length === 1 && t.featured.some((f) => same(nameForms(f), channelForms(r.channel)))) {
    const makers = [...creditComposer(r), ...musicCredits(r)].flatMap((name) => nameForms(name));
    if (same(nameForms(t.title), makers)) return { ...t, artists: [t.title], artistAliases: [], title: t.artists[0] as string, titleAliases: [] };
  }
  const named = creditTitleOf(r);
  if (!named || !t.title || t.artists.length !== 1 || norm(named) !== norm(t.artists[0])) return t;
  const maker = trim(t.title.split(" | ")[0]);
  const credited = [...creditComposer(r), ...creditArtist(r, null)].flatMap((name) => nameForms(name));
  return maker && same(nameForms(maker), credited) ? { ...t, artists: [maker], artistAliases: [], title: named, titleAliases: [] } : t;
}
// 설명란의 작곡가 줄(사운드트랙, 리듬게임 곡)
function creditComposer(r: Read): string[] {
  // "Composed by X", "作曲：X", "Music, Lyrics, Video: X"(여러 역할 뒤의 콜론)
  const m = /^[^\S\n]*(?:[★☆*\-•]\s*)?(?:composed\s*(?:and\s*arranged\s*)?by\s*[:：]?|(?:作曲|작곡|composer|music)[^:：\n]{0,40}[:：])\s*(.+?)\.?$/im.exec(`${r.head}\n${r.credits.join("\n")}`);
  return m ? splitArtists((m[1] as string).replace(/\s*[/／(（].*$/, "")) : [];
}

/** 판정 한 번의 재료: 표시, 카드, 세 이름(T 제목의 가수, U 업로더, C 곡 카드의 가수) */
type Ctx = {
  r: Read;
  base: TrackInfo;
  marks: Marks;
  t: TitleRead;
  songCards: Card[];
  entities: Card[];
  persons: Card[];
  card: Card | null;
  U: string;
  Uforms: string[];
  T: string[];
  Tforms: string[];
  C: string[];
  /** 카드에 적힌 가수 이름의 괄호 속 다른 표기 */
  cardAliases: Map<string, string[]>;
  Cforms: string[];
  TisU: boolean;
  /** 제목의 가수를 채널 그룹의 멤버로 해석했다("멤버 of 그룹", 커버의 "그룹 멤버") */
  Tmember: boolean;
  songTitle: string;
  /** 곡 카드가 이 영상의 곡이 아니라 배경음악이다(음악 카테고리 밖의 영상에서 카드의 곡이 제목에 없고, 채널, 제목의 가수, Topic, 레이블 어느 쪽도 카드의 가수와 이어지지 않는다) */
  bgmCard: boolean;
  recorded: (name: string, title: string, how?: "itunes" | "text") => Recorded | false | undefined;
};

const OTHER_RECORDING = /cover|piano|guitar|violin|cello|ocarina|kalimba|lofi|karaoke|8bit|chiptune|nightcore|daycore|spedup|speedup|slowed|reverb|instrumental|remix|tribute|musicbox|orgel|fanmade|acapella|커버|피아노|기타|바이올린|노래방|반주|오르골|리믹스|배속|カバー|ピアノ|ギター|オルゴール|弾いてみた|歌ってみた|演奏|リミックス|翻唱|伴奏|钢琴/;
function otherRecordingChannel(Tforms: string[], Uforms: string[]): boolean {
  // 채널 이름 전체(띄어 쓴 부분이 가수 이름과 같아도)에서 가수 이름을 뺀 나머지를 본다
  return Uforms.some((u) => Tforms.some((t) => t.length >= 2 && u !== t && u.includes(t) && OTHER_RECORDING.test(u.replace(t, ""))));
}

const titleWithout = (title: string, name: string) => title.normalize("NFKC").replace(new RegExp(name.normalize("NFKC").replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), " ");
// 변형 키워드 자체("Nightcore - 곡")나 노래방 상호는 부른 사람 이름이 아니다
const NOT_PERFORMER = /^(?:nightcore|daycore|spedup|speedup|slowed|slowedreverb|lofi|8bit|chiptune)$|karaoke|노래방|カラオケ/;
// "가수 Music" 채널은 그 가수다. Music을 뗀 이름은 정확히 같을 때만 본다("House Music"이 Swedish House Mafia에 부분 일치하지 않게)
const musicSame = (forms: string[], Uforms: string[]) => Uforms.some((u) => u.length > 5 && u.endsWith("music") && forms.includes(u.slice(0, -5)));
const ownSame = (forms: string[], Uforms: string[]) => (same(forms, Uforms) || musicSame(forms, Uforms)) && !forms.some((f) => NOT_PERFORMER.test(f)) && !otherRecordingChannel(forms, Uforms);

// "X가 부른"이라도 커버가 아닌 것: 성우의 캐릭터송(곡 카드 가수가 "캐릭터(CV:성우)"), 곡 카드의 가수가 이 영상의 사람 카드와 같음, 곡 카드 없이 성우라고 적힌 사람 카드만 있음
function sungOwn(raw: Record<string, unknown>): boolean {
  const cards = cardsOf(raw);
  const songCards = cards.filter(isSongCard);
  const persons = cards.filter(isPersonCard);
  const cv = songCards.some((c) => /[(（]\s*CV\s*[.:：]/i.test(c.subtitle ?? ""));
  const own = songCards.some((c) => cardArtists(c).some((a) => persons.some((p) => same(nameForms(a), nameForms(trim(p.title))))));
  return cv || own || (!songCards.length && persons.some((p) => /voice actor|声優|성우/i.test(p.subtitle ?? "")));
}

// 제목, 설명란의 표시에 채널 이름과 설명란의 저작권 고지, 연주자 줄을 반영한 것
function marksFor(r: Read): Marks {
  const marks = marksOf(r.title, r.head);
  if (marks.sungBy && sungOwn(r.raw)) Object.assign(marks, { sungBy: false, coverTitle: false, cover: false });
  // 채널 이름 자체에 든 변형 키워드("Nightcore Reality", "Sped Up")는 변형 표시가 아니다
  const channelName = channelArtist(r.channel);
  if (marks.derived && channelName && !DERIVED.test(titleWithout(r.title, channelName))) marks.derived = false;
  // 저작권 고지("I don't own", "No copyright infringement intended")를 단 채널은 권리자가 아니다. 그 채널의 괄호 속 믹스, 편집 표기는 그 채널이 만든 파생이다(가사, AMV 영상은 원곡 소리라 뺀다)
  if (FAN_UPLOAD.test(r.head) && !marks.soundOnly && /[(（[【][^)）\]】]*\b(?:extended|mix|edit|rework|flip|bootleg|vip)\b[^)）\]】]*[)）\]】]/i.test(r.title)) marks.derived = true;
  // 설명란에 "Played, Arranged ... by 채널"이 있고 작곡가 줄은 다른 사람이면 채널이 연주한 영상이다
  const Uforms = channelForms(r.channel);
  const playedBy = /^\s*(?:played|performed|arranged)\b[^\n:]{0,40}?\bby\s+([^\n(（]+)/im.exec(r.head)?.[1];
  if (playedBy && same(nameForms(trim(playedBy)), Uforms) && creditComposer(r).some((name) => !same(nameForms(name), Uforms))) marks.played = true;
  return marks;
}

function contextOf(r: Read, base: TrackInfo, ctx: JudgeContext): Ctx {
  const marks = marksFor(r);
  const cards = cardsOf(r.raw);
  const songCards = cards.filter(isSongCard);
  const entities = cards.filter(isEntityCard);
  const card = songCards[0] ?? null;
  // 카드의 가수 이름 "로제 (ROSÉ)"는 이름과 별칭으로 나눈다
  const Uforms = channelForms(r.channel);
  const personNames = entities.filter(isPersonCard).map((e) => trim(e.title));
  const personForms = [...personNames.flatMap((n) => nameForms(n)), ...Uforms];
  const cardNames = splitKnown(
    (card ? cardArtists(card, personForms) : []).map((n) => groupOf(n, Uforms)),
    personForms,
  ).map((n) => nameAndAliases(n));
  const C = cardNames.map((n) => n.name).filter(Boolean);
  const known = [...C, ...personNames];
  const read = creditFlip(reorient(seriesSlash(readTitle(r.title, r.channel, { cover: marks.cover || marks.played, tags: r.tags }), r.channel, C), known, card), r);
  const knownForms = [...personForms, ...C.flatMap((n) => nameForms(n))];
  // 제목에서 쉼표로 나뉜 이름도 이어 붙여 사람 카드, 채널, 곡 카드의 이름과 같으면 하나로 본다
  const joined = read.artists.join(", ");
  if (read.artists.length > 1 && nameForms(joined).some((f) => knownForms.includes(f))) read.artists = [joined];
  const titleNames = splitKnown(read.artists, knownForms);
  // 채널 그룹의 멤버 표기("멤버 of 그룹")는 멤버 이름으로 바꾼다
  const members = titleNames.map((n) => memberOf(n, channelArtist(r.channel), Uforms, marks.cover || marks.played));
  const t = { ...read, artists: members };
  // 나눈 이름("GIMS & INDILA")은 나누기 전 이름과 나눈 이름을 모두 비교에 쓴다
  const split = t.artists.length !== read.artists.length;
  const Tforms = read.artists.length ? [...nameForms(read.artists[0] as string, read.artistAliases), ...(split ? t.artists.flatMap((n) => nameForms(n)) : [])] : [];
  const Cforms = cardNames.flatMap((n) => nameForms(n.name, n.aliases));
  return {
    r,
    base,
    marks,
    t,
    songCards,
    entities,
    persons: entities.filter(isPersonCard),
    card,
    U: channelArtist(r.channel),
    Uforms,
    T: t.artists,
    Tforms,
    C,
    cardAliases: new Map(cardNames.map((n) => [n.name, n.aliases])),
    Cforms,
    TisU: t.artists.length > 0 && ownSame(Tforms, Uforms),
    Tmember: members.some((n, i) => n !== titleNames[i]),
    songTitle: creditTitleIn(r, t.title ?? r.title),
    bgmCard: card !== null && C.length > 0 && !cardTied({ r, t, card, C, Cforms, Uforms, Tforms }) && mayBeBgm(r, marks),
    recorded: (name, title, how) => ctx.recorded?.(name, title, how),
  };
}

// 곡 카드가 이 영상과 이어지나: 카드의 곡이나 가수 이름이 영상 제목에 있다, 카드의 가수가 채널이나 제목의 가수와 같다, Topic이나 레이블, 자동 생성 음원이다
function cardTied({ r, t, card, C, Cforms, Uforms, Tforms }: { r: Read; t: TitleRead; card: Card; C: string[]; Cforms: string[]; Uforms: string[]; Tforms: string[] }): boolean {
  if (cardInTitle(card, r.title) || overlaps(card.title, t.title)) return true;
  if (C.some((name) => norm(name).length >= 3 && norm(r.title).includes(norm(name)))) return true;
  if (ownSame(Cforms, Uforms) || (Tforms.length > 0 && same(Tforms, Cforms))) return true;
  return TOPIC.test(r.channel) || LABELS.test(channelArtist(r.channel)) || r.credits.some((line) => /provided to youtube/i.test(line));
}

// 배경음악일 수 있는 영상. 음악 카테고리, 가사와 번역 영상, 곡을 내세우는 제목(feat., 보컬 합성, Song, OST)은 카드가 다른 언어 표기일 때가 많아(바이브와 VIBE, Yakusoku와 約束) 배경음악으로 보지 않는다
// 쇼츠는 음악 분류여도 배경음악을 깐 잡담이 많다
const mayBeBgm = (r: Read, marks: Marks) => (!/music/i.test(r.category) || isShort(r)) && !marks.soundOnly && !marks.vocalSynth && !MUSIC_WORD.test(r.title) && !/\b(?:ft|feat)\b/i.test(r.title);

// "가수 - 곡 / 채널 이름"(채널의 시리즈 이름): 슬래시 뒤가 채널이어도 곡 카드의 가수가 채널과 다르면 앞쪽을 다시 나눈다.
// 곡 카드가 없거나 카드의 가수가 채널과 같으면 본인 채널의 "곡 - 부제 / 가수"일 수 있어 그대로 둔다
function seriesSlash(t: TitleRead, channel: string, C: string[]): TitleRead {
  if (t.shape !== "slash" || !t.title || !/\s[-–—]\s/.test(t.title) || !C.length) return t;
  const ch = channelForms(channel);
  const isChannel = (name: string) => variants(name).some((v) => ch.includes(v));
  if (!t.artists.some(isChannel) || C.some(isChannel)) return t;
  const inner = readTitle(t.title, channel);
  return inner.artists.length ? inner : t;
}

// "곡 - 가수" 순서의 제목: 곡 자리의 이름이 카드의 가수나 사람 카드이고 가수 자리는 아니면(또는 가수 자리가 카드의 곡 제목이면) 뒤집는다
function reorient(t: TitleRead, known: string[], card: Card | null): TitleRead {
  if (!t.artists.length || !t.title) return t;
  // 포함이 아니라 같을 때만 본다(세그먼트 안에 이름이 들어 있기만 한 제목이 많다)
  const equal = (a: string[], b: string[]) => a.some((x) => b.includes(x));
  const names = known.flatMap((n) => nameForms(n));
  const artistForms = nameForms(t.artists.join(", "), t.artistAliases);
  // 곡 자리의 이름도 두 표기를 이어 쓴 것("NCT DREAM 엔시티 드림")은 나눠 본다. 카드의 곡 제목 "Easy On Me (Adele)"는 괄호를 뗀다
  // 나눈 뒤쪽 표기는 보지 않는다("さよーならまたいつか！ Kenshi Yonezu"는 곡 제목 뒤에 가수를 붙인 것이다)
  const titleForms = nameForms(t.title, [...t.titleAliases, nameAndAliases(t.title).name]);
  const titleIsName = equal(titleForms, names) && !equal(artistForms, names);
  const cardForms = card ? nameForms(trim(card.title), [nameAndAliases(trim(card.title), { scripts: false }).name]) : [];
  const artistIsSong = equal(artistForms, cardForms) && !equal(titleForms, cardForms);
  if (!titleIsName && !artistIsSong) return t;
  return { ...t, artists: [t.title], artistAliases: t.titleAliases, title: t.artists.join(", "), titleAliases: t.artistAliases };
}

/** 믹스로 보는 챕터 수의 하한. 챕터 제목의 과반이 가수와 곡으로 나뉘어야 한다 */
const MIX_CHAPTERS = 5;
/** 앨범 통째 영상으로 볼 때 전체 챕터 중 가수 없는 곡 이름이어야 하는 최소 비율(나머지는 "곡 - 피처링" 같은 꼴) */
const ALBUM_SONG_ONLY = 0.8;
// 여러 가수의 곡을 모은 영상(OST, 사운드트랙, V.A.). 영상의 가수가 챕터 곡의 가수가 아니다
const VARIOUS = /\bo\.?s\.?t\b|soundtrack|사운드\s?트랙|サウンドトラック|various\s+artists|\bv\.\s?a\.|컴필레이션/i;

/** 음원 메타데이터의 챕터 제목(빈 제목은 뺀다) */
const chapterTitles = (raw: Record<string, unknown>): string[] =>
  Array.isArray(raw.chapters)
    ? raw.chapters.flatMap((c: unknown) => {
        const title = (c as { title?: unknown } | null)?.title;
        return typeof title === "string" && title.trim() ? [title.trim()] : [];
      })
    : [];

// 곡 번호로 보는 챕터 비율: 이 비율 이상이 1(또는 0)부터 하나씩 늘어나는 번호로 시작할 때만 번호다("7 Rings"는 곡 이름이다)
const NUMBERED_SHARE = 0.8;
const leadNumber = (title: string) => {
  const n = /^\s*(\d{1,3})(?:\s*[.)\]:-]|\s+\S)/.exec(title)?.[1];
  return n === undefined ? null : Number(n);
};
const numbered = (titles: readonly string[]) => {
  const nums = titles.map(leadNumber);
  const seq = nums.filter((n, i) => n !== null && (i === 0 ? n <= 1 : nums[i - 1] !== null && n === (nums[i - 1] as number) + 1)).length;
  return seq >= titles.length * NUMBERED_SHARE;
};

/**
 * 믹스로 판정한 영상의 챕터마다 판정할 텍스트. 앨범 통째 영상(가수와 앨범 이름이 있는 믹스)은 "가수 - 곡"이고 앨범 이름의 분리 버전("Instrumental")을 곡에도 붙인다.
 * 그 밖의 믹스는 이어지는 곡 번호만 뗀다("1 - Papercut"의 1은 가수가 아니다)
 */
function chapterTexts(info: Pick<TrackInfo, "artists" | "album">, raw: Record<string, unknown>): Array<{ chapter: string; text: string; album: boolean }> {
  const titles = chapterTitles(raw);
  const artist = info.album !== null ? (info.artists[0] ?? null) : null;
  const strip = numbered(titles);
  if (artist) {
    const kept = [...new Set(keptVersionsOf(info.album))];
    return titles.map((chapter) => {
      const song = closeCut(chapterSongOf(chapter, strip));
      const add = kept.filter((v) => !song.toLowerCase().includes(v.toLowerCase()));
      return { chapter, text: `${artist} - ${song}${add.map((v) => ` (${v})`).join("")}`, album: true };
    });
  }
  return titles.map((chapter) => ({ chapter, text: closeCut(strip ? chapterSongOf(chapter, true) : chapter), album: false }));
}

// yt-dlp는 설명란의 챕터 줄에서 시각 바로 앞의 문장 부호를 모두 떼어 낸다("편지 (밤의 테마", "\"여는 노래").
// 짝이 맞지 않는 여는 괄호만 닫고, 끝의 ?와 !는 원래 있었는지 알 수 없어 되살리지 않는다
const CLOSER: Record<string, string> = { "(": ")", "[": "]", "（": "）", "「": "」", "『": "』", "【": "】" };
function closeCut(text: string): string {
  const s = text.replace(/^(["“])([^"”]*)["”]?/, "$2");
  const open: string[] = [];
  for (const ch of s) {
    if (CLOSER[ch]) open.push(CLOSER[ch]);
    else if (open.at(-1) === ch) open.pop();
  }
  return s + open.reverse().join("");
}

function isMix(r: Read): boolean {
  const titles = chapterTitles(r.raw);
  if (titles.length < MIX_CHAPTERS) return false;
  const songs = titles.filter((title) => {
    const t = readTitle(title, null);
    return t.artists.length > 0 && Boolean(t.title);
  }).length;
  return songs * 2 > titles.length;
}

// 20분 넘는 영상의 챕터 제목 과반이 가수와 곡이면 믹스다. 모음 표시보다 먼저 본다(챕터가 있는 모음이 곧 믹스다).
// 음악 아님 표시나 음악과 먼 카테고리의 영상(강의, 게임 플레이)은 챕터 제목이 가수와 곡 형식이어도 믹스로 보지 않는다
function mix(c: Ctx): TrackInfo | null {
  if (c.marks.notASong || FAR_CATEGORY.test(c.r.category)) return null;
  return c.r.lengthMs !== null && c.r.lengthMs >= 20 * 60_000 && isMix(c.r) ? { ...c.base, kind: "mix" } : null;
}

// 앨범 통째 영상: 20분 이상, 업로더가 설명란에 적은 챕터(음원 메타데이터 v3부터) 다섯 이상이 거의 다 가수 없는 곡 이름이고, 제목에 앨범 표시가 있고,
// 가수 본인의 채널이 올렸다. 챕터마다 그 가수의 곡으로 센다(usecases/track-info의 putChapters가 챕터를 구간으로 쓴다). 영상은 믹스처럼 방송 목록에 둔다.
// 레이블, Topic 채널과 여러 가수 모음(OST, V.A.)은 올린 곳이 가수가 아니므로 빼고, 조건을 못 넘으면 notASong이 영상 하나로 둔다
function albumNameOf(title: string): string {
  let s = title
    // 앨범 표시가 든 괄호는 통째로 뗀다("(Full Album Stream)", "[Full Album 2026]"). 괄호 안의 분리 버전("(Full Album Instrumental)")은 챕터마다 곡 이름에 붙으므로 남긴다
    .replace(/[(（[【][^)）\]】]*[)）\]】]/g, (group) => (ALBUM.test(group) ? keptVersionsOf(group).reduce((kept, v) => `${kept} (${v})`, " ") : group))
    .replace(ALBUM, " ")
    .replace(/\b(?:HQ|HD|4K|1080p|720p|320\s?kbps|FLAC|lossless)\b/gi, " ")
    .replace(/[(（[【]\s*[)）\]】]/g, " ");
  s = (s.split(/\s[|｜]\s/)[0] ?? s).replace(/\s+official$/i, "").replace(/[\s\-–~(（[【)）\]】]+$/, "");
  const open = (s.match(/[(（[【]/g) ?? []).length;
  const close = (s.match(/[)）\]】]/g) ?? []).length;
  if (open > close) s += ")";
  return trim(s);
}

function album(c: Ctx): TrackInfo | null {
  const { r } = c;
  if (!albumMarked(c) || !songChapters(r)) return null;
  const artist = c.T.length === 1 ? c.T[0] : undefined;
  if (!artist || !c.TisU || LABELS.test(r.channel) || TOPIC.test(r.channel)) return null;
  // "가수 - Full Album"은 제목 쪽이 비므로 영상 제목 전체에서 앨범 이름을 추출한다
  const name = albumNameOf(c.t.title ?? "") || albumNameOf(r.title);
  // 앨범 이름(album 필드)이 앨범 통째 영상의 표시다. 사람의 수정은 이 필드를 바꾸지 않아 보통 믹스가 앨범으로 뒤집히지 않는다
  return { ...c.base, kind: "mix", artists: [artist], album: name || r.title };
}

// 음악 카테고리 밖에서 제목에 가수가 없고, 곡 카드 없이 음악과 무관한 사람(운동선수, 정치인 등) 카드만 붙었다. 업로더 본인의 카드가 있으면 아니다
const MUSIC_PERSON = /singer|rapper|musician|songwriter|composer|producer|vocalist|band|group|\bDJ\b|idol|pianist|violinist|guitarist|drummer|bassist|cellist|conductor|organist|music|record|duo|trio|orchestra|choir|virtual|vocaloid|utau/i;
function nonMusicPeople(c: Ctx): boolean {
  const { r, marks } = c;
  if (/music/i.test(r.category) || c.songCards.length || !c.persons.length || c.T.length || marks.cover || marks.vocalSynth || MUSIC_WORD.test(r.title)) return false;
  return c.persons.every((p) => p.subtitle && !MUSIC_PERSON.test(p.subtitle) && !same(nameForms(trim(p.title ?? "")), c.Uforms));
}

// 앨범 표시가 있는 20분 넘는 음악 영상(모음, 음악 아님, 여러 가수 표시는 뺀다)
const albumMarked = ({ r, marks }: Ctx) => marks.album && !marks.notASong && !marks.compilation && !VARIOUS.test(r.title) && !FAR_CATEGORY.test(r.category) && r.lengthMs !== null && r.lengthMs >= 20 * 60_000;

// 업로더가 적은 챕터(음원 메타데이터 v3부터)가 다섯 이상이고 거의 다 가수 없는 곡 이름이다
function songChapters(r: Read): boolean {
  if (Number(r.raw.v) < 3) return false;
  const titles = chapterTitles(r.raw);
  return titles.length >= MIX_CHAPTERS && titles.filter((t) => !readTitle(t, null).artists.length).length >= titles.length * ALBUM_SONG_ONLY;
}

// 모음(순위, 작업용, 긴 영상, 곡 카드가 여럿)과 곡이 아닌 영상(반주, 타입 비트, 강의, 게임 플레이), 음악과 먼 카테고리
function notASong(c: Ctx): TrackInfo | null {
  const { r } = c;
  // 곡 카드의 곡 제목이 영상 제목에 있으면 그 곡의 영상이다. 제목의 단어("Learn to Fly", "Best of Me", "Movie Scene") 때문에 모음이나 강의로 보지 않는다
  const cardSong = c.card !== null && cardInTitle(c.card, r.title) && !ALBUM.test(c.card.title ?? "");
  if (manySongs(c, cardSong) || longFilm(r)) return candidate(c.base, { kind: "unknown", artists: [], title: r.title });
  if (notMusic(c, cardSong)) return candidate(c.base, { kind: "not-music", artists: [], title: r.title });
  return null;
}

// 10분 넘는 영화 영상("FULL SHORT MOVIE & SONG")은 곡 하나가 아니다
const longFilm = (r: Read) => FILM_TITLE.test(r.title) && r.lengthMs !== null && r.lengthMs >= 10 * 60_000;
// 곡이 아닌 영상: 표시(반주, 강의, 패러디 모음 "Movie Parodies"), 음악과 무관한 사람 카드만 붙은 영상, 음악과 먼 카테고리
function notMusic(c: Ctx, cardSong: boolean): boolean {
  const { r, marks } = c;
  if ((marks.notASong || marks.video || /\bparodies\b/i.test(r.title)) && !cardSong) return true;
  return nonMusicPeople(c) || (FAR_CATEGORY.test(r.category) && !c.songCards.length && !c.T.length);
}

// 곡 하나가 아니라 영상 하나인 것: 모음 표시, 곡 카드 3개 이상, 20분 넘는 영상(챕터가 악장이나 파트인 한 작품은 제외한다).
// 앨범 표시가 있는데 앨범 통째 영상의 조건을 넘지 못한 것도 그렇다("(Full Album)"을 버전으로 떼면 타이틀곡과 합쳐진다)
function manySongs(c: Ctx, cardSong: boolean): boolean {
  if (((c.marks.compilation || c.marks.album) && !cardSong) || c.songCards.length >= 3) return true;
  if (c.r.lengthMs === null || c.r.lengthMs < 20 * 60_000) return false;
  return c.r.chapters < 5 || !oneWork(chapterTitles(c.r.raw));
}

const FILM_TITLE = /\b(?:short|full)\s+(?:film|movie)\b|단편\s*영화|短編映画/i;
// 악장, 파트 표시("I. Allegro", "Part 2", "Adagio")
const MOVEMENT = /^\s*(?:\d+\s*[.:)\-–]?\s*)?(?:[IVX]+\s*[.:)\-–]|(?:mvt|movement|part|act|scene)\.?\s*(?:\d|[IVX]+\b)|(?:allegr(?:o|etto)|adagi(?:o|etto)|andant(?:e|ino)|prest(?:o|issimo)|larg(?:o|hetto)|lento|moderato|scherzo|rondo|finale|minuet|menuetto|vivace|grave|maestoso|sostenuto|cantabile)\b)/i;
// 챕터 과반이 악장이나 파트 표시면 한 작품(교향곡, 모음곡)이다
const oneWork = (titles: string[]) => titles.filter((t) => MOVEMENT.test(t)).length * 2 > titles.length;

// 커버: "Cover by X"면 X, 제목에 채널과 같은 이름이 있으면 그 이름들, 아니면 채널이 부른 사람
function cover(c: Ctx): TrackInfo | null {
  if (!coverMarked(c)) return null;
  const roles = coverRoles(c);
  if (roles?.performers && roles.title && roles.original) return confirmed(c.base, { kind: "cover", artists: roles.performers, title: roles.title, source: "cover-mark", extra: { original: roles.original, asks: roles.asks } });
  const lyric = lyricTitleSinger(c);
  if (lyric?.sings) return confirmed(c.base, { kind: "cover", artists: c.T, title: c.songTitle, source: "cover-mark", extra: { original: labelOriginal(c, c.songTitle, c.T), asks: [lyric.ask] } });
  const { singers, cardSings, asOriginal } = coverSingers(c);
  const song = coverSong(c);
  const read = c.t.original ?? coverOriginal(c, cardSings, singers, song.fromTitle, asOriginal) ?? labelOriginal(c, song.title, singers);
  const { title, original, asks } = cutCoverTitle(c, song, read, [...(roles?.asks ?? []), ...(lyric ? [lyric.ask] : [])], singers);
  const extra = asks.length ? { original, asks } : { original };
  // 제목의 "X가 부른"만으로 커버로 본 경우는 부른 사람을 확인할 근거가 없다
  if (c.marks.sungBy) return candidate(c.base, { kind: "cover", artists: singers, title, extra });
  return confirmed(c.base, { kind: "cover", artists: singers, title, source: "cover-mark", extra });
}

function coverSingers(c: Ctx): { singers: string[]; cardSings: boolean; asOriginal: string[] } {
  // 세그먼트에서 추출한 이름은 채널(이어진 이름 중 하나가 채널인 것 포함)이나 설명란, 태그, 크레딧에 그 이름이 있을 때만 부른 사람이다
  const said = norm(`${c.r.head}\n${c.r.tags.join(" ")}\n${c.r.credits.join("\n")}`);
  // 가사 채널은 부른 사람이 아니니 세그먼트에서 추출한 이름을 부른 사람으로 본다
  const backed = (name: string) => !c.t.guessedPerformers.includes(name) || lyricChannel(c) || same(variants(name), c.Uforms) || performerNames(name, c.Uforms).length > 1 || said.includes(norm(name));
  const asOriginal = c.t.guessedPerformers.filter((n) => nameIsOriginal(n, c));
  const performers = c.t.performers
    .filter((name) => backed(name) && !asOriginal.includes(name))
    .flatMap((name) => performerNames(name, c.Uforms, c.U))
    .map((p) => cleanPerformer(p, c))
    .filter(Boolean)
    .map((p) => memberOf(p, c.U, c.Uforms, true))
    // 수식어를 떼다 잘린 악단 이름("Aurora String Quartet Cover"의 Aurora)은 채널 이름으로 본다
    .map((p) => (cutEnsemble(p, c.U, c.r.title) ? c.U : p));
  const cardSings = cardSingsCover(c);
  const sung = cardSings ? (ownSame(c.Cforms, c.Uforms) ? [] : [...c.C]) : performers;
  // 제목의 가수가 모두 채널과 이어지면 그 가수가 부른 사람이고, "&"로 묶여 있으면 채널과 이어지는 쪽이 있을 때만 나눈다.
  // 제목의 가수를 채널 그룹의 멤버로 해석했으면 그 멤버가 부른 사람이다
  const tTied = c.T.length > 0 && c.T.every((n) => tiedToChannel(n, c));
  const tSingers = tTied ? c.T.flatMap((n) => performerNames(n, c.Uforms, c.U)) : c.T;
  const singers = sung.length ? sung : c.TisU || tTied || c.Tmember ? tSingers : [c.U];
  return { singers, cardSings, asOriginal };
}

// 채널 이름에 가사 표시가 있으면 남의 커버를 올리는 가사 채널이다. 이름에 "AI"가 있으면 채널이 직접 음원을 만든다
const lyricChannel = (c: Ctx) => LYRIC_MARK.test(c.r.channel) && !/\bAI\b/.test(c.r.channel);

// 가사 채널의 커버에서 부른 사람 이름 없이 제목에 가수만 있으면 그 가수가 부른 사람이다("JENNIE - Snowman (COVER) | Lyrics").
// 곡 이름 쪽이 가수 쪽 곡을 녹음했으면 자리가 뒤집힌 꼴("One Way Ticket – Eruption")이라 부른 사람으로 보지 않는다.
// 가수가 그 곡을 녹음했는지는 따지지 않는다(MusicBrainz에도 커버 녹음이 많아 원곡자를 가리지 못한다)
function lyricTitleSinger(c: Ctx): { sings: boolean; ask: Ask } | null {
  if (!lyricChannel(c) || c.t.performers.length || !c.T.length || c.TisU || c.Tmember || c.t.original) return null;
  const ask: Ask = [c.songTitle, c.T.join(", ")];
  const hit = c.recorded(ask[0], ask[1]);
  return { sings: hit === false, ask };
}

// 영상 안에서 추출한 원곡자가 녹음한 곡이 곡 이름의 앞부분이면 뒤의 꼬리("| 8D Audio", "in the Live Lounge")를 뗀다.
// 앞부분이 아니면 나눈 세그먼트 중 그 곡으로 시작하는 것을 쓴다("Seether - You Know You're Right - Rock In Rio 2004").
// 원곡자도 조회에서 맞은 이름의 앞부분만 남긴다("Britney Spears on Spotify & Apple")
const SONG_PIECE = /\s+[-–—−~]\s+|\s*[|｜•┃]\s*|\s*\/\/\s*|(?<=\S)-\s+/u;
type CutCover = { title: string; original: string | null; asks: Ask[] };
function cutCoverTitle(c: Ctx, song: CoverSong, original: string | null, asked: Ask[], singers: readonly string[] = []): CutCover {
  if (song.looked) return { title: song.title, original, asks: [...asked, ...song.asks] };
  const pieces = song.title.split(SONG_PIECE).map(trim).filter(Boolean);
  // 두 쪽 조회("A - B")가 이미 물었으면 세그먼트를 다시 묻지 않는다
  if (!original) return song.asks.length ? { title: song.title, original, asks: [...asked, ...song.asks] } : pieceOriginal(c, song, pieces, asked, singers);
  const tries = [song.title, ...pieces.slice(1)];
  const hits = tries.map((piece) => c.recorded(original, piece));
  const firstOpen = hits.findIndex((hit) => hit !== false);
  const cut = firstOpen < 0 ? null : hits[firstOpen];
  // 조회 결과에 없는 원곡자여도 둘째 세그먼트가 원곡자 이름이면 첫 세그먼트가 곡이다("Pecah Seribu | Elvie Sukaesih | Official Audio")
  const named = pieces.length > 1 && nameKey(pieces[1] as string) === nameKey(original) ? (pieces[0] as string) : null;
  return { title: cut ? cut.title : (named ?? song.title), original: cut ? cut.artist : original, asks: [...asked, ...song.asks, ...tries.map((piece) => [original, piece] as [string, string])] };
}

// 원곡자를 영상 안에서 추출하지 못했으면 곡 이름의 뒤 세그먼트("Pecah Seribu | Elvie Sukaesih | Official Audio Music", "Snow Prince - SS501") 중
// 첫 세그먼트의 곡을 녹음한 가수인 세그먼트를 원곡자로 본다. 첫 세그먼트가 둘째 세그먼트의 곡을 녹음한 가수여도 원곡자로 본다.
// 부른 사람이나 채널인 세그먼트는 조회하지 않는다(커버를 음원으로 냈을 수 있다)
function pieceOriginal(c: Ctx, song: CoverSong, pieces: string[], asked: Ask[], singers: readonly string[]): CutCover {
  const first = pieces[0];
  const sung = singers.flatMap((s) => [...nameForms(s)]);
  const open = (p: string) => !same(nameForms(p), sung) && !tiedToChannel(p, c);
  const names = first ? pieces.slice(1).filter(open) : [];
  // 첫 세그먼트가 가수면("Zedd • Clarity", "Coldplay- Yellow") 둘째 세그먼트가 곡이다
  const flipped: Ask[] = first && pieces[1] && open(first) ? [[first, pieces[1]]] : [];
  const parens: Ask[] = first
    ? parenNames(c.r.title)
        .filter(open)
        .map((name) => [name, first])
    : [];
  const asks: Ask[] = [...names.map((name) => [name, first] as Ask), ...flipped, ...parens];
  const hits = asks.map(([name, title]) => c.recorded(name, title));
  const firstOpen = hits.findIndex((hit) => hit !== false);
  const hit = firstOpen < 0 ? null : hits[firstOpen];
  // 괄호 속 이름("Let Her Go (Passenger) 이름 Cover")이 따로 있으면 글 조회는 부른 사람 자신의 녹음을 찾기 쉬워 조회하지 않는다
  if (firstOpen < 0 && first && /\s/.test(first) && !parenNames(c.r.title).length) return textOriginal(c, song, first, [...asked, ...asks], open);
  return { title: hit ? hit.title : song.title, original: hit ? hit.artist : null, asks: [...asked, ...asks] };
}

// 가수와 곡을 가르는 표시 없이 이어 쓴 첫 세그먼트("Radioactive Imagine Dragons", "chandelier sia")는 그 세그먼트를 그대로 검색해 가수와 곡 이름이 둘 다 든 곡을 찾는다.
// 찾은 가수가 부른 사람이나 채널이면 원곡자로 받지 않는다
function textOriginal(c: Ctx, song: CoverSong, first: string, asked: Ask[], open: (name: string) => boolean): CutCover {
  const text: Ask = [first, first, "text"];
  const found = c.recorded(...text);
  const named = found && open(found.artist) ? found : null;
  return { title: named ? named.title : song.title, original: named ? named.artist : null, asks: [...asked, text] };
}

// 설명란의 원곡자 줄("Original Artist: 이름", "Originally performed by 이름", "Penyanyi Asli: 이름", "原唱: 이름", "원곡 : 이름"). 1은 라벨, 2는 값
const ORIGINAL_LABEL = /^[^\S\n]*[^\p{L}\p{N}\n]{0,4}[^\S\n]*(orig(?:i)?nal(?:ly)?(?:[^\S\n]*(?:artists?|singers?|performers?|vocals?|song|performance|recording|by|performed|recorded|sung|popularized))*|penyanyi[^\S\n]+asli|dipopulerkan[^\S\n]+oleh|nguyên[^\S\n]+xướng|原唱|原曲|원곡(?:[^\S\n]*가수)?|ศิลปิน|artist)(?:[^\S\n]*[:：|｜]+|(?<=\bby)[^\S\n])[^\S\n]*([^\n]+)$/gimu;
// 제목과 조회에서 원곡자를 못 찾은 커버는 설명란에서 원곡자를 추출한다. "Artist:"에 부른 사람을 적는 채널도 있어 채널, 부른 사람과 같은 이름은 받지 않는다
function descOriginal(c: Ctx, song: string, singers: readonly string[]): string | null {
  const avoid = [...c.Uforms, ...singers.flatMap((n) => nameForms(n))];
  // 설명란 앞부분은 1000자까지만 받으니 크레딧 줄을 먼저 본다. "Original Song by"에는 작곡가를 적기도 해 라벨에 song이 든 줄은 나중에 본다
  const lines = [...`${c.r.credits.join("\n")}\n${c.r.head}`.matchAll(ORIGINAL_LABEL)].sort((a, b) => Number(/song/i.test(a[1] ?? "")) - Number(/song/i.test(b[1] ?? "")));
  for (const m of lines) {
    const name = originalIn(m[2] as string, song);
    if (name && !same(nameForms(name), avoid)) return name;
  }
  return null;
}

// 제목의 원곡자 라벨("(Original song by Keshi)", "(Original by: BTS)", "| Org.Artist_Samaro Band")에서 추출하고, 없으면 설명란의 원곡자 줄에서 추출한다.
// 라벨 뒤에 by나 구분 기호가 있어야 한다("BETTER THAN THE ORIGINAL?", "Original Key"는 라벨이 아니다). 값은 설명란 원곡자 줄처럼 파싱한다
const TITLE_ORIGINAL = /(?:\borig(?:i)?nal(?:ly)?(?:\s+(?:song|artist|singer))?|\borg\.?\s*artist)(?:\s+by\b\s*[.:：_]*|\s*[.:：_]+)\s*([^()（）[\]【】|｜]+)/i;
function labelOriginal(c: Ctx, song: string, singers: readonly string[]): string | null {
  const value = TITLE_ORIGINAL.exec(c.r.title)?.[1];
  const name = value ? originalIn(value, song) : null;
  return name && !same(nameForms(name), [...c.Uforms, ...singers.flatMap((n) => nameForms(n))]) ? name : descOriginal(c, song, singers);
}

// 원곡자 줄의 값에서 이름을 꺼낸다. 값이 "곡 - 가수", "곡 / 가수", "곡 by 가수" 꼴이면 곡 이름에 든 세그먼트를 버린다. 세그먼트가 하나면 곡 이름에 들어 있어도 제목의 첫 세그먼트만 아니면
// 받는다("Pecah Seribu | Elvie Sukaesih" 제목의 "Elvie Sukaesih"). 괄호, feat 뒤, 경칭(様, 님), 앞뒤 기호를 떼고, 두 문자를 함께 적은 이름("스파이에어 SPYAIR")은 라틴 문자 쪽을 쓴다
function originalIn(value: string, song: string): string | null {
  if (/^https?:/i.test(value)) return null;
  const compact = (s: string) => norm(s).replace(/[^\p{L}\p{N}]/gu, "");
  const parts = value
    .split(/\s+[-–—]\s+|\s*[/／|｜:：]\s*|\s+by\s+/i)
    .map((p) =>
      trim(
        p
          .replace(/https?:\S+/g, "")
          .replace(/\s*[(（][^)）]*(?:[)）]|$)/g, "")
          .replace(/\s+(?:feat\.?|ft\.?)\s.*$/i, "")
          .replace(/(?:様|님)$/u, "")
          .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}.!]+$/gu, ""),
      ),
    )
    .filter((p) => compact(p).length >= 2 && !/^(?:原唱|原曲)$/.test(p));
  const outside = parts.filter((p) => !compact(song).includes(compact(p)));
  const lone = parts.length === 1 && parts[0] !== undefined && !compact(song.split(SONG_PIECE)[0] ?? song).includes(compact(parts[0])) ? parts : [];
  const first = (outside.length ? outside : lone)[0];
  if (!first) return null;
  const name = /^[^\p{Script=Latin}]+\s+(\p{Script=Latin}[\p{Script=Latin}\s.&'-]*)$/u.exec(first)?.[1] ?? first;
  return name.length > 40 || /\b(?:rights|belong|copyright|original)\b/i.test(name) ? null : name;
}

// 영상 제목의 소괄호 속 이름("Toxic (Britney Spears)", "(Måneskin) Beggin'", "'곡' (먼데이 키즈) cover"). 커버, 버전, 작품, 영상 표시와 숫자가 든 괄호는 뺀다
const PAREN_NOT_NAME = /cover|커버|カバー|翻唱|\bver\b|version|remix|lyric|가사|\bost\b|soundtrack|\bfrom\b|\bfeat|\bft\b|\bprod\b|\blive\b|official|video|audio|\bkey\b|(?:여자|남자|원)\s?키|키\s?(?:업|다운)|\d/i;
const parenNames = (title: string) =>
  [...title.matchAll(/[(（]([^()（）]{2,40})[)）]/g)]
    .map((m) => trim(m[1] as string))
    .filter((n) => !PAREN_NOT_NAME.test(n))
    .slice(0, 2);

// "(이름 cover)"의 이름이 채널과 이어지지 않으면 원곡자다. 부른 사람은 채널이나 채널과 이어진 제목의 가수다.
// 다음 꼴은 괄호의 이름이 부른 사람일 수 있어 원곡자로 보지 않는다: 제목에 채널과 이어지지 않은 가수가 따로 있음(그 가수가 원곡자일 수 있다),
// 제목에 가수가 없고 곡 카드의 가수가 그 이름(카드가 커버 녹음에 붙음. 제목의 가수가 채널이면 카드는 원곡에 붙은 것이다), 제목이나 채널의 가사 표시(가사 채널), 설명란에 있는 그 이름의 유튜브 채널 링크(이름이 다른 본인 채널, 재업로드)
const LYRIC_MARK = /lyric|가사|歌詞|letra/i;
function nameIsOriginal(n: string, c: Ctx): boolean {
  if (tiedToChannel(n, c)) return false;
  if (c.T.length > 0 && !c.T.every((t) => tiedToChannel(t, c)) && !c.Tmember) return false;
  if (!c.T.length && c.C.length > 0 && same(nameForms(n), c.Cforms)) return false;
  if (LYRIC_MARK.test(`${c.r.title} ${c.r.channel}`)) return false;
  const compact = (s: string) => norm(s).replace(/[^\p{L}\p{N}]/gu, "");
  const key = compact(n);
  // 이름이 4자보다 짧으면 아무 링크에나 우연히 들어 있을 수 있어 링크를 보지 않는다
  return key.length < 4 || ![...c.r.head.matchAll(/youtube\.com\/(?:@|c\/|user\/)?([\w.-]+)/gi)].some((m) => compact(m[1] as string).includes(key));
}

// 커버의 원곡자: 제목에서 추출한 원곡자, 카드가 이 녹음을 가리키면 세그먼트 속 이름, 원곡자로 해석한 괄호의 이름, 아니면 부른 사람도 채널도 아닌 카드의 가수
// 카드의 가수가 "곡 by 이름"의 이름이라 부른 사람으로 잡혔으면 제목 속 그 이름은 원곡자가 아니다
function coverOriginal(c: Ctx, cardSings: boolean, singers: string[], fromTitle: string | null, asOriginal: string[]): string | null {
  const singerForms = singers.flatMap((n) => nameForms(n));
  if (fromTitle && !(cardSings && same(c.Tforms, singerForms))) return fromTitle;
  if (cardSings) return c.t.guessedPerformers.join(", ");
  if (asOriginal.length) return asOriginal.join(", ");
  return c.C.length && !same(c.Cforms, singerForms) && !same(c.Cforms, c.Uforms) ? c.C.join(", ") : null;
}

// 부른 사람 후보가 세그먼트에서 추출한 이름뿐이고 곡 카드의 가수가 그 이름과 다르며 채널이나 "by 이름"의 이름과 같으면, 카드가 이 녹음을 가리키니 카드의 가수가 부른 사람이고 세그먼트 속 이름은 원곡자다
// 카드의 가수가 채널과 같으면 카드의 표기("하늘빛 Orchestra's Band")가 아니라 채널이나 제목의 표기를 쓴다
function cardSingsCover(c: Ctx): boolean {
  const guessed = c.t.guessedPerformers;
  if (!guessed.length || !c.C.length || !c.t.performers.every((n) => guessed.includes(n)) || guessed.some((n) => tiedToChannel(n, c))) return false;
  const guessedForms = guessed.flatMap((n) => nameForms(n));
  if (same(c.Cforms, guessedForms)) return false;
  return ownSame(c.Cforms, c.Uforms) || (c.t.shape === "by" && same(c.Cforms, c.Tforms) && !c.TisU);
}

// 커버의 곡 제목과 제목에서 추출한 원곡자: "A - B"는 어느 쪽이 곡인지 근거가 있을 때만 나누고, 없으면 둘을 함께 곡 제목으로 둔다.
// 영상 안에 근거가 없으면 두 쪽을 조회에 맡기고, 저장된 조회 결과가 가르면 그것을 쓴다(looked)
type CoverSong = { title: string; fromTitle: string | null; asks: Ask[]; looked?: boolean };
function coverSong(c: Ctx): CoverSong {
  const fromTitle = c.T.length && !c.TisU ? c.T.join(", ") : null;
  const credited = fromTitle ? creditedSide(c, fromTitle) : null;
  if (credited) return credited;
  const pair = coverPair(c, fromTitle);
  if (!pair) return { title: c.songTitle, fromTitle, asks: [] };
  const side = songSideOf(c, pair[0] as string, pair[1] as string, fromTitle && c.t.shape === "dash" ? [c.t.artistAliases, c.t.titleAliases] : [[], []]);
  // "X가 부른 가수 - 곡"의 가수 자리는 원곡자다
  if (side === null && c.marks.sungBy) return { title: pair[1] as string, fromTitle: pair[0] as string, asks: [] };
  if (side !== null) return { title: pair[side] as string, fromTitle: pair[1 - side] as string, asks: [] };
  return lookedSide(c, [pair[0] as string, pair[1] as string]);
}

// 어느 쪽이 곡인지 가릴 두 부분. "가수 - 곡" 꼴의 두 자리, 제목의 가수가 채널이면 곡 이름 안 "A - B"의 양쪽
function coverPair(c: Ctx, fromTitle: string | null): string[] | null {
  if (fromTitle && c.t.shape === "dash" && !c.t.sideKnown) return [fromTitle, c.songTitle];
  const halves = c.songTitle.split(/\s[-–—]\s/);
  return c.TisU && halves.length === 2 ? halves.map(trim) : null;
}

// 크레딧이 가수 자리의 글을 곡 이름으로 적었으면("곡 – 원곡자" 순서) 반대쪽은 그 곡을 녹음한 가수일 때만 원곡자다
function creditedSide(c: Ctx, fromTitle: string): CoverSong | null {
  const other = c.t.title;
  if (!other || norm(fromTitle) !== norm(c.songTitle) || norm(other) === norm(fromTitle)) return null;
  const hit = c.recorded(other, c.songTitle);
  return { title: c.songTitle, fromTitle: hit ? stripVersion(hit.artist) || hit.artist : null, asks: [[other, c.songTitle]], looked: true };
}

// 한쪽만 다른 쪽 곡을 녹음한 가수일 때 가른다. 맞은 앞부분을 쓰니 꼬리("Toxic | 8D Audio", "Keane | Lyrics")가 떨어진다
function lookedSide(c: Ctx, [a, b]: [string, string]): CoverSong {
  const asks: Ask[] = [
    [a, b],
    [b, a],
  ];
  let [aSang, bSang] = asks.map(([name, title]) => c.recorded(name, title));
  // MusicBrainz에서 두 쪽 모두 녹음을 찾지 못하면 iTunes 검색에서 한 번 더 찾는다(MusicBrainz에 없는 이름이 많다)
  if (aSang === false && bSang === false) {
    asks.push([a, b, "itunes"], [b, a, "itunes"]);
    [aSang, bSang] = [c.recorded(a, b, "itunes"), c.recorded(b, a, "itunes")];
  }
  if (aSang === undefined || bSang === undefined || Boolean(aSang) === Boolean(bSang)) return { title: `${a} - ${b}`, fromTitle: null, asks };
  const hit = (aSang || bSang) as Recorded;
  // 가수 쪽에 붙은 버전 표기("Nick Carter (Female Version)")는 원곡자가 아니다
  return { title: hit.title, fromTitle: stripVersion(hit.artist) || hit.artist, asks, looked: true };
}

// "P - S (O cover)"에서 P와 O가 모두 채널과 이어지지 않으면 괄호의 O가 부른 사람인지 원곡자인지 영상 안에서 모른다.
// 조회로 가른다: O만 S를 녹음했으면 P가 부른 사람, O만 P를 녹음했으면 P가 곡이고 S가 부른 사람이다.
// 부른 사람도 그 커버를 녹음으로 냈으면 둘 다 맞는데, 원곡이 먼저 나오니 O의 녹음이 더 일찍 나왔을 때만 O가 원곡자다.
// 곡 카드의 가수가 O면 O가 부른 사람이다. 모르면 괄호의 O를 부른 사람으로 둔다.
// 제목의 " | " 세그먼트 중 하나가 악단이나 합창단 채널 이름이면 채널이 불렀을 수 있어 가르지 않는다(방송 채널 이름이면 가른다).
// 제목에 가수 자리 없이 세그먼트가 이어진 꼴("P - S - 꼬리 (O cover)", "P | S | O Cover")은 첫 세그먼트를 P로 보고, O가 S를 녹음했을 때만 가른다.
// 곡 카드의 가수 이름이 P 안에 있으면("mgk, Travis Barker"와 "Machine Gun Kelly & Travis Barker") 카드가 커버 녹음에 붙은 것이라 부른 사람은 카드의 표기로 적는다
type CoverRoles = { performers?: string[]; title?: string; original?: string; asks: Ask[] };
function coverRoles(c: Ctx): CoverRoles | null {
  const sides = rolesUnknown(c);
  if (!sides) return null;
  const { O, P, S, pieces } = sides;
  const cardNamed = c.card !== null && !c.bgmCard && cardInTitle(c.card, c.r.title) && c.C.some((n) => nameForms(n).some((f) => f.length >= 4 && norm(P).includes(f)));
  const singersOf = (names: string[]) => (cardNamed ? c.C : names.flatMap((n) => performerNames(singerInTitle(n), c.Uforms, c.U)));
  const asks: Ask[] = [
    [O, S],
    [O, P],
    [P, S],
    [S, P],
  ];
  const [oS, oP, pS, sP] = asks.map(([name, title]) => c.recorded(name, title));
  const hit = originalHit(oS, oP, [pS, sP]);
  if (!hit || (pieces && !oS)) return { asks };
  const performers = oS ? singersOf(pieces ? [P] : c.T) : performerNames(singerInTitle(S), c.Uforms, c.U);
  if (performers.some((n) => VERSION_NAME.test(n))) return { asks };
  return { performers, title: hit.title, original: stripVersion(hit.artist) || hit.artist, asks };
}

// 조회로 가를 꼴이면 괄호 안의 이름 O와 두 부분 P, S(pieces: P가 곡 이름을 나눈 첫 세그먼트인지), 아니면 null
const ROLE_SHAPES = new Set(["dash", "quote", "many-named"]);
const PIECE_SHAPES = new Set(["many", "none"]);
type RoleSides = { O: string; P: string; S: string; pieces: boolean };
function rolesUnknown(c: Ctx): RoleSides | null {
  const [O] = c.t.guessedPerformers;
  if (!O || c.marks.sungBy || c.t.original || c.t.guessedPerformers.length !== 1 || c.t.performers.length !== 1 || c.t.performers[0] !== O) return null;
  const sides = roleSides(c, O);
  if (!sides || tiedToChannel(O, c) || c.Tmember || tiedToChannel(sides.P, c) || c.T.some((t) => tiedToChannel(t, c))) return null;
  if (c.C.length && same(c.Cforms, nameForms(O))) return null;
  if (ensembleInTitle(c)) return null;
  return { O, ...sides };
}

const ensembleInTitle = (c: Ctx) => ENSEMBLE_WORD.test(c.U) && c.r.title.split(/\s*[|｜]\s*/).some((piece) => c.Uforms.includes(norm(piece)));

// 조회로 가를 두 부분: "P - S" 꼴은 제목의 가수와 곡 이름, 세그먼트가 이어진 꼴은 곡 이름의 첫 세그먼트와 둘째 세그먼트(뒤의 꼬리는 버린다)
function roleSides(c: Ctx, O: string): Omit<RoleSides, "O"> | null {
  if (ROLE_SHAPES.has(c.t.shape)) return c.T.length ? { P: c.T.join(", "), S: beforeParen(c.songTitle, c.r.title, O), pieces: false } : null;
  const cut = PIECE_SHAPES.has(c.t.shape) && !c.T.length ? SONG_PIECE.exec(c.songTitle) : null;
  if (!cut) return null;
  const [P, S] = [trim(c.songTitle.slice(0, cut.index)), trim(beforeParen(c.songTitle.slice(cut.index + cut[0].length), c.r.title, O).split(SONG_PIECE)[0] ?? "")];
  return P && S ? { P, S, pieces: true } : null;
}

// "(O cover)" 괄호 뒤에 이어 적은 글("Radio 2 Breakfast", "Itunes Festival 2011 HD")은 곡 이름이 아니다. 곡 이름이 그 괄호 앞에서 끝나면 괄호 앞까지의 곡 이름만 쓴다
function beforeParen(song: string, title: string, O: string): string {
  const paren = [...title.matchAll(/[(（[【][^()（）[\]【】]*[)）\]】]/gu)].find((m) => norm(m[0]).includes(norm(O)));
  if (!paren) return song;
  const head = norm(title.slice(0, paren.index));
  const words = song.split(/\s+/).filter(Boolean);
  for (let k = words.length; k > 0; k--) {
    const front = words.slice(0, k).join(" ");
    if (norm(front) && head.endsWith(norm(front))) return front;
  }
  return song;
}

// O가 S와 P 중 한쪽만 녹음했으면 그 녹음. P나 S도 상대를 녹음했으면 O의 녹음이 더 일찍 나왔을 때만. 아직 받지 못한 응답이 있으면 null
function originalHit(oS: Recorded | false | undefined, oP: Recorded | false | undefined, others: Array<Recorded | false | undefined>): Recorded | null {
  if ([oS, oP, ...others].some((x) => x === undefined) || Boolean(oS) === Boolean(oP)) return null;
  const hit = (oS || oP) as Recorded;
  return others.some((other) => other && !earlier(hit.since, other.since)) ? null : hit;
}

// 발매일(YYYY, YYYY-MM, YYYY-MM-DD)은 둘 다 적힌 자릿수까지만 비교한다("2017"은 "2017-03-03"보다 이르지 않다).
// 발매일이 없는 녹음은 발매일이 있는 녹음보다 늦은 것으로 본다(MusicBrainz에서 발매일이 빠진 녹음은 대개 덜 알려진 커버다)
function earlier(a: string | null, b: string | null): boolean {
  if (!a) return false;
  if (!b) return true;
  const n = Math.min(a.length, b.length);
  return a.slice(0, n) < b.slice(0, n);
}

// 부른 사람 자리에 온 버전 표기("Lullaby Version", "Danee Remix")는 사람이 아니다
const VERSION_NAME = /\b(?:version|ver|remix|mix|edit|mashup)\b/i;

// 제목에서 추출한 부른 사람 이름의 꼬리를 뗀다: " | " 뒤의 세그먼트, ": " 뒤의 공연 이름, 앞의 날짜("231013 이름"), 뒤의 날짜와 괄호, 뒤의 "Lyrics"
function singerInTitle(name: string): string {
  const cut = (name.split(/\s*[|｜]\s*|:\s+/)[0] as string)
    .replace(/^\d{6,8}\s+/, "")
    .replace(/\s+lyrics?$/i, "")
    .replace(/\s+\d{1,2}\/\d{1,2}\/\d{2,4}\b.*$/, "")
    .replace(/(?<=\S)\s*[([{【].*$/, "");
  return trim(cut) || name;
}

// 부른 사람 이름 하나에 여럿이 이어져 있으면("하늘빛 & 별빛", "하늘 × 바다", "A x B") 그중 하나가 채널일 때만 나눈다(&는 그룹 이름일 수 있다).
// 채널 이름 그대로("Tom & Lily")면 나누지 않고, feat 뒤는 늘 따로 나눈다
function performerNames(name: string, Uforms: string[], U = ""): string[] {
  if (U && norm(name) === norm(U)) return [name];
  const feat = name
    .split(/\s+f(?:ea)?t\.?\s+/i)
    .map(trim)
    .filter(Boolean);
  if (feat.length > 1) return feat.flatMap((n) => performerNames(n, Uforms, U));
  const parts = name
    .split(/\s*(?:&|＆|\band\b|\bf(?:ea)?t\b\.?|×|,|、|\s[xX]\s)\s*/i)
    .map(trim)
    .filter(Boolean);
  return parts.length > 1 && parts.some((p) => same(nameForms(p), Uforms)) ? parts : [name];
}

// 부른 사람 이름의 군더더기를 뗀다: " - "로 나뉜 세그먼트 중 채널인 세그먼트가 있으면 그 세그먼트만 남기고(" - 4K Full" 꼬리), 앞의 "ver.", 앞뒤의 장식 낱말도 뗀다
// 장식으로 쓰는 문자(𓊆, ꒰, ꕤ)는 유니코드에서 글자로 분류돼도 이름이 아니라서 이름에 쓰는 문자로만 판단한다
const NAME_CHAR = /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}\p{Script=Thai}\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Tamil}\p{N}]/u;
function cleanPerformer(p: string, c: Ctx): string {
  const parts = p.split(/\s+[-–—]\s+/);
  const own = parts.find((x) => same(nameForms(x), c.Uforms));
  const words = (parts.length > 1 && own ? own : p).replace(/^ver(?:sion)?\.?\s+/i, "").split(/\s+/);
  while (words.length && !NAME_CHAR.test(words[0] as string)) words.shift();
  while (words.length && !NAME_CHAR.test(words.at(-1) as string)) words.pop();
  return trim(words.join(" "));
}

// 그룹이 채널이면 "멤버 of 그룹"은 멤버다. 커버에서는 "그룹 멤버"도 멤버다(멤버 자리가 수식어나 악단 낱말이 아닌 한 낱말일 때).
// 채널 이름 그대로인 이름("Cradle Of Stars")은 나누지 않는다
function memberOf(p: string, U: string, Uforms: string[], cover: boolean): string {
  if (nameForms(p).some((f) => Uforms.includes(f)) || norm(U) === norm(p)) return p;
  const of = /^(.+?)\s+of\s+(.+)$/i.exec(p);
  if (of && same(nameForms(of[2] as string), Uforms)) return trim(of[1] as string);
  const u = trim(U);
  if (cover && p.toLowerCase().startsWith(`${u.toLowerCase()} `)) {
    const rest = trim(p.slice(u.length));
    if (/^\S+$/.test(rest) && !DESC_WORD.test(rest) && !ENSEMBLE_WORD.test(rest)) return rest;
  }
  return p;
}
const DESC_WORD = new RegExp(String.raw`^(?:${COVER_DESC})$`, "i");

// 채널 이름이 추출한 이름 뒤에 커버 수식어만 붙인 것이고("Aurora"와 "Aurora String Quartet") 제목에 채널 이름이 통째로 있다
const ENSEMBLE_REST = new RegExp(String.raw`^(?:\s*${COVER_DESC})+\s*$`, "i");
function cutEnsemble(p: string, U: string, title: string): boolean {
  const u = trim(U);
  if (!u.toLowerCase().startsWith(p.toLowerCase()) || u.length === p.length) return false;
  return ENSEMBLE_REST.test(u.slice(p.length)) && title.toLowerCase().includes(u.toLowerCase());
}

// 채널과 이어진 이름: 채널과 같거나, 이어 쓴 이름 중 하나가 채널이거나, 채널 이름을 나눈 한 부분이거나, 채널 이름 안에 글자로 들어 있다
const tiedToChannel = (n: string, c: Ctx) => same(variants(n), c.Uforms) || performerNames(n, c.Uforms).length > 1 || channelParts(c.r.channel).some((part) => same(nameForms(part), nameForms(n))) || norm(c.U).includes(norm(n));

// "A - B" 중 곡인 쪽(0이나 1). 근거: 곡 카드의 곡 제목, 설명란에서 따옴표로 감싼 곡 이름, 카드와 사람 카드의 이름, 설명란의 "by 이름". 근거가 없거나 엇갈리면 null.
// aliases: 제목에서 추출한 두 쪽의 다른 표기("우디(Woody)"의 Woody)
function songSideOf(c: Ctx, a: string, b: string, aliases: [string[], string[]]): 0 | 1 | null {
  const equal = (x: string[], y: string[]) => x.some((f) => y.includes(f));
  const cardSongs = c.songCards.flatMap((card) => nameForms(nameAndAliases(trim(card.title), { scripts: false }).name));
  const names = [...c.C, ...c.persons.map((p) => trim(p.title))].flatMap((n) => nameForms(n));
  const quoted = [...c.r.head.matchAll(/["“”「『]([^"“”「」『』\n]{2,80})["“”」』]|(?<![a-z])'([^'\n]{2,80})'(?![a-z])/gi)].map((m) => norm(m[1] ?? m[2]));
  const byNames = [...c.r.head.matchAll(/\bby\s+([^\n,.()!]{2,40})/gi)].map((m) => norm(m[1]));
  const songForms = (s: string) => nameForms(stripVersion(nameAndAliases(s, { scripts: false }).name));
  const nameFormsOf = (s: string, extra: string[]) => {
    const n = nameAndAliases(s);
    return nameForms(n.name, [...n.aliases, ...extra]);
  };
  const isSong = (s: string) => equal(songForms(s), cardSongs) || quoted.includes(norm(stripVersion(s)));
  // 보컬 합성 음원 이름("하츠네 미쿠(Hatsune Miku)")도 곡이 아니라 이름이다
  const isName = (s: string, extra: string[]) => equal(nameFormsOf(s, extra), names) || byNames.includes(norm(s)) || (VOCAL_SYNTH.test(s) && norm(s.replace(VOCAL_SYNTH, "").replace(/[(（][^)）]*[)）]/g, "")).length === 0);
  const aSong = isSong(a) || isName(b, aliases[1]);
  const bSong = isSong(b) || isName(a, aliases[0]);
  return aSong === bSong ? null : aSong ? 0 : 1;
}

// 커버로 볼 표시가 있나: 커버 표시나 악기 연주 표시. 매시업, 부틀렉처럼 파생 표시가 제목에 있고 커버 표시는 설명란의 원곡 줄뿐이면 파생이고,
// 원곡자 쪽에서 낸 악기 버전(피아노 버전 등)은 원곡자의 곡이다
function coverMarked(c: Ctx): boolean {
  if (!c.marks.cover && !c.marks.played) return false;
  if (c.marks.derived && !c.marks.coverTitle) return false;
  return c.marks.cover || !(uploadedByArtist(c) || TOPIC.test(c.r.channel));
}

// 원곡 정보: 곡 카드의 가수, 없으면 업로더가 아닌 제목의 가수
const originalOf = (c: Ctx) => (c.C.length ? c.C.join(", ") : c.T.length && !c.TisU ? c.T.join(", ") : null);

// 원곡자 쪽에서 낸 리믹스: 제목의 가수와 업로더가 같다, 레이블 채널, 곡 카드의 가수와 업로더가 같다, 곡 카드 자체가 그 리믹스이고 카드의 가수가 제목의 가수와 같다
function officialRemix(c: Ctx): boolean {
  if (c.TisU || LABELS.test(c.U)) return true;
  if (!c.card || !c.C.length) return false;
  return ownSame(c.Cforms, c.Uforms) || (c.T.length > 0 && same(c.Tforms, c.Cforms) && /\bremix\b|리믹스|リミックス/i.test(c.card.title ?? ""));
}

// AI 곡: 만든 사람(업로더)의 곡. AI 표시가 설명란에만 있으면 음악 카테고리일 때만 본다("AI로 만든 영상" 소개는 곡이 아니다)
function aiSong(c: Ctx): TrackInfo | null {
  if (!c.marks.ai || !(c.marks.aiTitle || /music/i.test(c.r.category))) return null;
  return confirmed(c.base, { kind: "derivative", artists: [c.U], title: c.songTitle, source: "derived-mark", extra: { original: originalOf(c) } });
}

// 파생(nightcore, sped up, 패러디, 부틀렉, 매시업, 영상과 상관없는 카드만 있는 리믹스): 만든 사람의 곡
const FAN_DERIVED = /패러디|팬영상|팬메이드|fan[- ]?made|parody|\bbootleg\b|\bmash-?up\b|マッシュアップ|매시업|音MAD|\bytpmv\b/i;
function derivative(c: Ctx): TrackInfo | null {
  const { marks, r, card } = c;
  // 자동 생성 음원과 Topic 채널은 낸 음원이라 리믹스, sped up 표시가 있어도 그 가수의 곡이다
  if (TOPIC.test(r.channel) || r.credits.some((line) => /provided to youtube/i.test(line))) return null;
  if (hiddenDerived(c)) return derivedBy(c);
  if (!marks.derived && !(marks.remix && (!card || !overlaps(card.title, r.title)))) return null;
  // 원곡자 쪽에서 낸 리믹스는 원곡자의 곡이다(버전에 리믹스가 남아 원곡과 따로 집계한다)
  if (!marks.derived && officialRemix(c)) return null;
  if (marks.derived && !FAN_DERIVED.test(r.title) && uploadedByArtist(c)) {
    (c as { officialVariant?: string | null }).officialVariant = keptVersionOf(titleWithout(r.title, c.U));
    return null;
  }
  return derivedBy(c);
}

// 제목에 표시 없는 파생: 업로더가 가수 쪽이 아니고, 태그에 남의 패러디라고 되어 있거나 설명란 앞 다섯 줄에 곡 이름과 리믹스 표시가 함께 적혀 있다("곡 | Trap Remix")
const hiddenDerived = (c: Ctx) => !c.marks.derived && !uploadedByArtist(c) && (parodyTagged(c) || (!c.marks.remix && remixLine(c)));

// 태그의 "가수 parody"가 제목의 가수가 아닌 사람을 가리킨다(태그는 검색용으로 넓게 달아 제목의 가수 자신의 패러디 태그는 보지 않는다)
const parodyTagged = (c: Ctx) =>
  c.r.tags.some((tag) => {
    const who = /^(.+?)\s+(?:parody|패러디|パロディ)$/i.exec(trim(tag))?.[1];
    return Boolean(who) && !same(nameForms(trim(who as string)), [...c.Tforms, ...c.Uforms]);
  });

const remixLine = (c: Ctx) => {
  const song = norm(stripVersion(c.t.title ?? ""));
  return (
    song.length >= 3 &&
    c.r.head
      .split(/\r?\n/)
      .slice(0, 5)
      .some((line) => /\bremix\b|리믹스|リミックス/i.test(line) && norm(line).includes(song))
  );
};

// 가수 쪽 채널: 제목의 가수가 업로더이거나, 레이블 채널이거나, 곡 카드의 가수가 업로더다
const uploadedByArtist = (c: Ctx) => c.TisU || LABELS.test(c.U) || (c.C.length > 0 && ownSame(c.Cforms, c.Uforms));

// 파생의 가수: 리믹스한 사람, 제목에 이름이 든 채널, 그 밖에는 업로더(후보)
function derivedBy(c: Ctx): TrackInfo {
  const { r } = c;
  const original = originalOf(c);
  // 리믹스한 사람이 제목에 있으면 그 사람(본인 채널이 아니면 정식 발매인지 몰라 확인하지 않고 후보로 둔다), 채널이 제목에 있으면 채널. 아니면 후보(홍보 채널일 수 있다)
  const read = remixerOf(r.title);
  // 수식어("[8-Bit Remix]")는 리믹스한 사람이 아니다
  const remixer = read && !DESC_WORD.test(trim(read)) ? read : null;
  if (remixer) return (same(nameForms(remixer), c.Uforms) ? confirmed : candidate)(c.base, { kind: "derivative", artists: [remixer], title: c.songTitle, source: "derived-mark", extra: { original } });
  const channelInTitle = c.Uforms.some((f) => f.length >= 3 && norm(r.title).includes(f));
  if (c.TisU || channelInTitle) return confirmed(c.base, { kind: "derivative", artists: [c.U], title: c.songTitle, source: "derived-mark", extra: { original } });
  return candidate(c.base, { kind: "derivative", artists: [c.U], title: c.songTitle, extra: { original } });
}

// 1950년 전에 죽은 작곡가의 카드(클래식)
const deadComposer = (e: Card) => {
  const died = /\b\d{4}\s*[–-]\s*(\d{4})\b/.exec(e.subtitle ?? "");
  return isComposerCard(e) && died !== null && Number(died[1]) < 1950;
};

// 작곡가 카드(재즈가 아니면): 클래식은 작곡가의 곡이다. 연주자는 가수로 세지 않는다
function composerCard(c: Ctx): TrackInfo | null {
  const composer = c.entities.find(isComposerCard);
  if (!composer || JAZZ.test(`${c.r.title}\n${c.r.head.slice(0, 300)}\n${c.r.tags.join(" ")}`)) return null;
  const name = trim(composer.title);
  // 트레일러나 사운드트랙 영상의 제목에 작곡가 이름이 없으면 영화 음악 작곡가의 카드일 뿐이다. 이런 영상은 팬이 만든 편곡이 많다
  const surname = name.split(/\s+/).at(-1) ?? name;
  if (WORK_WORD.test(c.r.title) && !norm(c.r.title).includes(norm(surname))) return null;
  const performers = [...c.entities.filter((e) => e !== composer).map((e) => trim(e.title)), ...c.C];
  let title = c.card ? stripTitleNames(trim(c.card.title), [name, ...performers]) : "";
  if (!title || same(variants(title), variants(name))) title = workTitleOf(c.r.title, [name, ...performers, c.U]);
  return confirmed(c.base, { kind: "song", artists: [name], title, source: "composer-card" });
}

// 곡 카드와 세 이름 비교
function songCard(c: Ctx): TrackInfo | null {
  if (!c.card || !c.C.length || c.bgmCard) return null;
  const CisU = ownSame(c.Cforms, c.Uforms);
  const TisC = c.T.length > 0 && same(c.Tforms, c.Cforms);
  // Topic 채널은 그 음원을 낸 가수다. 카드의 가수가 다르면 원곡 정보다(커버 음원)
  if (TOPIC.test(c.r.channel) && !CisU) return confirmed(c.base, { kind: "song", artists: [c.U], title: c.songTitle, source: "channel-artist", extra: { original: c.C.join(", ") } });
  const named = unitOrBy(c, c.card, CisU);
  if (named) return named;
  const said = namesEvidence(c, CisU, TisC);
  if (said) return said;
  const title = cardSongTitle(c.card, c.t, c.r, CisU || c.TisU);
  return confirmed(c.base, { kind: "song", artists: c.C, title, source: "card" });
}

// 제목의 이름이 카드의 가수와 다른 녹음을 가리키는 경우: 유닛 이름, "카드의 가수 - 곡 by 이름"
function unitOrBy(c: Ctx, card: Card, CisU: boolean): TrackInfo | null {
  // 제목의 가수가 카드의 가수에 단어 하나를 붙인 유닛 이름("SKY9" 카드의 "SKY9 LITE")이고 설명란에 그 이름이 두 번 이상 나오면 제목의 가수다
  const unit = c.T.length === 1 && c.C.length === 1 ? unitOf(c.T[0] as string, c.C[0] as string, c.r.head) : null;
  if (unit) return confirmed(c.base, { kind: "song", artists: [unit], title: cardSongTitle(card, c.t, c.r, CisU || c.TisU), source: "card" });
  // "카드의 가수 - 곡 by 이름": by 뒤의 이름이 카드의 가수가 아니면 그 사람이 부른 것이다(표시 없는 커버). 이름이 채널이면 확인, 아니면 후보
  const by = !CisU && !c.marks.soundOnly ? byCoverOf(c) : null;
  if (!by) return null;
  const song = cardSongTitle(card, c.t, c.r, false);
  const title = same(nameForms(trim(/^(.+?)\s[-–—]\s/.exec(song)?.[1] ?? "")), c.Cforms) ? by.song : song;
  return (same(nameForms(by.name), c.Uforms) ? confirmed : candidate)(c.base, { kind: "cover", artists: [by.name], title, source: "cover-mark", extra: { original: c.C.join(", ") } });
}

// 곡 카드의 가수보다 앞서는 근거(차례대로)
function namesEvidence(c: Ctx, CisU: boolean, TisC: boolean): TrackInfo | null {
  const extra = { original: c.C.join(", ") };
  // 제목의 가수가 업로더인데 카드의 가수는 아니면: 업로더의 곡(카드는 원곡이거나 다른 표기다). 춤 영상 제목에 든 업로더 이름은 가수가 아니라 춘 사람이다
  if (c.TisU && !CisU && !TisC && !c.marks.dance) return confirmed(c.base, { kind: "song", artists: c.T, title: c.songTitle, source: "title-channel", extra });
  // 제목의 가수를 사람 카드가 확인하는데 곡 카드의 가수는 다르면: 곡 카드는 다른 녹음이다
  if (c.T.length && !TisC && personConfirms(c)) return confirmed(c.base, { kind: "song", artists: c.T, title: c.songTitle, source: "person-card" });
  // 제목에 가수가 없고 설명란의 음악 크레딧이 업로더면 업로더의 곡이다(카드가 잘못 붙은 것이다)
  if (!CisU && !c.T.length && uploaderCredited(c)) return confirmed(c.base, { kind: "song", artists: [c.U], title: c.songTitle, source: "credits", extra });
  // 설명란에 제목의 가수가 커버했다고 적혀 있으면 그 가수의 커버다
  if (c.T.length && !TisC && !CisU && coverStated(c)) return confirmed(c.base, { kind: "cover", artists: c.T, title: c.songTitle, source: "cover-mark", extra });
  return null;
}

const unitOf = (T: string, C: string, head: string): string | null => {
  const m = new RegExp(`^${C.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s+([\\p{L}\\p{N}]+)$`, "iu").exec(trim(T));
  if (!m || /^(?:and|x|feat|ft|with|official|music|tv|ch)$/i.test(m[1] as string) || OTHER_RECORDING.test(norm(m[1] as string)) || DERIVED.test(m[1] as string)) return null;
  return head.split(T).length - 1 >= 2 ? T : null;
};

// "카드의 가수 - 곡 by 이름"의 이름(카드의 가수가 아닐 때). 제목 파싱이 앞뒤를 뒤집었을 수 있어 양쪽을 본다
const byCoverOf = (c: Ctx): { name: string; song: string } | null => {
  if (c.t.shape !== "by" || !c.t.title || !c.T.length) return null;
  const sides = [c.t.title, c.T.join(", ")];
  for (const [i, side] of sides.entries()) {
    const m = /^(.+?)\s[-–—]\s(.+)$/.exec(side);
    if (!m || !same(nameForms(trim(m[1] as string)), c.Cforms)) continue;
    const name = trim(sides[1 - i]);
    return name && !same(nameForms(name), c.Cforms) ? { name, song: trim(m[2] as string) } : null;
  }
  return null;
};

const personConfirms = (c: Ctx) => c.persons.some((e) => same(nameForms(trim(e.title)), c.Tforms));

// 남이 다시 올린 영상: 제목이나 채널의 재업로드 표시, 저작권 고지
const REUPLOAD = /\bre-?upload(?:ed|s)?\b|재업로드|再アップ|転載/i;
const notOwner = (r: Read) => REUPLOAD.test(`${r.title}\n${r.channel}`) || FAN_UPLOAD.test(r.head) || CREDIT_OWNER.test(r.head);
// 오프닝, 엔딩 영상 표시
const OP_VIDEO = /\s*(?:\b(?:OP|ED)\b\s*(?:ムービー|movie|映像)?|(?:オープニング|エンディング)\s*(?:ムービー|映像)?|\b(?:opening|ending)\s+(?:movie|video)\b)\s*$/i;
// "Credits to the owner"(남의 곡을 올리며 붙이는 말)
const CREDIT_OWNER = /\bcredits?\s+(?:goes?\s+)?to\s+(?:the\s+)?(?:owner|original|creator|artist|rightful)/i;
// 설명란의 음악 크레딧 줄("音楽 이름", "作曲：이름", "Lyrics & Music: 이름")의 이름
function musicCredits(r: Read): string[] {
  const re = /^[^\S\n]*(?:[■◆●・*★☆-]\s*)?(?:音楽|曲|作曲|作詞\s*[・/&＆]?\s*作曲|music(?:\s*(?:&|and|\/)\s*(?:lyrics?|words))?|(?:lyrics?|words)\s*(?:&|and|\/)\s*music)\s*(?:[:：/／]|[ \u3000]{1,3})\s*(.+)$/gim;
  return [...r.head.matchAll(re)].map((m) => trim((m[1] as string).replace(/\s*(?:https?:\/\/|@|\(|（|【).*$/, ""))).filter(Boolean);
}
function uploaderCredited(c: Ctx): boolean {
  return musicCredits(c.r).some((name) => same(nameForms(name), c.Uforms));
}
// 설명란에 제목의 가수가 커버했다고 적혀 있다("이름がカバーした", "covered by 이름", "이름 cover")
const COVER_AFTER = /\s*(?:が|の)?\s*カバー|\s+cover\b|\s*(?:이|가)?\s*커버/;
function coverStated(c: Ctx): boolean {
  return c.T.some((n) => {
    const e = n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`${e}(?:${COVER_AFTER.source})|covered\\s+by\\s+${e}`, "i").test(c.r.head);
  });
}

// 카드가 없을 때의 확인 근거: T = U, 보컬 합성 표시, 게임 곡의 작곡가 줄, 설명란 크레딧
function ownEvidence(c: Ctx): TrackInfo | null {
  const { r } = c;
  if (c.TisU) return confirmed(c.base, { kind: "song", artists: c.T, title: c.songTitle, source: "title-channel" });
  if (c.marks.vocalSynth || c.t.vocalSynth) return vocalSynthSong(c);
  // 곡 카드가 배경음악이면 설명란의 음악 줄도 그 배경음악이다
  if (c.bgmCard) return null;
  const composers = creditComposer(r);
  if (composers.length && /gaming/i.test(r.category)) return gameSong(c, composers);
  const credited = creditArtist(r, c.t.title);
  return credited.length ? confirmed(c.base, { kind: "song", artists: credited, title: c.songTitle, source: "credits" }) : null;
}

// 보컬 합성 곡은 만든 사람(업로더)의 곡이다. 설명란에 작사, 작곡이 다른 사람으로 적혀 있으면 그 사람이 후보다
function vocalSynthSong(c: Ctx): TrackInfo {
  const { r } = c;
  const maker = creditComposer(r);
  if (maker.length && !same(nameForms(maker[0] as string), c.Uforms)) return candidate(c.base, { kind: "song", artists: maker, title: c.songTitle });
  // 남이 만든 영상(MMD, 손그림 영상)이나 남의 곡이라고 밝힌 영상은 업로더가 곡을 만든 사람이 아니다
  if (/\b(?:MMD|AMV|PMV)\b|手描き/i.test(r.title) || FAN_UPLOAD.test(r.head) || CREDIT_OWNER.test(r.head)) return candidate(c.base, { kind: "song", artists: [], title: c.songTitle });
  // 재업로드 표시(만든 사람이 다시 올리기도 한다)나 빈 설명란은 업로더를 후보로만 둔다
  return (notOwner(r) || !trim(r.head) ? candidate : confirmed)(c.base, { kind: "song", artists: [c.U], title: c.songTitle, source: "vocal-synth" });
}

// 게임 영상의 곡: 설명란의 작곡가가 가수다
function gameSong(c: Ctx, composers: string[]): TrackInfo {
  const { r } = c;
  // 게임의 오프닝 영상("작품 OPムービー")은 설명란의 "主題歌「곡」"이 곡이다
  const theme = OP_VIDEO.test(r.title) ? trim(/主題歌\s*[「『]\s*([^」』]+?)\s*[」』]/.exec(r.head)?.[1] ?? "") : "";
  if (theme) return confirmed(c.base, { kind: "song", artists: composers, title: theme, source: "credits", extra: { work: trim(r.title.replace(OP_VIDEO, " ")) } });
  // "곡 - 게임 이름": 채널 이름(게임)이 든 쪽이 작품이고 반대쪽이 곡이다
  const gameSide = c.T.length > 0 && c.Uforms.some((f) => f.length >= 4 && norm(c.songTitle).includes(f)) && !c.Uforms.some((f) => f.length >= 4 && norm(c.T.join(" ")).includes(f));
  const title = gameSide ? c.T.join(", ") : c.songTitle;
  return confirmed(c.base, { kind: "song", artists: composers, title, source: "credits", extra: { work: gameSide ? c.songTitle : c.t.work } });
}

// 카드가 없을 때의 확인 근거: 레이블 채널의 뮤직비디오, 사람 카드, Original Song 표시, 가수 채널로 보이는 이름(Topic, VEVO, Official)
function channelEvidence(c: Ctx): TrackInfo | null {
  const { r } = c;
  if (c.T.length && LABELS.test(c.U) && MV_SHAPE.test(r.title)) return confirmed(c.base, { kind: "song", artists: c.T, title: c.songTitle, source: "label-channel" });
  if (c.T.length && personConfirms(c)) return confirmed(c.base, { kind: "song", artists: c.T, title: c.songTitle, source: "person-card" });
  if (c.T.length) return null;
  if (notOwner(r)) return null;
  if (ORIGINAL_SONG.test(r.title)) return confirmed(c.base, { kind: "song", artists: [c.U], title: c.songTitle, source: "original-song" });
  if (/- Topic$|VEVO$|official/i.test(r.channel)) return confirmed(c.base, { kind: "song", artists: [c.U], title: c.songTitle, source: "channel-artist" });
  return null;
}

// 확인되지 않은 것: 편곡한 사람, 작품의 곡(작품을 뜻하는 말, 카드도 가수도 없는 영화와 애니 영상), 제목의 가수, 업로더
function unconfirmed(c: Ctx): TrackInfo {
  const { r } = c;
  const arranger = ARRANGER.exec(r.title);
  if (arranger) return candidate(c.base, { kind: "song", artists: [trim(arranger[1] ?? arranger[2])], title: c.songTitle });
  // 곡 카드가 제목과 상관없는 곡이면 그 곡을 배경음악으로 쓴 영상이다
  if (c.bgmCard) return candidate(c.base, { kind: "not-music", artists: [], title: r.title });
  // 근거 없는 쇼츠는 업로더의 곡이 아닐 때가 많다(남의 곡에 맞춘 춤, 잡담)
  if (isShort(r) && !c.T.length && !c.t.work && !WORK_WORD.test(r.title)) return candidate(c.base, { kind: "unknown", artists: [], title: r.title });
  const work = workSong(c);
  if (work) return work;
  // 제목에 가수가 없으면 업로더가 후보(원곡 소리에 영상만 붙인 것은 업로더가 가수가 아니라 후보로도 두지 않는다)
  const fallback = c.marks.soundOnly ? [] : [c.U];
  // 설명란에 제목의 가수 자리가 작품으로 적혀 있다("Anime: 작품 이름")
  if (c.T.length && workLine(c)) return candidate(c.base, { kind: "song", artists: [], title: c.songTitle, extra: { work: c.T.join(", ") } });
  return candidate(c.base, { kind: "song", artists: c.T.length ? c.T : fallback, title: c.songTitle });
}

function workLine(c: Ctx): boolean {
  for (const m of c.r.head.matchAll(/^\s*(?:anime|game|movie|film|series|drama|from|作品|アニメ|ゲーム)\s*[:：]\s*(.+?)\s*$/gim)) if (same(nameForms(trim(m[1] as string)), c.Tforms)) return true;
  return false;
}

// 설명란의 "Score by 이름"(노래 없는 영화 음악을 만든 사람)
function scoredBy(r: Read): string[] {
  const m = /^[^\S\n]*(?:[★☆*\-•]\s*)?(?:original\s+)?score[ds]?\s*by\s*[:：]?\s*(.+?)\.?$/im.exec(`${r.head}\n${r.credits.join("\n")}`);
  return m ? splitArtists((m[1] as string).replace(/\s*[/／(（].*$/, "")) : [];
}

// 작품 수록곡: 작품을 뜻하는 말이 있거나, 가수 표기가 없는 영화나 게임 영상
function workSong(c: Ctx): TrackInfo | null {
  const { r } = c;
  if (!c.t.work && !WORK_WORD.test(r.title) && !((FILM.test(r.category) || /gaming/i.test(r.category)) && !c.T.length)) return null;
  // "|" 뒤를 작품으로 해석하는 것은 작품 표시(OST, Soundtrack 등)가 있을 때만. 아니면 배우, 게임 이름, 채널 이름일 때가 많다
  const read = c.t.work ?? (WORK_WORD.test(r.title) ? r.title.split(" | ").slice(1).map(trim).find(Boolean) || null : null);
  // 작품 자리가 작품 종류뿐("Short Film")이면 작품 이름이 아니다
  const work = read && /^(?:short\s+)?(?:film|movie|game|anime|animation|drama|series)$/i.test(trim(read)) ? null : read;
  return candidate(c.base, { kind: "song", artists: scoredBy(r), title: c.songTitle, extra: { work } });
}

// 문장 제목: "이름 covers 곡 by 원곡자", "이름 covers 원곡자's 곡", "이름 cover 원곡자 '곡'", "이름 performs/sings '곡' (원곡자 Cover)". 이름이 부른 사람이다
const SENTENCE = /^\s*([^|\-–—"“‘'(（[【]{2,40}?)\s+(covers?|performs|sings)\s+(.+)$/i;
const QUOTED = /^['‘"“「『](.+?)['’"”」』]/;
function sentenceCover(c: Ctx): TrackInfo | null {
  // 1950년 전에 죽은 작곡가의 카드가 있으면 클래식 연주라 작곡가 카드 단계에 맡긴다
  if (c.entities.some(deadComposer)) return null;
  const m = SENTENCE.exec(c.r.title);
  if (!m) return null;
  const who = trim(m[1] as string);
  const verb = (m[2] as string).toLowerCase();
  const read = sentenceSong((m[3] as string).replace(/\s*\|.*$/, ""));
  // 동사 "cover"는 "Dance Cover – 곡 by 이름" 같은 수식어에도 들어가므로 "원곡자's 곡", "원곡자 '곡'" 꼴일 때만 문장으로 본다
  if (!read?.song || /\s[-–—]\s/.test(who) || (verb === "cover" && !read.named)) return null;
  const { title: song, original, asks } = read.original ? cutCoverTitle(c, { title: trim(read.song), fromTitle: null, asks: [] }, read.original, []) : { title: trim(read.song), original: null, asks: [] };
  const artists = performerNames(who, c.Uforms, c.U);
  // 이름이 채널이나 사람 카드가 아니면(방송사 채널) 후보다
  const carded = c.persons.some((p) => same(nameForms(trim(p.title ?? "")), nameForms(who)));
  if (!verb.startsWith("cover") && original === null) return (carded ? confirmed : candidate)(c.base, { kind: "song", artists, title: song, source: "person-card" });
  const extra = asks.length ? { original, asks } : { original };
  return (carded || tiedToChannel(who, c) ? confirmed : candidate)(c.base, { kind: "cover", artists, title: song, source: "cover-mark", extra });
}

// 문장 제목에서 동사 뒤: "원곡자's '곡'", "원곡자's 곡 in ...", "원곡자 '곡'", "'곡' (원곡자 Cover)", "'곡' by 원곡자", "곡 by 원곡자 in ...".
// 따옴표 없는 곡 이름의 꼬리("Riptide in the Live Lounge")는 원곡자의 녹음 조회로 뗀다
const TRAILING_BY = /\bby\s+(.+?)(?:\s+(?:in|at|for|on|live|with)\b.*)?$/i;
// 방송 시리즈 꼬리("in the Radio 1 Live Lounge", "for Like A Version")
const SERIES_TAIL = /\s+(?:in|for|at|on)\s+(?:the\s+)?(?:BBC\s+)?(?:Radio\s*\d\s+)?(?:Live\s+Lounge|Like\s+A\s+Version|Piano\s+Room)\b.*$/i;
function sentenceSong(rest: string): { song: string; original: string | null; named?: boolean } | null {
  // 소유격은 "'s"와 s, x, z로 끝나는 이름 뒤의 따옴표다("Gorillaz' 'DARE'", "Miley Cyrus' We Can't Stop")
  const owned = /^(.+?)(?:['’]s|(?<=[sxz])['’])\s+(.+)$/i.exec(rest);
  if (owned) {
    const ownedSong = /^['‘’"“「『](.+?)['’"”」』]/.exec(owned[2] as string);
    const open = trim((owned[2] as string).replace(/\s*[(（[【].*$/, "").replace(SERIES_TAIL, ""));
    const song = ownedSong ? (ownedSong[1] as string) : open;
    if (song) return { song, original: trim(owned[1] as string), named: true };
  }
  const named = /^([^'‘"“「『]+?)\s+['‘"“「『](.+?)['’"”」』]/.exec(rest);
  if (named) return { song: named[2] as string, original: trim(named[1] as string), named: true };
  const quoted = QUOTED.exec(rest);
  if (quoted) {
    const song = quoted[1] as string;
    const orig = /[(（]\s*([^()（）]+?)\s+cover\s*[)）]/i.exec(rest) ?? TRAILING_BY.exec(rest.slice(song.length + 2));
    return { song, original: orig ? trim(orig[1] as string) : null };
  }
  const by = /^(.+?)\s+by\s+(.+?)(?:\s+(?:in|at|for|on|live|with)\b.*)?$/i.exec(rest);
  if (by) return { song: by[1] as string, original: trim(by[2] as string) };
  const series = SERIES_TAIL.exec(rest);
  return series ? { song: rest.slice(0, series.index), original: null } : null;
}

// 악단 채널의 곡: "원곡자 - 곡 | 악단", "곡 - 원곡자 - 악단"의 끝 세그먼트가 채널의 악단 이름이고 제목의 가수가 채널이 아니면 채널이 연주한 것이다(커버 표시가 없어 곡, 후보)
const ENSEMBLE_WORD = /\b(?:orchestra|orchestral|quartet|quintet|trio|duo|choir|chorus|ensemble|symphony|philharmonic|strings|big\s+band)\b|오케스트라|합창단|악단|オーケストラ|合唱団|楽団/i;
function ensembleSegment(c: Ctx): TrackInfo | null {
  if (!c.T.length || c.TisU || c.T.some((n) => tiedToChannel(n, c)) || LABELS.test(c.U) || TOPIC.test(c.r.channel)) return null;
  const title = c.r.title.replace(/\s*[(（[【]\s*\d{4}\s*[)）\]】]\s*$/, "");
  const cut = /\s(?:\||[-–—])\s(?!.*\s(?:\||[-–—])\s)(.+)$/.exec(title);
  if (!cut || !channelEnsemble(trim((cut[1] as string).replace(/#\S+/g, "")), c)) return null;
  const songTitle = trim(c.songTitle.replace(/\s*(?:\||[-–—])\s*[^|\-–—]*$/, "")) || c.songTitle;
  return candidate(c.base, { kind: "song", artists: [c.U], title: songTitle });
}

// 끝 세그먼트가 채널의 악단 이름이다: 채널이거나, 첫 낱말(4자 이상)로 채널 이름이 시작하는 악단 이름("Aurora String Quartet"과 AuroraLive)
function channelEnsemble(seg: string, c: Ctx): boolean {
  if (!ENSEMBLE_WORD.test(seg) && !ENSEMBLE_WORD.test(c.U)) return false;
  const u = norm(c.U);
  const head = norm(seg.split(/\s+/)[0] ?? "");
  return same(nameForms(seg), c.Uforms) || norm(seg) === u || (head.length >= 4 && u.startsWith(head) && ENSEMBLE_WORD.test(seg));
}

const STAGES = [mix, album, notASong, sentenceCover, cover, aiSong, derivative, composerCard, ensembleSegment, songCard, ownEvidence, channelEvidence];

/** 제목과 카드로 판정한다(출처가 이름을 주지 않은 항목) */
function judgeByTitle(r: Read, base: TrackInfo, ctx: JudgeContext): TrackInfo {
  const c = contextOf(r, base, ctx);
  let info: TrackInfo | null = null;
  for (const stage of STAGES) {
    info = stage(c);
    if (info) break;
  }
  info = withSongPiece(c, withConfirm(c, splitKnownPairs(withKnown(c, withHeard(c, info ?? unconfirmed(c)), ctx), ctx)));
  // 제목에 분리 버전이 있는데 곡 이름을 정리하며 떨어졌으면 붙인다(정규화 키가 원곡과 구분되게). 채널 이름 안의 단어는 버전이 아니다
  const variant = (c as { officialVariant?: string | null }).officialVariant ?? keptVersionOf(titleWithout(c.r.title, c.U));
  if (variant && info.kind === "song" && info.title && !keptVersionOf(info.title)) {
    const title = `${info.title} (${variant})`;
    info = { ...info, title, version: variant, songKey: songKeyOf("song", info.artists, title) };
  }
  return { ...info, workKey: workKeyOf(info), links: linksOf(c, info), vocalSynth: c.marks.vocalSynth || c.t.vocalSynth };
}

const workKeyOf = (info: Pick<TrackInfo, "kind" | "work" | "title">) => (info.kind === "song" && info.work && info.title ? `${nameKey(info.work)}\u0000${nameKey(mergeTitle(info.title))}` : null);
const sameNames = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((name, i) => nameKey(name) === nameKey(b[i] as string));

/** 소리로 찾은 녹음과 길이 차가 이것을 넘으면 쓰지 않는다(ms). 인트로가 붙은 재업로드, 앞부분이 맞는 모음 영상 */
const HEARD_LENGTH_MS = 15_000;
// 이 근거로 확인된 것은 소리로 찾은 녹음보다 앞선다(카드)
const ABOVE_HEARD = new Set<EvidenceSource | null>(["card", "composer-card", "person-card"]);

// 쓸 수 있는 녹음: 길이가 맞는다(항목의 길이를 모르면 보지 않는다). 보컬 합성 음원 이름은 가수로 세지 않는다(카드와 같다). 제목의 영상 종류 표시는 뗀다
function usableRecording(input: TrackInput): Heard | null {
  const heard = input.heard;
  const length = input.lengthMs ?? null;
  if (!heard || (heard.lengthMs !== null && length !== null && Math.abs(heard.lengthMs - length) > HEARD_LENGTH_MS)) return null;
  const artists = heard.artists.filter((n) => !VOCAL_SYNTH.test(n));
  return artists.length ? { ...heard, artists, title: cleanRecordingTitle(heard.title), featured: (heard.featured ?? []).filter((n) => !VOCAL_SYNTH.test(n)) } : null;
}

// 영상에 쓸 수 있는 녹음: 모음이 아니다(모음은 앞부분이 첫 곡과 맞는다)
const usableHeard = (c: Ctx): Heard | null => (c.marks.compilation || c.songCards.length >= 3 ? null : usableRecording(c.r.input));

// 녹음이 다른 사람의 녹음이다: 곡 제목은 맞는데 가수가 제목의 가수와도 채널과도 다르고(같은 글자 체계로 비교했을 때) 영상 제목에 없다.
// AcoustID의 녹음에 다른 가수의 커버가 잘못 이어진 경우다. 곡 제목이 다르면 영상 제목을 잘못 파싱한 것일 수 있어 녹음을 쓴다
function otherSinger(c: Ctx, heard: Heard): boolean {
  const singers = c.T.filter((n) => !VOCAL_SYNTH.test(n));
  if (!singers.length || samePerson(heard.artists, singers) !== false || sameTitle(heard.title, c.songTitle) === false) return false;
  return !heard.artists.some((a) => same(variants(a), c.Uforms) || (norm(a).length >= 2 && norm(c.r.title).includes(norm(a))));
}

// 소리로 찾은 녹음: 카드보다 뒤, 제목 파싱보다 앞이다. 커버, 파생이면 원곡 필드에만 쓰고, 음악 아님은 건드리지 않는다
function withHeard(c: Ctx, info: TrackInfo): TrackInfo {
  const heard = usableHeard(c);
  if (!heard) return info;
  if (info.kind === "cover" || info.kind === "derivative") return info.original ? info : { ...info, original: heard.artists.join(", ") };
  if (info.kind === "not-music" || info.kind === "broadcast" || (info.evidence === "confirmed" && ABOVE_HEARD.has(info.evidenceSource)) || otherSinger(c, heard)) return info;
  return confirmed(c.base, { kind: "song", artists: heard.artists, title: heard.title, source: "acoustid", extra: { work: info.work, featured: heard.featured ?? [] } });
}

// 사람이 후보를 맞다고 확인했다: 그때 본 가수와 곡 제목이 지금 판정 결과와 같으면 확인된 것으로 바꾼다(달라졌으면 다시 봐야 하므로 후보로 둔다)
function withConfirm(c: Ctx, info: TrackInfo): TrackInfo {
  const seen = c.r.input.edit?.confirm;
  if (!seen || info.evidence !== "candidate" || !info.title || nameKey(info.title) !== nameKey(seen.title) || !sameNames(info.artists, seen.artists)) return info;
  return confirmed(c.base, { kind: info.kind, artists: info.artists, title: info.title, source: "edit", extra: { work: info.work, original: info.original } });
}

// 고친 필드를 판정 결과 위에 겹친 값(빈 문자열은 비우기)
const textOf = (edited: string | null | undefined, judged: string | null) => (edited === undefined ? judged : edited ? trim(edited) : null);

// 고친 뒤의 확인 여부와 근거. 가수를 고쳐야 확인된 것(근거 edit)이 되고, 음악 아님, 모름으로 고치고 가수는 그대로면 가수를 집계하지 않는다
function editedEvidence(set: TrackEditFields, kind: TrackKind, artists: readonly string[], info: TrackInfo): Pick<TrackInfo, "evidence" | "evidenceSource"> {
  if (set.artists) return artists.length ? { evidence: "confirmed", evidenceSource: "edit" } : { evidence: "none", evidenceSource: null };
  if (kind === "not-music" || kind === "unknown") return { evidence: "none", evidenceSource: null };
  return { evidence: info.evidence, evidenceSource: info.evidence === "confirmed" ? info.evidenceSource : null };
}

// 사람이 고친 필드로 판정 결과를 덮어쓴다. 고친 항목은 제목을 파싱해 만든 이름 짝을 남기지 않고(잘못 파싱했을 수 있다) 업로더 짝만 남긴다
function withEdit(input: TrackInput, info: TrackInfo): TrackInfo {
  const set = input.edit?.set;
  if (!set) return info;
  const kind = set.kind ?? info.kind;
  const artists = set.artists ? [...new Set(set.artists.map(trim).filter(Boolean))] : info.artists;
  const title = textOf(set.title, info.title);
  const work = textOf(set.work, info.work);
  const { evidence, evidenceSource } = editedEvidence(set, kind, artists, info);
  const raw = input.raw ?? {};
  const links = evidence === "confirmed" ? uploaderLinks(input.key, artists, str(raw.channel) ?? str(input.uploader), str(raw.channelId)) : [];
  const next = { ...info, kind, artists, featured: set.artists ? [] : info.featured, title, work, version: keptVersionOf(title), evidence, evidenceSource, songKey: songKeyOf(kind, artists, title) } satisfies TrackInfo;
  return { ...next, workKey: workKeyOf(next), links };
}

// 이미 확인된 곡과 대조: 후보의 가수와 곡이 별칭까지 포함해 확인된 곡과 같고 길이가 비슷하면 그 곡이다.
// 가수만 같으면 뮤직비디오 형식의 제목일 때만 가수를 확인한다
function withKnown(c: Ctx, info: TrackInfo, ctx: JudgeContext): TrackInfo {
  if (info.evidence !== "candidate" || info.kind !== "song" || !info.artists.length || !info.title) return info;
  const key = ctx.groups.songKey("song", info.artists, info.title);
  const lengths = key ? ctx.knownSong(key) : undefined;
  const length = c.r.lengthMs;
  const extra = { work: info.work, original: info.original };
  // 어느 한쪽의 길이를 모르면 비슷하다고 본다
  if (lengths?.some((l) => l === null || length === null || Math.abs(l - length) <= Math.max(15_000, l * 0.1))) return confirmed(c.base, { kind: "song", artists: info.artists, title: info.title, source: "known-song", extra });
  if (info.artists.every((a) => ctx.knownArtist(ctx.groups.artistKey(a))) && MV_SHAPE.test(c.r.title)) return confirmed(c.base, { kind: "song", artists: info.artists, title: info.title, source: "known-artist", extra });
  return info;
}

// "A & B", "A and B": 양쪽이 각각 확인된 가수면 나눈다(그룹 이름일 수 있어 평소에는 나누지 않는다)
function splitKnownPairs(info: TrackInfo, ctx: JudgeContext): TrackInfo {
  if (info.evidence !== "confirmed") return info;
  const artists = info.artists.flatMap((name) => {
    const parts = name.split(/\s+(?:&|＆|and)\s+/i).map(trim);
    return parts.length === 2 && parts.every((p) => p && ctx.knownArtist(ctx.groups.artistKey(p))) ? parts : [name];
  });
  return artists.length === info.artists.length ? info : { ...info, artists, songKey: songKeyOf(info.kind, artists, info.title) };
}

// 곡 제목에서 사람 이름과 연결 기호를 뗀다(클래식 제목의 "Debussy:", "| Paavo Järvi" 같은 것)
function stripTitleNames(title: string, names: string[]): string {
  let out = String(title).normalize("NFKC");
  for (const n of names.filter(Boolean)) {
    const last = n.split(/\s+/).at(-1) ?? n;
    for (const part of [n, last]) if (part.length >= 3) out = out.replace(new RegExp(`${part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:['’]s\\b)?`, "gi"), " ");
  }
  out = out
    .replace(/\s*[(（[【][^)）\]】]*(?:official|video|audio|live|hd|4k|piano|orchestra|version|ver\.?)[^)）\]】]*[)）\]】]/gi, " ")
    .replace(/[|│]+.*$/, " ")
    .replace(/\s*\/\/.*$/, " ")
    .replace(/^[\s:：\-–—~,/]+|[\s:：\-–—~,/]+$/g, " ");
  out = trim(out.replace(/\s*[:：]\s*/g, ": ").replace(/^\s*:\s*/, ""));
  // "'Pathetique' / 베토벤 비창": 문자 체계가 다른 쪽은 번역이다
  const sides = out.split(/\s+\/\s+/);
  if (sides.length === 2 && /\p{Script=Latin}/u.test(sides[0] as string) !== /\p{Script=Latin}/u.test(sides[1] as string)) out = sides[0] as string;
  return withoutVideoTail(out.replace(/^(["“'‘])(.+)["”'’]$/, "$2"));
}

// 클래식 영상 제목에서 작품 제목: 사람 이름을 떼고 " - " 세그먼트 중 빈 세그먼트와 덧붙인 문구("the original and best version")를 뺀다
// 점은 [\s.,!]만 받는다(ver\.?로 두면 "ver.ver.…x" 같은 세그먼트에서 나누는 방법이 겹쳐 시간이 지수로 는다)
const FILLER = /^(?:the\s+)?(?:original|best|official|full|hd|4k|live|version|and|ver|[\s.,!])+$/i;
function workTitleOf(title: string, names: string[]): string {
  // "|"로 나뉜 세그먼트 중 작곡가(names의 첫 이름) 성이 든 세그먼트. 없으면 첫 세그먼트
  const surname = norm(names[0]?.split(/\s+/).at(-1));
  const segments = String(title).split(/\s*[|│]\s*/);
  const segment = segments.find((seg) => surname && norm(seg).includes(surname)) ?? segments[0] ?? title;
  const partsOf = (seg: string) =>
    stripTitleNames(seg, names)
      .split(/\s[-–—]\s/)
      .map((p) => withoutVideoTail(trim(p.replace(/(?:^|\s)[A-Z]\.(?=\s*(?:[,:]|$))/g, " ")).replace(/[,:]+$/, "")))
      .filter((p) => p && !FILLER.test(p));
  // 작곡가가 든 세그먼트가 이름뿐이면("곡 - Video Song | 배우 | 작곡가") 첫 세그먼트가 곡이다
  const parts = partsOf(segment);
  return (parts.length ? parts : partsOf(segments[0] ?? title)).join(" - ");
}

// 제목 파싱이 가수와 곡을 나누지 못했다(파싱한 제목이 영상 제목 거의 전체다)
const readWhole = (t: TitleRead) => !t.title || t.shape === "none" || t.shape === "many";

// 곡 제목 정하기: 카드와 영상 제목을 버전 표기 떼고 비교한다
function cardSongTitle(card: Card, t: TitleRead, r: Read, own: boolean): string {
  const cardTitle = trim(card.title);
  const parsed = t.title ?? r.title;
  const a = norm(stripVersion(cardTitle));
  const b = norm(stripVersion(parsed));
  // 파싱한 제목이 영상 제목 거의 전체면 카드의 곡 제목이 그 안에 있어도 파싱한 제목을 곡 이름으로 쓰지 않는다
  if (a && b && (a === b || a.includes(b) || (b.includes(a) && !readWhole(t)))) return parsed;
  // 카드에 영상 제목에 없는 버전 표기가 있으면 카드는 다른 녹음이다
  const VER = /instrumental|off vocal|\binst\b|slowed|sped|remix|interlude|karaoke|nightcore/i;
  if (VER.test(cardTitle) && !VER.test(r.title)) return parsed;
  // 카드의 곡 제목이 영상 제목 안에 있으면 파서가 잘못 자른 것이다
  if (a.length >= 2 && norm(r.title).includes(a)) return stripVersion(cardTitle) || cardTitle;
  // 가수가 직접 올린 영상은 영상 제목, 남이 올린 영상은 카드
  return own ? parsed : stripVersion(cardTitle) || cardTitle;
}

// 이름 짝
const platformOf = (key: string) => (key.startsWith("yt:") ? "youtube" : (key.split(":")[0] ?? ""));
const equalForms = (a: string[], b: string[]) => a.some((x) => b.includes(x));

// 업로더 짝: 확인된 가수 중 채널 이름의 한 형태와 정확히 같은 이름 하나만 그 채널과 잇고, 그 채널 이름의 다른 표기와도 잇는다.
// 일부만 같은 이름("Neru & z'5"), 함께 부른 사람(ROSÉ 채널의 Bruno Mars)은 잇지 않는다
function uploaderLinks(target: string, artists: readonly string[], channel: string | null, channelId: string | null, aliasesOf: (name: string) => string[] = () => []): NameLink[] {
  if (!channel || !channelId) return [];
  const forms = channelForms(channel);
  const owner = artists.find((a) => equalForms(nameForms(a, aliasesOf(a)), forms));
  if (!owner) return [];
  const key = nameKey(owner);
  const out: NameLink[] = [{ kind: "artist", a: key, b: `up:${platformOf(target)}:${channelId}`, aName: owner, bName: null, source: "uploader", target }];
  for (const part of new Set(channelParts(channel).map(trim).filter(isAlias))) if (nameKey(part) !== key) out.push({ kind: "artist", a: key, b: nameKey(part), aName: owner, bName: part, source: "channel", target });
  return out;
}

// 곡 제목 짝의 한쪽: 함께 부른 가수 모두(키를 글자 순으로)와 곡 제목. 같은 짝은 어느 영상이 남겨도 같은 문자열이다(끊을 때 그 문자열로 찾는다)
const songNode = (artists: readonly string[], title: string) => `${[...new Set(artists.map(nameKey))].sort().join("|")}\u0000${nameKey(mergeTitle(title))}`;

// 판정 하나가 남기는 이름 짝. 자기 근거로 확인된 곡만 남긴다(커버, 파생의 원곡 정보와 이미 확인된 곡과 대조해 확인한 것은 빼고)
function linksOf(c: Ctx, info: TrackInfo): NameLink[] {
  if (info.evidence !== "confirmed" || info.evidenceSource === "known-song" || info.evidenceSource === "known-artist") return [];
  const target = c.base.target;
  const out = uploaderLinks(target, info.artists, c.r.channel, str(c.r.raw.channelId), (name) => c.cardAliases.get(name) ?? []);
  const [artist] = info.artists;
  if (!artist) return out;
  out.push(...artistAliasLinks(c, info, artist), ...songAliasLinks(c, info, artist));
  return out.filter((l) => l.a && l.b && l.a !== l.b && !l.b.endsWith("\u0000"));
}

// 가수의 다른 표기: 제목의 괄호 속 표기("ATEEZ(에이티즈)"), 카드와 제목을 로마자로 바꿨을 때 같은 것(natori와 なとり)
function artistAliasLinks(c: Ctx, info: TrackInfo, artist: string): NameLink[] {
  const target = c.base.target;
  const out: NameLink[] = [];
  if (c.T.length === 1 && info.artists.length === 1 && same(c.Tforms, nameForms(artist))) for (const alias of c.t.artistAliases.filter(isAlias)) out.push({ kind: "artist", a: nameKey(artist), b: nameKey(alias), aName: artist, bName: alias, source: "title", target });
  // 카드 가수 이름의 괄호 속 표기("로제 (ROSÉ)"): 그 가수로 확인됐을 때
  for (const name of info.artists) for (const alias of (c.cardAliases.get(name) ?? []).filter(isAlias)) out.push({ kind: "artist", a: nameKey(name), b: nameKey(alias), aName: name, bName: alias, source: "card", target });
  const [cardName] = c.C;
  const [titleName] = c.T;
  if (c.C.length === 1 && c.T.length === 1 && cardName && titleName && nameKey(cardName) !== nameKey(titleName) && equalForms(variants(cardName), variants(titleName))) out.push({ kind: "artist", a: nameKey(cardName), b: nameKey(titleName), aName: cardName, bName: titleName, source: "card", target });
  return out;
}

// 원문 표기(라틴 글자가 아닌 글자)가 있는지. 곡 제목의 짝은 한쪽만 원문 표기일 때(번역, 로마자 쌍)만 잇는다
const NON_LATIN = /[^\p{Script=Latin}\p{N}\p{P}\p{S}\s]/u;
// 카드 제목에 이것이 있으면 다른 버전이나 다른 곡이라 잇지 않는다
const OTHER_TAKE = /\b(?:remix|version|ver\.?|interlude|live|instrumental|inst|chopped|screwed|feat\.?|ft\.?|w\/|arranged|mix|edit|cover)\b/i;

// 곡 제목의 다른 표기: 제목의 괄호 속 표기, 본인이 올린 영상의 카드 제목
function songAliasLinks(c: Ctx, info: TrackInfo, artist: string): NameLink[] {
  if (!info.title) return [];
  const target = c.base.target;
  const title = info.title;
  // 가수의 이름과 같은 제목은 잘못 파싱한 것이다
  const artistForms = [...nameForms(artist), ...c.Tforms, ...c.Cforms];
  if (same(nameForms(title), artistForms)) return [];
  const pairable = (other: string) => isAlias(other) && NON_LATIN.test(other) !== NON_LATIN.test(title) && !same(nameForms(other), artistForms) && keptVersionOf(other) === keptVersionOf(title);
  const out: NameLink[] = (title === c.t.title ? c.t.titleAliases : []).filter(pairable).map((alias) => ({ kind: "song", a: songNode(info.artists, title), b: songNode(info.artists, alias), aName: title, bName: alias, source: "title", target }));
  const cardTitle = c.card ? trim(stripVersion(c.card.title) || c.card.title) : "";
  const own = c.TisU || ownSame(c.Cforms, c.Uforms);
  if (cardTitle && own && info.evidenceSource === "card" && !OTHER_TAKE.test(cardTitle) && pairable(cardTitle)) out.push({ kind: "song", a: songNode(info.artists, title), b: songNode(info.artists, cardTitle), aName: title, bName: cardTitle, source: "card", target });
  return out;
}

/**
 * 판정이 읽는 문자열 하나의 최대 길이(글자 수). 제목, 이름, 태그는 유튜브 태그 전체의 상한, 설명 앞부분과 크레딧 줄은 유튜브 설명의 상한과 같다.
 * 파일 태그, 라디오 제목처럼 길이 제한이 없는 문자열이 길면 규칙의 정규식이 봇을 오래 멈춘다
 */
const TEXT_MAX = 500;
const LONG_TEXT_MAX = 5000;
const LONG_TEXT = new Set(["descriptionHead", "credits"]);

// 입력의 문자열을 모두 최대 길이로 자른다. 메타데이터는 출처마다 구조가 달라 필드를 가리지 않고 순회한다(일반 객체와 배열만 들어간다)
function bounded<T>(value: T, max = TEXT_MAX): T {
  if (typeof value === "string") return (value.length > max ? value.slice(0, max) : value) as T;
  if (Array.isArray(value)) return value.map((v) => bounded(v, max)) as T;
  if (!value || typeof value !== "object") return value;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, bounded(v, LONG_TEXT.has(k) ? LONG_TEXT_MAX : TEXT_MAX)])) as T;
}

/** 재생 항목 하나의 곡 정보. 사람의 수정이 있으면 판정 결과를 덮어쓴다 */
function judgeTrack(input: TrackInput, ctx: JudgeContext = EMPTY_CONTEXT): TrackInfo {
  const safe = bounded(input);
  return withEdit(safe, judgeOf(safe, ctx));
}

// 라디오가 보낸 제목은 첫 " - "로 가수와 곡을 나눈다(제목 판정의 따옴표, 괄호 규칙은 영상 제목에 맞춘 것이라 쓰지 않는다).
// 방송이 준 이름이라 나뉘면 확인된 것으로 본다. 나뉘지 않으면 곡으로 집계하지 않는다. 앨범 통째 영상의 챕터도 "영상 가수 - 곡" 글로 같은 길을 탄다(근거 album)
function radioTitle(input: TrackInput, base: TrackInfo, source: "radio-title" | "album" = "radio-title"): TrackInfo {
  const text = trim(str(input.title) ?? "");
  const at = text.indexOf(" - ");
  const artists = at > 0 ? splitArtists(text.slice(0, at)) : [];
  const { main, feat } = splitFeat(at > 0 ? text.slice(at + 3) : "");
  if (!artists.length || !main) return { ...base, title: text || null };
  return confirmed(base, { kind: "song", artists, title: main, source, extra: { featured: feat } });
}

// 믹스 영상의 곡 카드 중 이 챕터의 곡 하나. 챕터에서 추출한 곡 제목과 같거나 챕터 제목에 곡 제목(두 글자 이상)이 든 것. 영상의 카드를 모두 주면 카드가 여럿인 모음으로 해석된다
function chapterCards(raw: Record<string, unknown> | null, title: string): Card[] {
  const song = norm(stripVersion(readTitle(title, null).title ?? ""));
  const card = cardsOf(raw ?? {}).find((c) => {
    const name = norm(stripVersion(c.title));
    return isSongCard(c) && name.length > 0 && (name === song || (name.length >= 2 && norm(title).includes(name)));
  });
  return card ? [card] : [];
}

function judgeOf(input: TrackInput, ctx: JudgeContext): TrackInfo {
  const base = blankOf(input.key);
  if (input.kind === "live" || input.kind === "radio") return { ...base, kind: "broadcast" };
  if (input.segment === "radio") return radioTitle(input, base);
  if (input.segment === "album") return radioTitle(input, base, "album");
  if (input.segment === "chapter") input = { ...input, raw: { cards: chapterCards(input.raw, str(input.title) ?? "") } };
  const named = heardOverAutoplay(input, namedOf(input));
  if (named) return fromNamed(input, named, base);
  const r = readOf(input);
  return r ? judgeByTitle(r, base, ctx) : requested(input, base);
}

// 출처에서 이름을 받은 항목
function fromNamed(input: TrackInput, named: Named, base: TrackInfo): TrackInfo {
  const { source, ...rest } = named;
  const raw = input.raw ?? {};
  const links = uploaderLinks(input.key, named.artists, str(raw.channel) ?? str(input.uploader), str(raw.channelId));
  // 음원 정보의 곡 제목에 커버 표시가 있으면("I Will Survive (Metal Cover)") 그 음원의 가수가 부른 커버다. 커버 표시는 제목에서 뗀다
  const kind: TrackKind = named.title !== null && marksOf(named.title, "").coverTitle ? "cover" : "song";
  const title = kind === "cover" && named.title !== null ? trim(named.title.replace(/\s*[(（[【][^)）\]】]*\bcover(?:ed)?\b[^)）\]】]*[)）\]】]|\s+[-–—]\s+[^-–—]*\bcover(?:ed)?\b[^-–—]*$/gi, "")) || named.title : named.title;
  return { ...base, ...rest, kind, title, version: keptVersionOf(named.title), evidence: "confirmed", evidenceSource: source, songKey: songKeyOf(kind, named.artists, title), links };
}

export { judgeTrack, nameKey, songNode, chapterTitles, chapterTexts, RULE_VERSION, EMPTY_CONTEXT, sameTitle };
export type { TrackInfo, TrackInput, TrackKind, Evidence, EvidenceSource, JudgeContext, TrackEdit, TrackEditFields, Heard, Recorded, Ask };
