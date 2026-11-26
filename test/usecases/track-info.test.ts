// src/usecases/track-info.ts, src/store/track-info.ts: 곡 정보 판정을 재생과 떼어 돈다. 쓰인 항목을 판정하고, 기동하면 판정이 필요한 항목을 훑는다.
// 재생 항목을 지우는 정리는 곡 정보도 지운다

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { openTempStore } from "../helpers/temp-store.ts";

const store = openTempStore("track-info-");
after(() => store.close());
const listening = await import("../../src/store/listening.ts");
const guilds = await import("../../src/store/listening-guilds.ts");
const { trackInfoOf, staleKeys } = await import("../../src/store/track-info.ts");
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

test("기동하면 판정이 필요한 항목을 훑고, 그 뒤 쓰인 항목은 바로 판정한다. 요청한 쪽의 이름(Spotify)은 그 항목의 재생 기록에서 모은다", async () => {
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
