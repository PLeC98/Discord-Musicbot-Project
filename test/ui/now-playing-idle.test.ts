// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/ui/now-playing-panel.ts: 전용 채널의 패널. 끝난 패널을 재생 화면으로 고쳐 쓰고, 묻히면 맨 아래로, 음성에서 나가면 문구를 고친다.
// 전용 채널이 있으면 패널은 늘 그 채널에 둔다.

import { useTestLanguage } from "../../src/rules/languages.ts";
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { Collection, SnowflakeUtil } from "discord.js";
import { NowPlayingPanel } from "../../src/ui/now-playing-panel.ts";
import * as tempStore from "../helpers/temp-store.ts";
import * as playerEvents from "../../src/player/events.ts";
import { withConfig } from "../helpers/config.ts";
import { useDefaultDocuments, useDocument } from "../helpers/config-docs.ts";
import { useUploaded } from "../../src/ui/icons.ts";
import type { Client, Guild, GuildBasedChannel, GuildTextBasedChannel, WebhookClient } from "discord.js";
import type { Player } from "../../src/player/player.ts";
import type { PanelStore } from "../../src/ui/panel-location.ts";
import type { PanelRecord } from "../../src/store/panel-records.ts";
import { fake, fakePlayer } from "../helpers/fake.ts";
import { youtube } from "../helpers/tracks.ts";
import { sessions } from "../../src/store/player-sessions.ts";
import { textFor } from "../../src/ui/text/index.ts";
const KO = textFor("ko");

const BOT = "bot-chan";
// 전용 채널은 임시 DB에 둔다. null이면 없앤다
const store = tempStore.openTempStore("idle-panel-");
after(() => store.close());
const setBotChannel = (id: string | null) => tempStore.setGuild("g1", { botChannel: id });
beforeEach(() => setBotChannel(BOT));

// 보내고 고친 패널 내용. 여기서 보는 필드만
type Payload = { components: Array<{ toJSON?(): unknown }>; files?: Array<{ name: string }>; attachments?: unknown[] };
type Posted = { channel: string; payload: Payload; id: string };
type Calls = { sent: Posted[]; edited: Posted[]; deleted: string[]; editError?: Error };
// 채널 캐시에 둔 메시지. 묻혔는지 볼 때 읽는 필드
type Cached = { id: string; createdTimestamp: number };

function makeChannel(id: string, calls: Calls) {
  return {
    id,
    send: async (payload: Payload) => {
      const message = { id: `plain-${calls.sent.length}` };
      calls.sent.push({ channel: id, payload, id: message.id });
      return message;
    },
    messages: { cache: new Collection<string, Cached>(), delete: async (messageId: string) => calls.deleted.push(`${id}:${messageId}`) },
    lastMessageId: null as string | null,
  };
}
type TestChannel = ReturnType<typeof makeChannel>;

// 채널마다 웹훅 가짜. 보낸 것, 고친 것, 지운 것을 적는다
class TestPanels extends NowPlayingPanel {
  calls: Calls;
  next = 500;

  constructor(client: Client, players: Map<string, Player>, calls: Calls, panelStore: PanelStore) {
    super(client, players, { panelStore });
    this.calls = calls;
  }
  override async getOrCreateWebhook(channel: GuildBasedChannel) {
    const calls = this.calls;
    return fake<WebhookClient>({
      send: async (payload: Payload) => {
        const id = String(this.next++);
        calls.sent.push({ channel: channel.id, payload, id });
        return { id, channel_id: channel.id };
      },
      async editMessage(id: string, payload: Payload) {
        if (calls.editError) throw calls.editError;
        calls.edited.push({ channel: channel.id, id, payload });
        return { id };
      },
      async deleteMessage(id: string) {
        calls.deleted.push(`${channel.id}:${id}`);
      },
    });
  }
}

function setup({ record = null }: { record?: PanelRecord | null } = {}) {
  const calls: Calls = { sent: [], edited: [], deleted: [] };
  const channels = new Collection<string, TestChannel>([
    [BOT, makeChannel(BOT, calls)],
    ["general", makeChannel("general", calls)],
  ]);
  const guild = fake<Guild>({ id: "g1", channels: { cache: channels } });
  const players = new Map<string, Player>();
  const client = fake<Client>({ guilds: { cache: new Collection([["g1", guild]]) }, user: { username: "bot", displayName: "bot", displayAvatarURL: () => "https://example.org/a.png" } });
  const records = new Map<string, PanelRecord | null>(record ? [["g1", record]] : []);
  const panelStore: PanelStore = {
    getPanel: async (g) => records.get(g) ?? null,
    setPanel: async (g, channelId, messageId) => {
      records.set(g, messageId ? { channelId, messageId } : null);
    },
  };
  const panels = new TestPanels(client, players, calls, panelStore);
  // 패널을 둘 채널. 가짜 채널을 텍스트 채널로 본다
  const text = (id: string) => {
    const channel = channels.get(id);
    assert.ok(channel, `${id} 채널이 있다`);
    return fake<GuildTextBasedChannel>(channel);
  };
  return { panels, guild, channels, calls, records, players, text };
}

function makePlayer(guild: Guild, textChannel: GuildTextBasedChannel, over: object = {}) {
  return fakePlayer({
    guild,
    textChannel,
    sessionId: "s1",
    queue: [],
    previousTracks: [],
    loop: "off",
    paused: false,
    pause: { heldBy: null, userPaused: false },
    getCurrentTime: () => 0,
    currentTrack: { title: "곡", pageUrl: "https://example.org/a", requestKey: "https://example.org/a", duration: 100, platform: "youtube", thumbnail: "https://example.org/t.jpg" },
    nowPlayingMessage: null,
    nowPlayingWebhook: null,
    ...over,
  });
}

const textOf = (payload: Payload) => JSON.stringify(payload.components.map((c) => (typeof c.toJSON === "function" ? c.toJSON() : c)));
const bury = (channel: TestChannel | undefined, now: number) => channel?.messages.cache.set("950", { id: "950", createdTimestamp: now - 60_000 });

async function play(panels: NowPlayingPanel, player: Player) {
  assert.ok(player.currentTrack, "틀 곡이 있다");
  try {
    await panels.postPlaying(player, player.currentTrack);
  } finally {
    panels.stopProgressUpdate("g1");
  }
}

test("전용 채널: 끝난 패널이 맨 아래면 그 메시지를 재생 화면으로 고친다. 새로 올리지 않는다", async () => {
  const { panels, guild, calls, records, text } = setup({ record: { channelId: BOT, messageId: "900" } });
  const player = makePlayer(guild, text(BOT));
  if (player.currentTrack) player.currentTrack.title = "곡 \u{1F3B5}";

  await play(panels, player);

  assert.equal(calls.sent.length, 0);
  assert.equal(calls.edited.length, 1);
  assert.equal(calls.edited[0].id, "900");
  assert.deepEqual(calls.edited[0].payload.attachments, [], "종료 모양의 투명 썸네일 첨부를 뗀다");
  assert.match(textOf(calls.edited[0].payload), /현재 재생 중/);
  assert.ok(textOf(calls.edited[0].payload).includes("[곡 \u{1F3B5}]("), "기록된 패널은 웹훅으로 고쳐 이모지를 그대로 둔다");
  assert.equal(player.nowPlayingMessage?.id, "900");
  assert.deepEqual(records.get("g1"), { channelId: BOT, messageId: "900" });
});

// 채널의 마지막 메시지 ID를 지정한 시각에 만든 메시지의 ID로 둔다(채널 캐시에는 넣지 않는다)
const lastAt = (channel: TestChannel | undefined, at: number) => {
  if (channel) channel.lastMessageId = SnowflakeUtil.generate({ timestamp: at }).toString();
};

test("전용 채널: 이번 실행 전에 올라온 메시지(다시 시작 공지)가 끝난 패널 아래에 있으면 패널을 맨 아래에 새로 올린다", async () => {
  const unseen = setup({ record: { channelId: BOT, messageId: "900" } });
  lastAt(unseen.channels.get(BOT), unseen.panels.startedAt - 60_000);
  await play(unseen.panels, makePlayer(unseen.guild, unseen.text(BOT)));
  assert.equal(unseen.calls.edited.length, 0, "채널 캐시에 없어도 묻힌 것으로 본다");
  assert.equal(unseen.calls.sent.length, 1);
  assert.ok(unseen.calls.deleted.includes(`${BOT}:900`));

  // 이번 실행 중에 올라온 메시지는 채널 캐시로만 판단한다(지워진 안내의 ID가 남아 있어도 패널을 고쳐 쓴다)
  const seen = setup({ record: { channelId: BOT, messageId: "900" } });
  lastAt(seen.channels.get(BOT), seen.panels.startedAt + 1_000);
  await play(seen.panels, makePlayer(seen.guild, seen.text(BOT)));
  assert.equal(seen.calls.sent.length, 0);
  assert.equal(seen.calls.edited[0].id, "900");
});

test("새로 틀기 시작하면 대시보드에 알린다", async () => {
  const { panels, guild, text } = setup({ record: { channelId: BOT, messageId: "900" } });
  const seen: string[] = [];
  const off = playerEvents.on("touched", (g) => seen.push(g));
  try {
    await play(panels, makePlayer(guild, text(BOT)));
  } finally {
    off();
  }
  assert.deepEqual(seen, ["g1"]);
});

test("전용 채널: 끝난 패널이 묻혀 있으면 맨 아래에 새로 올리고 옛 패널을 지운다", async () => {
  const { panels, guild, channels, calls, records, text } = setup({ record: { channelId: BOT, messageId: "900" } });
  bury(channels.get(BOT), Date.now());

  const player = makePlayer(guild, text(BOT));
  if (player.currentTrack) player.currentTrack.title = "곡 \u{1F3B5}";
  await play(panels, player);

  assert.equal(calls.edited.length, 0);
  assert.equal(calls.sent.length, 1);
  assert.ok(textOf(calls.sent[0].payload).includes("[곡 \u{1F3B5}]("), "웹훅으로 올린 패널은 이모지를 그대로 둔다");
  assert.ok(calls.deleted.includes(`${BOT}:900`));
  assert.equal(records.get("g1")?.messageId, calls.sent[0].id);
});

test("전용 채널이 있으면 다른 채널에서 틀어도 패널은 전용 채널에. 없으면 요청한 채널", async () => {
  const withBot = setup();
  await play(withBot.panels, makePlayer(withBot.guild, withBot.text("general")));
  assert.equal(withBot.calls.sent[0].channel, BOT);

  setBotChannel(null);
  const noBot = setup({ record: { channelId: "general", messageId: "800" } });
  await play(noBot.panels, makePlayer(noBot.guild, noBot.text("general")));
  assert.equal(noBot.calls.sent[0].channel, "general");
  assert.equal(noBot.calls.edited.length, 0, "전용 채널이 아니면 옛 패널을 고쳐 쓰지 않는다");
  assert.ok(noBot.calls.deleted.includes("general:800"));
});

test("살아 있는 패널이 없을 때 끝나면 기록된 패널의 문구만 고친다. 종료 메시지는 없다", async () => {
  const { panels, guild, calls, text } = setup({ record: { channelId: BOT, messageId: "900" } });
  const player = makePlayer(guild, text("general"), { currentTrack: null });

  await panels.drawEndedPanel(player, { reason: "disconnected" });

  assert.equal(calls.edited.length, 1);
  assert.equal(calls.edited[0].id, "900");
  assert.match(textOf(calls.edited[0].payload), /쉬는 중이에요.*곡을 입력하면/);
  assert.equal(calls.sent.length, 0);
});

test("끝난 패널이 묻히면 기억해 둔 문구로 맨 아래에 다시 올린다", async () => {
  const { panels, guild, channels, calls, records, players } = setup({ record: { channelId: BOT, messageId: "900" } });
  const now = Date.now();
  panels.idleViews.set("g1", { reason: "leave", leavesAt: null });

  await panels.repinIdlePanel(guild, BOT, now);
  assert.equal(calls.sent.length, 0, "묻히지 않았으면 그대로");

  bury(channels.get(BOT), now);
  await panels.repinIdlePanel(guild, "general", now);
  assert.equal(calls.sent.length, 0, "전용 채널이 아닌 곳의 메시지는 상관없다");

  players.set("g1", fakePlayer({ currentTrack: {}, nowPlayingMessage: { id: "1" } }));
  await panels.repinIdlePanel(guild, BOT, now);
  assert.equal(calls.sent.length, 0, "재생 중이면 5초 갱신이 맡는다");
  let reposted = 0;
  panels._isBuried = async () => true;
  panels._repostNowPlaying = async () => void reposted++;
  panels.heldProgress.add("g1");
  await panels.repinIdlePanel(guild, BOT, now);
  assert.equal(reposted, 1, "멈춰 5초 갱신이 쉬는 재생 패널은 여기서 다시 올린다");
  assert.equal(calls.sent.length, 0, "끝난 패널을 올리지 않는다");
  panels.heldProgress.delete("g1");
  players.clear();

  await panels.repinIdlePanel(guild, BOT, now);
  assert.equal(calls.sent.length, 1);
  assert.equal(calls.sent[0].channel, BOT);
  assert.match(textOf(calls.sent[0].payload), /듣고 있던 곡이 있어요/);
  assert.equal(calls.sent[0].payload.files?.[0].name, "blank.png");
  assert.ok(calls.deleted.includes(`${BOT}:900`));
  assert.equal(records.get("g1")?.messageId, calls.sent[0].id);
});

test("전용 채널이 있는 서버에서 다른 채널로 틀고 끝나도 종료 메시지는 요청한 채널에 가지 않는다", async () => {
  const { panels, guild, calls, text } = setup({ record: { channelId: BOT, messageId: "900" } });
  const player = makePlayer(guild, text("general"));

  await play(panels, player); // 전용 채널의 끝난 패널을 고쳐 쓴다
  await panels.drawEndedPanel(player, { reason: "queue-end" });

  assert.equal(calls.edited.at(-1)?.id, "900", "패널은 전용 채널에서 종료 모양으로");
  assert.equal(calls.sent.filter((s) => s.channel === "general").length, 0);
});

test("기동: 전용 채널에 남은 패널은 음성 밖 문구로 고친다. 새로 올리지 않는다", async () => {
  const { panels, calls } = setup({ record: { channelId: BOT, messageId: "900" } });
  await panels.restorePanels();
  assert.equal(calls.sent.length, 0);
  assert.equal(calls.edited.length, 1);
  assert.match(textOf(calls.edited[0].payload), /쉬는 중이에요.*곡을 입력하면/);
});

test("기동: 꺼져 있던 동안 올라온 메시지에 전용 채널 패널이 묻혔으면 고쳐 쓰지 않고 맨 아래에 새로 올린다", async () => {
  const { panels, channels, calls, records } = setup({ record: { channelId: BOT, messageId: "900" } });
  lastAt(channels.get(BOT), panels.startedAt - 60_000);
  await panels.restorePanels();
  assert.equal(calls.edited.length, 0);
  assert.equal(calls.sent.length, 1);
  assert.match(textOf(calls.sent[0].payload), /쉬는 중이에요/);
  assert.ok(calls.deleted.includes(`${BOT}:900`));
  assert.equal(records.get("g1")?.messageId, calls.sent[0].id);
});

test("기동: 되살릴 곡이 저장된 서버(복원을 건너뛰었다)는 /join으로 이어 들을 수 있다고 적는다. 곡 없이 저장된 세션은 쉬는 중", async () => {
  sessions().saveSession("g1", { voiceChannelId: "vc1", textChannelId: BOT, volume: 100, loopMode: "off", autoplay: null, userPaused: false, positionMs: 0 });
  try {
    const empty = setup({ record: { channelId: BOT, messageId: "900" } });
    await empty.panels.restorePanels();
    assert.match(textOf(empty.calls.edited[0].payload), /쉬는 중이에요/);

    sessions().append("g1", [youtube("bbbbbbbbbbb")]);
    const queued = setup({ record: { channelId: BOT, messageId: "900" } });
    await queued.panels.restorePanels();
    assert.match(textOf(queued.calls.edited[0].payload), /듣고 있던 곡이 있어요.*\/join/, "대기열만 있어도");

    sessions().removeSession("g1");
    sessions().saveSession("g1", { voiceChannelId: "vc1", textChannelId: BOT, volume: 100, loopMode: "off", autoplay: null, userPaused: false, positionMs: 0 });
    sessions().setCurrent("g1", { ...youtube("aaaaaaaaaaa"), requestedBy: { id: "u1" } });
    const saved = setup({ record: { channelId: BOT, messageId: "900" } });
    await saved.panels.restorePanels();
    assert.match(textOf(saved.calls.edited[0].payload), /듣고 있던 곡이 있어요.*\/join/, "지금 곡만 있어도");

    // 묻혀 다시 올려도 같은 모양
    const buried = setup({ record: { channelId: BOT, messageId: "900" } });
    bury(buried.channels.get(BOT), Date.now());
    await buried.panels.repinIdlePanel(buried.guild, BOT);
    assert.match(textOf(buried.calls.sent[0].payload), /듣고 있던 곡이 있어요/);
  } finally {
    sessions().removeSession("g1");
  }
});

// 곡이 든 저장된 세션. textChannelId: 세션을 시작한 글 채널
function savedSession(textChannelId: string | null) {
  sessions().saveSession("g1", { voiceChannelId: "vc1", textChannelId, volume: 100, loopMode: "off", autoplay: null, userPaused: false, positionMs: 0 });
  sessions().append("g1", [youtube("bbbbbbbbbbb")]);
}
// 패널(웹훅)이 아니라 채널에 바로 보낸 메시지
const plainSent = (calls: Calls) => calls.sent.filter((s) => s.id.startsWith("plain-"));

test("복원을 건너뛴 기동: 패널에 이유를 적는다. 전용 채널이면 패널만, 다시 그려도 같은 모양", async () => {
  savedSession(BOT);
  try {
    const { panels, calls } = setup({ record: { channelId: BOT, messageId: "900" } });
    await panels.restorePanels({ skip: true });
    assert.match(textOf(calls.edited[0].payload), /오류가 반복되어 재생을 멈췄어요.*\/join/);
    assert.equal(plainSent(calls).length, 0, "전용 채널은 패널이 맨 아래다. 따로 알리지 않는다");

    await panels.redrawIdlePanels();
    assert.match(textOf(calls.edited[1].payload), /오류가 반복되어 재생을 멈췄어요/, "아이콘이 바뀌어 다시 그려도 이유를 남긴다");

    const normal = setup({ record: { channelId: BOT, messageId: "900" } });
    await normal.panels.restorePanels();
    assert.match(textOf(normal.calls.edited[0].payload), /듣고 있던 곡이 있어요/, "건너뛰지 않은 기동(복원 실패)은 그대로");
  } finally {
    sessions().removeSession("g1");
  }
});

test("복원을 건너뛴 기동: 전용 채널 밖이면 세션의 글 채널에 이유를 알린다. 패널 기록이 없어도", async () => {
  setBotChannel(null);
  savedSession("general");
  try {
    const recorded = setup({ record: { channelId: "general", messageId: "800" } });
    await recorded.panels.restorePanels({ skip: true });
    assert.match(textOf(recorded.calls.edited[0].payload), /오류가 반복되어 재생을 멈췄어요/);
    const [notice] = plainSent(recorded.calls);
    assert.equal(notice?.channel, "general");
    assert.match(textOf(notice.payload), /오류가 반복되어 재생을 멈췄어요.*짧은 시간에 여러 번 꺼져서.*\/join/);

    const unrecorded = setup();
    await unrecorded.panels.restorePanels({ skip: true });
    assert.equal(plainSent(unrecorded.calls).length, 1, "알릴 곳이 이 안내뿐이다");
  } finally {
    sessions().removeSession("g1");
  }
});

test("복원을 건너뛴 기동: 알릴 글 채널이 없거나(대시보드로 시작) 사라졌으면 보내지 않는다. 곡 없는 세션도 알리지 않는다", async () => {
  setBotChannel(null);
  for (const textChannelId of [null, "deleted"]) {
    savedSession(textChannelId);
    try {
      const { panels, calls } = setup({ record: { channelId: "general", messageId: "800" } });
      await panels.restorePanels({ skip: true });
      assert.equal(plainSent(calls).length, 0, String(textChannelId));
      assert.match(textOf(calls.edited[0].payload), /오류가 반복되어 재생을 멈췄어요/, "패널은 고친다");
    } finally {
      sessions().removeSession("g1");
    }
  }

  sessions().saveSession("g1", { voiceChannelId: "vc1", textChannelId: "general", volume: 100, loopMode: "off", autoplay: null, userPaused: false, positionMs: 0 });
  try {
    const { panels, calls } = setup({ record: { channelId: "general", messageId: "800" } });
    await panels.restorePanels({ skip: true });
    assert.equal(plainSent(calls).length, 0);
    assert.match(textOf(calls.edited[0].payload), /쉬는 중이에요/);
  } finally {
    sessions().removeSession("g1");
  }
});

test("기동: 전용 채널 패널이 없거나 지워졌으면 새로 올린다", async () => {
  const fresh = setup();
  await fresh.panels.restorePanels();
  assert.equal(fresh.calls.sent.length, 1);
  assert.equal(fresh.calls.sent[0].channel, BOT);
  assert.equal(fresh.records.get("g1")?.messageId, fresh.calls.sent[0].id);

  const gone = setup({ record: { channelId: BOT, messageId: "900" } });
  gone.calls.editError = Object.assign(new Error("Unknown Message"), { code: 10008 });
  await gone.panels.restorePanels();
  assert.equal(gone.calls.sent.length, 1);
  assert.equal(gone.records.get("g1")?.messageId, gone.calls.sent[0].id);
});

test("기동: 세션을 복원해 패널을 올린 서버는 건너뛰고, 전용 채널이 없으면 기록된 패널만 고친다", async () => {
  const restored = setup({ record: { channelId: BOT, messageId: "900" } });
  restored.players.set("g1", fakePlayer({ nowPlayingMessage: { id: "900" } }));
  await restored.panels.restorePanels();
  assert.equal(restored.calls.edited.length + restored.calls.sent.length, 0);

  setBotChannel(null);
  const plain = setup({ record: { channelId: "general", messageId: "800" } });
  await plain.panels.restorePanels();
  assert.equal(plain.calls.sent.length, 0);
  assert.equal(plain.calls.edited[0].id, "800");
  assert.match(textOf(plain.calls.edited[0].payload), /\/play/);
});

test("기동: 음성에 붙어 곡을 기다리는 서버(24/7 자리, 이어받기)는 음성 밖 문구로 덮지 않는다. 아직 안 그렸으면 기다리는 모양으로", async () => {
  const drawn = setup({ record: { channelId: BOT, messageId: "900" } });
  drawn.players.set("g1", fakePlayer({ nowPlayingMessage: null, voice: { isAlive: () => true } }));
  drawn.panels.idleViews.set("g1", { reason: "joined", leavesAt: null, staying: true });
  await drawn.panels.restorePanels();
  assert.equal(drawn.calls.edited.length + drawn.calls.sent.length, 0, "자리 지킴이가 그린 패널 그대로");

  const adopted = setup({ record: { channelId: BOT, messageId: "900" } });
  const idle = { upcomingLeave: () => Date.now() + 600_000, seated: () => false };
  adopted.players.set("g1", fakePlayer({ nowPlayingMessage: null, voice: { isAlive: () => true }, idle, guild: adopted.guild, textChannel: null }));
  await adopted.panels.restorePanels();
  const last = adopted.calls.edited.at(-1);
  assert.ok(last, "기록된 패널을 고친다");
  assert.match(textOf(last.payload), /곡을 기다리고 있어요.*쉬러 갈게요/);
});

test("전용 채널을 정하면 끝난 패널을 그 채널에 올리고 옛 패널을 지운다. 풀면 지운다", async () => {
  const { panels, guild, calls, records } = setup({ record: { channelId: "general", messageId: "800" } });
  await panels.onBotChannelChanged(guild);
  assert.equal(calls.sent[0].channel, BOT);
  assert.ok(calls.deleted.includes("general:800"));

  setBotChannel(null);
  const current = records.get("g1")?.messageId;
  await panels.onBotChannelChanged(guild);
  assert.ok(calls.deleted.includes(`${BOT}:${current}`));
  assert.equal(records.get("g1"), null);
});

test("재생 중에 전용 채널을 정하면 재생 패널을 옮기고, 풀면 그대로 둔다", async () => {
  const { panels, guild, calls, players, text } = setup({ record: { channelId: "general", messageId: "800" } });
  const player = makePlayer(guild, text("general"), { nowPlayingMessage: { id: "800", channel_id: "general" } });
  players.set("g1", player);

  await panels.onBotChannelChanged(guild);
  assert.equal(calls.sent.length, 1);
  assert.equal(calls.sent[0].channel, BOT);
  assert.match(textOf(calls.sent[0].payload), /현재 재생 중/);
  assert.ok(calls.deleted.includes("general:800"));

  setBotChannel(null);
  const deletedBefore = calls.deleted.length;
  await panels.onBotChannelChanged(guild);
  assert.equal(calls.sent.length, 1);
  assert.equal(calls.deleted.length, deletedBefore);
});

test("곡이 없을 때 /dashboard는 끝난 패널을 그 채널에 다시 올린다", async () => {
  const { panels, guild, calls, records, text } = setup({ record: { channelId: BOT, messageId: "900" } });
  await panels.repostIdlePanel(guild, text(BOT));
  assert.equal(calls.sent[0].channel, BOT);
  assert.match(textOf(calls.sent[0].payload), /곡을 입력하면/);
  assert.ok(calls.deleted.includes(`${BOT}:900`));
  assert.equal(records.get("g1")?.messageId, calls.sent[0].id);
});

test("다음 곡 버튼: 대기열이 비면 끄되, 자동재생이 켜져 있으면 켠다", async () => {
  const { panels, guild, text } = setup({});
  const skipDisabled = async (over: object) => {
    const rows = await panels.controlRows(KO, makePlayer(guild, text(BOT), over));
    const buttons = rows.flatMap((row) => row.toJSON().components);
    return buttons.find((b) => "custom_id" in b && b.custom_id.startsWith("panel:skip:"))?.disabled;
  };
  assert.equal(await skipDisabled({}), true);
  assert.equal(await skipDisabled({ autoplay: "pop" }), false);
});

test("대기열 버튼: 다음 곡이 없으면 끈다(대기열 화면은 다음 곡만 보여 준다)", async () => {
  const { panels, guild, text } = setup({});
  const queueDisabled = async (over: object) => {
    const rows = await panels.controlRows(KO, makePlayer(guild, text(BOT), over));
    return rows.flatMap((row) => row.toJSON().components).find((b) => "custom_id" in b && b.custom_id.startsWith("panel:queue:"))?.disabled;
  };
  assert.equal(await queueDisabled({}), true);
  assert.equal(await queueDisabled({ queue: [{ title: "다음" }] }), false);
});

test("버튼 아이콘: 앱 이모지를 맞추면 그 id, 색 버튼(정지, 대기열, 켠 반복, 켠 자동재생) 위는 흰 기호", async () => {
  const { panels, guild, text } = setup({});
  const keys = ["prev", "pause", "next", "stop", "volume", "highlight", "shuffle", "repeat_on", "queue_button", "autoplay_on"];
  useUploaded(new Map(keys.map((key, i) => [key, { id: String(100 + i), animated: false }])));
  try {
    const rows = await withConfig({ sponsorblock: { enabled: true } }, () => panels.controlRows(KO, makePlayer(guild, text(BOT), { loop: "queue", autoplay: "pop" })));
    const shown = rows.flatMap((row) => row.toJSON().components).map((b) => ("emoji" in b ? b.emoji : null));
    assert.deepEqual(
      shown.map((emoji) => emoji?.name),
      keys,
    );
    assert.ok(shown.every((emoji) => emoji?.id));
  } finally {
    useUploaded(new Map());
  }
});

test("하이라이트 버튼: 봇 전체에서 SponsorBlock을 껐으면 두지 않는다", async () => {
  const { panels, guild, text } = setup({});
  const ids = async () => (await panels.controlRows(KO, makePlayer(guild, text(BOT), {}))).flatMap((row) => row.toJSON().components.flatMap((b) => ("custom_id" in b ? [b.custom_id.split(":")[1]] : [])));
  assert.deepEqual(await withConfig({ sponsorblock: { enabled: true } }, ids), ["previous", "pause", "skip", "stop", "volume", "highlight", "shuffle", "loop", "queue", "autoplay"]);
  assert.deepEqual(await withConfig({ sponsorblock: { enabled: false } }, ids), ["previous", "pause", "skip", "stop", "volume", "shuffle", "loop", "queue", "autoplay"]);
});

test("자동재생 버튼: 운영자가 자동재생을 껐거나 장르가 없으면 재생 중 패널에도 끝난 패널에도 두지 않는다", async () => {
  const { panels, guild, text } = setup({});
  const ids = async () => (await panels.controlRows(KO, makePlayer(guild, text(BOT), {}), true, { keepAutoplay: true })).flatMap((row) => row.toJSON().components.flatMap((b) => ("custom_id" in b ? [b.custom_id.split(":")[1]] : [])));
  assert.ok((await ids()).includes("autoplay"));
  try {
    for (const off of [
      { enabled: false, genres: { 팝: { sources: [{ type: "keyword", keywords: ["a"] }] } } },
      { enabled: true, genres: {} },
    ]) {
      useDocument("genres", off);
      assert.ok(!(await ids()).includes("autoplay"), JSON.stringify(off));
    }
  } finally {
    useDefaultDocuments();
  }
});

test("서버 언어를 바꾸면: 끝난 패널은 그 자리에서 새 언어로 고치고, 재생 중이면 지금 곡 패널을 다시 그린다. 고른 서버만", async () => {
  const guildSettings = await import("../../src/store/guild-settings.ts");
  useTestLanguage(true);
  try {
    const { panels, calls, players, guild, text } = setup({ record: { channelId: BOT, messageId: "900" } });
    guildSettings.setLanguage("g1", "qps-ploc");
    await panels.redraw(["other"]);
    assert.equal(calls.edited.length, 0, "다른 서버");
    await panels.redraw(["g1"]);
    assert.equal(calls.edited.length, 1);
    assert.doesNotMatch(textOf(calls.edited[0].payload), /[가-힣]/, "새 언어로 그 자리에서 고친다");

    const playing: Player[] = [];
    panels.updatePlaying = async (player) => void playing.push(player);
    const player = makePlayer(guild, text(BOT), { nowPlayingMessage: { id: "901" } });
    players.set("g1", player);
    await panels.redraw();
    assert.deepEqual(playing, [player], "재생 중이면 지금 곡 패널을 다시 그린다");
    assert.equal(calls.edited.length, 1);
  } finally {
    guildSettings.setLanguage("g1", null);
    useTestLanguage(false);
  }
});
