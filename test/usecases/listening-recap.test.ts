// src/usecases/listening-recap.ts, src/store/listening-query-worker.ts: 리캡 조회가 기간의 [시작, 끝)과 채널 조건, 작년 비교의 조건을 지킨다

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { openTempStore } from "../helpers/temp-store.ts";

const store = openTempStore("listening-recap-");
const { closeStatsWorker } = await import("../../src/store/listening-query.ts");
after(async () => {
  await closeStatsWorker();
  store.close();
});
const listening = await import("../../src/store/listening.ts");
const guilds = await import("../../src/store/listening-guilds.ts");
const { guildRecap } = await import("../../src/usecases/listening-recap.ts");
import type { PlayRecord } from "../../src/store/listening.ts";
import type { RecapCard } from "../../src/rules/listening-recap.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOV = Date.UTC(2026, 10, 1);
const NOW = Date.UTC(2026, 11, 3);
guilds.setTimeZone("g1", "UTC");

const playOf = (id: string, itemKey: string, at: number): PlayRecord => ({
  id,
  guildId: "g1",
  itemKey,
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
  listeners: { start: 2, end: 2, over30s: 2, max: 2, joins: 0, leaves: 0, undetermined: 0 },
  extra: { heard: [[0, 200_000]] },
});
const itemOf = (key: string) => ({ key, platform: "youtube", title: `영상 ${key}`, uploader: "채널", uploaderId: "UC1", thumbnail: null, lengthMs: 200_000, kind: "track" as const, seenAt: NOV });

// at부터 하루 count번씩 days일. channel: 그 재생의 음성 채널(공개 여부를 함께 적는다)
function put(prefix: string, at: number, days: number, count: number, channel: "vc-pub" | "vc-secret") {
  const plays: PlayRecord[] = [];
  const hours = [];
  for (let d = 0; d < days; d++) {
    for (let n = 0; n < count; n++) {
      const start = at + d * DAY + 18 * HOUR + n * 5 * 60_000;
      const id = `${prefix}-${d}-${n}`;
      plays.push(playOf(id, `yt:${prefix}${n % 4}`, start));
      hours.push({ playId: id, hour: Math.floor(start / HOUR) * HOUR, channelId: channel, guildId: "g1", channelPublic: channel === "vc-pub", playedMs: 200_000, heardMs: 200_000, listenerMs: 400_000, togetherMs: 200_000 });
    }
  }
  listening.write({ items: [0, 1, 2, 3].map((n) => itemOf(`yt:${prefix}${n}`)), plays, hours });
}

const voice = (id: string) => ({ id, isVoiceBased: () => true });
const guild = {
  id: "g1",
  channels: {
    cache: new Map<string, object>([
      ["vc-pub", voice("vc-pub")],
      ["vc-secret", voice("vc-secret")],
    ]),
  },
};
const everyone = { permissionsIn: () => ({ has: () => true }) };
const total = (cards: RecapCard[]) => cards.find((c): c is Extract<RecapCard, { kind: "total" }> => c.kind === "total");

put("pub", NOV, 10, 8, "vc-pub");
put("sec", NOV, 10, 4, "vc-secret");
put("dec", Date.UTC(2026, 11, 1), 2, 8, "vc-pub");

test("기간을 주지 않으면 가장 최근에 끝난 월이고, 다음 달의 재생은 세지 않는다", async () => {
  const r = await guildRecap(guild as never, everyone as never, null, { now: NOW });
  assert.ok(r.ok);
  assert.deepEqual([r.period, r.from, r.to, r.ongoing], [{ kind: "month", y: 2026, m: 11 }, NOV, Date.UTC(2026, 11, 1), false]);
  assert.deepEqual([r.recap.opened, total(r.recap.cards)?.plays], [true, 120]);
});

test("채널에 올리는 리캡(shared)은 보는 사람의 권한과 상관없이 기록 당시 공개 채널의 재생만 센다", async () => {
  const shared = await guildRecap(guild as never, everyone as never, { kind: "month", y: 2026, m: 11 }, { shared: true, now: NOW });
  assert.ok(shared.ok);
  assert.equal(total(shared.recap.cards)?.plays, 80);
});

test("끝나지 않은 기간은 지금까지로 표시하고, 연 리캡의 작년 비교는 작년 1월 1일부터 기록이 있을 때만 낸다", async () => {
  const now = await guildRecap(guild as never, everyone as never, { kind: "month", y: 2026, m: 12 }, { now: NOW });
  assert.ok(now.ok);
  assert.equal(now.ongoing, true);
  // 연 리캡이 열리게(10시간) 올해 1월에 더 듣는다
  put("jan", Date.UTC(2026, 0, 5), 10, 8, "vc-pub");
  const year = await guildRecap(guild as never, everyone as never, { kind: "year", y: 2026 }, { now: NOW });
  assert.ok(year.ok);
  assert.deepEqual([year.recap.opened, year.recap.cards.some((c) => c.kind === "vsLastYear")], [true, false], "기록이 올해 시작했다");
  put("old", Date.UTC(2024, 11, 30), 1, 1, "vc-pub");
  put("last", Date.UTC(2025, 5, 1), 3, 8, "vc-pub");
  const compared = await guildRecap(guild as never, everyone as never, { kind: "year", y: 2026 }, { now: NOW });
  assert.ok(compared.ok);
  const vs = compared.recap.cards.find((c): c is Extract<RecapCard, { kind: "vsLastYear" }> => c.kind === "vsLastYear");
  assert.deepEqual(vs?.before.plays, 24);
});
