// dashboard/src/utils/recap-story.ts: 이야기의 쪽 차례, 맞히기를 넣는 조건, 공개 전 1위 곡 그림이 새지 않는 것, 그림 잇기

import { test } from "node:test";
import assert from "node:assert/strict";
import { pageArts, storyPages, type StoryPage } from "../../../dashboard/src/utils/recap-story.ts";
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
    { kind: "outro", cards: [{ kind: "summary", heardMs: 9e6, plays: 50, days: 9, topSong: entry("s0"), topArtist: null, topBroadcast: null, personality: null }] },
  ];
}
const kinds = (pages: StoryPage[]) => pages.map((p) => p.kind);

test("표지, 들은 시간, 곡 장 제목, 맞히기, 공개, 목록, 요약, 끝 차례. 맞히기 보기는 넷이고 답이 그 안에 있다", () => {
  const pages = storyPages(chapters(5), "https://guild/icon");
  assert.deepEqual(kinds(pages), ["cover", "total", "chapter", "quiz", "reveal", "card", "card", "end"]);
  const quiz = pages.find((p) => p.kind === "quiz");
  assert.ok(quiz && quiz.kind === "quiz");
  assert.equal(quiz.options.length, 4);
  assert.ok(quiz.options.some((o) => o.key === quiz.answer));
  assert.equal(quiz.ms, null, "답을 고를 때까지 넘기지 않는다");
});

test("곡이 넷보다 적으면 맞히기 없이 바로 공개한다", () => {
  assert.deepEqual(kinds(storyPages(chapters(3), null)), ["cover", "total", "chapter", "reveal", "card", "card", "end"]);
});

test("공개 전 쪽은 1위 곡 그림을 쓰지 않는다(첫 곡이 1위 곡이어도). 공개부터는 쓴다", () => {
  const pages = storyPages(chapters(5, "s0"), "https://guild/icon");
  const arts = pageArts(pages);
  const reveal = pages.findIndex((p) => p.kind === "reveal");
  arts.slice(0, reveal).forEach((art, i) => assert.notEqual(art, "https://art/s0", `${i}번째 쪽(${pages[i]?.kind})`));
  assert.equal(arts[reveal], "https://art/s0");
});

test("그림이 없는 쪽(장 제목)은 앞 쪽의 그림을 이어 간다", () => {
  const pages = storyPages(chapters(5), "https://guild/icon");
  const arts = pageArts(pages);
  const chapter = pages.findIndex((p) => p.kind === "chapter");
  assert.equal(arts[chapter], arts[chapter - 1]);
  assert.equal(arts[0], "https://guild/icon");
  assert.equal(arts[1], "https://art/first");
});
