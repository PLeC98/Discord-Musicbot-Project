// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/usecases/listening-recap.ts, src/store/listening-query-worker.ts: 내 리캡의 서버 안의 나가 내가 없을 때 나온 재생, 내가 볼 수 있는 채널, 지금 멤버인 서버만 센다

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { openTempStore } from "../helpers/temp-store.ts";

const store = openTempStore("recap-extras-server-");
const { closeStatsWorker } = await import("../../src/store/listening-query.ts");
after(async () => {
  await closeStatsWorker();
  store.close();
});
const listening = await import("../../src/store/listening.ts");
const userSettings = await import("../../src/store/user-settings.ts");
const { userRecap } = await import("../../src/usecases/listening-recap.ts");
const { useLoggedIn, _resetIntents } = await import("../../src/infra/gateway-intents.ts");
import type { PlayRecord } from "../../src/store/listening.ts";
import type { PersonalRecord } from "../../src/store/listening-personal.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOV = Date.UTC(2026, 10, 1);
const NOW = Date.UTC(2026, 11, 3);
const NOV_PERIOD = { kind: "month" as const, y: 2026, m: 11 };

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
const hourOf = (playId: string, at: number, channelId: string) => ({ playId, hour: Math.floor(at / HOUR) * HOUR, channelId, guildId: "g1", channelPublic: channelId === "vc-pub", playedMs: 200_000, heardMs: 200_000, listenerMs: 400_000, togetherMs: 200_000 });
const itemOf = (key: string) => ({ key, platform: "youtube", title: `영상 ${key}`, uploader: "채널", uploaderId: "UC1", thumbnail: null, lengthMs: 200_000, kind: "track" as const, seenAt: NOV });
const personalOf = (play: PlayRecord): PersonalRecord => ({ userId: "u1", playId: play.id, guildId: "g1", itemKey: play.itemKey, requestKey: null, kind: "track", startedAt: play.startedAt, endedAt: play.endedAt, recordedFrom: play.recordedFrom, playedMs: 200_000, heardMs: 200_000, togetherMs: 100_000, audioLengthMs: 200_000, displayLengthMs: null, endPositionMs: 200_000, endReason: "finished", addedVia: "link", mine: true, extra: { heard: [[0, 200_000]] } });

userSettings.setListening("u1", { on: true, deletedAt: null });
userSettings.setTimeZone("u1", "UTC");

// 내가 있던 재생: 곡 m0 ~ m3를 20일 동안 하루 3번(리캡이 열린다)
const present = Array.from({ length: 60 }, (_, n) => playOf(`me-${n}`, `yt:m${n % 4}`, NOV + Math.floor(n / 3) * DAY + 18 * HOUR + (n % 3) * 10 * 60_000));
// 내가 없을 때 vc-pub에서 나온 곡 s0 ~ s7(앞 곡일수록 많이), vc-secret에서만 나온 곡 x0(나는 그 채널을 못 본다)
const absent = Array.from({ length: 8 }, (_, i) => Array.from({ length: 12 - i }, (_, k) => playOf(`s${i}-${k}`, `yt:s${i}`, NOV + k * DAY + 9 * HOUR + i * 10 * 60_000))).flat();
const secret = Array.from({ length: 20 }, (_, k) => playOf(`x-${k}`, "yt:x0", NOV + k * DAY + 3 * HOUR));
listening.write({
  items: [...["m0", "m1", "m2", "m3", "x0"], ...Array.from({ length: 8 }, (_, i) => `s${i}`)].map((k) => itemOf(`yt:${k}`)),
  plays: [...present, ...absent, ...secret],
  hours: [...present.map((p) => hourOf(p.id, p.startedAt, "vc-pub")), ...absent.map((p) => hourOf(p.id, p.startedAt, "vc-pub")), ...secret.map((p) => hourOf(p.id, p.startedAt, "vc-secret"))],
  personal: present.map(personalOf),
  personalHours: present.map((p) => ({ userId: "u1", playId: p.id, hour: Math.floor(p.startedAt / HOUR) * HOUR, guildId: "g1", heardMs: 200_000, togetherMs: 100_000 })),
});

const voice = (id: string) => ({ id, isVoiceBased: () => true });
function clientOf({ member = true, available = true, asked = [] as unknown[] } = {}) {
  const guild = {
    id: "g1",
    name: "시험 서버",
    available,
    channels: {
      cache: new Map([
        ["vc-pub", voice("vc-pub")],
        ["vc-secret", voice("vc-secret")],
      ]),
    },
    members: {
      fetch: async (options: unknown) => {
        asked.push(options);
        return member ? { permissionsIn: (c: { id: string }) => ({ has: () => c.id !== "vc-secret" }) } : Promise.reject(new Error("Unknown Member"));
      },
    },
  };
  return { guilds: { cache: new Map([["g1", guild]]) } };
}

test("서버 안의 나: 내가 없을 때 내가 볼 수 있는 채널에서 나온 곡만 비교하고, 서버 이름을 붙인다", async () => {
  const r = await userRecap("u1", NOV_PERIOD, NOW, clientOf() as never);
  assert.ok(r.ok);
  assert.ok(r.recap.opened);
  const server = r.extras?.server;
  assert.ok(server);
  assert.equal(server.name, "시험 서버");
  assert.deepEqual([server.of, server.overlap], [8, 0]);
  assert.deepEqual(
    server.missed.map((m) => m.key),
    ["item:yt:s0", "item:yt:s1", "item:yt:s2"],
  );
  assert.ok(!JSON.stringify(r.extras).includes("yt:x0"), "볼 수 없는 채널의 곡은 나오지 않는다");
  // 안 들은 곡에도 소리 구간 표를 붙일 재생 항목이 있다
  assert.deepEqual(r.songKeys["item:yt:s0"], ["yt:s0"]);
  // 내 기록은 기간 첫날 18시에 시작해 기간 전 기록이 없다
  assert.equal(r.extras?.recordedBefore, false);
});

test("서버 안의 나: 지금 멤버가 아닌 서버와는 비교하지 않고, 화면 집계를 묻지 않으면 더한 집계가 없다", async () => {
  const gone = await userRecap("u1", NOV_PERIOD, NOW, clientOf({ member: false }) as never);
  assert.ok(gone.ok);
  assert.ok(gone.extras);
  assert.equal(gone.extras.server, null);
  const plain = await userRecap("u1", NOV_PERIOD, NOW);
  assert.ok(plain.ok);
  assert.equal(plain.extras, null);
});

test("서버 안의 나: 멤버 판정은 서버 화면과 같다. 멤버 인텐트가 꺼져 있으면 비교하지 않고, 사용 불가 서버는 캐시를 건너뛰어 묻는다", async () => {
  useLoggedIn({ messageContent: true, guildMembers: false });
  try {
    const asked: unknown[] = [];
    const off = await userRecap("u1", NOV_PERIOD, NOW, clientOf({ asked }) as never);
    assert.ok(off.ok);
    assert.equal(off.extras?.server, null);
    assert.deepEqual(asked, [], "멤버를 묻지도 않는다");
  } finally {
    _resetIntents();
  }
  const asked: unknown[] = [];
  const r = await userRecap("u1", NOV_PERIOD, NOW, clientOf({ available: false, asked }) as never);
  assert.ok(r.ok);
  assert.ok(r.extras?.server);
  assert.deepEqual(asked, [{ user: "u1", force: true }]);
});
