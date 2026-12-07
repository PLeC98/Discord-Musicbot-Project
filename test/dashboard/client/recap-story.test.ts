// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// dashboard/src/utils/recap-story.ts: 이야기의 페이지 차례(장 제목 페이지 없이 카드마다 한 페이지, 1위 곡은 맞히기와 공개가 한 페이지), 맞히기를 넣는 조건, 공개 전에는 1위 곡의 앨범 아트와 소리가 나오지 않는 것, 잇는 값

import { test } from "node:test";
import assert from "node:assert/strict";
import { QUIZ_MS, STORY_MS, carried, storyPages, type StoryPage } from "../../../dashboard/src/utils/recap-story.ts";
import type { RecapChapter, RecapEntry } from "../../../src/rules/listening-recap.ts";

const entry = (key: string, thumbnail: string | null = `https://art/${key}`): RecapEntry => ({ key, title: key, artists: [], uploader: null, thumbnail, plays: 3, heardMs: 600_000, confirmed: true, keys: [key] }) as unknown as RecapEntry;
const ranked = (keys: string[]) => keys.map((k, i) => ({ ...entry(k), move: i === 0 ? 0 : null }));

function chapters(songCount: number, firstKey = "first"): RecapChapter[] {
  const songs = Array.from({ length: songCount }, (_, i) => `s${i}`);
  return [
    { kind: "intro", cards: [{ kind: "total", heardMs: 9e6, plays: 50, days: 9, longestStreak: 3, before: null, first: { at: 0, entry: entry(firstKey) } }] },
    {
      kind: "songs",
      cards: [
        { kind: "topSong", entry: entry("s0"), share: 0.2, bestDay: null },
        { kind: "songs", entries: ranked(songs) },
      ] as never,
    },
    { kind: "habits", cards: [{ kind: "personality", type: "repeat", value: 0.5, metrics: {} }] },
    { kind: "outro", cards: [{ kind: "summary", heardMs: 9e6, plays: 50, days: 9, topSong: entry("s0"), topArtist: null, topBroadcast: null, personality: "repeat" }] },
  ];
}
const kinds = (pages: StoryPage[]) => pages.map((p) => p.kind);

test("표지, 청취 시간, 1위 곡(맞히기와 공개가 한 페이지), 목록, 성향, 요약 차례(장 제목 페이지는 없고 마지막 요약이 끝을 겸한다). 맞히기 보기는 넷이고 답이 그 안에 있다", () => {
  const pages = storyPages(chapters(5), "https://guild/icon");
  assert.deepEqual(kinds(pages), ["cover", "total", "top", "ranks", "personality", "summary"]);
  const top = pages.find((p) => p.kind === "top");
  assert.ok(top && top.kind === "top" && top.quiz);
  assert.equal(top.quiz.options.length, 4);
  assert.ok(top.quiz.options.some((o) => o.key === top.quiz?.answer));
  assert.equal(top.ms, QUIZ_MS + STORY_MS.top, "맞히기 시간이 지나면 공개하고, 공개 길이 뒤에 넘긴다");
  assert.equal(top.clip, "s0", "공개부터 까는 1위 곡(맞히기 동안은 화면이 앞 페이지의 곡을 잇는다)");
});

test("곡이 넷보다 적으면 맞히기 없이 1위 곡 페이지를 공개로 시작한다", () => {
  const pages = storyPages(chapters(3), null);
  assert.deepEqual(kinds(pages), ["cover", "total", "top", "ranks", "personality", "summary"]);
  const top = pages.find((p) => p.kind === "top");
  assert.ok(top && top.kind === "top");
  assert.deepEqual([top.quiz, top.ms], [null, STORY_MS.top]);
});

test("1위 곡 페이지 앞의 페이지는 1위 곡의 앨범 아트와 소리를 쓰지 않는다(첫 곡이 1위 곡이어도). 1위 곡 페이지부터는 쓴다(맞히기 동안 앨범 아트는 화면이 가린다). 곡 목록 페이지는 1위가 아닌 곡을 깐다", () => {
  const pages = storyPages(chapters(5, "s0"), "https://guild/icon");
  const reveal = pages.findIndex((p) => p.kind === "top");
  const arts = carried(
    pages.map((p) => p.art),
    null as string | null,
  );
  arts.slice(0, reveal).forEach((art, i) => assert.notEqual(art, "https://art/s0", `${i}번째 페이지(${pages[i]?.kind})`));
  assert.equal(pages[1]?.clip, undefined, "첫 곡이 1위 곡이면 청취 시간 페이지는 1위 곡을 깔지 않는다");
  assert.equal(arts[reveal], "https://art/s0");
  assert.equal(pages.find((p) => p.kind === "ranks")?.clip, "s1");
});

test("곡 고르기: 공개 전에는 1위 곡이 없고, 바로 앞 페이지와 같은 곡은 잇기로만, 앞 페이지를 잇던 페이지도 아직 안 쓴 곡을 받고, 끝 페이지는 첫 곡을 다시", () => {
  const playable = new Set(["first", "s0", "s1", "s2", "s3", "s4"]);
  const pages = storyPages(chapters(5), null, 1, playable);
  const clips = carried(
    pages.map((p) => p.clip),
    null as string | null,
  );
  const reveal = pages.findIndex((p) => p.kind === "top");
  clips.slice(0, reveal).forEach((clip, i) => assert.ok(clip !== "s0", `${i}번째 페이지(${pages[i]?.kind})`));
  const body = clips.slice(1, -1);
  body.forEach((clip, i) => {
    if (i > 0 && clip === body[i - 1]) return;
    assert.ok(!body.slice(0, i).includes(clip), `${pages[i + 1]?.kind} 의 곡 ${String(clip)} 이 앞에서 울렸다`);
  });
  assert.equal(pages.find((p) => p.kind === "personality")?.clip !== undefined, true, "성향 페이지(잇던 페이지)도 곡을 받는다");
  const last = pages.at(-1);
  assert.ok(last?.kind === "summary" && last.last && last.ms === null, "마지막 요약이 머무는 끝");
  assert.equal(last.clip, "first", "끝은 첫 곡");
});

test("곡 고르기: 소리가 없는 곡은 남는 곡으로 바꾸고, 남는 곡이 없으면 앞 페이지를 잇는다", () => {
  const pages = storyPages(chapters(5), null, 1, new Set(["s0"]));
  assert.equal(pages.find((p) => p.kind === "total")?.clip, undefined, "첫 곡은 소리가 없고 남는 곡도 없다");
  assert.equal(pages.find((p) => p.kind === "ranks")?.clip, undefined, "남는 곡이 없어 앞 페이지의 1위 곡을 잇는다");
});

test("잇는 값: undefined 는 앞의 것을 잇는다", () => {
  assert.deepEqual(carried(["a", undefined, null, undefined, "b"], "x"), ["a", "a", null, null, "b"]);
});

test("방송 페이지 바로 뒤의 채널은 방송 페이지 아래에 붙어 한 페이지가 된다(채널만 있으면 따로 한 페이지)", () => {
  const list = (prefix: string) => [entry(`${prefix}1`), entry(`${prefix}2`)];
  const both = storyPages(
    [
      {
        kind: "broadcasts",
        cards: [
          { kind: "broadcasts", entries: list("b") },
          { kind: "channels", entries: list("c") },
        ],
      },
    ],
    null,
  );
  assert.deepEqual(kinds(both), ["cover", "ranks", "end"]);
  const page = both[1];
  assert.ok(page?.kind === "ranks" && page.card.kind === "broadcasts" && page.also?.kind === "channels");
  const alone = storyPages([{ kind: "broadcasts", cards: [{ kind: "channels", entries: list("c") }] }], null);
  assert.deepEqual(kinds(alone), ["cover", "ranks", "end"]);
  assert.ok(alone[1]?.kind === "ranks" && alone[1].card.kind === "channels");
});

test("1위 가수 페이지 뒤의 상위 가수, 장르 페이지 뒤의 연대는 앞 페이지에 붙고, 한 줄뿐인 모음은 페이지를 내지 않는다", () => {
  const shares = { coverage: 1, unknownMs: 0, shares: [{ key: "pop", heardMs: 10, plays: 1 }] };
  const pages = storyPages(
    [
      {
        kind: "songs",
        cards: [
          { kind: "newSongs", entries: [entry("n1")] },
          { kind: "autoplayFound", entries: [entry("a1"), entry("a2")] },
        ],
      },
      {
        kind: "artists",
        cards: [
          { kind: "topArtist", entry: entry("artist:a"), share: 0.3, topMonths: null, calendar: null },
          { kind: "artists", entries: ranked(["artist:a", "artist:b"]) },
        ],
      },
      {
        kind: "facets",
        cards: [
          { kind: "genres", shares },
          { kind: "decades", shares },
        ],
      },
    ] as never,
    null,
  );
  assert.deepEqual(kinds(pages), ["cover", "collection", "artist", "bars", "end"]);
  const artist = pages[2];
  assert.ok(artist?.kind === "artist" && artist.ranks?.kind === "artists");
  const bars = pages[3];
  assert.ok(bars?.kind === "bars" && bars.card.kind === "genres" && bars.also?.kind === "decades");
});
