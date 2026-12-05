// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/rules/name-groups.ts: 이름 짝으로 같은 가수, 같은 곡을 묶고, 대표 키와 표시 이름을 정한다

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { NameGroups, type NameLink } from "../../src/rules/name-groups.ts";
import { judgeTrack } from "../../src/rules/track-info.ts";
import { channelParts, isAlias, nameKey } from "../../src/rules/track-title.ts";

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

test("묶음: 함께 부른 곡의 제목 짝은 가수를 적은 순서와 상관없이 같은 곡으로 모이고, 저장된 키를 대표 키로 바꾼 값과 같다", () => {
  // 짝은 [Zed, Alpha] 순서로 적힌 영상에서 나왔고, 다른 제목 표기가 원래 제목보다 글자 순으로 앞선다
  const links: NameLink[] = [{ kind: "song", a: "zed|alpha\u0000러시안룰렛", b: "zed|alpha\u0000russianroulette", aName: "러시안 룰렛", bName: "Russian Roulette", source: "title", target: "yt:z" }];
  const g = new NameGroups(links);
  const key = g.songKey("song", ["Alpha", "Zed"], "러시안 룰렛");
  assert.equal(g.songKey("song", ["Zed", "Alpha"], "Russian Roulette"), key);
  assert.equal(g.songKey("song", ["Alpha", "Zed"], "Russian Roulette"), key);
  assert.equal(g.fromStored(`${nameKey("Alpha")}|${nameKey("Zed")}\u0000${nameKey("러시안 룰렛")}`), key);
  assert.equal(g.fromStored(`${nameKey("Zed")}|${nameKey("Alpha")}\u0000${nameKey("Russian Roulette")}`), key);
  assert.equal(g.fromStored(`cover:${nameKey("Zed")}\u0000${nameKey("곡")}`), g.songKey("cover", ["Zed"], "곡"));
});

test("이름 짝의 재료: 채널 이름의 다른 표기와 별칭으로 쓰지 않을 표기", () => {
  assert.deepEqual(channelParts("가나다밴드 * GanadaBand"), ["가나다밴드", "GanadaBand"], "띄어 쓴 별표는 구분자");
  assert.deepEqual(channelParts("ABC*12"), ["ABC*12"], "붙여 쓴 별표는 이름의 일부");
  assert.deepEqual(channelParts("가수 / Singer Official"), ["가수", "Singer"]);
  assert.equal(isAlias("MV"), false);
  assert.equal(isAlias("Lyrics"), false);
  assert.equal(isAlias("feat. 다른 가수"), false);
  assert.equal(isAlias("가수"), true);
});

test("나눠 만들기: 조금씩 돌려 만든 묶음은 한 번에 만든 묶음과 같다", () => {
  const links: NameLink[] = [artist("kenshiyonezu", "米津玄師", "Kenshi Yonezu", "米津玄師"), artist("米津玄師", "up:youtube:UC1", "米津玄師", null, "uploader"), artist("redvelvet", "레드벨벳", "Red Velvet", "레드벨벳", "title"), { kind: "song", a: "redvelvet\u0000russianroulette", b: "레드벨벳\u0000러시안룰렛", aName: "Russian Roulette", bName: "러시안 룰렛", source: "title", target: "yt:y" }];
  const whole = new NameGroups(links);
  const job = NameGroups.build(links, 1);
  let step = job.next();
  let pauses = 0;
  while (!step.done) {
    pauses++;
    step = job.next();
  }
  const sliced = step.value;
  assert.ok(pauses > 3, "일 하나마다 멈춘다");
  for (const name of ["Kenshi Yonezu", "米津玄師", "Red Velvet", "다른 가수"]) assert.deepEqual([sliced.artistKey(name), sliced.artistName(name)], [whole.artistKey(name), whole.artistName(name)], name);
  assert.equal(sliced.songKey("song", ["Red Velvet"], "Russian Roulette"), whole.songKey("song", ["레드벨벳"], "러시안 룰렛"));
});
