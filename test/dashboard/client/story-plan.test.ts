// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// dashboard/src/utils/story-plan.ts: 1위 곡은 공개 박자 전 어느 장면에도(그림, 소리, 목록의 곡, 미끼) 나오지 않고, 1위 곡이 주인공인 장면은 공개 뒤로 간다. 소리가 없는 곡은 깔지 않는다. 장면 차례는 순위 공개 뒤에 숨은 주인공, 가수, 함께, 요약

import { test } from "node:test";
import assert from "node:assert/strict";
import { beatClips, storyScenes, type StoryScene } from "../../../dashboard/src/utils/story-plan.ts";
import type { RecapChapter, RecapEntry } from "../../../src/rules/listening-recap.ts";
import type { ClipSong, RecapExtras } from "../../../src/rules/recap-extras.ts";

const DAY = 86_400_000;
const START = Date.UTC(2026, 9, 1);
const art = (key: string) => `https://art/${key}`;
const entry = (key: string, plays = 3): RecapEntry => ({ key, title: key, artists: [], uploader: null, thumbnail: art(key), plays, heardMs: plays * 200_000, confirmed: true, keys: [key] }) as unknown as RecapEntry;
const clip = (key: string): ClipSong => ({ key, title: key, artist: null, thumbnail: art(key) });
const SONGS = ["s0", "s1", "s2", "s3", "s4", "s5"];

// 첫 곡과 마일스톤 하나가 1위 곡(s0)이고, 1위 곡의 다른 영상(s0-alt)이 내가 넣은 곡(같은 재생 항목)과 앨범 아트 벽(다른 키, 같은 곡)에 있다
function chapters(): RecapChapter[] {
  return [
    {
      kind: "intro",
      cards: [
        { kind: "total", heardMs: 9e6, plays: 60, days: 20, longestStreak: 3, before: null, first: { at: START + DAY, entry: entry("s0") } },
        {
          kind: "milestones",
          items: [
            { what: "plays", value: 50, at: START + 3 * DAY },
            { what: "hours", value: 10, at: START + 5 * DAY },
          ],
        },
      ],
    },
    {
      kind: "songs",
      cards: [
        { kind: "topSong", entry: entry("s0", 20), share: 0.3, bestDay: null },
        { kind: "songs", entries: SONGS.map((k, i) => ({ ...entry(k, 20 - i * 3), move: null })) },
      ],
    },
    { kind: "together", cards: [{ kind: "mine", entries: [{ ...entry("s0-alt"), keys: ["s0"] }, ...["s3", "s4", "s5"].map((k) => entry(k))] }] },
    { kind: "outro", cards: [{ kind: "summary", heardMs: 9e6, plays: 60, days: 20, topSong: entry("s0"), topArtist: null, topBroadcast: null, personality: "repeat" }] },
  ] as unknown as RecapChapter[];
}

function extras(): RecapExtras {
  return {
    genreSongs: {},
    wall: ["s0-alt", "s3", "s4", "s5", "s6", "s7"].map(clip),
    found: null,
    entries: {},
    artists: {},
    era: { median: null, before: null },
    server: null,
    daily: { start: Math.floor(START / DAY), heardMs: Array.from({ length: 31 }, () => 600_000), topPlays: Array.from({ length: 31 }, () => 1) },
    moments: { "plays:50": { song: clip("s3"), top: false }, "hours:10": { song: null, top: true } },
    decadeSongs: {},
    counts: { songs: 8, artists: 3 },
    recordedBefore: true,
    more: { songs: SONGS.map((k) => ({ key: k, title: k, sub: null, thumbnail: art(k), plays: 3, heardMs: 600_000, song: k })), artists: [], channels: [], broadcasts: [] },
  };
}

const songOf = (key: string) => (key.startsWith("s0") ? "song:s0" : `song:${key}`);
const plan = (playable: string[], index = 3) => storyScenes(chapters(), extras(), { index, playable: new Set(playable), songOf, guild: false, range: [START, START + 31 * DAY], now: START + 40 * DAY });
const ALL = [...SONGS, "s0-alt", "s6", "s7"];

// 공개 박자 전까지의 장면(1위 곡 장면은 첫 박자만)
function beforeReveal(scenes: StoryScene[]) {
  const at = scenes.findIndex((s) => s.kind === "top1");
  assert.ok(at > 0, "1위 곡 장면이 있다");
  return { at, scenes: scenes.slice(0, at) };
}

// 앨범 아트 벽에서 곡을 고르는 출발점이 기간 번호라 여러 번호로 본다
test("공개 박자 전에는 1위 곡과 같은 곡의 다른 영상이 소리로도, 그림으로도, 목록의 곡으로도 나오지 않는다", () => {
  for (let index = 0; index < 8; index++) checkEarly(plan(ALL, index));
});

function checkEarly(scenes: StoryScene[]) {
  const { at, scenes: early } = beforeReveal(scenes);
  const clips = beatClips(scenes);
  clips.slice(0, at).forEach((beats, i) => beats.forEach((k) => assert.ok(k === null || songOf(k) !== "song:s0", `${scenes[i]?.kind} 의 소리 ${k}`)));
  assert.notEqual(songOf(clips[at]?.[0] ?? "x"), "song:s0", "1위 곡 장면의 경쟁 박자");
  assert.equal(clips[at]?.[1], "s0", "공개 박자에 1위 곡을 깐다");
  for (const s of early) {
    assert.notEqual(s.art, art("s0"), `${s.kind} 의 그림`);
    for (const k of s.listen ?? []) assert.ok(k === null || songOf(k) !== "song:s0", `${s.kind} 의 목록 곡 ${k}`);
    for (const r of s.more ?? []) assert.ok(r.song === null || songOf(r.song) !== "song:s0", `${s.kind} 의 더 보기 곡`);
    if ("decoys" in s) assert.ok(!s.decoys.includes(art("s0")), `${s.kind} 의 미끼`);
    if (s.kind === "mine") assert.ok(!s.entries.some((e) => e.key === "s0-alt"), "내가 넣은 곡에서 1위 곡의 다른 영상을 뺀다");
  }
}

test("1위 곡이 주인공인 장면(첫 곡, 그 순간 1위 곡을 듣던 기록)은 가려 두지 않고 공개 뒤로 간다", () => {
  const scenes = plan(ALL);
  const top1 = scenes.findIndex((s) => s.kind === "top1");
  const first = scenes.findIndex((s) => s.kind === "first");
  assert.ok(first > top1, "첫 곡 장면이 공개 뒤");
  const late = scenes.filter((s) => s.kind === "milestones");
  assert.deepEqual(
    late.map((s) => (s.kind === "milestones" ? [s.late, s.items.map((m) => m.what)] : null)),
    [
      [false, ["plays"]],
      [true, ["hours"]],
    ],
  );
  assert.ok(scenes.findIndex((s) => s.kind === "milestones" && s.late) > top1);
});

test("소리가 없는 곡은 깔지 않는다. 장면이 가리키는 곡에 소리가 없으면 조용히 두거나 앞 곡을 잇는다", () => {
  const scenes = plan(["s1", "s2", "s6"]);
  const heard = new Set(beatClips(scenes).flat());
  for (const k of heard) assert.ok(k === null || ["s1", "s2", "s6"].includes(k), `소리 없는 곡 ${k}`);
  const mine = scenes.find((s) => s.kind === "mine");
  assert.ok(mine && mine.clip === undefined, "내가 넣은 곡에 소리가 없으면 앞 곡을 잇는다");
});

test("장면 차례: 순위 공개 뒤에 숨은 주인공, 가수, 함께 들은 장면, 요약이 오고, 가수 카드는 1위 곡도 그 가수의 곡으로 튼다", () => {
  const artist = (key: string) => ({ ...entry(key), key: `artist:${key}` });
  const names = ["a0", "a1", "a2", "a3", "a4"];
  const more: RecapChapter[] = [
    ...chapters().slice(0, 2),
    {
      kind: "artists",
      cards: [
        { kind: "newArtists", entries: [artist("a5")] },
        { kind: "topArtist", entry: artist("a0"), share: 0.3 },
        { kind: "artists", entries: names.map(artist) },
        {
          kind: "awards",
          awards: [
            { kind: "night", entry: entry("s3") },
            { kind: "full", entry: entry("s4") },
          ],
        },
      ],
    } as unknown as RecapChapter,
    ...chapters().slice(2),
  ];
  const ex = extras();
  // 1위 가수의 대표 곡이 1위 곡이다
  ex.artists = Object.fromEntries(names.map((k, i) => [`artist:${k}`, { top: clip(i === 0 ? "s0" : `s${i + 1}`) }])) as unknown as RecapExtras["artists"];
  const scenes = storyScenes(more, ex, { index: 3, playable: new Set(ALL), songOf, guild: false, range: [START, START + 31 * DAY], now: START + 40 * DAY });
  const kinds = scenes.map((s) => s.kind);
  const at = (kind: string) => kinds.indexOf(kind as StoryScene["kind"]);
  for (const kind of ["top1", "award", "trophies", "met", "pack", "roster", "mine", "summary"]) assert.ok(at(kind) >= 0, `${kind} 장면이 있다(${kinds.join(", ")})`);
  const order = ["top1", "award", "trophies", "met", "pack", "roster", "mine", "summary"].map(at);
  assert.deepEqual(
    order,
    [...order].sort((a, b) => a - b),
    kinds.join(", "),
  );
  assert.equal(at("summary"), kinds.length - 1, "요약이 마지막");
  const roster = scenes[at("roster")] as Extract<StoryScene, { kind: "roster" }>;
  assert.equal(roster.listen?.[0], "s0", "1위 가수 줄은 1위 곡을 그대로 튼다");
  const pack = scenes[at("pack")] as Extract<StoryScene, { kind: "pack" }>;
  assert.equal(pack.beatClips?.at(-1), "s0", "팩의 마지막(1위 가수) 카드도");
});
