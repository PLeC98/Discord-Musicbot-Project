// src/rules/name-groups.ts: 이름 짝으로 같은 가수, 같은 곡을 묶고, 대표 키와 표시 이름을 정한다

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { NameGroups, type NameLink } from "../../src/rules/name-groups.ts";
import { judgeTrack } from "../../src/rules/track-info.ts";

const artist = (a: string, b: string, aName: string, bName: string | null, source: NameLink["source"] = "channel"): NameLink => ({ kind: "artist", a, b, aName, bName, source, target: "yt:x" });

test("묶음: 대표 키는 넣는 순서와 상관없고, 표시 이름은 원문 표기가 먼저다", () => {
  const links = [artist("kenshiyonezu", "米津玄師", "Kenshi Yonezu", "米津玄師"), artist("米津玄師", "up:youtube:UC1", "米津玄師", null, "uploader")];
  const a = new NameGroups(links);
  const b = new NameGroups([...links].reverse());
  assert.equal(a.artistKey("Kenshi Yonezu"), a.artistKey("米津玄師"));
  assert.equal(a.artistKey("Kenshi Yonezu"), b.artistKey("Kenshi Yonezu"));
  assert.equal(a.artistName("Kenshi Yonezu"), "米津玄師");
  assert.equal(a.artistName("다른 가수"), "다른 가수", "짝이 없는 이름은 그대로");
});

test("묶음: 곡 제목의 다른 표기는 가수 표기가 달라도 같은 곡으로 모이고, 함께 부른 가수는 글자 순으로 합친다", () => {
  const links: NameLink[] = [artist("redvelvet", "레드벨벳", "Red Velvet", "레드벨벳", "title"), { kind: "song", a: "레드벨벳\u0000러시안룰렛", b: "레드벨벳\u0000russianroulette", aName: "러시안 룰렛", bName: "Russian Roulette", source: "title", target: "yt:y" }];
  const g = new NameGroups(links);
  assert.equal(g.songKey("song", ["Red Velvet"], "Russian Roulette"), g.songKey("song", ["레드벨벳"], "러시안 룰렛"));
  assert.equal(g.songKey("song", ["A", "B"], "곡"), g.songKey("song", ["B", "A"], "곡"));
  assert.notEqual(g.songKey("cover", ["A"], "곡"), g.songKey("song", ["A"], "곡"));
  assert.equal(g.songKey("song", [], "곡"), null);
});

test("이름 짝: 함께 부른 가수는 채널 주인의 묶음에 들어가지 않는다(실제 표본)", () => {
  const { items } = JSON.parse(fs.readFileSync(new URL("../fixtures/track-info/genre-sample.json", import.meta.url), "utf8")) as { items: Array<{ id: string; lengthMs: number; raw: Record<string, unknown> }> };
  const pick = (id: string) => items.find((i) => i.id === id) as (typeof items)[number];
  const links = ["ekr2nIex040", "GMFewiplIbw", "5EpyN_6dqyk"].flatMap((id) => judgeTrack({ key: `yt:${id}`, kind: "track", raw: pick(id).raw, rawSource: "yt-dlp", requests: [], lengthMs: pick(id).lengthMs }).links);
  const g = new NameGroups(links);
  for (const [owner, guest] of [
    ["ROSÉ", "Bruno Mars"],
    ["Becky G", "Bad Bunny"],
    ["The Weeknd", "Playboi Carti"],
  ] as const)
    assert.notEqual(g.artistKey(owner), g.artistKey(guest), `${owner}와 ${guest}`);
  assert.equal(g.artistKey("ROSÉ"), g.artistKey("로제"), "채널의 다른 표기는 잇는다");
});
