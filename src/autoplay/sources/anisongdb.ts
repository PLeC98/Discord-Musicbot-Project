// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// AnisongDB 소스. 표지는 AniList에서 받는다.

import logger from "../../infra/log/logger.ts";
const log = logger.child({ category: "autoplay" });
import { ANISONG_SONG_TYPES, ANISONG_ANIME_TYPES, ANISONG_CATEGORIES, ANISONG_BROADCASTS } from "../../config/schema/genre-sources.ts";
import { getJson, postGraphql, postJson, remembered } from "./http.ts";
import { messageOf } from "../../rules/error-kind.ts";
import type { GenreSource } from "../../config/genres.ts";
import type { Candidate } from "./candidate.ts";
import { L } from "../../infra/log/text.ts";

// 여기서 읽는 필드만
type RawStats = { songs_by_season?: Record<string, unknown>; songs_by_difficulty?: number[]; songs_by_genre?: Record<string, unknown>; songs_by_tag?: Record<string, unknown> };
type Song = { songName?: string; amqSongId?: number; annSongId?: number; annId?: number; audio?: string; HQ?: string; songArtist?: string; animeENName?: string; linked_ids?: { anilist?: number | null } };
type Covers = { Page?: { media?: Array<{ id?: number; coverImage?: { extraLarge?: string; large?: string } }> } };
/** 화면이 선택할 값과 분포. 연도는 불러왔을 때만 */
type AnisongStats = { genres: string[]; tags: string[]; difficulty: number[]; min?: number; max?: number };
/** 저쪽이 받는 filters. 안 적은 필드는 아예 뺀다 */
type Filters = {
  song_types: string[];
  song_categories: string[];
  broadcasts: string[];
  media_links: { require_any: string[] };
  anime_types?: string[];
  genres?: { require_any: string[] };
  tags?: { require_any: string[] };
  difficulty?: { start: number; end: number };
  season?: { start?: string; end?: string };
};

// AMQ 기반 애니송 DB. AnimeThemes처럼 음원을 직접 주지만 곡 단위 인지도
// (songDifficulty)가 있어 "유명한 곡만"을 걸 수 있다.
const ANISONG = "https://anisongdb.com/api";

const CATALOG_TTL_MS = 24 * 60 * 60 * 1000;
// 화면(운영자 자동재생 설정)이 저쪽을 기다리는 한도와, 못 불러왔을 때 다시 호출하기까지 쉬는 시간
const CATALOG_WAIT_MS = 2000;
const CATALOG_RETRY_MS = 10 * 60 * 1000;

// 저쪽의 통계. 못 불러오면 원인을 남기고 null
async function loadAnisongStats(): Promise<AnisongStats | null> {
  try {
    const stats = await getJson<RawStats | null>("anisongdb", `${ANISONG}/database_stats`);
    const seasons = Object.keys(stats?.songs_by_season || {});
    const years = seasons.map((one) => Number(String(one).match(/\d{4}/)?.[0])).filter(Boolean);
    // 0 구간은 난이도가 아니라 결측이다(미디어가 없어 출제된 적 없는 곡). 범위 필터도 기본으로
    // 빼므로 여기서도 뺀다. 안 빼면 슬라이더 옆 분포에 없는 봉우리가 생긴다.
    const histogram = Array.isArray(stats?.songs_by_difficulty) ? stats.songs_by_difficulty.slice(1) : [];
    return {
      genres: Object.keys(stats?.songs_by_genre || {}),
      tags: Object.keys(stats?.songs_by_tag || {}),
      difficulty: histogram,
      // 1920~30년대에 한두 곡이 있어 슬라이더가 백 해 너비가 된다. 저쪽도 그 해를
      // 선택할 수 있게 두므로 우리도 자르지 않는다.
      ...(years.length ? { min: Math.min(...years), max: Math.max(...years) } : {}),
    };
  } catch (error) {
    log.warn(L.autoplay.anisongListFailed({ error: messageOf(error) }));
    return null;
  }
}

// 장르, 태그 목록과 난이도 분포. 하루 한 번 불러오고, 화면은 오래 기다리지 않는다(http.remembered)
const anisongStats = remembered(loadAnisongStats, { ttlMs: CATALOG_TTL_MS, retryMs: CATALOG_RETRY_MS, waitMs: CATALOG_WAIT_MS });

/** 화면이 선택할 값을 저쪽에서 불러와 채운다. 못 불러왔거나 늦으면 null(빈 목록으로 그린다). */
const anisongCatalog = () => anisongStats.get();

/**
 * 설정 한 줄을 저쪽이 받는 filters로 바꾼다.
 *
 * 안 적은 필드는 아예 빼야 한다. 빈 배열은 minItems 1에 걸려 422를 받는다.
 * `include_no_difficulty`는 켜지 않는다. 난이도 0, null은 값이 아니라 결측이다.
 */
function anisongFilters(source: Partial<GenreSource>): Filters {
  const list = (v: string | string[] | undefined, allowed: string[]) => {
    const kept = ([] as string[]).concat(v || []).map((one) => String(one).toLowerCase());
    const ok = kept.filter((one) => allowed.includes(one));
    return ok.length ? ok : null;
  };
  const labels = (v: string | string[] | undefined) => {
    const kept = ([] as string[]).concat(v || []).filter((one) => String(one).trim());
    return kept.length ? { require_any: kept } : null;
  };
  const season = (s: string | undefined, y: number | string | undefined, fallback: string) => (y ? `${s || fallback} ${y}` : null);

  const filters: Filters = {
    // 삽입곡은 기본으로 끈다. 폭이 쓸데없이 넓어진다
    song_types: list(source.songTypes, ANISONG_SONG_TYPES) || ["opening", "ending"],
    song_categories: list(source.songCategories, ANISONG_CATEGORIES) || ["standard"],
    broadcasts: list(source.broadcasts, ANISONG_BROADCASTS) || ["normal"],
    // require_any는 OR(require_all이 AND). HQ를 같이 받는 이유는 저쪽이 영상을 먼저 올리고
    // 음원 추출을 나중에 해서, 최신 분기로 좁히면 영상만 있는 곡이 많기 때문이다.
    media_links: { require_any: ["audio", "HQ"] },
  };

  const animeTypes = list(source.animeTypes, ANISONG_ANIME_TYPES);
  if (animeTypes) filters.anime_types = animeTypes;

  const genres = labels(source.genres);
  if (genres) filters.genres = genres;
  const tags = labels(source.tags);
  if (tags) filters.tags = tags;

  // 저쪽이 양끝을 다 받는다. 0은 결측이라 하한은 1 부터다
  const from = Number(source.difficultyFrom);
  const to = Number(source.difficultyTo);
  if (from > 0 || to > 0) {
    filters.difficulty = {
      start: from > 0 ? Math.min(100, from) : 1,
      end: to > 0 ? Math.min(100, to) : 100,
    };
  }

  // AnimeThemes와 달리 저쪽이 범위를 받으므로 우리가 양끝을 자를 일이 없다
  const start = season(source.seasonFrom, source.yearFrom, "Winter");
  const end = season(source.seasonTo, source.yearTo, "Fall");
  if (start || end) filters.season = { ...(start ? { start } : {}), ...(end ? { end } : {}) };

  return filters;
}

// 음원 호스트. 저쪽 미러 셋이 같은 파일을 갖고 있지만 하나로 고정해야 한다. 이 주소가
// 오디오 캐시의 키이자 최근 재생 판정에 쓰여서, 섞으면 같은 곡이 두 행으로 나뉜다.
// files.catbox.moe는 미러가 아니므로 쓰지 않는다(없는 파일이 있다).
const ANISONG_HOST = "https://nawdist.animemusicquiz.com";

// AnisongDB는 표지를 안 준다. 작품 ID가 후보에 담겨 오므로 AniList에서 불러온다.
// 분당 30회 제한이 있어 곡마다 호출하면 닿는다. 한 번 채울 때 ANILIST_BATCH 개씩 묶어 호출한다(기본 100곡이면 많아야 두 번).
const ANILIST = "https://graphql.anilist.co";

const ANILIST_BATCH = 50;

const COVER_QUERY = `query($ids:[Int]){Page(perPage:${ANILIST_BATCH}){media(id_in:$ids,type:ANIME){id coverImage{extraLarge large}}}}`;

// AniList 응답 하나의 (작품 ID, 표지 주소). 큰 이미지가 없으면 작은 것
function coversIn(body: Covers | null): Array<[number, string]> {
  return (body?.Page?.media || []).flatMap((media) => {
    const url = media?.coverImage?.extraLarge || media?.coverImage?.large;
    return media?.id && url ? [[media.id, url] as [number, string]] : [];
  });
}

/** 작품 ID 배열 → 표지 주소 Map. 못 불러오면 그만큼 빈다(이미지 없이 튼다). */
async function anilistCovers(ids: number[]): Promise<Map<number, string>> {
  const covers = new Map<number, string>();
  for (let i = 0; i < ids.length; i += ANILIST_BATCH) {
    try {
      const body = await postGraphql<Covers>("anilist", ANILIST, COVER_QUERY, { ids: ids.slice(i, i + ANILIST_BATCH) });
      for (const [id, url] of coversIn(body)) covers.set(id, url);
    } catch (error) {
      // 표지가 없어도 곡은 튼다. 소스를 죽일 이유가 아니다
      log.warn(L.autoplay.anilistCoverFailed({ error: messageOf(error) }));
    }
  }
  return covers;
}

// 후보 하나. 표지를 묶어 불러오는 동안 작품 ID를 잠깐 담는다(_anilist)
function candidateOf(song: Song, title: string, id: number, file: string): Candidate & { _anilist?: number | null } {
  const anilist = song.linked_ids?.anilist;
  return {
    artist: song.songArtist || song.animeENName || "",
    artistIs: song.songArtist ? "artist" : "work",
    title,
    audioUrl: `${ANISONG_HOST}/${file}`,
    // 곡마다 있는 웹페이지가 없어 작품 페이지를 쓴다.
    // AniList가 드물게 비어 있으면 annId로 이어 쓴다.
    sourceUrl: anilist ? `https://anilist.co/anime/${anilist}` : song.annId !== undefined ? `https://www.animenewsnetwork.com/encyclopedia/anime.php?id=${song.annId}` : undefined,
    platform: "anisongdb",
    sourceKey: `amq:${id}`,
    _anilist: anilist || null,
    // songLength를 durationSec으로 담지 않는다. 곡 길이가 아니라 AMQ 클립 길이라
    // 유튜브에서 풀버전을 찾을 때 오답을 부른다.
  };
}

async function anisongdb(source: GenreSource): Promise<Candidate[]> {
  // 저쪽 상한은 500곡이지만 풀 TTL(1시간) 동안 쓰기에는 100곡이면 된다.
  // 조건에 맞는 곡이 n보다 적으면 그 전부가 온다.
  const n = Math.min(500, Math.max(1, Number(source.n) || 100));
  const songs = await postJson<Song[] | null>("anisongdb", `${ANISONG}/get_n_random_songs`, { n, filters: anisongFilters(source) });

  // 표지를 묶어 불러오는 동안 작품 ID를 곡에 잠깐 담는다
  const out: Array<Candidate & { _anilist?: number | null }> = [];
  const seen = new Set<number>();
  for (const song of songs || []) {
    if (!song?.songName) continue;
    // amqSongId가 곡 단위다. annSongId는 (애니, 곡) 쌍이라 속편, OVA, 극장판에 다시 쓰인
    // 같은 곡을 서로 다른 것으로 센다.
    const id = song.amqSongId ?? song.annSongId;
    if (id == null || seen.has(id)) continue;

    // 음원이 없으면 영상(HQ)에서 소리만 쓴다. ffmpeg의 `-f opus`가 오디오 전용 컨테이너라
    // 인자에 손댈 것 없이 소리만 나온다.
    const file = song.audio || song.HQ;
    if (!file) continue;

    seen.add(id);
    out.push(candidateOf(song, song.songName, id, file));
  }

  const covers = await anilistCovers([...new Set(out.map((c) => c._anilist).filter((id): id is number => Boolean(id)))]);
  for (const cand of out) {
    cand.thumbnail = (cand._anilist && covers.get(cand._anilist)) || null;
    delete cand._anilist;
  }
  return out;
}

// 테스트가 바깥으로 나가지 않게 통계를 미리 채워 둔다
const _seedAnisongStats = (stats: AnisongStats | null) => anisongStats.seed(stats);

export { anisongdb, anisongCatalog, anisongFilters, _seedAnisongStats, CATALOG_TTL_MS, CATALOG_WAIT_MS, CATALOG_RETRY_MS };
export type { AnisongStats };
