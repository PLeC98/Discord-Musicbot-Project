// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/usecases/track-info.ts, src/store/track-info.ts: 쓰인 항목의 판정, 기동할 때의 훑기, 재생 항목 정리와 함께 지우는 곡 정보

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { openTempStore } from "../helpers/temp-store.ts";

const store = openTempStore("track-info-");
after(() => store.close());
const listening = await import("../../src/store/listening.ts");
const guilds = await import("../../src/store/listening-guilds.ts");
const { trackInfoOf, staleKeys, inputsOf } = await import("../../src/store/track-info.ts");
const { listeningDb } = await import("../../src/store/listening-db.ts");
const { watchTrackInfo, _idle } = await import("../../src/usecases/track-info.ts");
import type { PlayRecord } from "../../src/store/listening.ts";

const HOUR = 3_600_000;
const playOf = (id: string, itemKey: string, guildId: string, extra: PlayRecord["extra"] = {}): PlayRecord => ({
  id,
  guildId,
  itemKey,
  requestKey: null,
  kind: "track",
  startedAt: HOUR,
  endedAt: HOUR + 60_000,
  recordedFrom: HOUR,
  playedMs: 60_000,
  heardMs: 60_000,
  audioLengthMs: 200_000,
  displayLengthMs: null,
  displayLengthSource: null,
  endPositionMs: 60_000,
  endReason: "finished",
  addedVia: "link",
  autoplayGenre: null,
  autoplaySource: null,
  loopMode: null,
  replayed: false,
  listeners: { start: 1, end: 1, over30s: 1, max: 1, joins: 0, leaves: 0, undetermined: 0 },
  extra,
});
const itemOf = (key: string) => ({ key, platform: "youtube", title: "영상 제목", uploader: "채널", uploaderId: null, thumbnail: null, lengthMs: 200_000, kind: "track" as const, seenAt: HOUR });

async function settled() {
  for (let i = 0; i < 200 && !_idle(); i++) await wait(5);
  assert.ok(_idle(), "판정이 끝나지 않았다");
}

test("기동하면 판정이 필요한 항목을 훑고, 그 뒤 쓰인 항목은 바로 판정한다. 요청 측의 이름(Spotify)은 그 항목의 재생 기록에서 모은다", async () => {
  listening.write({ items: [itemOf("yt:old")], plays: [playOf("p-old", "yt:old", "g1")] });
  const stop = watchTrackInfo();
  try {
    await settled();
    assert.deepEqual([trackInfoOf("yt:old")?.evidence, trackInfoOf("yt:old")?.kind, trackInfoOf("yt:old")?.artists], ["candidate", "song", ["채널"]], "제목에 가수가 없으면 올린 사람이 후보");

    const spotify = { id: "s1", releaseDate: "2018-03-14", title: "Lemon", artists: ["米津玄師"], album: "Lemon" };
    listening.write({ items: [itemOf("yt:new")], plays: [playOf("p-new", "yt:new", "g1", { request: { spotify } })] });
    await settled();
    const info = trackInfoOf("yt:new");
    assert.deepEqual([info?.artists, info?.title, info?.releaseYear, info?.evidenceSource], [["米津玄師"], "Lemon", 2018, "spotify"]);

    listening.putAudioMeta(itemOf("yt:old"), { v: 1, title: "영상", music: { artist: "Aimer", track: "残響散歌", album: null, releaseYear: null }, credits: ["Provided to YouTube by Sony"] }, "yt-dlp", 2 * HOUR);
    await settled();
    assert.deepEqual(trackInfoOf("yt:old")?.artists, ["Aimer"], "음원 메타데이터를 받으면 다시 판정한다");
  } finally {
    stop();
  }
});

test("규칙 버전이 낮거나 판정 뒤에 다시 재생된 항목을 훑기가 찾는다", () => {
  const db = listeningDb.get();
  assert.deepEqual(staleKeys("", 100).keys, []);
  db.prepare("UPDATE track_info SET rule_version = 0 WHERE target = 'yt:old'").run();
  db.prepare("UPDATE items SET last_seen = ? WHERE key = 'yt:new'").run(Date.now() + HOUR);
  assert.deepEqual(staleKeys("", 100).keys, ["yt:new", "yt:old"]);
  assert.deepEqual(staleKeys("", 1), { keys: ["yt:new"], next: "yt:new" }, "정해진 수만 보고 다음 위치를 준다");
});

test("쓰이지 않게 된 재생 항목을 지우는 정리가 그 곡 정보도 지운다", () => {
  guilds.setEnabled("g1", false);
  while (!guilds.purgeStep(500, () => false).done);
  assert.equal(trackInfoOf("yt:new"), null);
  assert.equal(trackInfoOf("yt:old"), null);
});

test("곡 구간: 라디오 제목은 쓰면 바로 판정하고, 믹스로 판정한 영상의 챕터 제목도 판정 대상이 된다(챕터는 그 영상의 곡 카드로 확인)", async () => {
  const stop = watchTrackInfo();
  try {
    listening.write({ titles: [{ target: "seg:queens of the stone age - no one knows", text: "Queens of the Stone Age - No One Knows", source: "radio", itemKey: "dl:radio", seenAt: HOUR }] });
    await settled();
    const radio = trackInfoOf("seg:queens of the stone age - no one knows");
    assert.deepEqual([radio?.kind, radio?.evidence, radio?.evidenceSource, radio?.artists, radio?.title], ["song", "confirmed", "radio-title", ["Queens of the Stone Age"], "No One Knows"]);

    const chapters = ["Aimer - 残響散歌", "YOASOBI - アイドル", "Ado - 唱", "LiSA - 紅蓮華", "Eve - 廻廻奇譚", "인트로"].map((title, i) => ({ start: i * 300, end: (i + 1) * 300, title }));
    const mix = { ...itemOf("yt:mix"), title: "애니 노래 모음", lengthMs: 30 * 60_000 };
    listening.write({ items: [mix], plays: [playOf("p-mix", "yt:mix", "g2")] });
    listening.putAudioMeta(mix, { v: 1, title: "애니 노래 모음", chapters, cards: [{ title: "アイドル", subtitle: "YOASOBI", secondary: "アイドル", kind: "song" }] }, "yt-dlp", 2 * HOUR);
    await settled();
    assert.equal(trackInfoOf("yt:mix")?.kind, "mix");
    const idol = trackInfoOf("seg:yoasobi - アイドル");
    assert.deepEqual([idol?.evidence, idol?.evidenceSource, idol?.artists], ["confirmed", "card", ["YOASOBI"]], "그 챕터의 곡 카드로 확인");
    assert.equal(trackInfoOf("seg:ado - 唱")?.evidence, "candidate", "카드가 없는 챕터는 후보");
    assert.deepEqual(listeningDb.get().prepare("SELECT DISTINCT source FROM segment_titles WHERE target IN (SELECT target FROM segment_items WHERE item_key = 'yt:mix')").pluck().all(), ["chapter"]);
    listeningDb.get().prepare("UPDATE track_info SET rule_version = 0 WHERE target = 'seg:ado - 唱'").run();
    assert.ok(staleKeys("", 1000).keys.includes("seg:ado - 唱"), "훑기가 곡 구간의 제목도 본다");
  } finally {
    stop();
  }
});

test('곡 구간: 앨범 통째 영상의 챕터는 영상마다 따로인 열쇠에 "영상 가수 - 곡"으로 쓰이고 그 가수의 곡으로 확인된다', async () => {
  const stop = watchTrackInfo();
  try {
    const album = (key: string, title: string, songs: string[]) => {
      const item = { ...itemOf(key), title, uploader: "하늘빛", lengthMs: 40 * 60_000 };
      listening.write({ items: [item], plays: [playOf(`p-${key}`, key, "g2")] });
      listening.putAudioMeta(item, { v: 3, title, channel: "하늘빛", category: "Music", chapters: songs.map((t, i) => ({ start: i * 300, end: (i + 1) * 300, title: t })) }, "yt-dlp", 2 * HOUR);
    };
    album("yt:alb1", "하늘빛 - 새벽 (Full Album)", ["01. Intro", "02. 새벽", "03. 바람", "04. 편지", "05. 골목"]);
    album("yt:alb2", "하늘빛 - 여름 (Full Album)", ["01. Intro", "02. 여름밤", "03. 파도", "04. 노을", "05. 끝"]);
    await settled();
    assert.deepEqual([trackInfoOf("yt:alb1")?.kind, trackInfoOf("yt:alb1")?.artists], ["mix", ["하늘빛"]]);
    const dawn = trackInfoOf("seg:album:yt:alb1:새벽");
    assert.deepEqual([dawn?.evidence, dawn?.evidenceSource, dawn?.artists, dawn?.title], ["confirmed", "album", ["하늘빛"], "새벽"]);
    assert.ok(trackInfoOf("seg:album:yt:alb1:intro") && trackInfoOf("seg:album:yt:alb2:intro"), "두 앨범의 Intro는 따로 판정한다");
    assert.equal(listeningDb.get().prepare("SELECT text FROM segment_titles WHERE target = 'seg:album:yt:alb1:새벽'").pluck().get(), "하늘빛 - 새벽");
  } finally {
    stop();
  }
});

test("판정의 재료: 다른 플랫폼에서 요청한 곡의 영상처럼 항목에 길이가 없으면 재생 기록의 음원 길이를 쓴다", () => {
  listening.write({ items: [{ ...itemOf("yt:asked"), title: null, uploader: null, lengthMs: null }], plays: [playOf("p-asked", "yt:asked", "g3")] });
  assert.equal(inputsOf(["yt:asked"])[0]?.lengthMs, 200_000);
});
