// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/usecases/account-export.ts, src/store/personal-export-rows.ts: 개인 데이터 받기. data.json(정본), CSV(같은 줄 수), README 를 만든다. 같은 시각의 재생, 넣은 대기열 곡까지 담고 기기 기록은 대시보드 진입점이 넘길 때만.
// 받기 간격은 진입점마다 받기 시작할 때 세고, 실패하거나 지우면 되돌린다

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { openTempStore } from "../helpers/temp-store.ts";
import * as userSettings from "../../src/store/user-settings.ts";
import * as playerSessions from "../../src/store/player-sessions.ts";
import { listeningDb } from "../../src/store/listening-db.ts";
import { exportAccount, exportWait, forgetExport, EXPORT_EVERY_MS } from "../../src/usecases/account-export.ts";
import { closeStatsWorker } from "../../src/store/listening-query.ts";
import type { QueuedTrack } from "../../src/player/track.ts";

const store = openTempStore("account-export-");
const readme = (generatedAt: string, dashboard: boolean) => `README ${generatedAt} ${dashboard}`;
after(async () => {
  await closeStatsWorker();
  store.close();
});

const ME = "u-export";
const live = () => listeningDb.get();
const putPersonal = (id: string, at: number) =>
  live()
    .prepare("INSERT INTO personal_plays (user_id, play_id, guild_id, item_key, kind, started_at, ended_at, recorded_from) VALUES (?, ?, 'g1', ?, 'track', ?, ?, ?)")
    .run(ME, id, `yt:${id}`, at, at + 1000, at);

test("모든 항목을 담고, CSV 와 JSON 의 줄 수가 같고, 기기 기록은 넘길 때만", async () => {
  userSettings.setListening(ME, { on: true, deletedAt: null });
  userSettings.setLanguage(ME, "ko");
  putPersonal("a", 1_000);
  putPersonal("b", 1_000);
  putPersonal('c, "쉼표"', 2_000);
  const sessions = playerSessions.sessions();
  sessions.saveSession("g1", { voiceChannelId: "v1", textChannelId: "c1", volume: 40, loopMode: "off", autoplay: null, userPaused: false, positionMs: 0 });
  const mine: QueuedTrack = { title: "내가 넣은 곡", duration: 0, platform: "youtube", pageUrl: "https://y/1", requestKey: "https://y/1", requestedBy: { id: ME } };
  sessions.replaceTracks("g1", { queue: [mine] });

  const files = await exportAccount(ME, { via: "discord", readme, now: Date.UTC(2026, 11, 3) });
  assert.deepEqual(
    files.map((one) => one.name),
    ["data.json", "personal-plays.csv", "README.txt"],
  );
  const data = JSON.parse(files[0].data.toString("utf8")) as Record<string, unknown> & { personalPlays: Array<{ playId: string }>; queue: Array<{ title: string }> };
  assert.deepEqual(
    data.personalPlays.map((one) => one.playId),
    ["a", "b", 'c, "쉼표"'],
    "같은 시각의 재생도 빠지지 않는다",
  );
  assert.deepEqual(
    data.queue.map((one) => one.title),
    ["내가 넣은 곡"],
  );
  assert.equal("sessions" in data, false, "디스코드 쪽에는 기기 기록이 없다");
  assert.equal((data.account as { guildLayout: unknown }).guildLayout, null, "정한 적 없는 서버 배치");
  assert.equal((data.account as { listeningOffer: unknown }).listeningOffer, null, "안내한 적 없음");
  const csv = files[1].data
    .toString("utf8")
    .replace(/^\uFEFF/, "")
    .trimEnd()
    .split("\r\n");
  assert.equal(csv.length, 1 + 3, "머리줄과 재생 셋(쉼표가 든 값은 따옴표로)");

  const folder = { folder: "abcdefghijkl", name: "친구들", color: "teal" as const, guilds: ["10000000000000000001"] };
  userSettings.setGuildLayout(ME, 0, [folder]);
  userSettings.update(ME, { listeningOffer: { at: 0, declined: true } });
  const withDevices = await exportAccount(ME, { via: "dashboard", readme, devices: [{ signedInAt: 1, seenAt: 2, browser: "Firefox", ip: "203.0.113.7" }] });
  assert.deepEqual((JSON.parse(withDevices[0].data.toString("utf8")) as { account: { guildLayout: unknown } }).account.guildLayout, [folder], "폴더 이름은 사용자가 쓴 글이라 담는다");
  assert.deepEqual((JSON.parse(withDevices[0].data.toString("utf8")) as { account: { listeningOffer: unknown } }).account.listeningOffer, { at: "1970-01-01T00:00:00.000Z", declined: true });
  assert.equal((JSON.parse(withDevices[0].data.toString("utf8")) as { sessions: unknown[] }).sessions.length, 1);
});

test("받기 간격: 진입점마다 따로 받기 시작하면 10분을 세고, 묶음을 만들다 실패하면 되돌리고, 계정을 지우면 둘 다 버린다", async () => {
  const now = Date.now();
  forgetExport(ME);
  assert.equal(exportWait(ME, "discord", now), 0);
  await exportAccount(ME, { via: "discord", readme, now });
  assert.equal(exportWait(ME, "discord", now), EXPORT_EVERY_MS);
  assert.equal(exportWait(ME, "dashboard", now), 0, "디스코드에서 받아도 대시보드(기기 기록이 든 파일)는 막지 않는다");
  assert.equal(exportWait(ME, "discord", now + EXPORT_EVERY_MS), 0, "10분이 지나면 다시 받는다");
  await exportAccount(ME, { via: "dashboard", readme, now });
  forgetExport(ME, "discord");
  assert.equal(exportWait(ME, "discord", now), 0);
  assert.equal(exportWait(ME, "dashboard", now), EXPORT_EVERY_MS, "진입점을 정해 지우면 그 진입점만");
  forgetExport(ME);
  assert.equal(exportWait(ME, "dashboard", now), 0, "진입점 없이 지우면(계정 삭제) 모두");

  live().exec("ALTER TABLE personal_plays RENAME TO personal_plays_away");
  try {
    await assert.rejects(exportAccount(ME, { via: "discord", readme, now }));
  } finally {
    live().exec("ALTER TABLE personal_plays_away RENAME TO personal_plays");
  }
  assert.equal(exportWait(ME, "discord", now), 0, "실패한 받기는 세지 않는다");
});

test("data.json 의 개인 기록 자리는 사용자 값과 겹치지 않는다(제목에 같은 글자가 있어도 그대로)", async () => {
  forgetExport(ME);
  live().prepare("INSERT INTO items (key, platform, title, kind, first_seen, last_seen) VALUES ('yt:a', 'youtube', ?, 'track', 0, 0)").run('"personalPlays": "\u0000plays\u0000"');
  const files = await exportAccount(ME, { via: "discord", readme });
  const data = JSON.parse(files[0].data.toString("utf8")) as { personalPlays: Array<{ playId: string; title: string | null }> };
  assert.equal(data.personalPlays.find((one) => one.playId === "a")?.title, '"personalPlays": "\u0000plays\u0000"');
});
