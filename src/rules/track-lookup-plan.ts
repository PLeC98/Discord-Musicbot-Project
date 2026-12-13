// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 곡 정보 하나에 저장된 외부 조회 결과(장르, 발매 연도, 이름 짝)를 붙인다. 조회하지 않고, 결과가 아직 없는 조회는 기다린다고 돌려준다.
// 가수, 곡 제목, 종류, 확인 여부는 바꾸지 않는다(조회의 키가 그 값에서 나온다). 판정 재료로 가는 것은 AcoustID 녹음(heardOf)과
// 커버 제목의 이름이 녹음한 곡(recordedReader, MusicBrainz와 iTunes 검색)뿐이고, recordedReader의 키는 판정이 고른 값이 아니라 제목에서 읽은 문자열에서 나온다

import type { NameLink } from "./name-groups.ts";
import type { Heard, Recorded, TrackInfo, TrackInput } from "./track-info.ts";
import { sameTitle, songNode } from "./track-info.ts";
import { mergeTitle, nameKey, stripVersion, variants } from "./track-title.ts";
import type { AcoustidResult, ItunesSong, MbArtist, MbRecording, TrackGenre, VocaSong } from "./lookup-data.ts";
import { ACOUSTID_KINDS, keyOf, queryText } from "./track-lookup.ts";

/** 저장한 조회 결과(판정이 읽는 것만) */
type StoredLookup = { status: "found" | "none"; value: unknown; retryAt: number | null };
type LookupGet = (key: string) => StoredLookup | null;

/** keys: 읽은 조회 모두(결과가 없는 것 포함), wants: 조회해야 할 것 */
type LookupPlan = { keys: string[]; wants: string[]; genres: TrackGenre[]; releaseYear: number | null; links: NameLink[]; byIsrc: boolean };

/** 곡을 찾아볼 가수 수. 점수로 필터링하지 않는다(같은 이름의 다른 가수가 점수가 더 높은 일이 흔하다) */
const ARTIST_CANDIDATES = 3;
/** 같은 곡으로 보는 길이 차(ms). 모음 영상에 붙은 첫 곡을 제외한다 */
const LENGTH_TOLERANCE_MS = 15_000;
/** 위 범위에 맞는 녹음이 없을 때 넓혀 보는 길이 차(ms). 같은 곡의 다른 연주 */
const LOOSE_LENGTH_MS = 60_000;
/** 별칭 중 이름 짝으로 쓰는 것: 가수 이름 종류이고 이 언어의 것 */
const ALIAS_LOCALES = new Set(["ja", "ko", "en"]);
/** 남기는 장르 수(투표 수 순) */
const MAX_GENRES = 5;
const JAPANESE = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;
const ISRC = /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/;

const stripParens = (s: string) => s.replace(/\s*[(（[【][^)）\]】]*[)）\]】]/g, "").trim();
const asked = (s: string) => queryText(stripParens(s) || s);
// 라틴 글자의 성조, 악센트 부호를 뗀 표기. 베트남어는 성조 부호를 놓는 자리가 두 가지다("Thuỳ", "Thùy")
const bare = (s: string) =>
  s
    .normalize("NFD")
    .replace(/(\p{Script=Latin})\p{M}+/gu, "$1")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .normalize("NFC");
/** 비교에 쓰는 표기들(괄호를 뗀 것과 그대로, 라틴 글자는 부호를 뗀 것도, 가나는 로마자도). 두 글자 미만은 맞음으로 치지 않는다 */
const formsOf = (names: readonly (string | null | undefined)[]) => new Set(names.flatMap((n) => (n ? [...variants(stripParens(n)), ...variants(n), ...variants(bare(stripParens(n)))] : [])));
const meets = (a: Set<string>, b: Set<string>) => [...a].some((x) => b.has(x));
/** 곡 제목의 비교 표기: 합치는 버전 표기는 떼고 따로 집계하는 버전은 남긴다. 괄호 속 다른 표기를 뗀 것도 넣는다 */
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
  /** 저장된 결과만 읽는다(조회하지도 기다리지도 않는다) */
  quiet = false;
  /** 저장한 결과: 아직 없으면 undefined, 없다는 응답이면 null */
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

/** linked: 녹음의 가수가 이 곡의 첫 가수와 맞는다(이름 짝을 남긴다). waiting: AcoustID 응답을 기다리며 저장된 이름 찾기 결과로 정했다 */
/** sound: 소리로 찾은 녹음(AcoustID)이라 곡 제목을 맞춰 보지 않았다. isrc: ISRC로 정한 녹음 */
type Resolved = { rec: MbRecording; artistId: string; linked: boolean; earliest: string | null; waiting?: boolean; sound?: boolean; isrc?: boolean };

const creditForms = (r: MbRecording) => formsOf(r.credits.flatMap((c) => [c.name, c.artistName]));
const artistForms = (a: MbArtist) => formsOf([a.name, a.sortName, ...a.aliases.flatMap((x) => [x.name, x.sortName])]);
const lengthOk = (theirs: number | null, ours: number | null, within = LENGTH_TOLERANCE_MS) => theirs === null || ours === null || Math.abs(theirs - ours) <= within;

/** 같은 곡의 녹음 중 대표: 설명과 버전 표기가 없는 것, 일찍 나온 것, 점수가 높은 것 순 */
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

/** 녹음의 가수 중 이 곡의 첫 가수(별칭 포함) */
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

/** 가수 이름이 바로 맞지 않으면 그 가수의 별칭을 본다 */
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
    // 함께 부른 곡에서 다른 가수와 잇지 않게 첫 가수만 본다
    const credit = firstCreditOf(c, rec, first);
    if (credit === "wait") return "wait";
    const artistId = (credit ?? rec.credits.find((x) => meets(formsOf([x.name, x.artistName]), ours)) ?? rec.credits[0])?.artistId;
    if (artistId) return { rec, artistId, linked: credit !== null, earliest: earliestOf(picked) };
  }
  return null;
}

/** 제목 있는 녹음이 있는 결과 중 점수가 가장 높은 것에서 제출 수가 가장 많은 녹음(모든 결과에서 고르면 커버가 섞인다) */
function pickedRecording(results: AcoustidResult[]): AcoustidResult["recordings"][number] | null {
  const top = results.filter((r) => r.recordings.some((x) => x.title)).sort((a, b) => b.score - a.score)[0];
  return [...(top?.recordings ?? [])].filter((r) => r.title).sort((a, b) => b.sources - a.sources)[0] ?? null;
}

// 녹음 조회의 이음말 중 객원을 여는 것
const FEAT_JOIN = /\b(?:feat|ft|featuring|with)\b/i;

/**
 * 저장된 AcoustID 응답에서 판정 재료로 쓸 녹음. 응답이 없거나 녹음이 없으면 null.
 * 그 녹음의 MusicBrainz 녹음 조회가 저장돼 있으면 그 표기와 이음말로 객원을 나눈다(AcoustID 응답에는 이음말이 없다)
 */
function heardOf(get: LookupGet, target: string): Heard | null {
  const row = get(keyOf({ service: "acoustid", op: "fingerprint", target }));
  const rec = row?.status === "found" ? pickedRecording(row.value as AcoustidResult[]) : null;
  if (!rec?.title || !rec.artists.length) return null;
  const detail = get(keyOf({ service: "musicbrainz", op: "recording", id: rec.id }));
  const credits = detail?.status === "found" ? (detail.value as MbRecording).credits : [];
  if (!credits.length) return { artists: rec.artists.map((a) => a.name), title: rec.title, lengthMs: rec.lengthMs };
  const cut = credits.findIndex((c) => FEAT_JOIN.test(c.joinphrase));
  const main = cut < 0 ? credits : credits.slice(0, cut + 1);
  const featured = cut < 0 ? [] : credits.slice(cut + 1);
  return { artists: main.map((c) => c.name), featured: featured.map((c) => c.name), title: rec.title, lengthMs: rec.lengthMs };
}

/** 녹음의 가수가 이 곡의 가수(별칭 포함)와 맞을 때만 쓴다(재업로드 영상의 지문에는 올린 사람이 붙인 이름이 오기도 한다) */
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

/** 가수를 찾고 그 가수의 녹음에서 곡 제목과 길이가 맞는 것 */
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
    // 앞의 후보에서 찾으면 뒤의 후보는 조회하지 않는다
    if (rec) return { rec, artistId: a.id, linked: true, earliest: earliestOf(same) };
  }
  return null;
}

// 꼬리가 붙은 이름, 곡 제목("Toxic | 8D Audio", "Cardigan in the Live Lounge", "Keane | Lyrics", "Jar of Hearts w/ lyrics")에서 앞부분을 끊어 볼 자리.
// 띄어 쓴 이름 둘을 붙여 쓴 "/"("Loren Allred/Kelly Clarkson")도 끊는다("AC/DC"는 끊지 않는다)
const CUT = /\s*[|｜]\s*|\s+[-–—~]\s+|\s+\/\s+|(?<=\s[^\s/]+)\/(?=[^\s/]+\s)|\s*[[(（【「『+_]|\s+(?=(?:in the|on|live|with|w\/|ft\.?|feat\.?|lyrics?|reupload|slowed|sped|\d+d|\d{4})(?![\p{L}\p{N}]))/giu;
// 가수 여럿을 이은 자리
const JOINED = /\s*[&＆,、×]\s*|\s+(?:x|and)\s+/iu;
// 가수 이름의 "and", "&", "+"는 같게 본다("Angus and Julia Stone", "Angus & Julia Stone")
const AND = /\s*(?:[&＆+]|\band\b)\s*/giu;
const looseForms = (names: readonly (string | null | undefined)[]) => formsOf(names.flatMap((n) => (n ? [n, n.replace(AND, " ")] : [])));
/** 글자를 끊는 자리마다 자른 앞부분들(짧은 것부터, 마지막이 통째). 두 글자 미만은 뺀다. 앞에 붙은 "Lyric(s)"("Lyric Dance Monkey")는 떼고 본다 */
function cutsOf(given: string): string[] {
  const text = given.replace(/^\s*lyrics?\s+(?=\S)/i, "");
  const out = [...text.matchAll(CUT)].map((m) => text.slice(0, m.index).trim());
  return [...new Set([...out, text.trim()])].filter((t) => variants(t).some((v) => v.length >= 2));
}

/**
 * name의 앞부분이 MusicBrainz 가수(이름이 맞는 상위 3명까지)이고 그 가수의 녹음에 title의 앞부분이 있다. 맞은 것 중 가장 긴 앞부분을 돌려준다.
 * 가장 짧은 앞부분으로 물어 꼬리가 붙어도 요청은 같다. 조회 중이면 undefined. 커버는 원곡과 길이가 달라 길이는 보지 않는다
 */
function recordedIn(c: Reading, name: string, title: string): Recorded | false | undefined {
  const names = cutsOf(name);
  const titles = cutsOf(title);
  if (!names.length || !titles.length) return false;
  const found = c.found<MbArtist[]>(keyOf({ service: "musicbrainz", op: "find-artist", name: asked(names[0] as string) }));
  if (found === undefined) return undefined;
  const named = (a: MbArtist) => [...names].reverse().find((n) => meets(looseForms([a.name, a.sortName, ...a.aliases.flatMap((x) => [x.name, x.sortName])]), looseForms([n])));
  const artists = (found ?? []).filter((one) => named(one));
  if (!artists.length) return byFirstName(c, name, names, title);
  for (const a of artists.slice(0, ARTIST_CANDIDATES)) {
    const recs = c.found<MbRecording[]>(keyOf({ service: "musicbrainz", op: "find-recording", artistId: a.id, title: asked(titles[0] as string) }));
    if (recs === undefined) return undefined;
    const heard = (recs ?? []).filter((r) => !r.video);
    const hit = [...titles].reverse().find((t) => heard.some((r) => meets(titleForms(r.title), titleForms(t))));
    if (hit) return { artist: named(a) as string, title: hit, since: earliestOf(heard.filter((r) => meets(titleForms(r.title), titleForms(hit)))) };
  }
  return false;
}

// 이름이 맞는 가수가 없으면 이어 쓴 이름("The Chainsmokers & Coldplay", "DAOKO × Kenshi Yonezu")의 첫 이름으로 한 번 더 찾는다.
// 돌려주는 가수는 이어 쓴 이름 전체다(원곡자가 여럿이다)
function byFirstName(c: Reading, name: string, names: string[], title: string): Recorded | false | undefined {
  const first = name.split(JOINED)[0]?.trim() ?? "";
  if (!first || first === name.trim()) return false;
  const viaFirst = recordedIn(c, first, title);
  const joined = names.find((n) => JOINED.test(n));
  return viaFirst && joined ? { ...viaFirst, artist: joined } : viaFirst;
}

/** MusicBrainz에서 찾지 못하면 iTunes 검색도 본다(MusicBrainz에 없는 가수가 많다) */
function recordedWide(c: Reading, name: string, title: string): Recorded | false | undefined {
  const mb = recordedIn(c, name, title);
  return mb === false ? recordedOnItunes(c, name, title) : mb;
}

/**
 * iTunes 검색(일본 글자가 있으면 jp, 아니면 us 스토어 하나)에서 name의 앞부분인 가수가 부른 title의 앞부분을 찾는다. 맞은 것 중 가장 긴 앞부분과 그 곡의 가장 이른 발매일을 돌려준다.
 * 발매일은 수록 앨범의 날짜라 MusicBrainz 첫 발매일보다 늦을 수 있다
 */
function recordedOnItunes(c: Reading, name: string, title: string): Recorded | false | undefined {
  const names = cutsOf(name);
  const titles = cutsOf(title);
  if (!names.length || !titles.length) return false;
  const term = queryText(`${asked(names[0] as string)} ${asked(titles[0] as string)}`);
  const songs = c.found<ItunesSong[]>(keyOf({ service: "itunes", op: "search", country: JAPANESE.test(term) ? "jp" : "us", term }));
  if (songs === undefined) return undefined;
  const hits = (songs ?? []).flatMap((song) => {
    const who = [...names].reverse().find((n) => meets(looseForms([song.artistName]), looseForms([n])));
    const what = [...titles].reverse().find((t) => meets(titleForms(song.trackName), titleForms(t)));
    return who && what ? [{ artist: who, title: what, since: song.releaseDate?.slice(0, 10) ?? null }] : [];
  });
  if (!hits.length) return false;
  const longest = hits.reduce((a, b) => (b.artist.length + b.title.length > a.artist.length + a.title.length ? b : a));
  const since = hits.flatMap((h) => (h.title === longest.title && h.since ? [h.since] : [])).sort()[0] ?? null;
  return { ...longest, since };
}

// 이어 쓴 글을 낱말로 나눈다(부호를 떼고 소문자로)
const wordsOf = (s: string) =>
  bare(s)
    .normalize("NFKC")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
/** words 안에서 part가 연달아 나오는 시작 위치(없으면 -1) */
function runAt(words: string[], part: string[]): number {
  if (!part.length) return -1;
  for (let i = 0; i + part.length <= words.length; i++) if (part.every((w, j) => words[i + j] === w)) return i;
  return -1;
}

/**
 * 가수와 곡을 가르는 표시 없이 이어 쓴 글("Radioactive Imagine Dragons")을 iTunes에서 그대로 검색해, 가수 이름과 곡 이름(괄호를 뗀 것)이 겹치지 않고 둘 다 낱말 단위로 글 안에 든 곡을 찾는다.
 * 여럿이면 발매일이 가장 이른 곡을 쓴다. 돌려주는 가수와 곡 이름은 iTunes의 표기다. 조회 중이면 undefined
 */
function recordedInText(c: Reading, text: string): Recorded | false | undefined {
  const term = queryText(text);
  if (!term) return false;
  const songs = c.found<ItunesSong[]>(keyOf({ service: "itunes", op: "search", country: JAPANESE.test(term) ? "jp" : "us", term }));
  if (songs === undefined) return undefined;
  const words = wordsOf(text);
  const hits = (songs ?? []).flatMap((song) => {
    const artist = wordsOf(song.artistName);
    const title = wordsOf(stripParens(song.trackName));
    const [a, t] = [runAt(words, artist), runAt(words, title)];
    const apart = a >= 0 && t >= 0 && (a + artist.length <= t || t + title.length <= a);
    return apart ? [{ artist: song.artistName, title: stripParens(song.trackName), since: song.releaseDate?.slice(0, 10) ?? null }] : [];
  });
  if (!hits.length) return false;
  return hits.reduce((a, b) => (earlierDate(b.since, a.since) ? b : a));
}
const earlierDate = (a: string | null, b: string | null) => Boolean(a) && (!b || (a as string) < b);

const recordedBy = (how: "itunes" | "text" | undefined) => (how === "text" ? (c: Reading, name: string) => recordedInText(c, name) : how ? recordedWide : recordedIn);

/** 판정 문맥의 recorded: 저장된 결과만 읽는다(조회할 것은 planLookups가 판정이 남긴 asks로 같은 함수를 불러 모은다) */
function recordedReader(get: LookupGet, now: number): (name: string, title: string, how?: "itunes" | "text") => Recorded | false | undefined {
  const c = new Reading(get, now);
  return (name, title, how) => c.stored(() => recordedBy(how)(c, name, title));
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

/** 판정의 이름 짝처럼 자기 근거로 확인된 곡만. 별칭은 묶기만 한다(원문 표기 우선 규칙이 별칭을 표시 이름으로 고르지 않게) */
function linksOf(info: TrackInfo, target: string, artist: MbArtist | null | undefined, rec: Resolved | null, voca: VocaSong | null | undefined): NameLink[] {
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
  return [...out, ...songLinks(info, target, rec, voca)];
}

// 곡 제목의 다른 표기. 소리로 찾은 녹음의 곡 제목이 같은 글자 체계인데도 다르면 다른 곡의 녹음이 이어진 것이라 잇지 않는다(ISRC로 정한 녹음은 번역 제목일 수 있어 잇는다).
// VocaDB 별칭은 기호를 떼고 두 글자 이상만 잇는다
function songLinks(info: TrackInfo, target: string, rec: Resolved | null, voca: VocaSong | null | undefined): NameLink[] {
  const out: NameLink[] = [];
  const title = info.title ?? "";
  const titles = new Set([nameKey(mergeTitle(title))]);
  const addSong = (other: string, source: NameLink["source"]) => {
    const key = nameKey(mergeTitle(other));
    if (!key || titles.has(key)) return;
    titles.add(key);
    out.push({ kind: "song", a: songNode(info.artists, title), b: songNode(info.artists, other), aName: title, bName: other, source, target });
  };
  if (rec && !(rec.sound && sameTitle(rec.rec.title, title) === false)) addSong(rec.rec.title, "musicbrainz");
  for (const name of voca?.names ?? []) if (nameKey(name.value).length >= 2) addSong(name.value, "vocadb");
  return out;
}

const isrcsOf = (input: TrackInput) => [...new Set([input.raw?.isrc, ...input.requests.map((r) => r.spotify?.isrc)].flatMap((v) => (typeof v === "string" ? [v.toUpperCase().replace(/[-\s]/g, "")] : [])).filter((v) => ISRC.test(v)))];

/** ours: 이 곡의 가수 표기들, first: 첫 가수의 것 */
type Subject = { ours: Set<string>; first: Set<string>; artist: string; title: string; lengthMs: number | null };

/** AcoustID 응답을 기다리는 동안 이름 찾기는 저장된 결과만 쓴다(찾아 둔 장르와 이름 짝이 빠지지 않게) */
function recordingOf(c: Reading, input: TrackInput, s: Subject, acoustid: boolean): Resolved | "wait" | null {
  const isrc = fromIsrc(c, isrcsOf(input), s.ours, s.first);
  if (isrc === "wait") return isrc;
  if (isrc) return { ...isrc, isrc: true };
  const heard = acoustid ? fromAcoustid(c, input.key, s.ours, s.first) : null;
  if (heard === "wait") {
    const stored = c.stored(() => fromSearch(c, s.artist, s.title, s.first, s.lengthMs));
    return stored && stored !== "wait" ? { ...stored, waiting: true } : "wait";
  }
  return heard ? { ...heard, sound: true } : fromSearch(c, s.artist, s.title, s.first, s.lengthMs);
}

/** linkArtist: 이름 짝을 남길 가수, done: 더 기다릴 것이 없다 */
function musicbrainzOf(c: Reading, input: TrackInput, s: Subject, acoustid: boolean) {
  const resolved = recordingOf(c, input, s, acoustid);
  const rec = resolved && resolved !== "wait" ? resolved : null;
  const detail = rec ? c.found<MbRecording>(keyOf({ service: "musicbrainz", op: "recording", id: rec.rec.id })) : null;
  const artist = rec ? c.found<MbArtist>(keyOf({ service: "musicbrainz", op: "artist", id: rec.artistId })) : null;
  const genres = votes(detail?.genres.length ? detail.genres : (artist?.genres ?? []), "musicbrainz");
  return { rec, artist, linkArtist: rec?.linked ? artist : null, genres, done: resolved !== "wait" && !rec?.waiting && detail !== undefined && artist !== undefined };
}

/** 일본 글자면 jp, 아니면 us 스토어부터 조회한다 */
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

/** 다른 출처에 장르가 없을 때만 조회한다. MusicBrainz를 기다리는 동안은 저장된 결과만 읽는다(받아 둔 장르가 빠지지 않게) */
function itunesFor(c: Reading, s: Subject, mb: { done: boolean; artist: MbArtist | null | undefined }, genres: TrackGenre[][], vocaDone: boolean): ItunesSong | null {
  if (!vocaDone || genres.some((g) => g.length)) return null;
  return mb.done ? itunesOf(c, s, mb.artist) : c.stored(() => itunesOf(c, s, mb.artist));
}

const NO_MUSICBRAINZ = { rec: null, artist: null, linkArtist: null, genres: [] as TrackGenre[], done: true };

/** 보컬 합성 곡으로 보이는 유튜브 영상만 */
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

function releaseYearOf(dates: Array<number | null>): number | null {
  const years = dates.filter((y): y is number => y !== null);
  return years.length ? Math.min(...years) : null;
}

/** confirmed: 가수와 곡 제목이 확인된 곡(이름으로 조회한다) */
function eligibilityOf(info: TrackInfo) {
  const music = info.kind === "song";
  return { music, confirmed: music && info.evidence === "confirmed" && info.artists.length > 0 && !!info.title };
}

const itunesGenres = (song: ItunesSong | null): TrackGenre[] => (song?.genre ? [{ name: song.genre, count: null, source: "itunes" }] : []);

const subjectOf = (input: TrackInput, info: TrackInfo): Subject => ({ ours: formsOf(info.artists), first: formsOf(info.artists.slice(0, 1)), artist: info.artists[0] ?? "", title: info.title ?? "", lengthMs: input.lengthMs ?? null });

/** 확인되지 않은 곡도 AcoustID 응답은 받아 둔다(판정 재료) */
function musicbrainzFor(c: Reading, input: TrackInput, info: TrackInfo, acoustid: boolean) {
  // 곡 구간에는 지문을 만들 소리 파일이 없다
  const heard = acoustid && !input.segment && ACOUSTID_KINDS.includes(info.kind);
  if (eligibilityOf(info).confirmed) return musicbrainzOf(c, input, subjectOf(input, info), heard);
  if (heard) c.found(keyOf({ service: "acoustid", op: "fingerprint", target: input.key }));
  return NO_MUSICBRAINZ;
}

/** acoustid: AcoustID로 조회할 수 있다 */
function planLookups(input: TrackInput, info: TrackInfo, get: LookupGet, now: number, { acoustid = false }: { acoustid?: boolean } = {}): LookupPlan {
  const c = new Reading(get, now);
  const { music, confirmed } = eligibilityOf(info);
  const s = subjectOf(input, info);
  const mb = musicbrainzFor(c, input, info, acoustid);
  const voca = vocadbOf(c, input, info, music);
  const song = confirmed ? itunesFor(c, s, mb, [info.genres, voca.genres, mb.genres], voca.voca !== undefined) : null;
  for (const [name, title, how] of info.asks ?? []) recordedBy(how)(c, name, title);
  const fromItunes = itunesGenres(song);
  return {
    keys: [...c.keys],
    wants: [...c.wants],
    genres: [info.genres, voca.genres, mb.genres, fromItunes].find((g) => g.length) ?? [],
    releaseYear: releaseYearOf([info.releaseYear, yearOf(mb.rec?.earliest, now), yearOf(song?.releaseDate, now)]),
    links: linksOf(info, input.key, mb.linkArtist, mb.rec, voca.voca),
    byIsrc: Boolean(mb.rec?.isrc),
  };
}

export { planLookups, heardOf, recordedReader };
export type { LookupGet, LookupPlan, StoredLookup };
