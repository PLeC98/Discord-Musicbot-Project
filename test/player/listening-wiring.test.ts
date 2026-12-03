// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/player/player.ts와 청취 기록기의 연결: 실제 play(), seek(), 곡 끝, 버림이 재생 행을 어떻게 남기나

import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as h from "../helpers/player-harness.ts";
import { youtube as yt } from "../helpers/tracks.ts";
import { useDefaultDocuments } from "../helpers/config-docs.ts";
import { testText } from "../helpers/log-text.ts";
import { listeningDb } from "../../src/store/listening-db.ts";
import * as listening from "../../src/store/listening.ts";
import * as listeningPersonal from "../../src/store/listening-personal.ts";
import * as userSettings from "../../src/store/user-settings.ts";
import type { Player } from "../../src/player/player.ts";
import * as embeddedArt from "../../src/sources/embedded-art.ts";
import { itemKeyOf } from "../../src/rules/listening-keys.ts";

useDefaultDocuments();
beforeEach(() => {
  h.reset();
  listeningDb.get().exec("DELETE FROM personal_plays; DELETE FROM plays; DELETE FROM items;");
});

// 봇이 voice1에 붙어 있고 u1이 듣는 서버. 모두에게 보이는 채널이다
function inVoice(p: Player) {
  const listener = { id: "u1", user: { bot: false }, voice: { selfDeaf: false, serverDeaf: false } };
  const channel = { id: "voice1", isVoiceBased: () => true, members: new Map([["u1", listener]]), permissionsFor: () => ({ has: () => true }) };
  Object.assign(p.guild, { roles: { everyone: { id: "g1" } }, voiceStates: { cache: new Map() } });
  (p.guild.channels.cache as Map<string, unknown>).set("voice1", channel);
  Object.assign(p.guild.members.me as object, { voice: { channelId: "voice1" } });
  return p;
}

const sounded = (p: Player, ms: number) => Object.assign(p.playback?.resource as object, { playbackDuration: ms });
const rows = () => listening.recent("g1", { limit: 10 });

test("위치 이동은 같은 재생, 곡이 끝나면 원인과 청취 시간, 채널을 남기고 다음 곡은 새 재생이다", async () => {
  const first = yt("aaaaaaaaaaa", { title: "첫 곡" });
  const second = yt("bbbbbbbbbbb", { title: "둘째 곡" });
  h.seedCache("yt:aaaaaaaaaaa", first);
  h.seedCache("yt:bbbbbbbbbbb", second);
  const p = inVoice(h.makePlayer());
  p.currentTrack = first;
  p.queue = [second];
  try {
    await p.play(0);
    const id = p.recorder.playId;
    sounded(p, 10_000);
    await p.seek(60_000, "seek");
    assert.equal(p.recorder.playId, id, "위치 이동은 같은 재생");
    sounded(p, 5000);
    await p.onTrackEnd("skip");
    assert.notEqual(p.recorder.playId, id, "다음 곡은 새 재생");

    const [row] = rows();
    assert.equal(row?.id, id);
    assert.equal(row?.endReason, "skipped");
    assert.equal(row?.playedMs, 15_000);
    assert.equal(row?.heardMs, 15_000);
    assert.equal(row?.listeners.max, 1);
    assert.deepEqual(row?.extra.heard, [
      [0, 10_000],
      [60_000, 65_000],
    ]);
    assert.deepEqual(row?.channels, [{ id: "voice1", public: true }]);
    assert.equal(row?.title, "첫 곡");
  } finally {
    h.dispose(p);
  }
});

test("멤버 캐시에 없는 사람도 개인 기록을 켰으면 듣는 사람으로 센다. 나머지는 봇인지 몰라 수만 센다", async () => {
  const track = yt("ggggggggggg");
  h.seedCache("yt:ggggggggggg", track);
  userSettings.setListening("u-uncached", { on: true, deletedAt: null });
  const p = inVoice(h.makePlayer());
  const states = p.guild.voiceStates.cache as unknown as Map<string, unknown>;
  states.set("u-uncached", { id: "u-uncached", channelId: "voice1", member: null, selfDeaf: false, serverDeaf: false });
  states.set("u-unknown", { id: "u-unknown", channelId: "voice1", member: null, selfDeaf: false, serverDeaf: false });
  p.currentTrack = track;
  try {
    await p.play(0);
    sounded(p, 5000);
    await p.onTrackEnd("skip");
    const [row] = rows();
    assert.deepEqual([row?.listeners.max, row?.listeners.undetermined], [2, 1]);
    assert.equal(listeningPersonal.recentPersonal("u-uncached")[0]?.heardMs, 5000);
  } finally {
    h.dispose(p);
    userSettings.removeAll();
  }
});

test("한 곡 반복으로 다시 시작하면 닫고 새 재생을 연다", async () => {
  const track = yt("ccccccccccc");
  h.seedCache("yt:ccccccccccc", track);
  const p = inVoice(h.makePlayer());
  p.currentTrack = track;
  p.loop = "track";
  try {
    await p.play(0);
    const id = p.recorder.playId;
    sounded(p, 3000);
    await p.onTrackEnd("skip");
    assert.ok(p.recorder.playId && p.recorder.playId !== id);
    assert.equal(listening.play(id ?? "")?.loopMode, "track");
  } finally {
    h.dispose(p);
  }
});

test("플레이어를 버리면 재생을 버린 원인으로 닫고, 소리가 나지 않은 재생은 남기지 않는다", async () => {
  const played = yt("ddddddddddd");
  const silent = yt("eeeeeeeeeee");
  h.seedCache("yt:ddddddddddd", played);
  h.seedCache("yt:eeeeeeeeeee", silent);
  const p = inVoice(h.makePlayer());
  p.currentTrack = played;
  await p.play(0);
  sounded(p, 4000);
  await p.dispose({ reason: testText("나감"), session: "save", end: "leave" });
  assert.equal(p.recorder.playId, null);
  assert.equal(rows()[0]?.endReason, "left", "나감은 사람이 정지한 것과 구분해 남긴다");

  const q = inVoice(h.makePlayer());
  q.currentTrack = silent;
  await q.play(0);
  await q.dispose({ reason: testText("정지"), session: "remove", end: "stop" });
  assert.equal(rows().length, 1, "소리가 나지 않은 재생은 없다");
});

test("직접 링크 곡의 파일 태그를 받으면 곡 정보로 쓰지 않는 연도, 장르, ISRC까지 재생 항목의 음원 메타데이터로 남긴다", () => {
  const file = yt("fffffffffff");
  const track = { ...file, platform: "direct", audioUrl: "https://files.example/a.mp3?sig=1", requestKey: "https://files.example/a.mp3?sig=1", pageUrl: "https://files.example/a.mp3?sig=1" };
  const p = h.makePlayer();
  p.currentTrack = track;
  try {
    const key = embeddedArt.directKeyOf(track);
    assert.ok(key);
    p.takeFileTags(key, { tags: { title: "곡", artist: "가수", album: null, year: 2003, genre: "Electronic", isrc: "USAB12345678" }, art: null });
    const raw = listening.audioMetaOf(itemKeyOf(track.audioUrl) ?? "");
    assert.deepEqual([raw?.year, raw?.genre, raw?.isrc, raw?.title], [2003, "Electronic", "USAB12345678", "곡"]);
  } finally {
    h.dispose(p);
  }
});
