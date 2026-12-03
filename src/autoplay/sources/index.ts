// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 자동재생 소스. 설정 한 줄을 곡 목록으로 바꾼다. 소스마다 호출하는 곳은 달라도 내는 모양은 하나다(sources/candidate).
//
// 뒤의 처리는 어느 필드가 찼는지가 정한다. 유형을 따로 적어 두지 않는다.
//   youtubeUrl 있음 → 그 영상을 튼다
//   artist+title   → youtubeMatch로 찾는다 (durationSec이 있으면 길이 신호가 켜진다)
//   audioUrl 있음  → 위가 안 되면 이것을 그대로 튼다
//
// `sourceUrl`, `platform`은 곡이 어디 것인가를 말한다. 이게 있으면 유튜브 영상은 소리를 대는
// 곳일 뿐이고, 표시 이름과 링크 데이터의 키는 출처 것이 된다(autoplay/route).
// keyword, 유튜브 재생목록은 영상 자체가 출처라 이 필드를 비워 둔다.

import logger from "../../infra/log/logger.ts";
const log = logger.child({ category: "autoplay" });
import { SPEC, needsOf, opts, sourceLabel, viewField, type Field, type SourceTypeView } from "../../config/schema/genre-sources.ts";
import type { RuleSource } from "../../rules/text/shape.ts";
import { usable } from "../../config/source-keys.ts";
import { messageOf } from "../../rules/error-kind.ts";
import type { GenreSource } from "../../config/genres.ts";
import type { Candidate } from "./candidate.ts";
import type { Search } from "./keyword.ts";
import type { AnisongStats } from "./anisongdb.ts";
import { postGraphql, remembered } from "./http.ts";
import { keyword } from "./keyword.ts";
import { lastfm } from "./lastfm.ts";
import { lbradio, PLACEHOLDER } from "./lbradio.ts";
import { animethemes } from "./animethemes.ts";
import { anisongdb, anisongCatalog, anisongFilters, _seedAnisongStats, CATALOG_TTL_MS, CATALOG_WAIT_MS, CATALOG_RETRY_MS } from "./anisongdb.ts";
import { vocaFamily, advancedFilters, someLanguages, suggest, isSite } from "./voca.ts";
import { spotify, youtube } from "./playlists.ts";
import { L } from "../../infra/log/text.ts";
import { logTextError } from "../../infra/log/log-text.ts";

// ── 레지스트리 ────────────────────────────────────────────────────────────────

/** 소스가 호출하는 것의 가짜(테스트). 지금은 keyword의 search 뿐이다 */
type FetchDeps = { search?: Search };
type Fetcher = (source: GenreSource, deps: FetchDeps) => Promise<Candidate[]>;
type YearRange = { min: number; max: number };
// 여기서 읽는 필드만
type AnimeYears = { animeyears?: Array<{ year?: number }> };

const FETCHERS: Record<string, Fetcher> = { keyword, lastfm, lbradio, animethemes, anisongdb, vocadb: vocaFamily, utaitedb: vocaFamily, touhoudb: vocaFamily, spotify, youtube };

const TYPES = Object.keys(FETCHERS);

// AnimeThemes에서 선택할 수 있는 방영 연도. 저쪽이 알려 주므로 올해로 추산하지 않는다(연말에는 다음 해 1분기가 이미
// 등록돼 있다). 하루 한 번 불러오고, 화면은 오래 기다리지 않는다(http.remembered)
const yearRange = remembered<YearRange>(
  async () => {
    try {
      const years = ((await postGraphql<AnimeYears>("animethemes", "https://rs.animethemes.moe/graphql", "{ animeyears { year } }"))?.animeyears || []).map((one) => Number(one.year)).filter((year) => year > 0);
      return years.length ? { min: Math.min(...years), max: Math.max(...years) } : null;
    } catch (error) {
      log.warn(L.autoplay.animeThemesYearsFailed({ error: messageOf(error) }));
      return null;
    }
  },
  { ttlMs: CATALOG_TTL_MS, retryMs: CATALOG_RETRY_MS, waitMs: CATALOG_WAIT_MS },
);

async function animeYearRange() {
  // 못 불러왔거나 늦으면 넉넉히 잡는다. 입력란이 아예 안 그려지는 것보다 낫다
  return (await yearRange.get()) || { min: 1960, max: new Date().getFullYear() + 1 };
}

/**
 * 필드 하나에 저쪽에서 불러온 값을 얹는다.
 * 구간 필드가 둘인 소스(anisongdb: 연도와 인지도)는 `kind === "range"`로 구분하면 한쪽 값이 다른 쪽에 얹히므로 필드 이름으로 구분한다.
 */
function fill(field: Field, type: string, years: YearRange, anisong: AnisongStats | null) {
  if (type === "animethemes" && field.kind === "range") return years;
  return type === "anisongdb" ? fillAnisong(field, years, anisong) : {};
}

function fillAnisong(field: Field, years: YearRange, anisong: AnisongStats | null) {
  if (field.key === "yearFrom") return anisong?.min ? { min: anisong.min, max: anisong.max } : years;
  // 분포를 같이 보낸다. 쏠림이 심해 화면이 슬라이더 옆에 그려야 사용자가 높은 쪽 후보가 얼마나
  // 적은지 알고 선택한다(안 보이면 "왜 같은 곡만 나오지"가 된다).
  if (field.key === "difficultyFrom") return anisong?.difficulty?.length ? { histogram: anisong.difficulty } : {};
  // 태그는 수백 개라 SPEC에 못 적는다. 저쪽에서 불러와 채운다.
  if (field.key === "tags") return { options: opts(anisong?.tags || []) };
  if (field.key === "genres" && anisong?.genres?.length) return { options: opts(anisong.genres) };
  return {};
}

/**
 * 대시보드가 그릴 소스 목록. 검증, 실행과 같은 표(SPEC)에서 만든다(화면이 따로 들고 있으면 소스를 더할 때 한쪽만 고치게 된다).
 * 필수 여부는 need에서 끌어온다. text: 보는 사람의 언어의 규칙 문구(이름, 설명, 선택지 이름)
 */
async function catalog(text: RuleSource): Promise<SourceTypeView[]> {
  // 나란히 호출한다. 한쪽이 느리다고 다른 쪽을 기다릴 이유가 없다.
  const [years, anisong] = await Promise.all([animeYearRange(), anisongCatalog()]);
  return TYPES.map((type) => {
    const spec = SPEC[type];
    const required = new Set(spec.need.flat());
    return {
      type,
      label: sourceLabel(text, type),
      hint: text.sources[type]?.hint ?? "",
      usable: usable(type),
      needs: spec.env || null,
      // need가 [["tags","prompt"]] 형식이면 "둘 중 하나"라는 뜻이다
      either: spec.need.filter((g) => g.length > 1).map((g) => [...g]),
      fields: (spec.fields || []).map((one) => ({ ...viewField(text, type, one), required: required.has(one.key), ...fill(one, type, years, anisong) })),
      // 곡이 많을 때 선택하는 범위. 화면이 "상위 n곡 중에서"를 표시한다
      window: spec.window || null,
    };
  });
}

/** 설정에 적힌 소스 하나에서 곡 목록을 받는다. 예외를 던지면 호출부가 다음 소스로 넘어간다. */
async function fetchFrom(source: GenreSource, deps: FetchDeps = {}): Promise<Candidate[]> {
  const fetcher = FETCHERS[source?.type];
  if (!fetcher) throw logTextError(L.autoplay.unknownSource({ type: source?.type }));
  const tracks = await fetcher(source, deps);
  log.debug(L.autoplay.sourceFetched({ type: source.type, count: tracks.length }));
  return tracks;
}

export { fetchFrom, TYPES, SPEC, catalog, suggest, isSite, usable, needsOf, PLACEHOLDER as _placeholder, advancedFilters as _advancedFilters, someLanguages as _someLanguages, anisongFilters as _anisongFilters, anisongCatalog as _anisongCatalog, _seedAnisongStats };
export const _seedYearRange = (range: YearRange | null) => yearRange.seed(range);
