// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/player/idle-leave.ts, src/ui/now-playing-panel.ts: 곡이 없을 때 나갈 시각이 바뀌면 끝난 패널이 따라간다.
//
// 끝난 패널의 "n분 후 쉬러 갈게요"는 두 타이머(대기열 소진, 혼자 남음) 중 먼저 끝나는 쪽이다. 실제로 나가는 때가 그것이다.

import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { IdleLeave } from "../../src/player/idle-leave.ts";
import * as playerEvents from "../../src/player/events.ts";
import { NowPlayingPanel } from "../../src/ui/now-playing-panel.ts";
import type { Player, PanelMessage } from "../../src/player/player.ts";
import type { Client } from "discord.js";
import { withConfig } from "../helpers/config.ts";
import { fake, fakePlayer } from "../helpers/fake.ts";
import * as staySeats from "../../src/store/stay-seats.ts";
import { openTempStore } from "../helpers/temp-store.ts";
import { testText } from "../helpers/log-text.ts";
import type { LogText } from "../../src/infra/log/log-text.ts";

// 24/7 자리를 적는다
const store = openTempStore("idle-leave-");
after(() => store.close());

const ALONE_MS = 60_000;
const EMPTY_MS = 300_000;

// 퇴장 타이머가 건드리는 것만 둔 플레이어
function player(currentTrack: object | null = null) {
  return fakePlayer({ currentTrack, guild: { id: "g", name: "G" }, voiceChannel: { id: "v", name: "V" }, syncHolds() {} });
}

let cleanups: Array<() => void> = [];
afterEach(() => {
  for (const fn of cleanups) fn();
  cleanups = [];
});

// 알린 시각을 모은다. 타이머는 테스트가 끝나면 취소한다(길게 잡아 터지지 않는다)
function watch(idle: InstanceType<typeof IdleLeave>) {
  const told: Array<number | null> = [];
  const off = playerEvents.on("leaving", (_p, at) => told.push(at));
  cleanups.push(() => {
    off();
    idle.stop();
  });
  return told;
}

const near = (actual: number | null | undefined, expected: number) => actual != null && Math.abs(actual - expected) < 2000;

test("곡이 없을 때 혼자 남으면 먼저 끝나는 쪽 시각을, 사람이 돌아오면 대기열 소진 시각을 알린다", () =>
  withConfig({ bot: { leaveDelayAloneMs: ALONE_MS, leaveDelayQueueEmptyMs: EMPTY_MS } }, () => {
    const idle = new IdleLeave(player());
    const told = watch(idle);
    const start = Date.now();
    idle.scheduleEmpty();
    assert.deepEqual(told, [], "대기열 소진 시각은 끝난 패널이 처음부터 적는다");

    idle.onAlone(true);
    assert.ok(near(told[0], start + ALONE_MS), "혼자 남음이 먼저 끝난다");

    idle.onAlone(false);
    assert.ok(near(told[1], start + EMPTY_MS), "돌아오면 대기열 소진 시각으로");
  }));

test("혼자 남음 시간은 걸 때마다 읽는다: 운영 설정값을 바꾸면 지금 플레이어의 다음 타이머부터", () => {
  const idle = withConfig({ bot: { leaveDelayAloneMs: ALONE_MS } }, () => new IdleLeave(player()));
  watch(idle);
  withConfig({ bot: { leaveDelayAloneMs: ALONE_MS * 3 } }, () => {
    const start = Date.now();
    idle.onAlone(true);
    assert.ok(near(idle.aloneAt, start + ALONE_MS * 3), "만든 뒤 바꾼 값");
  });
});

test("혼자 남음이 대기열 소진보다 늦으면 대기열 소진 시각 그대로", () =>
  withConfig({ bot: { leaveDelayAloneMs: EMPTY_MS * 2, leaveDelayQueueEmptyMs: EMPTY_MS } }, () => {
    const idle = new IdleLeave(player());
    const told = watch(idle);
    const start = Date.now();
    idle.scheduleEmpty();
    idle.onAlone(true);
    assert.ok(near(told[0], start + EMPTY_MS));
  }));

test("버릴 때, 타이머가 없었을 때, 재생 중일 때는 알리지 않는다", () =>
  withConfig({ bot: { leaveDelayAloneMs: ALONE_MS, leaveDelayQueueEmptyMs: EMPTY_MS } }, () => {
    const idle = new IdleLeave(player());
    const told = watch(idle);
    idle.onAlone(true);
    told.length = 0;
    idle.stop();
    assert.deepEqual(told, [], "버릴 때");
    idle.onAlone(false);
    assert.deepEqual(told, [], "타이머가 돌지 않았으면 돌아온 것을 알릴 것이 없다");

    const playing = new IdleLeave(player({ title: "곡" }));
    const toldPlaying = watch(playing);
    playing.onAlone(true);
    playing.onAlone(false);
    assert.deepEqual(toldPlaying, [], "재생 패널은 나갈 시각을 보이지 않는다");
  }));

test("옮겨져도 혼자면 새 채널 기준으로 다시 잰다", () =>
  withConfig({ bot: { leaveDelayAloneMs: ALONE_MS, leaveDelayQueueEmptyMs: EMPTY_MS } }, () => {
    const idle = new IdleLeave(player());
    const told = watch(idle);
    idle.onAlone(true);
    const first = idle.aloneAt;
    idle.restartAlone();
    assert.equal(told.length, 2, "다시 잰 시각을 알린다");
    assert.ok(idle.aloneAt !== null && first !== null && idle.aloneAt >= first);
  }));

// ── 패널 ──

class RecordingPanel extends NowPlayingPanel {
  drawn: Array<{ reason: string; leavesAt?: number | null; dedicated: boolean }> = [];
  override async _showIdle(_player: Player, _live: PanelMessage | null, look: { reason: string; leavesAt?: number | null; dedicated: boolean }) {
    this.drawn.push(look);
  }
  override async _panelIsDedicated() {
    return true;
  }
}

test("음성에 남아 기다리는 끝난 패널만 새 시각으로 다시 그린다", async () => {
  const panels = new RecordingPanel(fake<Client>({}), new Map());
  const idlePlayer = fake<Player>(player());

  panels.idleViews.set("g", { reason: "queue-end", leavesAt: 1000 });
  await panels.updateIdleLeave(idlePlayer, 500);
  assert.deepEqual(panels.drawn, [{ reason: "queue-end", leavesAt: 500, staying: false, dedicated: true }]);
  assert.equal(panels.idleViews.get("g")?.leavesAt, 500, "다시 올릴 때도 같은 모양으로");

  await panels.updateIdleLeave(idlePlayer, 500);
  assert.equal(panels.drawn.length, 1, "시각이 같으면 고치지 않는다");

  panels.idleViews.set("g", { reason: "stop", leavesAt: null });
  await panels.updateIdleLeave(idlePlayer, 700);
  assert.equal(panels.drawn.length, 1, "음성을 떠난 모양은 나갈 시각이 없다");

  panels.idleViews.set("g", { reason: "joined", leavesAt: 1000 });
  await panels.updateIdleLeave(fake<Player>(player({ title: "곡" })), 700);
  assert.equal(panels.drawn.length, 1, "재생 중이면 끝난 패널이 아니다");
});

test("끝난 패널의 처음 나갈 시각도 idle이 정한다: 혼자 남음이 먼저면 그쪽, 틀 게 없음이 0이면 시각 없음", () =>
  withConfig({ bot: { leaveDelayAloneMs: ALONE_MS, leaveDelayQueueEmptyMs: EMPTY_MS } }, () => {
    const idle = new IdleLeave(player());
    watch(idle);
    const start = Date.now();
    assert.ok(near(idle.upcomingLeave(), start + EMPTY_MS), "타이머를 걸기 전이면 걸 시각");
    idle.onAlone(true);
    assert.ok(near(idle.upcomingLeave(), start + ALONE_MS));
    idle.stop();
    withConfig({ bot: { leaveDelayQueueEmptyMs: 0 } }, () => assert.equal(idle.upcomingLeave(), null));
  }));

test("틀 게 없음이 0이면 곡 없이 기다리는 어느 길이든 바로 나간다", async () =>
  withConfig({ bot: { leaveDelayQueueEmptyMs: 0 } }, async () => {
    const disposed: LogText[] = [];
    const p = player();
    Object.assign(p, { queue: [], dispose: async (o: { reason: LogText }) => void disposed.push(o.reason) });
    const idle = new IdleLeave(p);
    cleanups.push(() => idle.stop());
    const waiting = testText("곡 없이 대기");
    idle.scheduleEmpty(waiting);
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.deepEqual(disposed, [waiting]);
  }));

test("24/7 자리에 있으면 두 타이머를 걸지 않고 나갈 시각도 없다. 켜고 끄면 지금 상태로 다시 걸고, 자리가 아닌 채널이면 보통대로", () =>
  withConfig({ bot: { leaveDelayAloneMs: ALONE_MS, leaveDelayQueueEmptyMs: EMPTY_MS } }, () => {
    const p = player();
    Object.assign(p, { queue: [], pause: { holds: new Set(["alone"]) } });
    const idle = new IdleLeave(p);
    const told = watch(idle);
    staySeats.set("g", "v");
    try {
      idle.scheduleEmpty();
      idle.onAlone(true);
      assert.equal(idle.emptyTimer, null);
      assert.equal(idle.aloneTimer, null);
      assert.equal(idle.upcomingLeave(), null);

      staySeats.clear("g");
      idle.reconsider();
      assert.ok(idle.emptyTimer && idle.aloneTimer, "끄면 지금부터 두 타이머");
      assert.ok(near(told.at(-1) ?? null, Date.now() + ALONE_MS));

      staySeats.set("g", "v");
      idle.reconsider();
      assert.equal(idle.emptyTimer, null, "다시 켜면 지운다");
      assert.equal(told.at(-1), null);

      staySeats.set("g", "other");
      assert.equal(idle.seated(), false, "자리가 아닌 채널이면 보통대로");
    } finally {
      staySeats.clear("g");
    }
  }));
