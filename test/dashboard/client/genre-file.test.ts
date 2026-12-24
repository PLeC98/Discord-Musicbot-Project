// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// dashboard/src/utils/genre-file.ts: 장르 하나, 전체 내보내기, 불러오기. 파일 형식, 다른 파일 거부, 겹치는 식별자

import { test } from "node:test";
import assert from "node:assert/strict";
import { genreFile, parseGenreFile, genresFile, parseGenresFile, importedRows } from "../../../dashboard/src/utils/genre-file.ts";
import { toRows, toMap } from "../../../dashboard/src/utils/genre-rows.ts";

const KNOWN = new Set(["spotify", "keyword"]);
const GENRE = { label: "팝", emoji: "🎤", sources: [{ type: "spotify", url: "https://open.spotify.com/playlist/AAA", weight: 3 }], maxDurationSec: 600 };

test("내보낸 파일을 그대로 불러오면 같은 장르가 된다(편집 중 붙인 _key는 빠진다)", () => {
  const [row] = toRows({ pop: GENRE });
  row.sources[0]._key = 7;
  const { name, body } = genreFile(row);
  assert.equal(name, "genre-pop.json");
  assert.deepEqual(parseGenreFile(body), { id: "pop", genre: GENRE });
});

test("파일 이름에 못 쓰는 글자, 빈 식별자", () => {
  assert.equal(genreFile(toRows({ "a/b c": GENRE })[0]).name, "genre-a-b-c.json");
  assert.equal(genreFile(toRows({ "": GENRE })[0]).name, "genre-unnamed.json");
});

test("장르 파일이 아니면 null", () => {
  for (const text of ["not json", "null", "[]", '{"id":"x","genre":{}}', '{"musicbotGenre":2,"id":"x","genre":{}}', '{"musicbotGenre":1,"genre":{}}', '{"musicbotGenre":1,"id":"x","genre":[]}', '{"musicbotGenre":1,"id":"x"}']) {
    assert.equal(parseGenreFile(text), null, text);
  }
});

test("겹치는 식별자는 뒤에 숫자를 붙이고, 함께 불러온 것끼리도 겹치지 않는다", () => {
  const { rows, renamed } = importedRows(
    [
      { id: "pop", genre: GENRE },
      { id: "pop", genre: GENRE },
      { id: "rock", genre: GENRE },
    ],
    ["pop", "pop-2"],
    KNOWN,
  );
  assert.deepEqual(
    rows.map((r) => r.name),
    ["pop-3", "pop-4", "rock"],
  );
  assert.equal(renamed, 2);
  assert.deepEqual(toMap(rows)["rock"], GENRE);
});

test("이 봇이 모르는 종류의 출처는 빼고, 무엇을 뺐는지 알린다(아는 종류는 값이 틀려도 남긴다)", () => {
  const genre = { label: "팝", sources: [{ type: "spotify", url: "x" }, { type: "removed-source", tags: ["a"] }, { type: "keyword" }, null, "junk"] };
  const { rows, dropped } = importedRows([{ id: "pop", genre: genre as never }], [], KNOWN);
  assert.deepEqual(
    rows[0].sources.map((one) => one.type),
    ["spotify", "keyword"],
  );
  assert.deepEqual(dropped, [{ name: "pop", types: ["removed-source", "?", "?"] }]);
  assert.deepEqual(importedRows([{ id: "rock", genre: GENRE }], [], KNOWN).dropped, [], "모두 아는 종류면 빼지 않는다");
});

test("전체 파일: 전역 설정과 장르를 순서대로 담고, 그대로 불러오면 같은 내용이다. 두 형식은 서로 읽지 않는다", () => {
  const defaults = { prefetchCount: 2, minDurationSec: 30, maxDurationSec: null, blockedKeywords: ["remix"] };
  const rows = toRows({ rock: GENRE, pop: GENRE });
  const { name, body } = genresFile(rows, defaults);
  assert.equal(name, "genres.json");
  assert.deepEqual(parseGenresFile(body), {
    defaults,
    genres: [
      { id: "rock", genre: GENRE },
      { id: "pop", genre: GENRE },
    ],
  });
  assert.equal(parseGenreFile(body), null);
  assert.equal(parseGenresFile(genreFile(rows[0]).body), null);
  assert.deepEqual(parseGenresFile(genresFile([], defaults).body)?.genres, [], "장르가 없어도 된다");
});

test("전체 파일에서 모르는 전역 설정, 목록이 아닌 제외 키워드, 표가 아닌 장르는 뺀다", () => {
  const got = parseGenresFile(JSON.stringify({ musicbotGenres: 1, defaults: { prefetchCount: 3, blockedKeywords: "a", 모름: 1 }, genres: { pop: GENRE, bad: 3 } }));
  assert.deepEqual(got, { defaults: { prefetchCount: 3 }, genres: [{ id: "pop", genre: GENRE }] });
  assert.equal(parseGenresFile('{"musicbotGenres":1}'), null);
});

test("글이 아닌 이름, 이모지는 빼고 불러온다(편집기가 그릴 수 없다)", () => {
  const { rows } = importedRows([{ id: "pop", genre: { ...GENRE, label: 5, emoji: {} } as never }], [], KNOWN);
  assert.deepEqual([rows[0].label, rows[0].emoji], ["", ""]);
});
