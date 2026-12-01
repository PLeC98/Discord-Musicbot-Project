// src/rules/recap-card-content.ts: 리캡 카드에는 1위 곡이 맨 앞인 곡 다섯, 가수 다섯, 1위 장르가 들어가고, 큰 칸과 주변 그림, 숫자 칸, 색을 뽑을 그림을 카드 그림과 화면이 같은 차례로 고른다

import { test } from "node:test";
import assert from "node:assert/strict";
import { cardArts, cardStats, recapCardContent, seedArtOf } from "../../src/rules/recap-card-content.ts";
import type { Recap, RecapEntry } from "../../src/rules/listening-recap.ts";

const entry = (key: string, thumbnail: string | null = `art:${key}`): RecapEntry => ({ key, title: key, artists: [], uploader: null, platform: null, thumbnail, confirmed: true, plays: 1, heardMs: 1000, days: 1, keys: [key] });

function recap(over: { songs?: RecapEntry[]; top?: RecapEntry | null; broadcast?: RecapEntry | null; opened?: boolean; summaryTop?: RecapEntry | null; topArtist?: RecapEntry | null } = {}): Recap {
  const top = over.top === undefined ? entry("s1") : over.top;
  const songs = over.songs ?? [entry("s1"), entry("s2"), entry("s3", null), entry("s4"), entry("s5"), entry("s6")];
  return {
    version: 3,
    opened: over.opened ?? true,
    heardMs: 1,
    needMs: 0,
    chapters: [
      { kind: "songs", cards: [...(top ? [{ kind: "topSong" as const, entry: top, share: 0.2, bestDay: null }] : []), { kind: "songs", entries: songs.map((e) => ({ ...e, move: null })) }, { kind: "channels", entries: [entry("c1"), entry("s2")] }] },
      { kind: "artists", cards: [{ kind: "artists", entries: [entry("a1"), entry("a2")].map((e) => ({ ...e, move: null })) }] },
      {
        kind: "facets",
        cards: [
          {
            kind: "genres",
            shares: {
              shares: [
                { key: "other", heardMs: 0, plays: 0 },
                { key: "jpop", heardMs: 5, plays: 1 },
              ],
              coverage: 1,
              unknownMs: 0,
            },
          },
        ],
      },
      { kind: "outro", cards: [{ kind: "summary", heardMs: 3_600_000, plays: 10, days: 3, topSong: over.summaryTop === undefined ? top : over.summaryTop, topArtist: over.topArtist ?? null, topBroadcast: over.broadcast ?? null, personality: null }] },
    ],
  } as Recap;
}

test("1위 곡이 맨 앞이고 겹치지 않는 곡 다섯, 가수, 값이 있는 1위 장르", () => {
  const c = recapCardContent(recap({ top: entry("s3", null) }))!;
  assert.deepEqual(
    c.songs.map((e) => e.key),
    ["s3", "s1", "s2", "s4", "s5"],
  );
  assert.deepEqual(
    c.artists.map((e) => e.key),
    ["a1", "a2"],
  );
  assert.equal(c.genre, "jpop");
  assert.equal(recapCardContent(recap({ opened: false })), null, "열리지 않은 리캡");
});

test("다른 그림: 첫 칸은 1위 방송, 이어 곡 그림과 겹치지 않는 리캡의 다른 그림", () => {
  const c = recapCardContent(recap({ broadcast: entry("b1") }))!;
  assert.equal(c.extraArts[0], "art:b1");
  assert.ok(c.extraArts.includes("art:c1"));
  assert.ok(!c.extraArts.slice(1).some((a) => a === "art:s2"), "곡 그림은 다시 싣지 않는다");
});

test("큰 칸은 1위 곡 그림(곡이 없으면 1위 방송), 주변은 나머지 곡 그림에 다른 그림을 이어 붙여 둘까지", () => {
  assert.deepEqual(cardArts(["a", null, "c", "d", "e"], ["b", "x"], true), { hero: "a", around: ["c", "d"] });
  assert.deepEqual(cardArts(["a", null], ["b", "x", "y"], true), { hero: "a", around: ["x", "y"] });
  assert.deepEqual(cardArts([], ["b", "x"], false), { hero: "b", around: ["x"] });
  assert.equal(seedArtOf([null, "b"], ["c"]), "b");
  assert.equal(seedArtOf([null], [null, "c"]), "c");
  assert.equal(seedArtOf([null], [null]), null);
});

test("숫자 칸: 들은 시간(한 시간 미만은 분), 재생 수, 1위 장르가 없으면 들은 날", () => {
  const name = (key: string) => key.toUpperCase();
  assert.deepEqual(cardStats({ heardMs: 4321 * 3_600_000, plays: 123456, days: 3, genre: "jpop" }, name), [
    { kind: "heard", value: "4,321", unit: "hours" },
    { kind: "plays", value: "123,456", unit: "times" },
    { kind: "genre", value: "JPOP", unit: null },
  ]);
  assert.deepEqual(cardStats({ heardMs: 5.5 * 3_600_000, plays: 0, days: 2, genre: null }, name), [
    { kind: "heard", value: "5.5", unit: "hours" },
    { kind: "days", value: "2", unit: "days" },
  ]);
  assert.deepEqual(cardStats({ heardMs: 30 * 60_000, plays: 1, days: 0, genre: null }, name), [
    { kind: "heard", value: "30", unit: "minutes" },
    { kind: "plays", value: "1", unit: "times" },
  ]);
});

test("곡 목록이 없으면 큰 칸에 요약의 1위 곡, 없으면 1위 방송, 그것도 없으면 1위 가수를 넣고 그 그림을 다른 그림의 첫 칸으로 쓴다", () => {
  const noList = { top: null, songs: [] };
  const song = recapCardContent(recap({ ...noList, summaryTop: entry("t1"), broadcast: entry("b1"), topArtist: entry("a9") }))!;
  assert.equal(song.lead?.kind, "song");
  assert.equal(song.extraArts[0], "art:t1");
  const broadcast = recapCardContent(recap({ ...noList, summaryTop: null, broadcast: entry("b1"), topArtist: entry("a9") }))!;
  assert.equal(broadcast.lead?.kind, "broadcast");
  assert.equal(broadcast.extraArts[0], "art:b1");
  const artist = recapCardContent(recap({ ...noList, summaryTop: null, topArtist: entry("a9") }))!;
  assert.equal(artist.lead?.kind, "artist");
  assert.equal(artist.extraArts[0], "art:a9");
  assert.equal(recapCardContent(recap())?.lead, null, "곡 목록이 있으면 큰 칸은 첫 줄");
});
