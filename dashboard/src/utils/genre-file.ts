// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 자동재생 장르를 파일로 주고받는 두 가지 형식. 내보내기는 편집기에 보이는 내용(저장하지 않은 편집 포함)을 담는다.
// 장르 하나: { musicbotGenre: 형식 번호, id: 식별자, genre: 장르 문서의 한 항목 그대로 }. 불러오면 새 행이 된다.
// 전체: { musicbotGenres: 형식 번호, defaults: 전역 설정, genres: 장르 문서 그대로 }. 불러오면 지금 설정을 대체한다. 켜고 끄는 스위치는 담지 않는다.
// 둘 다 문서의 모양 그대로라 불러온 뒤에는 편집기, 저장 검사(schema/genres)가 평소처럼 본다

import { isTable, parseJson } from "./json.ts";
import { toMap, toRows, type GenreData, type GenreRow, type SourceData } from "./genre-rows.ts";

const FORMAT = 1;

/** 다운로드할 파일 이름과 내용 */
function genreFile(row: GenreRow): { name: string; body: string } {
  const id = row.name.trim();
  const genre = toMap([row])[id];
  // 파일 이름에 못 쓰는 글자, 공백은 - 로 바꾼다
  const safe = id.replace(/[\\/:*?"<>|\s]+/g, "-");
  return { name: `genre-${safe || "unnamed"}.json`, body: `${JSON.stringify({ musicbotGenre: FORMAT, id, genre }, null, 2)}\n` };
}

/** 장르 파일이면 식별자와 장르, 아니면 null(JSON이 아님, 다른 파일, 모르는 형식 번호) */
function parseGenreFile(text: string): { id: string; genre: GenreData } | null {
  const file = parseJson(text);
  if (!isTable(file) || file.musicbotGenre !== FORMAT || typeof file.id !== "string" || !isTable(file.genre)) return null;
  return { id: file.id.trim(), genre: file.genre };
}

/** 전체를 담은 파일의 이름과 내용 */
function genresFile(rows: GenreRow[], defaults: object): { name: string; body: string } {
  return { name: "genres.json", body: `${JSON.stringify({ musicbotGenres: FORMAT, defaults, genres: toMap(rows) }, null, 2)}\n` };
}

const DEFAULT_KEYS = ["prefetchCount", "minDurationSec", "maxDurationSec", "blockedKeywords"];

/** 전체 파일이면 전역 설정과 장르 목록, 아니면 null. 모르는 전역 설정, 객체가 아닌 장르는 뺀다 */
function parseGenresFile(text: string): { defaults: Record<string, unknown>; genres: Array<{ id: string; genre: GenreData }> } | null {
  const file = parseJson(text);
  if (!isTable(file) || file.musicbotGenres !== FORMAT || !isTable(file.genres)) return null;
  const given = isTable(file.defaults) ? file.defaults : {};
  const defaults = Object.fromEntries(DEFAULT_KEYS.filter((key) => (key === "blockedKeywords" ? Array.isArray(given[key]) : key in given)).map((key) => [key, given[key]]));
  return { defaults, genres: Object.entries(file.genres).flatMap(([id, genre]) => (isTable(genre) ? [{ id: id.trim(), genre }] : [])) };
}

/** 겹치지 않는 식별자. 이미 있으면 뒤에 -2, -3 … */
function freeName(id: string, taken: Set<string>): string {
  if (!taken.has(id)) return id;
  for (let n = 2; ; n++) if (!taken.has(`${id}-${n}`)) return `${id}-${n}`;
}

/**
 * 이 봇이 모르는 종류의 출처(다른 버전에서 내보낸 파일 등)는 뺀다. 빼지 않으면 그 장르는 저장 검사에 걸려 저장 전체가 막힌다.
 * 아는 종류인데 값이 맞지 않는 것은 남긴다. 편집기가 문제를 보여 주고, 고치기 전에는 저장되지 않는다(봇 설정에 들어가지 않는다)
 */
function supportedOnly(genre: GenreData, known: ReadonlySet<string>): { genre: GenreData; dropped: string[] } {
  const list: unknown[] = Array.isArray(genre.sources) ? genre.sources : [];
  const dropped: string[] = [];
  const sources = list.filter((one): one is SourceData => {
    const type = one && typeof one === "object" ? (one as SourceData).type : undefined;
    if (typeof type === "string" && known.has(type)) return true;
    dropped.push(typeof type === "string" && type ? type : "?");
    return false;
  });
  const kept: GenreData = { ...genre, sources };
  // 문자열이 아닌 이름, 이모지는 편집기가 표시할 수 없다
  for (const key of ["label", "emoji"] as const) if (typeof kept[key] !== "string") delete kept[key];
  return { genre: kept, dropped };
}

/** 불러온 장르들을 새 행으로. 식별자가 겹치면 바꾸고(몇 개인지), 모르는 출처는 빼서 장르마다 무엇을 뺐는지 함께 */
function importedRows(files: Array<{ id: string; genre: GenreData }>, taken: Iterable<string>, known: ReadonlySet<string>): { rows: GenreRow[]; renamed: number; dropped: Array<{ name: string; types: string[] }> } {
  const names = new Set(taken);
  let renamed = 0;
  const dropped: Array<{ name: string; types: string[] }> = [];
  const rows = files.flatMap(({ id, genre }) => {
    const name = freeName(id, names);
    if (name !== id) renamed++;
    names.add(name);
    const kept = supportedOnly(genre, known);
    if (kept.dropped.length) dropped.push({ name, types: kept.dropped });
    return toRows({ [name]: kept.genre });
  });
  return { rows, renamed, dropped };
}

export { genreFile, parseGenreFile, genresFile, parseGenresFile, importedRows };
