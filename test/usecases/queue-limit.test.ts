// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/usecases/add-tracks.ts: 대기열 상한. 곡 추가(queueTracks)가 넘치는 곡을 빼고 몇 곡을 뺐는지 알린다.

import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import config from "../../src/config/index.ts";
import * as trackState from "../../src/player/track-state.ts";
import { NowPlayingPanel } from "../../src/ui/now-playing-panel.ts";
import { queueTracks } from "../../src/usecases/add-tracks.ts";
import type { Client } from "discord.js";
import type { QueuedTrack } from "../../src/player/track.ts";
import { fake, fakePlayer } from "../helpers/fake.ts";
import type { Player } from "../../src/player/player.ts";
import { addFailureMessage } from "../../src/ui/error-messages.ts";
import { plainText } from "../helpers/notice.ts";
import { textOf } from "../helpers/cv2.ts";
import { textFor } from "../../src/ui/text/index.ts";
const KO = textFor("ko");

const realMax = config.bot.maxQueueSize;
afterEach(() => {
  config.bot.maxQueueSize = realMax;
});

const t = (title: string, extra: Partial<QueuedTrack> = {}): QueuedTrack => ({ title, pageUrl: `https://y/${title}`, requestKey: `https://y/${title}`, platform: "youtube", duration: 0, ...extra });
const titles = (arr: QueuedTrack[]) => arr.map((x) => x.title);
const many = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => t(`${prefix}${i}`));

// 가짜 플레이어에는 패널이 없다. 갱신은 하지 않는다
class NoPanelRefresh extends NowPlayingPanel {
  override async updatePlaying() {}
}

function setup({ max, queued = 0, playing = true }: { max: number; queued?: number; playing?: boolean }) {
  config.bot.maxQueueSize = max;
  const player = fakePlayer({
    textChannel: null,
    nowPlayingMessage: null,
    connection: {},
    async play() {
      return { ok: true };
    },
    takeOverSaved: () => 0,
  });
  trackState.init(player);
  if (playing) trackState.setCurrent(player, t("now"));
  trackState.enqueue(player, many("old", queued));

  const players = new Map<string, Player>([["g", player]]);
  const bot = { players, panels: new NoPanelRefresh(fake<Client>({}), players) };
  const notices: string[] = [];
  const responder = { notifyQueued: async (draw: (T: typeof KO) => unknown) => notices.push(textOf(draw(KO))), dismissPlaceholder: async () => {} };
  const add = (tracks: QueuedTrack[], extra = {}) => queueTracks(bot, "g", { isPlaylist: tracks.length > 1, collection: "playlist", tracks, ...extra }, { id: "u1" }, responder);
  return { player, add, notices };
}

test("넘치는 곡은 빼고, 몇 곡을 뺐는지 결과와 안내에 담는다", async () => {
  const { player, add, notices } = setup({ max: 30, queued: 25 });
  const result = await add(many("new", 10));

  assert.equal(result.success, true);
  assert.equal(result.dropped, 5);
  assert.equal(player.queue.length, 30);
  assert.deepEqual(titles(player.queue.slice(25)), ["new0", "new1", "new2", "new3", "new4"], "목록의 앞부분부터 들어간다");
  assert.match(notices[0], /^### ⚠️ 일부 곡을 추가했어요!\n.*의 5곡을 대기열 26번째부터 넣었어요/);
  assert.match(notices[0], /5개의 곡을 넣지 못했어요\. \(최대 30곡\)/);
});

test("대기열이 가득 차 한 곡도 못 넣으면 실패로 돌려준다", async () => {
  const { player, add, notices } = setup({ max: 30, queued: 30 });
  const result = await add([t("x")]);

  assert.equal(result.success ? null : result.code, "queue-full");
  assert.match(result.success ? "" : plainText(addFailureMessage(KO, result)), /대기열이 가득 찼어요\.\.\. \(최대 30곡\)/);
  assert.equal(player.queue.length, 30);
  assert.deepEqual(notices, [], "추가 안내는 보내지 않는다(진입점이 실패를 알린다)");
});

test("맨 앞에 넣을 때도 새 목록의 앞부분이 들어간다", async () => {
  const { player, add } = setup({ max: 30, queued: 28 });
  const result = await add(many("new", 5), { insertFirst: true });

  assert.equal(result.dropped, 3);
  assert.deepEqual(titles(player.queue.slice(0, 3)), ["new0", "new1", "old0"]);
});

test("이어 넣기: 앵커 곡 뒤에 들어가고, 넘치면 역시 뒤쪽이 빠진다", async () => {
  const { player, add } = setup({ max: 30 });
  // 맨 앞에 넣었던 목록(p0, p1) 뒤에 기존 대기열이 있는 모양
  trackState.enqueue(player, [t("p0", { id: "p0" }), t("p1", { id: "p1" }), ...many("old", 26)]);
  const result = await add(many("new", 5), { insertAfterId: "p1" });

  assert.equal(result.dropped, 3);
  assert.deepEqual(titles(player.queue.slice(0, 5)), ["p0", "p1", "new0", "new1", "old0"]);
});

test("현재곡은 세지 않는다. 비어 있을 때 넣으면 첫 곡은 재생되고 대기열이 상한만큼 찬다", async () => {
  const { player, add } = setup({ max: 25, playing: false });
  const result = await add(many("new", 26));

  assert.equal(player.currentTrack?.title, "new0");
  assert.equal(player.queue.length, 25);
  assert.equal(result.dropped, 0);
});

test("0이면 상한이 꺼진다", async () => {
  const { player, add, notices } = setup({ max: 0, queued: 300 });
  const result = await add(many("new", 50));

  assert.equal(result.dropped, 0);
  assert.equal(player.queue.length, 350);
  assert.doesNotMatch(notices[0], /넣지 못했어요/);
});
