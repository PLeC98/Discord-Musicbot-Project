// src/usecases/recap-announce.ts: 알릴 때 그 기간의 서버 리캡이 열렸으면 알림을 표시하고(재생 중 패널의 한 줄, 대시보드의 점), 알릴 때가 지나거나 열리지 않았거나 봇 멤버를 모르면 표시하지 않는다

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { openTempStore } from "../helpers/temp-store.ts";

const store = openTempStore("recap-announce-");
const { closeStatsWorker } = await import("../../src/store/listening-query.ts");
after(async () => {
  await closeStatsWorker();
  store.close();
});
const listening = await import("../../src/store/listening.ts");
const guilds = await import("../../src/store/listening-guilds.ts");
const { refreshAnnounces } = await import("../../src/usecases/recap-announce.ts");
const { guildAnnounceOf } = await import("../../src/ui/recap-announce.ts");
import type { PlayRecord } from "../../src/store/listening.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const SEP = Date.UTC(2026, 8, 1);

const playOf = (guildId: string, id: string, at: number): PlayRecord => ({
  id,
  guildId,
  itemKey: `yt:${guildId}${id.length % 3}`,
  requestKey: null,
  kind: "track",
  startedAt: at,
  endedAt: at + 200_000,
  recordedFrom: at,
  playedMs: 200_000,
  heardMs: 200_000,
  audioLengthMs: 200_000,
  displayLengthMs: null,
  displayLengthSource: null,
  endPositionMs: 200_000,
  endReason: "finished",
  addedVia: "link",
  autoplayGenre: null,
  autoplaySource: null,
  loopMode: null,
  replayed: false,
  listeners: { start: 1, end: 1, over30s: 1, max: 1, joins: 0, leaves: 0, undetermined: 0 },
  extra: { heard: [[0, 200_000]] },
});

// 그 서버에 9월 한 달 동안 하루 count번씩 들은 기록
function put(guildId: string, count: number) {
  guilds.setTimeZone(guildId, "UTC");
  const plays: PlayRecord[] = [];
  const hours = [];
  for (let d = 0; d < 30; d++) {
    for (let n = 0; n < count; n++) {
      const start = SEP + d * DAY + 18 * HOUR + n * 5 * 60_000;
      const id = `${guildId}-${d}-${n}`;
      plays.push(playOf(guildId, id, start));
      hours.push({ playId: id, hour: Math.floor(start / HOUR) * HOUR, channelId: "vc", guildId, channelPublic: true, playedMs: 200_000, heardMs: 200_000, listenerMs: 200_000, togetherMs: 0 });
    }
  }
  listening.write({ items: [0, 1, 2].map((n) => ({ key: `yt:${guildId}${n}`, platform: "youtube", title: `곡 ${n}`, uploader: "채널", uploaderId: "UC1", thumbnail: null, lengthMs: 200_000, kind: "track" as const, seenAt: SEP })), plays, hours });
}

const guildOf = (id: string, botKnown = true) => ({ id, channels: { cache: new Map([["vc", { id: "vc", isVoiceBased: () => true }]]) }, members: { me: botKnown ? { permissionsIn: () => ({ has: () => true }) } : null } });

put("busy", 8);
put("quiet", 0);

test("새 분기의 첫 주에 지난 분기 리캡이 열렸으면 알리고, 그때가 지나면 지운다", async () => {
  await refreshAnnounces([guildOf("busy")] as never, Date.UTC(2026, 9, 3));
  assert.deepEqual(guildAnnounceOf("busy").panel, { kind: "ready", period: { kind: "quarter", y: 2026, q: 3 } });
  assert.deepEqual(guildAnnounceOf("busy").month, { kind: "month", y: 2026, m: 9 }, "지난달(9월)도 열렸다");
  await refreshAnnounces([guildOf("busy")] as never, Date.UTC(2026, 9, 20));
  assert.deepEqual(guildAnnounceOf("busy"), { panel: null, month: null });
});

test("리캡이 열리지 않았거나 봇 멤버를 모르면 알리지 않는다", async () => {
  await refreshAnnounces([guildOf("quiet"), guildOf("busy", false)] as never, Date.UTC(2026, 9, 3) + DAY);
  assert.deepEqual(guildAnnounceOf("quiet"), { panel: null, month: null });
  assert.equal(guildAnnounceOf("busy").panel, null);
});
