// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/ui/recap-panel.ts: /recap 패널. 이미지 보기는 가로 리캡 이미지만(글 없이), 상세 보기는 장마다 한 페이지 글과 장 넘기기, 기간 종류 버튼과 그 종류의 기간 메뉴, 선으로 가른 조작 칸의 순서,
// 열리지 않은 리캡과 기록이 꺼져 있을 때의 안내, 채널에 올린 리캡(조작 없이). 가장 빽빽한 장도 디스코드의 한도(컴포넌트 40개, 글 4000자, custom_id 100자) 안이다

import { test } from "node:test";
import assert from "node:assert/strict";
import { textFor } from "../../src/ui/text/index.ts";
import config from "../../src/config/index.ts";
import { recapPanel, type RecapView } from "../../src/ui/recap-panel.ts";
import { icon } from "../../src/ui/icons.ts";
import type { Recap, RecapEntry, RankedEntry } from "../../src/rules/listening-recap.ts";

const KO = textFor("ko");
const HOUR = 3_600_000;
const entry = (title: string, artist: string, plays: number, thumbnail: string | null = null): RecapEntry => ({ key: `song:${title}`, title, artists: [artist], uploader: null, platform: null, thumbnail, confirmed: true, plays, heardMs: plays * 200_000, days: 3, keys: [`yt:${title}`] });
const ranked = (e: RecapEntry, move: RankedEntry["move"] = null): RankedEntry => ({ ...e, move });
const open: Recap = {
  opened: true,
  heardMs: 5 * HOUR,
  needMs: 0,
  chapters: [
    { kind: "intro", cards: [{ kind: "total", heardMs: 5 * HOUR, plays: 90, days: 10, longestStreak: 4, before: { heardMs: 4 * HOUR, plays: 70, days: 8 }, first: null }] },
    {
      kind: "songs",
      cards: [
        { kind: "topSong", entry: entry("残響散歌", "Aimer", 30, "https://i.ytimg.com/vi/aaaaaaaaaaa/hqdefault.jpg"), share: 0.25, bestDay: null },
        { kind: "songs", entries: [ranked(entry("残響散歌", "Aimer", 30), 2), ranked(entry("アイドル", "YOASOBI", 20), "new"), ranked(entry("唱", "Ado", 10), -1), ranked(entry("紅蓮華", "LiSA", 8), "re"), ranked(entry("廻廻奇譚", "Eve", 6), 0)], charted: true },
      ],
    },
    { kind: "habits", cards: [{ kind: "personality", type: "night", value: 0.5, metrics: { night: 0.5 } }] },
    { kind: "outro", cards: [{ kind: "summary", heardMs: 5 * HOUR, plays: 90, days: 10, topSong: null, topArtist: null, topBroadcast: null, personality: "night" }] },
  ],
};
const view = (over: Partial<RecapView> = {}): RecapView => ({
  scope: "guild",
  mode: "image",
  period: { kind: "month", y: 2026, m: 10 },
  choices: [
    { kind: "month", y: 2026, m: 10 },
    { kind: "month", y: 2026, m: 9 },
  ],
  chapter: null,
  guildId: "g1",
  name: "음악 감상실",
  canSwitch: true,
  canShare: true,
  shared: false,
  recording: true,
  ongoing: false,
  timeZone: "Asia/Seoul",
  recap: open,
  images: [Buffer.from("top"), Buffer.from("list")],
  ...over,
});
const panelOf = (v: RecapView) => recapPanel(KO, v);
const textOf = (v: RecapView) => JSON.stringify(panelOf(v).view.toJSON());

test("이미지 보기: 제목 한 줄과 가로 이미지 둘만 싣고 요약 글을 붙이지 않는다. 기간 종류 버튼, 그 종류의 기간 메뉴, 보기와 범위 바꾸기, 채널에 공유", () => {
  const { files } = panelOf(view());
  assert.deepEqual(
    files.map((f) => f.name),
    ["recap.jpg", "recap-list.jpg"],
  );
  const json = textOf(view());
  for (const part of [`### ${icon("recap")} 음악 감상실 서버 - 2026년 10월 리캡`, "attachment://recap.jpg", "attachment://recap-list.jpg", "recap:kind:guild:image:quarter:month:2026-10", "recap:period:guild:image", "recap:mode:guild:detail:month:2026-10", "recap:scope:me:image:month:2026-10", "recap:share:guild:month:2026-10"]) assert.ok(json.includes(part), part);
  for (const part of ["재생 **", "볼 수 있는 음성 채널"]) assert.ok(!json.includes(part), `글 없음: ${part}`);
});

// 컨테이너 안을 차례대로 적는다: 보이는 구분선은 ---, 글은 그 내용, 버튼과 메뉴 줄은 조작 이름(custom_id의 동작, 링크 버튼은 link)을 띄어 이은 것
function layoutOf(v: RecapView): string[] {
  type Part = { type: number; divider?: boolean; content?: string; custom_id?: string; url?: string; components?: Part[] };
  const parts = (panelOf(v).view.toJSON() as { components: Part[] }).components;
  return parts.map((c) => (c.type === 14 ? (c.divider ? "---" : "space") : c.type === 10 ? (c.content ?? "") : c.type === 1 ? (c.components ?? []).map((b) => (b.url ? "link" : (b.custom_id?.split(":")[1] ?? "?"))).join(" ") : `type${c.type}`));
}

test("상세 보기의 조작: 페이지 칸(장 메뉴, 이전, 비활성 페이지 번호, 다음, 범위, 공유), 기간 칸(종류 버튼, 기간 메뉴), 보기 칸(이미지로 보기, 대시보드)을 선으로 가른다", () => {
  const tail = layoutOf(view({ mode: "detail", chapter: "songs" })).slice(-8);
  assert.deepEqual(tail.slice(0, 7), ["---", "chapter", "prev page next scope share", "---", "kind kind kind", "period", "---"]);
  assert.match(tail[7] ?? "", /^mode( link)?$/);
  const page = textOf(view({ mode: "detail", chapter: "songs" })).match(/\{[^{}]*"custom_id":"recap:page:[^{}]*\}/)?.[0] ?? "";
  assert.ok(page.includes('"label":"2/3"') && page.includes('"disabled":true'), page);
  const first = layoutOf(view({ mode: "detail" }));
  assert.equal(first[first.indexOf("prev page next scope share") + 1], "-# 볼 수 있는 음성 채널에서 들은 것만 집계해요.", "집계 안내는 첫 페이지의 버튼 줄 아래");
});

test("이미지 보기와 열리지 않은 리캡의 조작: 페이지 칸이 없어 범위 바꾸기와 공유는 보기 칸에 둔다", () => {
  const image = layoutOf(view()).slice(-5);
  assert.deepEqual(image.slice(0, 4), ["---", "kind kind kind", "period", "---"]);
  assert.match(image[4] ?? "", /^mode scope share( link)?$/);
  const closed = layoutOf(view({ recap: { opened: false, heardMs: HOUR, needMs: HOUR, chapters: [] } })).slice(-2);
  assert.equal(closed[0], "---");
  assert.match(closed[1] ?? "", /^scope( link)?$/);
});

test("이미지 보기에서 이미지를 그리지 못하면 제목 한 줄만 남긴다", () => {
  const { files } = panelOf(view({ images: null }));
  assert.equal(files.length, 0);
  assert.ok(textOf(view({ images: null })).includes(`### ${icon("recap")} 음악 감상실 서버 - 2026년 10월 리캡`));
});

test("제목: 서버 리캡은 서버 이름 뒤에 서버를 붙이되 이름이 서버로 끝나면 붙이지 않고, 내 리캡은 사람 이름을 쓰고, 끝나지 않은 기간에는 (지금까지)를 붙인다. 이름의 마크다운은 서식으로 바꾸지 않고 글자 그대로 둔다", () => {
  assert.ok(textOf(view({ name: "우리 서버" })).includes(`### ${icon("recap")} 우리 서버 - 2026년 10월 리캡`));
  assert.ok(textOf(view({ scope: "me", name: "철수", ongoing: true })).includes(`### ${icon("recap")} 철수 - 2026년 10월 리캡 (지금까지)`));
  assert.ok(textOf(view({ scope: "me", name: "**철수**" })).includes(`### ${icon("recap")} \\\\*\\\\*철수\\\\*\\\\* - 2026년 10월 리캡`));
  for (const mode of ["detail", "image"] as const) assert.ok(textOf(view({ mode, recap: { opened: false, heardMs: HOUR, needMs: HOUR, chapters: [] } })).includes(`### ${icon("recap")} 음악 감상실 서버 - 2026년 10월 리캡`), `열리지 않은 리캡 ${mode}`);
  assert.ok(textOf(view({ mode: "detail", chapter: "songs" })).includes(`### ${icon("recap")} 음악 감상실 서버 - 2026년 10월 리캡`), "상세 보기");
});

test("상세 보기: 장마다 한 페이지(요약 장은 빼고), 첫 장은 청취 시간과 이전 기간 비교, 장 메뉴와 이전, 다음", () => {
  const { files } = panelOf(view({ mode: "detail" }));
  assert.equal(files.length, 0, "상세 보기에는 첨부가 없다");
  const first = textOf(view({ mode: "detail" }));
  for (const part of ["**5시간**", "재생 **90번**, 들은 날 **10일**, 최장 4일 연속", "지난달보다 25% 늘었어요", "1/3", "recap:chapter:guild:month:2026-10", "recap:next:guild:songs:month:2026-10", "recap:mode:guild:image:month:2026-10", "볼 수 있는 음성 채널에서 들은 것만 집계해요."]) assert.ok(first.includes(part), part);
  assert.ok(!first.includes('"value":"outro"'), "요약 장은 이미지 보기가 맡는다");
  const songs = textOf(view({ mode: "detail", chapter: "songs" }));
  for (const part of ["**가장 많이 들은 곡** 残響散歌 - Aimer", "청취 시간의 25%", "https://i.ytimg.com/vi/aaaaaaaaaaa/hqdefault.jpg", "1. 残響散歌 - Aimer (30번) [↑2]", "2. アイドル - YOASOBI (20번) [NEW]", "3. 唱 - Ado (10번) [↓1]", "4. 紅蓮華 - LiSA (8번) [RE]", "5. 廻廻奇譚 - Eve (6번) [–]", "2/3", "recap:prev:guild:intro:month:2026-10", "recap:next:guild:habits:month:2026-10"]) assert.ok(songs.includes(part), part);
  assert.ok(textOf(view({ mode: "detail", chapter: "habits" })).includes("밤에 듣는 편"));
});

test("열리지 않은 리캡과 꺼진 기록은 안내 글을 적고, 보기 바꾸기와 채널에 공유를 달지 않는다", () => {
  const closed = textOf(view({ recap: { opened: false, heardMs: HOUR, needMs: HOUR, chapters: [] } }));
  assert.ok(closed.includes("아직 리캡을 만들 만큼 듣지 않았어요."));
  assert.ok(!closed.includes("recap:share") && !closed.includes("recap:mode"));
  const off = textOf(view({ recording: false, recap: { opened: false, heardMs: 0, needMs: HOUR, chapters: [] } }));
  assert.ok(off.includes("이 서버는 청취 기록이 꺼져 있어요."));
  assert.ok(!off.includes("recap:period"), "기록이 꺼져 있으면 기간을 고르지 않는다");
  assert.ok(!off.includes("privacy:on"), "서버 리캡에는 내 기록 켜기를 달지 않는다");
});

test("내 기록이 꺼진 리캡: 무엇을 기록하는지 적고, 범위 바꾸기 옆에 /privacy의 사용 설정과 같은 켜기 버튼을 단다. 기록이 켜져 있으면 버튼을 달지 않는다", () => {
  const none = { opened: false, heardMs: 0, needMs: HOUR, chapters: [] };
  const off = view({ scope: "me", name: "철수", recording: false, recap: none });
  const shown = textOf(off);
  assert.ok(shown.includes(`내 청취 기록이 꺼져 있어요.\\n${KO.privacy.panel().about}`), shown);
  assert.deepEqual(layoutOf(off).slice(-2), ["---", "scope on"]);
  assert.ok(shown.includes('"custom_id":"privacy:on:recap:image:month:2026-10"'));
  assert.deepEqual(layoutOf(view({ scope: "me", canSwitch: false, recording: false, recap: none })).slice(-1), ["on"], "DM에서는 켜기 버튼만");
  assert.ok(!textOf(view({ scope: "me", recap: none })).includes("privacy:on"), "기록이 켜져 있고 아직 덜 들었을 때는 켜기 버튼을 달지 않는다");
});

test("채널에 올린 리캡은 조작 없이 이미지와 집계한 채널의 기준만. 내 리캡도 서버 안에서는 올릴 수 있고 DM에서는 달지 않는다", () => {
  const shared = textOf(view({ shared: true }));
  assert.ok(!shared.includes("recap:"), "조작 없음");
  assert.ok(shared.includes("이 채널을 보는 사람 모두가 볼 수 있는 음성 채널의 기록만 담았어요."));
  assert.ok(textOf(view({ scope: "me" })).includes("recap:share:me:month:2026-10"), "내 리캡");
  assert.ok(!textOf(view({ scope: "me", canShare: false })).includes("recap:share"), "DM");
  assert.ok(textOf(view({ scope: "me", shared: true, name: "철수", images: null })).includes(`### ${icon("recap")} 철수 - 2026년 10월 리캡`));
});

// 메시지 안의 컴포넌트 수(컨테이너와 그 안의 것까지)
function countComponents(node: unknown): number {
  if (!node || typeof node !== "object") return 0;
  const one = node as { type?: number; components?: unknown[]; accessory?: unknown };
  return (one.type ? 1 : 0) + (one.components ?? []).reduce<number>((n, c) => n + countComponents(c), 0) + (one.accessory ? countComponents(one.accessory) : 0);
}
// 글 컴포넌트의 글자 수 합
function textLength(node: unknown): number {
  if (!node || typeof node !== "object") return 0;
  const one = node as { type?: number; content?: string; components?: unknown[]; accessory?: unknown };
  return (one.type === 10 ? (one.content ?? "").length : 0) + (one.components ?? []).reduce<number>((n, c) => n + textLength(c), 0);
}
function customIds(node: unknown, out: string[] = []): string[] {
  if (!node || typeof node !== "object") return out;
  const one = node as { custom_id?: string; components?: unknown[]; accessory?: unknown };
  if (one.custom_id) out.push(one.custom_id);
  for (const c of one.components ?? []) customIds(c, out);
  return out;
}

test("가장 빽빽한 장(카드가 다 있고 이름이 아주 긴 줄 다섯씩)도 컴포넌트 40개, 글 4000자, custom_id 100자 안이다", () => {
  const long = (i: number) => entry(`${"아주 긴 곡 제목 ".repeat(20)}${i}`, `${"가수 이름 ".repeat(20)}${i}`, 50 - i, "https://i.ytimg.com/vi/aaaaaaaaaaa/hqdefault.jpg");
  const five = [1, 2, 3, 4, 5].map(long);
  const dense: Recap = {
    ...open,
    chapters: [
      { kind: "intro", cards: [{ kind: "total", heardMs: 500 * HOUR, plays: 99999, days: 365, longestStreak: 200, before: { heardMs: 400 * HOUR, plays: 1, days: 1 }, first: { at: Date.UTC(2026, 0, 1), entry: long(0) } }] },
      {
        kind: "songs",
        cards: [
          { kind: "topSong", entry: long(0), share: 0.2, bestDay: { day: 20000, plays: 30 } },
          { kind: "songs", entries: five.map((e) => ranked(e, 3)), charted: true },
          { kind: "newSongs", entries: five },
          { kind: "onlyOnce", count: 1234, entries: five },
          { kind: "autoplayFound", entries: five },
          { kind: "mine", entries: five },
        ],
      },
      {
        kind: "artists",
        cards: [
          { kind: "topArtist", entry: long(0), share: 0.3, topMonths: 9, calendar: null },
          { kind: "artists", entries: five.map((e) => ranked(e, "new")), charted: false },
          { kind: "newArtists", entries: five },
          { kind: "faded", entries: five.map((e, i) => ({ title: e.title ?? "", rank: i + 1 })) },
          { kind: "artistMonths", months: Array.from({ length: 12 }, (_, i) => ({ m: i + 1, artist: `${"가수 ".repeat(30)}${i}`, plays: 10 })) },
        ],
      },
      {
        kind: "broadcasts",
        cards: [
          { kind: "broadcasts", entries: five },
          { kind: "channels", entries: five },
        ],
      },
      {
        kind: "habits",
        cards: [
          { kind: "personality", type: "repeat", value: 0.6, metrics: { repeat: 0.6 } },
          { kind: "busiest", day: 20000, people: 6, hour: 21, song: long(0) },
          {
            kind: "milestones",
            items: [
              { what: "plays", value: 1000, at: Date.UTC(2026, 5, 1) },
              { what: "hours", value: 100, at: Date.UTC(2026, 6, 1) },
              { what: "songs", value: 500, at: Date.UTC(2026, 7, 1) },
            ],
          },
        ],
      },
      {
        kind: "together",
        cards: [
          { kind: "together", togetherMs: 40 * HOUR, share: 0.4 },
          {
            kind: "awards",
            awards: [
              { kind: "crowd", entry: long(0), value: 12 },
              { kind: "dawn", entry: long(1), value: 9 },
              { kind: "finished", entry: long(2), value: 7 },
            ],
          },
        ],
      },
    ],
  };
  for (const chapter of ["intro", "songs", "artists", "broadcasts", "habits", "together"] as const) {
    const json = panelOf(view({ mode: "detail", chapter, recap: dense, ongoing: true, name: "긴 서버 이름 ".repeat(15) })).view.toJSON();
    assert.ok(countComponents(json) <= 40, `${chapter} 컴포넌트 ${countComponents(json)}`);
    assert.ok(textLength(json) <= 4000, `${chapter} 글 ${textLength(json)}`);
    for (const id of customIds(json)) assert.ok(id.length <= 100, id);
  }
});

test("대시보드에서 보기 링크는 패널이 보여 주는 리캡(서버나 나)의 그 기간을 연다", () => {
  const saved = config.dashboard.url;
  config.dashboard.url = "https://music.example.com";
  try {
    assert.ok(textOf(view({ period: { kind: "quarter", y: 2026, q: 3 } })).includes("https://music.example.com/servers/g1/recap?period=quarter%3A2026-3"));
    assert.ok(textOf(view({ scope: "me", guildId: null })).includes("https://music.example.com/me/recap?period=month%3A2026-10"));
  } finally {
    config.dashboard.url = saved;
  }
});
