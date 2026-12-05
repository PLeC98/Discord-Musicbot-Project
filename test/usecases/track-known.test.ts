// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/usecases/track-info.ts, src/usecases/track-known.ts: 확인된 곡과 대조한 판정은 판정 순서, 다시 판정과 상관없이 같고, 근거가 사라지면 후보로 돌아간다

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { openTempStore } from "../helpers/temp-store.ts";

const store = openTempStore("track-known-");
after(() => store.close());
const listening = await import("../../src/store/listening.ts");
const { trackInfoOf } = await import("../../src/store/track-info.ts");
const { listeningDb } = await import("../../src/store/listening-db.ts");
const { watchTrackInfo, _idle } = await import("../../src/usecases/track-info.ts");

const AT = 3_600_000;
const item = (key: string, title: string, uploader: string) => ({ key, platform: "youtube", title, uploader, uploaderId: null, thumbnail: null, lengthMs: 200_000, kind: "track" as const, seenAt: AT });
const raw = (title: string, channel: string, channelId: string, cards: unknown[] = []) => ({ v: 2, title, channel, channelId, category: "Music", tags: [], descriptionHead: "", credits: [], cards, chapters: [] });
const songCard = (title: string, artist: string) => ({ title, subtitle: artist, secondary: "", video: null, kind: "song" });

// 가수의 공식 MV(곡 카드로 확인), 같은 곡의 가사 영상 재업로드(카드 없음), 같은 가수의 다른 곡 MV 재업로드(카드 없음)
function put(kind: "official" | "lyrics" | "other", song: string) {
  const singer = `가수 ${song}`;
  if (kind === "official") listening.putAudioMeta(item(`yt:official-${song}`, `${singer} '${song}' MV`, singer), raw(`${singer} '${song}' MV`, singer, `UC-${song}`, [songCard(song, singer)]), "yt-dlp", AT);
  if (kind === "lyrics") listening.putAudioMeta(item(`yt:lyrics-${song}`, `${singer} - ${song} (가사)`, "팬 채널"), raw(`${singer} - ${song} (가사)`, "팬 채널", "UC-fan"), "yt-dlp", AT);
  if (kind === "other") listening.putAudioMeta(item(`yt:other-${song}`, `${singer} '다른 곡' Official MV`, "팬 채널"), raw(`${singer} '다른 곡' Official MV`, "팬 채널", "UC-fan"), "yt-dlp", AT);
}

async function settled() {
  for (let i = 0; i < 400 && !_idle(); i++) await wait(5);
  assert.ok(_idle(), "판정이 끝나지 않았다");
}

const state = (key: string) => {
  const info = trackInfoOf(key);
  return [info?.evidence, info?.evidenceSource, info?.artists];
};

test("이미 확인된 곡과 대조: 공식 영상을 먼저 판정하든 나중에 판정하든 재업로드는 같은 곡으로 확인된다", async () => {
  const stop = watchTrackInfo();
  try {
    put("official", "알파");
    await settled();
    put("lyrics", "알파");
    put("other", "알파");
    await settled();
    put("lyrics", "베타");
    put("other", "베타");
    await settled();
    put("official", "베타");
    await settled();
    for (const song of ["알파", "베타"]) {
      assert.deepEqual(state(`yt:lyrics-${song}`), ["confirmed", "known-song", [`가수 ${song}`]], `${song} 가사 영상`);
      assert.deepEqual(state(`yt:other-${song}`), ["confirmed", "known-artist", [`가수 ${song}`]], `${song} 다른 곡 MV`);
    }
  } finally {
    stop();
  }
});

test("처음부터 다시 판정해도 같은 결과이고, 대조의 근거가 사라지면 후보로 돌아간다", async () => {
  const db = listeningDb.get();
  const keys = (db.prepare("SELECT target FROM track_info ORDER BY target").all() as Array<{ target: string }>).map((r) => r.target);
  const before = keys.map((k) => JSON.stringify(state(k)));
  db.prepare("UPDATE track_info SET rule_version = 0").run();
  let stop = watchTrackInfo();
  try {
    await settled();
    assert.deepEqual(
      keys.map((k) => JSON.stringify(state(k))),
      before,
    );
  } finally {
    stop();
  }
  // 공식 영상이 사라지면(정리로 지워짐) 다음 판정 뒤 인덱스를 다시 만들 때 재업로드가 후보로 돌아간다
  db.prepare("DELETE FROM track_info WHERE target = 'yt:official-알파'").run();
  db.prepare("DELETE FROM name_links WHERE target = 'yt:official-알파'").run();
  db.prepare("DELETE FROM items WHERE key = 'yt:official-알파'").run();
  stop = watchTrackInfo();
  try {
    await settled();
    assert.deepEqual(state("yt:lyrics-알파").slice(0, 1), ["candidate"]);
    assert.deepEqual(state("yt:other-알파").slice(0, 1), ["candidate"]);
    assert.deepEqual(state("yt:lyrics-베타"), ["confirmed", "known-song", ["가수 베타"]], "다른 곡은 그대로");
  } finally {
    stop();
  }
});

test("나눠 만들기: 이름 짝을 쪽으로 나눠 읽으면 한 번에 읽은 것과 같고, 나눠 만든 색인은 한 번에 만든 색인과 같은 항목을 고른다", async () => {
  const { allLinks, linksPage, knownRows } = await import("../../src/store/track-info.ts");
  const { KnownIndex } = await import("../../src/usecases/track-known.ts");
  const key = (l: { kind: string; a: string; b: string; target: string }) => `${l.kind} ${l.a} ${l.b} ${l.target}`;
  const paged = [];
  for (let after = 0; ;) {
    const page = linksPage(after, 1);
    paged.push(...page.links);
    if (page.next === null) break;
    after = page.next;
  }
  assert.deepEqual(paged.map(key).sort(), allLinks().map(key).sort());
  const rows = knownRows("", 10_000);
  const whole = new KnownIndex(rows, allLinks());
  const job = KnownIndex.build(rows, allLinks(), 1);
  let step = job.next();
  while (!step.done) step = job.next();
  assert.deepEqual(step.value.stale(rows, new Map()), whole.stale(rows, new Map()));
});

test("라디오 제목으로 확인한 곡과 가수는 확인된 곡의 인덱스에 넣지 않는다(프로그램 이름도 ' - '로 나뉘어 확인된다)", async () => {
  const { KnownIndex } = await import("../../src/usecases/track-known.ts");
  const row = (source: string) => ({ target: `seg:${source}`, kind: "song", songKey: "dig avec jeesus ofcool\u00001h de vinyles", evidence: "confirmed", source, lengthMs: null });
  const radio = new KnownIndex([row("radio-title")], []).context();
  const card = new KnownIndex([row("card")], []).context();
  assert.equal(radio.knownArtist("dig avec jeesus ofcool"), false);
  assert.equal(card.knownArtist("dig avec jeesus ofcool"), true);
});
