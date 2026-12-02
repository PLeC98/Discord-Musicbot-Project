// src/usecases/account-export.ts: 내 데이터 받기. data.json(정본), CSV(같은 줄 수), README 를 만든다. 같은 시각의 재생, 옛 형식의 리캡, 넣은 대기열 곡까지 담고 기기 기록은 대시보드 입구가 넘길 때만

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { openTempStore } from "../helpers/temp-store.ts";
import * as userSettings from "../../src/store/user-settings.ts";
import * as playerSessions from "../../src/store/player-sessions.ts";
import { listeningDb } from "../../src/store/listening-db.ts";
import { exportAccount } from "../../src/usecases/account-export.ts";
import type { QueuedTrack } from "../../src/player/track.ts";

const store = openTempStore("account-export-");
const readme = (generatedAt: string, dashboard: boolean) => `README ${generatedAt} ${dashboard}`;
after(() => store.close());

const ME = "u-export";
const live = () => listeningDb.get();
const putPersonal = (id: string, at: number) =>
  live()
    .prepare("INSERT INTO personal_plays (user_id, play_id, guild_id, item_key, kind, started_at, ended_at, recorded_from) VALUES (?, ?, 'g1', ?, 'track', ?, ?, ?)")
    .run(ME, id, `yt:${id}`, at, at + 1000, at);

test("모든 항목을 담고, CSV 와 JSON 의 줄 수가 같고, 기기 기록은 넘길 때만", () => {
  userSettings.setListening(ME, { on: true, deletedAt: null });
  userSettings.setLanguage(ME, "ko");
  putPersonal("a", 1_000);
  putPersonal("b", 1_000);
  putPersonal('c, "쉼표"', 2_000);
  live().prepare("INSERT INTO saved_recaps (scope, owner, year, recap, version, created_at) VALUES ('user', ?, 2024, '{\"old\":true}', 0, 5)").run(ME);
  const sessions = playerSessions.sessions();
  sessions.saveSession("g1", { voiceChannelId: "v1", textChannelId: "c1", volume: 40, loopMode: "off", autoplay: null, userPaused: false, positionMs: 0 });
  const mine: QueuedTrack = { title: "내가 넣은 곡", duration: 0, platform: "youtube", pageUrl: "https://y/1", requestKey: "https://y/1", requestedBy: { id: ME } };
  sessions.replaceTracks("g1", { queue: [mine] });

  const files = exportAccount(ME, { readme, now: Date.UTC(2026, 11, 3) });
  assert.deepEqual(
    files.map((one) => one.name),
    ["data.json", "personal-plays.csv", "README.txt"],
  );
  const data = JSON.parse(files[0].data.toString("utf8")) as Record<string, unknown> & { personalPlays: Array<{ playId: string }>; savedRecaps: Array<{ version: number }>; queue: Array<{ title: string }> };
  assert.deepEqual(
    data.personalPlays.map((one) => one.playId),
    ["a", "b", 'c, "쉼표"'],
    "같은 시각의 재생도 빠지지 않는다",
  );
  assert.equal(data.savedRecaps[0].version, 0, "옛 형식의 리캡도 원문으로");
  assert.deepEqual(
    data.queue.map((one) => one.title),
    ["내가 넣은 곡"],
  );
  assert.equal("sessions" in data, false, "디스코드 판에는 기기 기록이 없다");
  const csv = files[1].data
    .toString("utf8")
    .replace(/^\uFEFF/, "")
    .trimEnd()
    .split("\r\n");
  assert.equal(csv.length, 1 + 3, "머리줄과 재생 셋(쉼표가 든 값은 따옴표로)");

  const withDevices = exportAccount(ME, { readme, devices: [{ signedInAt: 1, seenAt: 2, browser: "Firefox", ip: "203.0.113.7" }] });
  assert.equal((JSON.parse(withDevices[0].data.toString("utf8")) as { sessions: unknown[] }).sessions.length, 1);
});
