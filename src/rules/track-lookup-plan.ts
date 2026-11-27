// 곡 정보 하나에 외부 조회 결과를 붙인다(장르, 발매 연도, 이름 짝). 순수 함수이고 저장한 조회 결과만 읽는다(묻지 않는다).
// 결과가 아직 없는 조회는 기다린다고 돌려주고(usecases/track-lookup이 묻는다), 결과가 오면 다시 불려 다음 조회로 넘어간다.
// 가수, 곡 제목, 종류, 확인 여부는 바꾸지 않는다(조회의 키가 그 값에서 나오므로 바꾸면 순환한다).
// 순서: 녹음 정하기(ISRC, AcoustID를 쓸 때는 AcoustID, 없으면 가수를 찾고 그 가수의 곡을 찾는다) → 녹음과 가수 조회(장르, 별칭, 첫 발매일) → 보컬 합성 곡은 VocaDB →
// 장르가 하나도 없으면 iTunes. 이름은 가수와 곡 제목이 모두 맞아야 쓴다(ISRC와 AcoustID는 이미 곡을 정했으므로 가수만 맞으면 된다)

import type { NameLink } from "./name-groups.ts";
import type { TrackInfo, TrackInput } from "./track-info.ts";
import { songNode } from "./track-info.ts";
import { mergeTitle, nameKey, stripVersion, variants } from "./track-title.ts";
import type { AcoustidResult, ItunesSong, MbArtist, MbRecording, TrackGenre, VocaSong } from "./lookup-data.ts";
import { ACOUSTID_KINDS, keyOf, queryText } from "./track-lookup.ts";

/** 저장한 조회 결과(판정이 읽는 것만) */
type StoredLookup = { status: "found" | "none"; value: unknown; retryAt: number | null };
type LookupGet = (key: string) => StoredLookup | null;

/** keys: 이 곡 정보가 읽은 조회 모두(결과가 없는 것 포함), wants: 결과가 없거나 다시 물을 때가 된 것, recordingId, itunesTrackId: 같은 곡으로 고른 MusicBrainz 녹음과 iTunes 곡 */
type LookupPlan = { keys: string[]; wants: string[]; genres: TrackGenre[]; releaseYear: number | null; links: NameLink[]; recordingId: string | null; itunesTrackId: number | null };

/** 가수 검색 결과 중 곡을 찾아보는 가수 수. 이름이 맞는 가수만, 점수 순으로(같은 이름의 다른 가수가 점수가 더 높은 일이 흔해 점수로 거르지 않는다) */
const ARTIST_CANDIDATES = 3;
/** 녹음, iTunes 곡의 길이가 재생 항목의 길이와 이만큼 안에 있어야 같은 곡으로 본다(모음 영상에 붙은 첫 곡을 거른다) */
const LENGTH_TOLERANCE_MS = 15_000;
/** 그 가수의 녹음 중 곡 제목이 맞는데 길이가 15초 안인 것이 없을 때 넓혀 보는 범위(같은 곡의 다른 연주는 길이가 크게 다르다) */
const LOOSE_LENGTH_MS = 60_000;
/** 별칭 중 이름 짝으로 쓰는 것: 가수 이름 종류이고 이 언어의 것 */
const ALIAS_LOCALES = new Set(["ja", "ko", "en"]);
/** 남기는 장르 수(투표 수 순) */
const MAX_GENRES = 5;
const JAPANESE = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;
const ISRC = /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/;

const stripParens = (s: string) => s.replace(/\s*[(（[【][^)）\]】]*[)）\]】]/g, "").trim();
const asked = (s: string) => queryText(stripParens(s) || s);
/** 비교에 쓰는 표기들(괄호를 뗀 것과 그대로, 가나는 로마자도). 두 글자 미만은 맞음으로 치지 않는다 */
const formsOf = (names: readonly (string | null | undefined)[]) => new Set(names.flatMap((n) => (n ? [...variants(stripParens(n)), ...variants(n)] : [])));
const meets = (a: Set<string>, b: Set<string>) => [...a].some((x) => b.has(x));
/** 곡 제목의 비교 표기: 합치는 버전 표기(Live, Radio Edit 등)는 떼고 따로 세는 버전(Instrumental, Remix 등)은 남긴 것과, 거기서 괄호 속 다른 표기를 뗀 것 */
const titleForms = (title: string) => {
  const merged = mergeTitle(title);
  return new Set([...variants(merged), ...variants(stripParens(merged))]);
};

class Reading {
  readonly keys = new Set<string>();
  readonly wants = new Set<string>();
  readonly get: LookupGet;
  readonly now: number;
  constructor(get: LookupGet, now: number) {
    this.get = get;
    this.now = now;
  }
  /** 이미 저장된 결과만 읽는다(묻지도, 기다리는 조회로 남기지도 않는다) */
  quiet = false;
  /** 저장한 결과: 아직 없으면 undefined, 없다는 답이면 null */
  found<T>(key: string): T | null | undefined {
    const row = this.get(key);
    if (this.quiet && !row) return undefined;
    this.keys.add(key);
    if (!this.quiet && (!row || (row.retryAt !== null && row.retryAt <= this.now))) this.wants.add(key);
    if (!row) return undefined;
    return row.status === "found" ? (row.value as T) : null;
  }
  /** read 안에서는 저장된 결과만 읽는다 */
  stored<R>(read: () => R): R {
    this.quiet = true;
    try {
      return read();
    } finally {
      this.quiet = false;
    }
  }
}

/**
 * 녹음 하나와 그 녹음의 가수(장르를 읽는 가수), 같은 곡으로 본 녹음들의 가장 이른 발매일. linked: 그 가수가 이 곡의 첫 가수와 맞는지(맞으면 이름 짝을 남긴다).
 * waiting: AcoustID 답을 기다리는 동안 저장된 이름 찾기 결과로 정했다(답이 오면 바뀔 수 있다)
 */
type Resolved = { rec: MbRecording; artistId: string; linked: boolean; earliest: string | null; waiting?: boolean };

const creditForms = (r: MbRecording) => formsOf(r.credits.flatMap((c) => [c.name, c.artistName]));
const artistForms = (a: MbArtist) => formsOf([a.name, a.sortName, ...a.aliases.flatMap((x) => [x.name, x.sortName])]);
const lengthOk = (theirs: number | null, ours: number | null, within = LENGTH_TOLERANCE_MS) => theirs === null || ours === null || Math.abs(theirs - ours) <= within;

/** 같은 곡의 녹음 중 대표: 따로 적은 설명(라이브, 버전)과 제목의 버전 표기가 없는 것, 일찍 나온 것, 점수가 높은 것 */
function bestOf(recs: MbRecording[]): Resolved["rec"] | null {
  const order = (r: MbRecording) => [(r.disambiguation ? 1 : 0) + (stripVersion(r.title) === r.title.trim() ? 0 : 1), r.firstRelease ?? "9999", -(r.score ?? 0)] as const;
  return (
    [...recs].sort((a, b) => {
      const [x, y] = [order(a), order(b)];
      return x[0] - y[0] || (x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : 0) || x[2] - y[2];
    })[0] ?? null
  );
}

const earliestOf = (recs: MbRecording[]) =>
  recs
    .map((r) => r.firstRelease)
    .filter((d): d is string => !!d)
    .sort()[0] ?? null;

/** 녹음의 가수 중 이 곡의 첫 가수(first)인 것: 표기가 바로 맞거나 그 가수의 별칭이 맞는 것. 기다리면 "wait", 없으면 null */
function firstCreditOf(c: Reading, rec: MbRecording, first: Set<string>): MbRecording["credits"][number] | "wait" | null {
  const direct = rec.credits.find((x) => meets(formsOf([x.name, x.artistName]), first));
  if (direct) return direct;
  for (const credit of rec.credits) {
    const artist = c.found<MbArtist>(keyOf({ service: "musicbrainz", op: "artist", id: credit.artistId }));
    if (artist === undefined) return "wait";
    if (artist && meets(artistForms(artist), first)) return credit;
  }
  return null;
}

/** ISRC로 녹음을 정한다. 가수 이름이 바로 맞지 않으면 그 가수의 별칭을 본다. 기다리면 "wait" */
function fromIsrc(c: Reading, isrcs: string[], ours: Set<string>, first: Set<string>): Resolved | "wait" | null {
  for (const isrc of isrcs) {
    const recs = c.found<MbRecording[]>(keyOf({ service: "musicbrainz", op: "isrc", isrc }));
    if (recs === undefined) return "wait";
    if (!recs) continue;
    let picked = recs.filter((r) => meets(creditForms(r), ours));
    if (!picked.length) {
      const ids = [...new Set(recs.flatMap((r) => r.credits.map((x) => x.artistId)))];
      const artists = ids.map((id) => [id, c.found<MbArtist>(keyOf({ service: "musicbrainz", op: "artist", id }))] as const);
      if (artists.some(([, a]) => a === undefined)) return "wait";
      const fits = new Set(artists.filter(([, a]) => a && meets(artistForms(a), ours)).map(([id]) => id));
      picked = recs.filter((r) => r.credits.some((x) => fits.has(x.artistId)));
    }
    const rec = bestOf(picked);
    if (!rec) continue;
    // 함께 부른 곡에서 첫 가수가 아닌 가수와 잇지 않게, 이름 짝은 첫 가수와 맞은 가수만 남긴다
    const credit = firstCreditOf(c, rec, first);
    if (credit === "wait") return "wait";
    const artistId = (credit ?? rec.credits.find((x) => meets(formsOf([x.name, x.artistName]), ours)) ?? rec.credits[0])?.artistId;
    if (artistId) return { rec, artistId, linked: credit !== null, earliest: earliestOf(picked) };
  }
  return null;
}

/** AcoustID 결과에서 녹음 하나: 점수가 가장 높은 결과에서 제목이 있는 녹음 중 제출 수가 가장 많은 것 */
function pickedRecording(results: AcoustidResult[]): AcoustidResult["recordings"][number] | null {
  const top = [...results].sort((a, b) => b.score - a.score)[0];
  return [...(top?.recordings ?? [])].filter((r) => r.title).sort((a, b) => b.sources - a.sources)[0] ?? null;
}

/** AcoustID가 준 녹음. 녹음 조회의 가수가 이 곡의 가수(이름, 없으면 그 가수의 별칭)와 맞을 때만 쓴다(재업로드 영상의 지문에는 올린 사람이 붙인 이름이 오기도 한다). 기다리면 "wait" */
function fromAcoustid(c: Reading, target: string, ours: Set<string>, first: Set<string>): Resolved | "wait" | null {
  const results = c.found<AcoustidResult[]>(keyOf({ service: "acoustid", op: "fingerprint", target }));
  if (results === undefined) return "wait";
  const picked = results ? pickedRecording(results) : null;
  if (!picked) return null;
  const rec = c.found<MbRecording>(keyOf({ service: "musicbrainz", op: "recording", id: picked.id }));
  if (rec === undefined) return "wait";
  if (!rec) return null;
  let fits = meets(creditForms(rec), ours);
  if (!fits) {
    const artists = rec.credits.map((x) => c.found<MbArtist>(keyOf({ service: "musicbrainz", op: "artist", id: x.artistId })));
    if (artists.some((a) => a === undefined)) return "wait";
    fits = artists.some((a) => a && meets(artistForms(a), ours));
  }
  if (!fits) return null;
  const credit = firstCreditOf(c, rec, first);
  if (credit === "wait") return "wait";
  const artistId = (credit ?? rec.credits[0])?.artistId;
  return artistId ? { rec, artistId, linked: credit !== null, earliest: rec.firstRelease } : null;
}

/** 가수를 찾고(이름, 별칭, 정렬 이름) 그 가수의 녹음에서 곡 제목과 길이가 맞는 것을 찾는다. 기다리면 "wait" */
function fromSearch(c: Reading, artist: string, title: string, first: Set<string>, lengthMs: number | null): Resolved | "wait" | null {
  const found = c.found<MbArtist[]>(keyOf({ service: "musicbrainz", op: "find-artist", name: asked(artist) }));
  if (found === undefined) return "wait";
  if (!found) return null;
  const wanted = titleForms(title);
  const candidates = found.filter((a) => meets(artistForms(a), first)).slice(0, ARTIST_CANDIDATES);
  for (const a of candidates) {
    const recs = c.found<MbRecording[]>(keyOf({ service: "musicbrainz", op: "find-recording", artistId: a.id, title: asked(title) }));
    if (recs === undefined) return "wait";
    const titled = (recs ?? []).filter((r) => !r.video && meets(titleForms(r.title), wanted));
    const close = titled.filter((r) => lengthOk(r.lengthMs, lengthMs));
    const same = close.length ? close : titled.filter((r) => lengthOk(r.lengthMs, lengthMs, LOOSE_LENGTH_MS));
    const rec = bestOf(same);
    // 앞의 후보에서 찾으면 뒤의 후보는 묻지 않는다
    if (rec) return { rec, artistId: a.id, linked: true, earliest: earliestOf(same) };
  }
  return null;
}

const yearOf = (date: string | null | undefined, now: number) => {
  const year = Number(/^(\d{4})/.exec(date ?? "")?.[1]);
  return year >= 1900 && year <= new Date(now).getUTCFullYear() + 1 ? year : null;
};

const votes = (genres: Array<{ name: string; count: number | null }>, source: TrackGenre["source"]): TrackGenre[] =>
  [...genres]
    .filter((g) => g.count === null || g.count > 0)
    .sort((a, b) => (b.count ?? 0) - (a.count ?? 0))
    .slice(0, MAX_GENRES)
    .map((g) => ({ name: g.name, count: g.count, source }));

/**
 * 이 곡 정보의 이름 짝: MusicBrainz의 가수 이름(표시 이름 후보)과 별칭(묶기만), 녹음과 VocaDB의 곡 이름.
 * 판정의 이름 짝처럼 자기 근거로 확인된 곡만 남긴다(이미 확인된 곡과 대조해 확인한 것, 후보는 남기지 않는다). artist: 첫 가수와 맞은 MusicBrainz 가수(아니면 null)
 */
function linksOf(info: TrackInfo, target: string, artist: MbArtist | null | undefined, rec: MbRecording | null, voca: VocaSong | null | undefined): NameLink[] {
  const out: NameLink[] = [];
  if (info.evidence !== "confirmed" || info.evidenceSource === "known-song" || info.evidenceSource === "known-artist") return out;
  const ours = info.artists[0] ?? "";
  const ourKey = nameKey(ours);
  const seen = new Set([ourKey]);
  if (artist) {
    const add = (name: string, shown: boolean) => {
      const key = nameKey(name);
      if (!key || seen.has(key)) return;
      seen.add(key);
      out.push({ kind: "artist", a: ourKey, b: key, aName: shown ? ours : null, bName: shown ? name : null, source: "musicbrainz", target });
    };
    add(artist.name, true);
    for (const alias of artist.aliases) if (alias.type === "Artist name" && alias.locale && ALIAS_LOCALES.has(alias.locale)) add(alias.name, false);
  }
  const title = info.title ?? "";
  const titles = new Set([nameKey(mergeTitle(title))]);
  const addSong = (other: string, source: NameLink["source"]) => {
    const key = nameKey(mergeTitle(other));
    if (!key || titles.has(key)) return;
    titles.add(key);
    out.push({ kind: "song", a: songNode(info.artists, title), b: songNode(info.artists, other), aName: title, bName: other, source, target });
  };
  if (rec) addSong(rec.title, "musicbrainz");
  for (const name of voca?.names ?? []) addSong(name.value, "vocadb");
  return out;
}

const isrcsOf = (input: TrackInput) => [...new Set([input.raw?.isrc, ...input.requests.map((r) => r.spotify?.isrc)].flatMap((v) => (typeof v === "string" ? [v.toUpperCase().replace(/[-\s]/g, "")] : [])).filter((v) => ISRC.test(v)))];

/** 곡 하나의 조회 재료: 이 곡의 가수 표기들(ours, 첫 가수만 first), 묻는 가수와 곡 제목, 재생 항목의 길이 */
type Subject = { ours: Set<string>; first: Set<string>; artist: string; title: string; lengthMs: number | null };

/**
 * 녹음을 정한다: ISRC, AcoustID(쓸 때), 이름 찾기 순서. AcoustID 답을 기다리는 동안에는 이름 찾기를 새로 묻지 않고 저장된 결과만 쓴다
 * (기다리는 동안 이미 찾아 둔 장르와 이름 짝이 빠지지 않게)
 */
function recordingOf(c: Reading, input: TrackInput, s: Subject, acoustid: boolean): Resolved | "wait" | null {
  const isrc = fromIsrc(c, isrcsOf(input), s.ours, s.first);
  if (isrc !== null) return isrc;
  const heard = acoustid ? fromAcoustid(c, input.key, s.ours, s.first) : null;
  if (heard === "wait") {
    const stored = c.stored(() => fromSearch(c, s.artist, s.title, s.first, s.lengthMs));
    return stored && stored !== "wait" ? { ...stored, waiting: true } : "wait";
  }
  return heard ?? fromSearch(c, s.artist, s.title, s.first, s.lengthMs);
}

/** MusicBrainz: 녹음을 정하고 녹음과 가수를 묻는다. linkArtist: 이름 짝을 남길 가수(첫 가수와 맞았을 때), done: 더 기다릴 것이 없다 */
function musicbrainzOf(c: Reading, input: TrackInput, s: Subject, acoustid: boolean) {
  const resolved = recordingOf(c, input, s, acoustid);
  const rec = resolved && resolved !== "wait" ? resolved : null;
  const detail = rec ? c.found<MbRecording>(keyOf({ service: "musicbrainz", op: "recording", id: rec.rec.id })) : null;
  const artist = rec ? c.found<MbArtist>(keyOf({ service: "musicbrainz", op: "artist", id: rec.artistId })) : null;
  const genres = votes(detail?.genres.length ? detail.genres : (artist?.genres ?? []), "musicbrainz");
  return { rec, artist, linkArtist: rec?.linked ? artist : null, genres, done: resolved !== "wait" && !rec?.waiting && detail !== undefined && artist !== undefined };
}

/** iTunes: 일본 글자면 jp, 아니면 us 스토어부터. 가수(별칭 포함), 곡 제목, 길이가 맞는 곡이 없으면 다른 스토어 */
function itunesOf(c: Reading, s: Subject, artist: MbArtist | null | undefined): ItunesSong | null {
  const term = queryText(`${asked(s.artist)} ${asked(s.title)}`);
  const names = new Set([...s.ours, ...(artist ? artistForms(artist) : [])]);
  const wanted = titleForms(s.title);
  for (const country of JAPANESE.test(term) ? ["jp", "us"] : ["us", "jp"]) {
    const songs = c.found<ItunesSong[]>(keyOf({ service: "itunes", op: "search", country, term }));
    if (songs === undefined) return null;
    const song = (songs ?? []).find((one) => meets(formsOf([one.artistName]), names) && meets(titleForms(one.trackName), wanted) && lengthOk(one.lengthMs, s.lengthMs));
    if (song) return song;
  }
  return null;
}

/**
 * iTunes는 다른 데서 장르를 하나도 얻지 못했을 때만(MusicBrainz와 VocaDB를 다 기다린 뒤). 기다리는 동안은 저장된 결과만 읽는다(받아 둔 장르가 빠지지 않게).
 * genres: 다른 출처의 장르들, vocaDone: VocaDB 답을 기다리지 않는다
 */
function itunesFor(c: Reading, s: Subject, mb: { done: boolean; artist: MbArtist | null | undefined }, genres: TrackGenre[][], vocaDone: boolean): ItunesSong | null {
  if (!vocaDone || genres.some((g) => g.length)) return null;
  return mb.done ? itunesOf(c, s, mb.artist) : c.stored(() => itunesOf(c, s, mb.artist));
}

const NO_MUSICBRAINZ = { rec: null, artist: null, linkArtist: null, genres: [] as TrackGenre[], done: true };

/** VocaDB: 보컬 합성 곡으로 보이는 유튜브 영상만. 장르는 Genres 갈래의 태그 */
function vocadbOf(c: Reading, input: TrackInput, info: TrackInfo, music: boolean) {
  const videoId = /^yt:(.+)$/.exec(input.key)?.[1];
  if (!music || !videoId || !(info.vocalSynth || info.evidenceSource === "vocal-synth")) return { voca: null, genres: [] as TrackGenre[] };
  const voca = c.found<VocaSong>(keyOf({ service: "vocadb", op: "youtube", videoId }));
  return {
    voca,
    genres: votes(
      (voca?.tags ?? []).filter((t) => t.category === "Genres"),
      "vocadb",
    ),
  };
}

/** 발매 연도: 출처의 연도와 조회로 얻은 날짜 중 이른 것 */
function releaseYearOf(dates: Array<number | null>): number | null {
  const years = dates.filter((y): y is number => y !== null);
  return years.length ? Math.min(...years) : null;
}

/** music: 곡, 사운드트랙. confirmed: 그중 가수와 곡 제목이 확인된 것(이름으로 묻는 곡) */
function eligibilityOf(info: TrackInfo) {
  const music = info.kind === "song" || info.kind === "soundtrack";
  return { music, confirmed: music && info.evidence === "confirmed" && info.artists.length > 0 && !!info.title };
}

const itunesGenres = (song: ItunesSong | null): TrackGenre[] => (song?.genre ? [{ name: song.genre, count: null, source: "itunes" }] : []);

const subjectOf = (input: TrackInput, info: TrackInfo): Subject => ({ ours: formsOf(info.artists), first: formsOf(info.artists.slice(0, 1)), artist: info.artists[0] ?? "", title: info.title ?? "", lengthMs: input.lengthMs ?? null });

/** MusicBrainz는 확인된 곡만. 확인되지 않아도 AcoustID로 묻는 종류면 AcoustID 답은 받아 둔다(판정 재료) */
function musicbrainzFor(c: Reading, input: TrackInput, info: TrackInfo, acoustid: boolean) {
  const heard = acoustid && ACOUSTID_KINDS.includes(info.kind);
  if (eligibilityOf(info).confirmed) return musicbrainzOf(c, input, subjectOf(input, info), heard);
  if (heard) c.found(keyOf({ service: "acoustid", op: "fingerprint", target: input.key }));
  return NO_MUSICBRAINZ;
}

/**
 * 곡 정보에 외부 조회 결과를 붙일 계획. 조회하지 않는 곡이면 빈 계획.
 * acoustid: AcoustID로 물을 수 있다(usecases/track-lookup의 acoustidOn). 곡이 아니어도 종류가 맞으면 AcoustID 답을 받아 둔다
 */
function planLookups(input: TrackInput, info: TrackInfo, get: LookupGet, now: number, { acoustid = false }: { acoustid?: boolean } = {}): LookupPlan {
  const c = new Reading(get, now);
  const { music, confirmed } = eligibilityOf(info);
  const s = subjectOf(input, info);
  const mb = musicbrainzFor(c, input, info, acoustid);
  const voca = vocadbOf(c, input, info, music);
  const song = confirmed ? itunesFor(c, s, mb, [info.genres, voca.genres, mb.genres], voca.voca !== undefined) : null;
  const fromItunes = itunesGenres(song);
  return {
    keys: [...c.keys],
    wants: [...c.wants],
    genres: [info.genres, voca.genres, mb.genres, fromItunes].find((g) => g.length) ?? [],
    releaseYear: releaseYearOf([info.releaseYear, yearOf(mb.rec?.earliest, now), yearOf(song?.releaseDate, now)]),
    links: linksOf(info, input.key, mb.linkArtist, mb.rec?.rec ?? null, voca.voca),
    recordingId: mb.rec?.rec.id ?? null,
    itunesTrackId: song?.trackId ?? null,
  };
}

export { planLookups };
export type { LookupGet, LookupPlan, StoredLookup };
