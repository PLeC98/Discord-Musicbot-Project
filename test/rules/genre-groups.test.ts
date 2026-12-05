// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/rules/genre-groups.ts: 출처마다 다른 장르 이름을 통계 분포의 장르 그룹으로 옮기고, 곡 하나의 장르 그룹을 선택한다
import { test } from "node:test";
import assert from "node:assert/strict";
import { genreGroupOf, trackGenreGroup } from "../../src/rules/genre-groups.ts";

test("장르 그룹: 출처마다 다른 이름이 같은 그룹으로 간다", () => {
  const cases: Array<[string, string]> = [
    ["K-Pop", "kpop"],
    ["k-pop", "kpop"],
    ["korean ballad", "ballad"],
    ["J-Pop", "jpop"],
    ["j-rock", "jpop"],
    ["Hip-Hop/Rap", "hiphop"],
    ["hardcore hip hop", "hiphop"],
    ["R&B/Soul", "rnb"],
    ["alternative r&b", "rnb"],
    ["Alternative", "rock"],
    ["alternative pop", "pop"],
    ["symphonic metal", "rock"],
    ["symphonic", "classical"],
    ["chamber pop", "pop"],
    ["happy hardcore", "electronic"],
    ["hardcore punk", "rock"],
    ["dance-pop", "dance"],
    ["electro house", "electronic"],
    ["Soundtrack", "ost"],
    ["Film Scores", "ost"],
    ["Anime", "anime"],
    ["Música Mexicana", "latin"],
    ["afrobeats", "world"],
    ["Singer/Songwriter", "folk"],
    ["acid jazz", "jazz"],
    ["ロック", "rock"],
    ["ヒップホップ／ラップ", "hiphop"],
  ];
  for (const [name, group] of cases) assert.equal(genreGroupOf(name), group, name);
});

test("장르 그룹: 장르가 아닌 표시와 모르는 이름은 기타다", () => {
  for (const name of ["VOCALOID", "ボカロ", "Instrumental", "New Age", "", "   "]) assert.equal(genreGroupOf(name), "other", name);
});

test("곡 하나의 장르 그룹: 한국 고유 그룹은 K-POP 이상의 투표면, 나라 그룹은 있으면 먼저, 없으면 투표 수를 그룹별로 더하고, 같으면 앞의 것, 기타는 다른 그룹이 없을 때만", () => {
  assert.equal(trackGenreGroup(["alternative rock", "j-rock", "post-hardcore", "rock"]), "jpop");
  assert.equal(
    trackGenreGroup([
      { name: "k-pop", count: 13 },
      { name: "rock", count: 8 },
      { name: "ballad", count: 1 },
    ]),
    "kpop",
  );
  assert.equal(
    trackGenreGroup([
      { name: "korean ballad", count: 2 },
      { name: "k-pop", count: 2 },
    ]),
    "ballad",
  );
  assert.equal(
    trackGenreGroup([
      { name: "dance-pop", count: 1 },
      { name: "alternative rock", count: 3 },
      { name: "pop", count: 1 },
    ]),
    "rock",
  );
  assert.equal(trackGenreGroup(["pop", "rock"]), "pop");
  assert.equal(trackGenreGroup(["Instrumental", "pop"]), "pop");
  assert.equal(trackGenreGroup(["Instrumental"]), "other");
  assert.equal(trackGenreGroup([]), null);
});
