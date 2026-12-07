// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/store/listening.ts: 청취 기록의 쓰기(누적값을 다시 써도 같다, 한 트랜잭션)와 읽기(최근 재생, 열린 재생)

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { openTempStore } from "../helpers/temp-store.ts";
import * as listening from "../../src/store/listening.ts";
import { listeningDb } from "../../src/store/listening-db.ts";
import type { PlayRecord, HourRecord, ItemRecord } from "../../src/store/listening.ts";

const store = openTempStore("listening-");
after(() => store.close());

const HOUR = 3_600_000;

function playOf(over: Partial<PlayRecord> = {}): PlayRecord {
  return {
    id: "p1",
    guildId: "g1",
    itemKey: "yt:aaa",
    requestKey: "yt:aaa",
    kind: "track",
    startedAt: 10 * HOUR + 1000,
    endedAt: null,
    recordedFrom: 10 * HOUR + 1000,
    playedMs: 30_000,
    heardMs: 30_000,
    audioLengthMs: 200_000,
    displayLengthMs: 199_000,
    displayLengthSource: "provided",
    endPositionMs: null,
    endReason: null,
    addedVia: "link",
    autoplayGenre: null,
    autoplaySource: null,
    loopMode: "off",
    replayed: false,
    listeners: { start: 2, end: 0, over30s: 0, max: 2, joins: 0, leaves: 0, undetermined: 0 },
    extra: {},
    ...over,
  };
}

const hourOf = (over: Partial<HourRecord> = {}): HourRecord => ({ playId: "p1", hour: 10 * HOUR, channelId: "vc1", guildId: "g1", channelPublic: true, playedMs: 30_000, heardMs: 30_000, listenerMs: 60_000, togetherMs: 30_000, ...over });
const itemOf = (over: Partial<ItemRecord> = {}): ItemRecord => ({ key: "yt:aaa", platform: "youtube", title: "곡", uploader: "채널", uploaderId: null, thumbnail: null, lengthMs: 200_000, kind: "track", seenAt: 10 * HOUR + 1000, ...over });

test("누적값을 다시 쓰면 바뀐 값으로 덮고, 처음 정한 열(서버, 항목, 시작)은 그대로 둔다", () => {
  listening.write({ items: [itemOf()], plays: [playOf()], hours: [hourOf()] });
  listening.write({ plays: [playOf({ guildId: "다른 서버", startedAt: 0, playedMs: 90_000, heardMs: 60_000, endedAt: 10 * HOUR + 95_000, endReason: "finished", extra: { skipped: [[0, 5000]], heard: [[5000, 95_000]] } })], hours: [hourOf({ playedMs: 90_000 })] });
  const p = listening.play("p1");
  assert.ok(p);
  assert.equal(p.guildId, "g1");
  assert.equal(p.startedAt, 10 * HOUR + 1000);
  assert.equal(p.playedMs, 90_000);
  assert.equal(p.heardMs, 60_000);
  assert.equal(p.endReason, "finished");
  assert.deepEqual(p.extra, { skipped: [[0, 5000]], heard: [[5000, 95_000]] });
  assert.deepEqual(
    listening.hoursOf("p1").map((h) => h.playedMs),
    [90_000],
  );
});

test("항목은 새로 받은 표시 값만 바꾸고 처음과 마지막으로 재생한 때를 맞춘다", () => {
  listening.write({ items: [itemOf({ key: "yt:bbb", seenAt: 5 * HOUR }), itemOf({ key: "yt:bbb", title: null, thumbnail: "t.jpg", seenAt: 7 * HOUR })] });
  listening.write({ items: [itemOf({ key: "yt:bbb", seenAt: 3 * HOUR })], plays: [playOf({ id: "pb", itemKey: "yt:bbb", startedAt: 3 * HOUR, recordedFrom: 3 * HOUR })] });
  const [row] = listening.recent("g1", { before: { at: 4 * HOUR, id: "" } });
  assert.equal(row?.title, "곡", "새 값이 없으면 옛 제목을 둔다");
  assert.equal(row?.thumbnail, "t.jpg");
});

test("최근 재생은 최근에 시작한 것부터, 재생마다 소리를 낸 채널과 공개 여부를 단다", () => {
  listening.write({ plays: [playOf({ id: "p2", startedAt: 12 * HOUR, recordedFrom: 12 * HOUR })], hours: [hourOf({ playId: "p2", hour: 12 * HOUR }), hourOf({ playId: "p2", hour: 12 * HOUR, channelId: "secret", channelPublic: false })] });
  const rows = listening.recent("g1");
  assert.deepEqual(
    rows.map((r) => r.id),
    ["p2", "p1", "pb"],
  );
  assert.deepEqual(rows[0]?.channels.map((c) => [c.id, c.public]).sort(), [
    ["secret", false],
    ["vc1", true],
  ]);
  assert.equal(listening.recent("g2").length, 0, "다른 서버의 것은 없다");
  assert.deepEqual(
    listening.recent("g1", { limit: 1, before: { at: 12 * HOUR, id: "p2" } }).map((r) => r.id),
    ["p1"],
  );
});

test("요청 측이 이름을 줬으면(Spotify, 자동재생 후보) 재생 항목의 이름이 있어도 요청 측의 이름과 앨범 아트를 보여 준다", () => {
  const spotify = { id: "sp1", releaseDate: null, title: "Spotify 곡", artists: ["가수 A", "가수 B"], album: null };
  listening.write({
    items: [itemOf({ key: "yt:nnn", title: null, uploader: null }), itemOf({ key: "yt:ooo", title: null, uploader: null })],
    plays: [playOf({ id: "pn", guildId: "gn", itemKey: "yt:nnn", extra: { request: { art: "https://i.scdn.co/a", spotify } } }), playOf({ id: "po", guildId: "gn", itemKey: "yt:ooo", startedAt: 11 * HOUR, recordedFrom: 11 * HOUR, extra: { request: { autoplay: { title: "후보 곡", artist: "후보 가수" } } } })],
  });
  const rows = listening.recent("gn");
  assert.deepEqual(
    rows.map((r) => [r.title, r.uploader]),
    [
      ["후보 곡", "후보 가수"],
      ["Spotify 곡", "가수 A, 가수 B"],
    ],
  );
  listening.write({ items: [itemOf({ key: "yt:nnn", title: "영상 제목", uploader: "올린 채널", thumbnail: "https://i.ytimg.com/vi/nnn/mqdefault.jpg" })] });
  assert.deepEqual(
    listening.recent("gn").map((r) => [r.title, r.uploader, r.thumbnail]),
    [
      ["후보 곡", "후보 가수", null],
      ["Spotify 곡", "가수 A, 가수 B", "https://i.scdn.co/a"],
    ],
    "재생 중 패널에 표시된 이름과 앨범 아트",
  );
  listening.write({ plays: [playOf({ id: "pv", guildId: "gn", itemKey: "yt:nnn", startedAt: 12 * HOUR, recordedFrom: 12 * HOUR })] });
  assert.deepEqual(
    listening.recent("gn", { limit: 1 }).map((r) => [r.title, r.uploader, r.thumbnail]),
    [["영상 제목", "올린 채널", "https://i.ytimg.com/vi/nnn/mqdefault.jpg"]],
    "요청 측 이름이 없으면 재생 항목의 것",
  );
});

test("열린 재생을 찾아 마지막으로 쓴 값으로 닫는다", () => {
  listening.write({ plays: [playOf({ id: "open", startedAt: 20 * HOUR, recordedFrom: 20 * HOUR })] });
  assert.ok(listening.openPlays().some((p) => p.id === "open"));
  listening.closeOpen(["open"], 21 * HOUR);
  const p = listening.play("open");
  assert.equal(p?.endedAt, 21 * HOUR);
  assert.equal(p?.endReason, "unknown");
  assert.ok(!listening.openPlays().some((p) => p.id === "open"));
});

test("한 트랜잭션이라 하나라도 실패하면 아무것도 쓰지 않는다", () => {
  assert.throws(() => listening.write({ plays: [playOf({ id: "half" })], items: [itemOf({ key: "yt:bad", platform: null as unknown as string })] }));
  assert.equal(listening.play("half"), null);
});

test("라디오의 곡 구간은 재생의 extra에 남고, 구간 제목은 처음, 마지막 본 때를 넓혀 가며 한 행으로 쓴다", () => {
  const segments = [{ title: "가수 - 곡", at: 10 * HOUR, heardMs: 40_000 }];
  listening.write({ plays: [playOf({ id: "radio1", itemKey: "dl:radio", extra: { segments } })] });
  assert.deepEqual(listening.play("radio1")?.extra.segments, segments);
  const title = (seenAt: number, itemKey: string) => ({ target: "seg:가수 - 곡", text: "가수 - 곡", source: "radio" as const, itemKey, seenAt });
  listening.write({ titles: [title(5 * HOUR, "dl:radio")] });
  listening.write({ titles: [title(3 * HOUR, "dl:other"), title(7 * HOUR, "dl:radio")] });
  const db = listeningDb.get();
  assert.deepEqual(db.prepare("SELECT text, source, first_seen, last_seen FROM segment_titles").all(), [{ text: "가수 - 곡", source: "radio", first_seen: 3 * HOUR, last_seen: 7 * HOUR }]);
  assert.deepEqual(db.prepare("SELECT item_key FROM segment_items ORDER BY item_key").pluck().all(), ["dl:other", "dl:radio"]);
});

test("같은 제목이 챕터와 라디오에 모두 나오면 라디오 제목으로 둔다", () => {
  const title = (source: "radio" | "chapter") => ({ target: "seg:둘 다", text: "둘 다", source, itemKey: `dl:${source}`, seenAt: HOUR });
  listening.write({ titles: [title("chapter")] });
  listening.write({ titles: [title("radio")] });
  listening.write({ titles: [title("chapter")] });
  assert.equal(listeningDb.get().prepare("SELECT source FROM segment_titles WHERE target = 'seg:둘 다'").pluck().get(), "radio");
});
