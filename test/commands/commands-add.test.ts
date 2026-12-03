// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/discord/commands의 곡 추가 명령(/play, /playfirst, /search, /join, /autoplay, /dashboard): 지금 동작을 고정한다.
//
// 입력, 권한, 결과마다 무엇을 호출했는지 적어 둔다.
// /join과 플레이어가 없을 때의 /autoplay는 진짜 Player를 만들므로 재생 하네스(음성, ffmpeg 가짜, 임시 DB)를 먼저 import한다.
// 권한 판정, 서버 설정, 곡 추가 코어는 진짜, 화면 관리자와 트랙 조회만 가짜다.

import { inGuild, currentVoiceTarget } from "../../src/infra/guild-context.ts";
import { sessions } from "../../src/store/player-sessions.ts";
import * as playerEvents from "../../src/player/events.ts";
import * as tracks from "../helpers/tracks.ts";
import { command, run as runCommand, runViaEntrance } from "../helpers/commands.ts";
import searchCommand from "../../src/discord/commands/search.ts";
import sink from "../../src/infra/log/sink.ts";
import { LIFETIME, expireMessage, expiring, lifetimesOf, stopExpiry } from "../../src/ui/delivery.ts";
import { routes as searchPick } from "../../src/discord/interactions/search-pick.ts";
import type { ChatInputCommandInteraction, Client, Guild, GuildMember, StringSelectMenuInteraction } from "discord.js";
import interactionCreate from "../../src/discord/events/interaction-create.ts";
import * as genreConfig from "../../src/config/genres.ts";
import { Player, type PanelMessage } from "../../src/player/player.ts";
import { PlayerRegistry } from "../../src/player/registry.ts";
import type { Requester } from "../../src/player/track.ts";
import type { LookupResult, Range } from "../../src/sources/lookup.ts";
import type { TrackData } from "../../src/usecases/add-tracks.ts";
import { selectOf, textOf } from "../helpers/cv2.ts";
import type { BotContext } from "../../src/app/bot-context.ts";
import { fakeAdder } from "../helpers/adder.ts";
import { fake, fakePlayer, fakeWith, fakeBot } from "../helpers/fake.ts";

import * as h from "../helpers/player-harness.ts";
const { behavior } = h; // 하네스의 가짜 설정
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { MessageFlags } from "discord.js";

import * as settings from "../../src/store/guild-settings.ts";
import * as lookup from "../../src/sources/lookup.ts";
import * as addTracks from "../../src/usecases/add-tracks.ts";
import * as More from "../../src/usecases/playlist-more.ts";
import { settingsDb } from "../../src/store/settings-db.ts";
import { stateDb } from "../../src/store/state-db.ts";
import { useDefaultDocuments } from "../helpers/config-docs.ts";
import { networkError } from "../helpers/errors.ts";
import { interactionKind } from "../helpers/interaction-kind.ts";
import { frame, noticeFrame, noticeReply, post, reply } from "../../src/ui/frame.ts";
import * as replies from "../../src/ui/control-replies.ts";
import { discordLook } from "../../src/ui/mentions.ts";
import { textFor } from "../../src/ui/text/index.ts";
const KO = textFor("ko");
const errors = textFor("ko").errors;

useDefaultDocuments();

const USER = "111111111111111111";
const resolved: Array<{ query: string; context?: string | null; range?: Range }> = [];
let resolveReply: (query: string) => LookupResult = () => assert.fail("테스트가 조회 답을 정한다");

after(() => {
  addTracks.useLookup(null);
  h.behavior.restore = null;
});

beforeEach(() => {
  h.reset();
  settings.forgetCache();
  settingsDb.get().exec("DELETE FROM guild_settings;");
  stateDb.get().exec("DELETE FROM player_sessions;");
  resolved.length = 0;
  resolveReply = () => ({ success: true, isPlaylist: false, tracks: [tracks.youtube("aaaaaaaaaaa", { title: "곡" })] });
  // 곡 찾기는 가짜. 진입점을 거쳐 곡 추가 코어가 호출한다
  addTracks.useLookup({
    ...lookup,
    resolveQuery: async (query: string, context?: string | null, range?: Range) => {
      resolved.push({ query, context, range });
      return resolveReply(query);
    },
  });
});

// ── 세계 ──────────────────────────────────────────────────────────────

type WorldOptions = { botVoice?: string | null; userVoice?: string | null; roles?: string[]; canJoin?: boolean; player?: "fake" | null; handle?: (trackData: TrackData) => Promise<unknown> };

function world({ botVoice = "v1", userVoice = "v1", roles = [], canJoin = true, player = "fake", handle = async () => ({ success: true }) }: WorldOptions = {}) {
  const voice = (id: string | null) => (id ? { id, name: id, permissionsFor: () => ({ has: () => canJoin }) } : null);
  const guild = {
    id: "g1",
    name: "서버",
    members: { me: { id: "bot", voice: { channel: voice(botVoice) } } },
    channels: { cache: new Map([["panel-channel", { id: "panel-channel" }]]) },
    roles: { cache: new Map([["dj", { id: "dj" }]]) },
    voiceAdapterCreator: () => ({}),
  };
  const member = {
    id: USER,
    user: { id: USER },
    displayName: "사용자",
    guild,
    voice: { channel: voice(userVoice) },
    permissions: { has: () => false },
    roles: { cache: { has: (r: string) => roles.includes(r) } },
    toString: () => `<@${USER}>`,
  };
  // 패널 관리자가 받은 것. 곡 추가는 handled에 따로 모은다
  const seen: unknown[] = [];
  const handled: Array<{ handle: TrackData; who: Requester | null }> = [];
  const embeds = {
    updatePlaying: async () => seen.push("update"),
    drawEndedPanel: async (_p: unknown, { reason }: { reason: string }) => seen.push(`end:${reason}`),
    repostIdlePanel: async (_g: unknown, ch: { id: string }) => seen.push(`repost:${ch.id}`),
    stopProgressUpdate: (id: string) => seen.push(`stopProgress:${id}`),
    postPlaying: async (_p: unknown, track: { title: string }, _responder: unknown, opts: unknown) => seen.push({ newEmbed: track.title, opts }),
    deleteWebhookCache: () => {},
  };
  const client = fakeWith<Client<true>>()({ user: { id: "bot" }, guilds: { fetch: async () => null } });
  // 운영처럼 진짜 레지스트리. 버려진 플레이어는 알림을 듣고 자동으로 뺀다
  const players = new PlayerRegistry();
  players.followDisposals();
  const bot = fakeBot({ client, players, panels: embeds });
  // 곡 추가는 받은 것만 적는다
  fakeAdder(bot, async (_bot, _guildId, trackData, who) => {
    handled.push({ handle: trackData, who });
    return handle(trackData);
  });
  Object.assign(guild, { client });
  // 이미 있는 플레이어(가짜). 테스트가 필드를 바꿔 본다
  const existing = fakePlayer({
    bindChannels: Player.prototype.bindChannels,
    movePanel: Player.prototype.movePanel,
    restoreSettings: Player.prototype.restoreSettings,
    sessionId: "S1",
    queue: [],
    previousTracks: [],
    currentTrack: null,
    autoplay: "off" as string,
    textChannel: null,
    releaseLoopForLive: () => true,
    setAutoplay(v: string) {
      seen.push(`autoplay:${v}`);
      this.autoplay = v;
    },
  });
  if (player === "fake") bot.players.set("g1", existing);
  // 조작 뒤 패널 갱신은 플레이어 알림으로 온다
  playerEvents.on("refresh", async (x) => x === existing && seen.push("update"));
  return { guild: fake<Guild>(guild), member: fake<GuildMember>(member), client, bot, seen, handled, player: existing };
}
type World = ReturnType<typeof world>;

// 보낸 응답. 여기서 보는 필드만
type Sent = {
  content?: string;
  flags?: unknown;
  components: Array<{ error?: string; searching?: string; components: Array<{ data: { custom_id?: string } }> }>;
  embeds: Array<{ data: { fields: Array<{ name: string; value: string }> } }>;
};
type Logged = [name: string, payload?: Sent];
function lastSent(log: Logged[]) {
  const last = log.at(-1);
  assert.ok(last?.[1], "보낸 것이 있다");
  return last[1];
}

function interaction(w: World, { options = {}, channelId = "c1" }: { options?: Record<string, string>; channelId?: string } = {}) {
  const log: Logged[] = [];
  const sentOnChannel: Array<{ id: string; payload: unknown; delete(): Promise<void> }> = [];
  const it = {
    guild: w.guild,
    member: w.member,
    user: w.member.user,
    client: w.client,
    channel: {
      id: channelId,
      send: async (p: unknown) => {
        const m = { id: `ch${sentOnChannel.length}`, payload: p, delete: async () => {} };
        sentOnChannel.push(m);
        return m;
      },
    },
    replied: false,
    deferred: false,
    options: { getString: (n: string) => options[n] ?? null },
    reply: async (p: Sent) => {
      it.replied = true;
      log.push(["reply", p]);
      return { id: "reply-msg" };
    },
    deferReply: async (p?: Sent) => {
      it.deferred = true;
      log.push(["deferReply", p]);
    },
    editReply: async (p: Sent) => {
      log.push(["editReply", p]);
      return { id: "edited-msg" };
    },
    deleteReply: async () => log.push(["deleteReply"]),
    followUp: async (p: Sent) => {
      log.push(["followUp", p]);
      return { id: "follow" };
    },
  };
  return { it, log, sentOnChannel, bot: w.bot };
}

// ── /play, /playfirst ────────────────────────────────────────────────

test("/play: 권한(동일 음성 채널 규칙)이 없으면 본인에게만 알리고 찾지 않는다", async () => {
  const w = world({ userVoice: "v2" });
  const { it, log } = interaction(w, { options: { query: "노래" } });
  await runCommand(await command("play"), it, w.bot);
  assert.deepEqual(log, [["reply", noticeReply(errors.notice("must-be-in-same-voice"))]]);
  assert.deepEqual(resolved, []);

  // 봇이 쉬면 소환할 수 있어야 한다(봇에게 연결, 말하기 권한)
  const idle = world({ botVoice: null, canJoin: false });
  const j = interaction(idle, { options: { query: "노래" } });
  await runCommand(await command("play"), j.it, idle.bot);
  assert.deepEqual(j.log, [["reply", noticeReply(errors.notice("permission-voice"))]]);
  assert.deepEqual(resolved, []);
});

test("/play: 검색 중 자리표시자를 본인에게 CV2로 먼저 응답하고 코어에 /play로 넘긴다", async () => {
  const w = world();
  const { it, log } = interaction(w, { options: { query: "노래" } });
  await runCommand(await command("play"), it, w.bot);
  assert.deepEqual(log[0], ["reply", reply(frame({ body: "🔄 **노래** 검색 중..." }))], "처음부터 Components V2로 응답해야 안내와 메뉴로 고칠 수 있다");
  assert.equal(resolved[0].context, "play.resolveQuery");
  assert.equal(w.handled[0].handle.insertFirst, undefined);
  assert.equal(w.handled[0].who?.username, "사용자");
});

test("/play: 곡을 찾는 동안 문맥에 봇이 붙을 음성 채널(요청한 사람의 채널)을 담는다(연령 제한 판정이 본다)", async () => {
  const seen: Array<string | null> = [];
  resolveReply = () => {
    seen.push(currentVoiceTarget());
    return { success: true, isPlaylist: false, tracks: [tracks.youtube("aaaaaaaaaaa", { title: "곡" })] };
  };
  const idle = world({ botVoice: null, userVoice: "v1" });
  const { it } = interaction(idle, { options: { query: "노래" } });
  await inGuild("g1", async () => runCommand(await command("play"), it, idle.bot));
  assert.deepEqual(seen, ["v1"]);
  assert.equal(currentVoiceTarget(), null, "찾기가 끝나면 문맥에서 빠진다");
});

test("/play: 코어가 실패하면 오류 컨테이너로 응답을 바꾸고, 예외를 던지면 진입점이 그 오류의 문장으로 바꾼다", async () => {
  const w = world();
  resolveReply = () => ({ success: false, code: "no-song-result" });
  const failed = interaction(w, { options: { query: "없는 노래" } });
  await runCommand(await command("play"), failed.it, w.bot);
  assert.deepEqual(failed.log.at(-1), ["editReply", post(noticeFrame(errors.notice("no-song-result")))]);

  resolveReply = () => {
    throw networkError();
  };
  const thrown = interaction(w, { options: { query: "끊김" } });
  await runViaEntrance(await command("play"), thrown.it, w.bot);
  assert.equal(thrown.log.length, 2, "검색 중 자리를 바꿀 뿐 따로 알리지 않는다");
  assert.deepEqual(lastSent(thrown.log), post(noticeFrame(errors.notice("network-error"))));
});

test("/play: 응답하기 전에 예외를 던지면 진입점이 본인에게만 알린다", async () => {
  const w = world();
  const { it, log } = interaction(w, { options: { query: "노래" } });
  it.options.getString = () => {
    throw new Error("무언가");
  };
  await runViaEntrance(await command("play"), it, w.bot);
  assert.deepEqual(log, [["reply", noticeReply(errors.notice("command-failed"))]]);
});

test("/play: 재생목록이 더 남았으면 검색 중 자리표시자(본인)를 더 넣기 메뉴로 고친다. 없으면 그 자리표시자를 삭제한다", async () => {
  const w = world();
  resolveReply = () => ({ success: true, isPlaylist: true, collection: "playlist", total: 40, nextOffset: 10, tracks: [tracks.youtube("bbbbbbbbbbb", { title: "첫 곡" })] });
  const { it, log, sentOnChannel } = interaction(w, { options: { query: "https://www.youtube.com/playlist?list=PLabcdefghij" } });
  await runCommand(await command("play"), it, w.bot);
  assert.ok(selectOf(lastSent(log) as never), "검색 중 자리를 메뉴로");
  assert.equal(log.at(-1)?.[0], "editReply");
  assert.equal(sentOnChannel.length, 0, "메뉴는 채널에 올리지 않는다");
  More.clearExpiry("edited-msg");

  resolveReply = () => ({ success: true, isPlaylist: false, tracks: [tracks.youtube("ccccccccccc", { title: "한 곡" })] });
  const single = interaction(world(), { options: { query: "노래" } });
  await runCommand(await command("play"), single.it, single.bot);
  assert.deepEqual(single.log.at(-1), ["deleteReply"]);
});

test("/playfirst: DJ 계층이 필요하고, 맨 앞에 넣으라고 코어에 알린다", async () => {
  await settings.setDjRoles("g1", ["dj"]);
  const denied = world();
  const d = interaction(denied, { options: { query: "노래" } });
  await runCommand(await command("playfirst"), d.it, denied.bot);
  assert.deepEqual(d.log, [["reply", noticeReply(errors.notice("must-dj"))]]);

  const w = world({ roles: ["dj"] });
  const ok = interaction(w, { options: { query: "노래" } });
  await runCommand(await command("playfirst"), ok.it, w.bot);
  assert.equal(resolved[0].context, "playfirst.resolveQuery");
  assert.equal(w.handled[0].handle.insertFirst, true);
});

test("/play와 /playfirst는 같은 길이다. 넣을 위치와 진입점 이름만 다르다", async () => {
  const through = async (name: string) => {
    const w = world({ roles: ["dj"] });
    resolved.length = 0;
    const i = interaction(w, { options: { query: "노래" } });
    await runCommand(await command(name), i.it, w.bot);
    return { handle: w.handled[0].handle, context: resolved[0].context, log: i.log };
  };
  const play = await through("play");
  const first = await through("playfirst");
  assert.deepEqual([play.handle.insertFirst, first.handle.insertFirst], [undefined, true]);
  assert.deepEqual({ ...first.handle, insertFirst: undefined }, { ...play.handle, insertFirst: undefined });
  assert.deepEqual([play.context, first.context], ["play.resolveQuery", "playfirst.resolveQuery"]);
  assert.deepEqual(first.log, play.log, "응답하는 모양도 같다");
});

test("/playfirst: 실패, 오류 분기는 /play와 같다", async () => {
  const w = world({ roles: ["dj"] });
  resolveReply = () => ({ success: false, code: "no-song-result" });
  const failed = interaction(w, { options: { query: "없는 노래" } });
  await runCommand(await command("playfirst"), failed.it, w.bot);
  assert.deepEqual(failed.log.at(-1), ["editReply", post(noticeFrame(errors.notice("no-song-result")))]);

  resolveReply = () => {
    throw networkError();
  };
  const thrown = interaction(w, { options: { query: "끊김" } });
  await runViaEntrance(await command("playfirst"), thrown.it, w.bot);
  assert.deepEqual(lastSent(thrown.log), post(noticeFrame(errors.notice("network-error"))));

  const early = interaction(w, { options: { query: "노래" } });
  early.it.options.getString = () => {
    throw new Error("무언가");
  };
  await runViaEntrance(await command("playfirst"), early.it, w.bot);
  assert.deepEqual(early.log[0][1]?.flags, [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral]);

  resolveReply = () => ({ success: true, isPlaylist: true, collection: "playlist", total: 40, nextOffset: 10, tracks: [tracks.youtube("bbbbbbbbbbb", { title: "첫 곡" })] });
  const more = interaction(world({ roles: ["dj"] }), { options: { query: "https://www.youtube.com/playlist?list=PLabcdefghij" } });
  await runCommand(await command("playfirst"), more.it, more.bot);
  assert.ok(selectOf(lastSent(more.log) as never), "검색 중 자리를 메뉴로");
  More.clearExpiry("edited-msg");
});

// ── /search ───────────────────────────────────────────────────────────

// 스포티파이 검색의 가짜(진짜는 네트워크로 익명 상태를 받는다)
const noSpotify = { searchSpotify: async () => [] };
const spotifyTracks = (n: number) => Array.from({ length: n }, (_, i) => ({ title: `스포티파이 ${i}`, artist: "가수", album: null, pageUrl: `https://open.spotify.com/track/${String(i).repeat(22)}`, requestKey: "", duration: 200, thumbnail: null, platform: "spotify" as const, id: String(i).repeat(22) }));

test("/search: 처음부터 Components V2로 검색 중으로 응답하고, 그 메시지를 결과 카드와 선택 메뉴(유튜브 7, 스포티파이 3)로 고친다. 2분 뒤 지운다", async () => {
  const asked: string[] = [];
  const search = async (q: string) => {
    asked.push(q);
    return { tracks: Array.from({ length: 12 }, (_, i) => tracks.youtube(`v${String(i).padStart(10, "0")}`, { title: `결과 ${i + 1}`, artist: "채널", duration: 65 })), gated: false };
  };
  const w = world();
  const { it, log } = interaction(w, { options: { query: "노래" } });
  const from = sink.buffer.length;
  await searchCommand.execute(fake<ChatInputCommandInteraction<"cached">>(it), w.bot, { search, searchSpotify: async () => spotifyTracks(5) });

  assert.deepEqual(asked, ["노래"]);
  assert.deepEqual(log[0], ["reply", reply(frame({ body: "🔄 **노래** 검색 중..." }))], "검색 중은 본인에게만, 처음부터 Components V2");
  assert.deepEqual(
    sink.buffer
      .slice(from)
      .filter((e) => e.text.startsWith("곡 검색"))
      .map((e) => `${e.level} ${e.text}`),
    ['info 곡 검색: /search | 사용자 | "노래" → 유튜브 7, 스포티파이 3'],
  );
  const menu = selectOf(lastSent(log) as never);
  assert.equal(menu?.custom_id, `search:pick:${USER}`);
  assert.deepEqual(
    menu?.options?.map((o) => o.value.split(":")[1]),
    [...Array(7).fill("yt"), ...Array(3).fill("sp")],
  );
  assert.ok(expiring("edited-msg"), "선택하면 멈출 수 있게 메시지 ID로 예약");
  stopExpiry("edited-msg");
});

test("/search: 붙여 넣은 검색어 앞뒤의 공백(NBSP, 전각 공백 포함)은 걷고 찾는다", async () => {
  const asked: string[] = [];
  const w = world();
  const { it } = interaction(w, { options: { query: "\u00a0 노래\u3000\n" } });
  await searchCommand.execute(fake<ChatInputCommandInteraction<"cached">>(it), w.bot, { ...noSpotify, search: async (q) => (asked.push(q), { tracks: [], gated: false }) });
  assert.deepEqual(asked, ["노래"]);
});

test("/search: 링크는 검색하지 않고 /play처럼 바로 넣는다(글자 그대로 찾으면 엉뚱한 결과가 나온다)", async () => {
  for (const link of ["https://youtu.be/abcdefghijk?si=x", "https://open.spotify.com/track/1SwZVVH9BnXtLRLi2cbFhw", "spotify:track:1SwZVVH9BnXtLRLi2cbFhw"]) {
    resolved.length = 0;
    const w = world();
    const { it, log } = interaction(w, { options: { query: ` ${link} ` } });
    await searchCommand.execute(fake<ChatInputCommandInteraction<"cached">>(it), w.bot, { search: async () => assert.fail("링크는 검색하지 않는다") });
    assert.deepEqual(log[0], ["reply", reply(frame({ body: `🔄 **${link}** 검색 중...` }))], link);
    assert.deepEqual(
      resolved.map((r) => [r.query, r.context]),
      [[link, "search.resolveQuery"]],
      link,
    );
  }
});

test("/search: 자동완성에서 선택한 곡(yt:<영상 ID>)은 그 영상을 바로 넣는다. 모양이 틀린 값은 검색어다", async () => {
  const w = world();
  const { it, log } = interaction(w, { options: { query: "yt:abcdefghijk" } });
  await searchCommand.execute(fake<ChatInputCommandInteraction<"cached">>(it), w.bot, { search: async () => assert.fail("선택한 곡은 검색하지 않는다") });
  assert.deepEqual(log[0], ["reply", reply(frame({ body: "🔄 곡을 추가하는 중..." }))], "기억해 둔 검색 결과에 없으면 제목 없이");
  assert.deepEqual(
    resolved.map((r) => [r.query, r.context]),
    [["https://www.youtube.com/watch?v=abcdefghijk", "search-autocomplete.resolveQuery"]],
  );

  // 스포티파이 곡(sp:<곡 id>)은 그 곡 링크로 추가한다. 곡 추가가 유튜브 영상을 맞춘다
  resolved.length = 0;
  const spotify = interaction(world(), { options: { query: "sp:1SwZVVH9BnXtLRLi2cbFhw" } });
  await searchCommand.execute(fake<ChatInputCommandInteraction<"cached">>(spotify.it), spotify.bot, { search: async () => assert.fail("선택한 곡은 검색하지 않는다") });
  assert.deepEqual(
    resolved.map((r) => r.query),
    ["https://open.spotify.com/track/1SwZVVH9BnXtLRLi2cbFhw"],
  );

  const asked: string[] = [];
  const typed = interaction(world(), { options: { query: "yt:짧음" } });
  await searchCommand.execute(fake<ChatInputCommandInteraction<"cached">>(typed.it), typed.bot, { search: async (q) => (asked.push(q), { tracks: [], gated: false }) });
  assert.deepEqual(asked, ["yt:짧음"]);
});

test("/search: 권한, 결과 없음, 오류", async () => {
  const denied = world({ userVoice: "v2" });
  const d = interaction(denied, { options: { query: "x" } });
  await runCommand(await command("search"), d.it, denied.bot);
  // 권한을 먼저 보고 거절은 본인에게만(공개로 미루지 않는다)
  assert.deepEqual(d.log, [["reply", noticeReply(errors.notice("must-be-in-same-voice"))]]);
  const noJoin = world({ botVoice: null, canJoin: false });
  const j = interaction(noJoin, { options: { query: "x" } });
  await runCommand(await command("search"), j.it, noJoin.bot);
  assert.deepEqual(j.log, [["reply", noticeReply(errors.notice("permission-voice"))]], "봇이 쉬면 소환할 수 있어야 한다");

  const none = interaction(world(), { options: { query: "x" } });
  const from = sink.buffer.length;
  await searchCommand.execute(fake<ChatInputCommandInteraction<"cached">>(none.it), none.bot, { ...noSpotify, search: async () => ({ tracks: [], gated: false }) });
  assert.deepEqual(none.log.at(-1), ["editReply", post(noticeFrame(errors.notice("no-search-results")))], "검색 중 자리를 안내로 고친다");
  assert.ok(sink.buffer.slice(from).some((e) => e.text === '곡 검색: /search | 사용자 | "x" → 결과 없음'));

  // 유튜브가 연령 인증 안내만 주고 스포티파이도 없으면 결과 없음이 아니라 그렇다고 알린다
  const gated = interaction(world(), { options: { query: "y" } });
  await searchCommand.execute(fake<ChatInputCommandInteraction<"cached">>(gated.it), gated.bot, { ...noSpotify, search: async () => ({ tracks: [], gated: true }) });
  assert.deepEqual(gated.log.at(-1), ["editReply", post(noticeFrame(errors.notice("search-age-gated")))]);
  assert.ok(sink.buffer.slice(from).some((e) => e.text === '곡 검색: /search | 사용자 | "y" → 결과 없음(유튜브 연령 인증 안내)'));

  // 스포티파이 곡이 있으면 그것만으로 결과 화면을 그리고 카드 푸터에 이유를 적는다
  const filled = interaction(world(), { options: { query: "z" } });
  await searchCommand.execute(fake<ChatInputCommandInteraction<"cached">>(filled.it), filled.bot, { search: async () => ({ tracks: [], gated: true }), searchSpotify: async () => spotifyTracks(10) });
  assert.equal(selectOf(lastSent(filled.log) as never)?.options?.length, 10);
  assert.ok(textOf(lastSent(filled.log)).endsWith("-# 유튜브가 연령 인증을 요구하는 검색어예요"));
  stopExpiry("edited-msg");

  // 유튜브 검색이 예외를 던지면 진입점이 남기고 검색 중 자리를 그 종류의 안내로 고친다
  const offline = async () => {
    throw networkError();
  };
  const err = interaction(world(), { options: { query: "x" } });
  const offlineSearch = { ...searchCommand, execute: (i: ChatInputCommandInteraction<"cached">, c: BotContext) => searchCommand.execute(i, c, { ...noSpotify, search: offline }) };
  await runViaEntrance(offlineSearch, err.it, err.bot);
  assert.deepEqual(
    err.log.map(([name]) => name),
    ["reply", "editReply"],
  );
  assert.deepEqual(err.log[1][1], post(noticeFrame(errors.notice("network-error"))));
});

// ── /search 결과 화면의 선택 ──

const SP_ID = "1SwZVVH9BnXtLRLi2cbFhw";

/** 결과 화면의 메뉴에서 value를 선택한 상호작용. userId: 메뉴를 만든 검색한 사람 */
function pickIn(w: World, value: string, { userId = USER } = {}) {
  const made = interaction(w);
  const it = Object.assign(made.it, interactionKind("select"), {
    customId: `search:pick:${userId}`,
    values: [value],
    component: { options: [{ value, label: `2. 閃光` }] },
    message: { id: "result-msg" },
    update: async (p: Sent) => {
      it.replied = true;
      made.log.push(["update", p]);
    },
  });
  return { ...made, it: fake<StringSelectMenuInteraction<"cached">>(it) };
}

test("/search 결과 선택: 예약한 삭제를 멈추고 메시지를 추가하는 중으로 고친 뒤 /play와 같은 길로 넣는다. 담으면 그 메시지를 지운다", async () => {
  const w = world();
  const { it, log } = pickIn(w, `2:sp:${SP_ID}`);
  expireMessage("result-msg", () => assert.fail("선택한 뒤에는 삭제하지 않는다"), 60_000);
  await searchPick[0].handle(it, w.bot);
  assert.equal(expiring("result-msg"), false);
  assert.deepEqual(log[0], ["update", post(frame({ body: "🔄 **閃光** 추가하는 중..." }))]);
  assert.deepEqual(
    resolved.map((r) => [r.query, r.context]),
    [[`https://open.spotify.com/track/${SP_ID}`, "search-results.resolveQuery"]],
  );
  assert.deepEqual(log.at(-1), ["deleteReply"]);
});

test("/search 결과 선택: 결과 메시지가 그 사이 삭제됐으면(삭제 예약이 막 돌았다) 새 본인 메시지로 추가하는 중을 표시하고 선택한 곡은 넣는다", async () => {
  const w = world();
  const { it, log } = pickIn(w, `2:sp:${SP_ID}`);
  Object.assign(it, {
    update: async () => {
      throw Object.assign(new Error("Unknown Message"), { code: 10008 });
    },
  });
  await searchPick[0].handle(it, w.bot);
  assert.deepEqual(log[0], ["reply", reply(frame({ body: "🔄 **閃光** 추가하는 중..." }))]);
  assert.deepEqual(
    resolved.map((r) => r.query),
    [`https://open.spotify.com/track/${SP_ID}`],
  );
});

test("/search 결과 선택: 검색한 사람만, 모양이 틀린 값은 모른다고, 권한이 없으면 거절(본인에게만)", async () => {
  const other = pickIn(world(), "1:yt:abcdefghijk", { userId: "999999999999999999" });
  await searchPick[0].handle(other.it, other.bot);
  assert.deepEqual(other.log, [["reply", noticeReply(errors.notice("search-owner-only"))]]);

  const broken = pickIn(world(), "1:yt:짧음");
  await searchPick[0].handle(broken.it, broken.bot);
  assert.deepEqual(broken.log, [["reply", noticeReply(errors.notice("unknown-interaction"))]]);

  const denied = pickIn(world({ userVoice: "v2" }), "1:yt:abcdefghijk");
  await searchPick[0].handle(denied.it, denied.bot);
  assert.deepEqual(denied.log, [["reply", noticeReply(errors.notice("must-be-in-same-voice"))]]);
  assert.deepEqual(resolved, []);
});

// ── /join ─────────────────────────────────────────────────────────────

test('/join: 음성에 없거나 봇에게 권한이 없으면 곧바로 거절, 이미 붙어 있으면 "참가하는 중"을 이미 들어와 있다는 안내로 고친다', async () => {
  const noVoice = world({ userVoice: null, player: null });
  const a = interaction(noVoice);
  await runCommand(await command("join"), a.it, noVoice.bot);
  assert.deepEqual(a.log, [["reply", noticeReply(errors.notice("must-be-in-voice"))]]);

  const noPerm = world({ canJoin: false, player: null });
  const b = interaction(noPerm);
  await runCommand(await command("join"), b.it, noPerm.bot);
  assert.deepEqual(b.log, [["reply", noticeReply(errors.notice("permission-voice"))]]);

  const joined = world();
  joined.player.voice = fake<Player["voice"]>({ isAlive: () => true });
  const c = interaction(joined);
  await runCommand(await command("join"), c.it, joined.bot);
  assert.deepEqual(c.log, [
    ["reply", reply(replies.joining(KO))],
    ["editReply", post(replies.alreadyJoined(KO))],
  ]);
  assert.deepEqual(lifetimesOf(c.it), [LIFETIME.glance], "아무것도 바뀌지 않았다");
});

test("/join: 봇이 다른 음성 채널에 있으면 옮기지 않고 거절한다(대시보드 부르기와 같은 규칙)", async () => {
  const w = world({ botVoice: "v2", userVoice: "v1", player: null });
  const { it, log } = interaction(w);
  await runCommand(await command("join"), it, w.bot);
  assert.deepEqual(log, [["reply", noticeReply(errors.notice("bot-in-other-voice"))]]);
  assert.equal(w.bot.players.has("g1"), false);
});

test('/join: 음성 채널에 붙지 못하면 만든 플레이어를 버리고 "참가하는 중"을 그 안내로 고친다', async () => {
  const w = world({ player: null });
  behavior.connect = () => {
    throw new Error("붙지 못함");
  };
  const { it, log } = interaction(w);
  try {
    await runCommand(await command("join"), it, w.bot);
  } finally {
    behavior.connect = null;
  }
  assert.deepEqual(log, [
    ["reply", reply(replies.joining(KO))],
    ["editReply", post(noticeFrame(errors.notice("voice-failed")))],
  ]);
  assert.equal(w.bot.players.has("g1"), false, "붙지 못한 플레이어가 남지 않는다");
});

test('/join: "참가하는 중"은 음성 연결을 기다리기 전에 응답한다(연결이 3초를 넘어도 상호작용이 만료되지 않게)', async () => {
  const w = world({ player: null });
  const { it, log } = interaction(w);
  let answeredAtConnect = -1;
  behavior.connect = () => void (answeredAtConnect = log.length);
  try {
    await runCommand(await command("join"), it, w.bot);
  } finally {
    behavior.connect = null;
    const p = w.bot.players.get("g1");
    if (p) h.dispose(p);
  }
  assert.equal(answeredAtConnect, 1, "연결할 때 이미 응답했다");
});

test("/join: 저장된 세션이 없으면 붙기만 하고, 끝난 패널에 joined로 알리고, 곡 없이 대기하다 나가기를 예약한다", async () => {
  const w = world({ player: null });
  const { it, log, sentOnChannel } = interaction(w);
  // 끝난 패널로 알리는 것은 플레이어 알림을 거친다
  const off = playerEvents.on("ended", async (_p, reason) => w.seen.push(`end:${reason}`));

  try {
    await runCommand(await command("join"), it, w.bot);
  } finally {
    off();
  }

  const player = w.bot.players.get("g1");
  assert.ok(player instanceof h.Player);
  try {
    assert.ok(player.connection, "붙었다");
    assert.deepEqual(log, [["reply", reply(replies.joining(KO))], ["deleteReply"]], '음성 연결 전에 "참가하는 중"으로 응답하고 결과 때 지운다');
    assert.deepEqual(
      sentOnChannel.map((m) => m.payload),
      [post(replies.joined(KO))],
      "결과는 모두에게 알린다",
    );
    assert.ok(w.seen.includes("end:joined"));
    assert.ok(player.idle.emptyTimer, "곡 없이 대기");
  } finally {
    h.dispose(player);
  }
});

test("/join: 붙지 않은 채 남은 플레이어는 저장된 세션을 남긴 채 버리고 새것으로 바꾼다", async () => {
  const w = world();
  const calls: string[] = [];
  // 진짜처럼 버림을 알린다. 레지스트리에서 빼기는 실제 경로(알림)로
  const dispose = async (o: { session: string }) => {
    calls.push(`dispose:${o.session}`);
    playerEvents.disposed(w.player, "replaced", "replaced");
  };
  Object.assign(w.player, { voice: { isAlive: () => false }, guild: w.guild, dispose });
  const { it } = interaction(w);

  await runCommand(await command("join"), it, w.bot);

  assert.deepEqual(calls, ["dispose:keep"]);
  const replaced = w.bot.players.get("g1");
  assert.ok(replaced);
  assert.notEqual(replaced, w.player);
  h.dispose(replaced);
});

test('/join: 저장된 세션이 있으면 "참가하는 중"을 "불러오는 중"으로 고치고, 그 메시지를 삭제하고 결과는 모두에게 알린다(재생, 일시정지, 재생 실패, 연달아 실패, 오류)', async () => {
  sessions().saveSession("g1", { voiceChannelId: "v1", textChannelId: "c1", volume: 100, loopMode: "off", autoplay: null, userPaused: false, positionMs: 0 });
  sessions().setCurrent("g1", tracks.youtube("ccccccccccc", { title: "저장된 곡" }));

  const run = async (restore: (this: Player, record: unknown, options?: { announce?: boolean }) => Promise<void>) => {
    h.behavior.restore = restore;
    const w = world({ player: null });
    const { it, log, sentOnChannel } = interaction(w);
    try {
      await runCommand(await command("join"), it, w.bot);
    } finally {
      h.behavior.restore = null;
      const p = w.bot.players.get("g1");
      if (p) h.dispose(p);
    }
    // 모두에게 보낸 결과
    const shown = () => sentOnChannel.map((m) => m.payload);
    return { log, w, it, shown };
  };

  const options: unknown[] = [];
  const playing = await run(async function (_record, given) {
    options.push(given);
    this.currentTrack = tracks.youtube("ccccccccccc", { title: "저장된 곡" });
  });
  assert.deepEqual(options, [{ announce: false }], "채널 알림은 내지 않는다(이 응답이 말한다)");
  const saved = tracks.youtube("ccccccccccc", { title: "저장된 곡" });
  assert.deepEqual(playing.log, [["reply", reply(replies.joining(KO))], ["editReply", post(replies.restoring(KO))], ["deleteReply"]], "참가하는 중 → 불러오는 중 → 결과 때 지움");
  assert.deepEqual(playing.shown(), [post(replies.restored(KO, saved, false))]);
  assert.match(JSON.stringify(playing.shown()), /을 듣고 있었어요\. 이어서 재생할게요!/);
  assert.deepEqual(lifetimesOf(playing.it), [LIFETIME.result], "결과 수명 뒤 지운다");

  const paused = await run(async function () {
    this.currentTrack = tracks.youtube("ccccccccccc", { title: "저장된 곡" });
    this.pause.setUser(true);
  });
  assert.deepEqual(paused.shown(), [post(replies.restored(KO, saved, true))]);

  // 복원한 결과(restoreSession)로 분기한다. 테스트의 가짜는 복원한 뒤의 상태로 결과를 낸다(곡 있음, 열지 못해 그 곡에서 일시정지해 둠, 틀다 실패해 남은 곡 없음, 틀 곡 없음)
  const nothingLeft = await run(async function () {
    this.queue.push(tracks.youtube("ddddddddddd")); // 가짜가 "틀다 실패"로 보는 모양
  });
  assert.deepEqual(nothingLeft.shown(), [post(noticeFrame(errors.notice("restore-nothing-left")))]);

  // 저장 위치가 마지막 곡의 끝이라 틀 곡이 남지 않았다: 보통의 참가로 잇는다
  const ended = await run(async () => {});
  assert.deepEqual(ended.shown(), [post(replies.joined(KO))]);

  const parked = await run(async function () {
    this.currentTrack = tracks.youtube("ddddddddddd");
    this.lifecycle.to("parked", "시험");
  });
  assert.deepEqual(parked.shown(), [post(noticeFrame(errors.notice("restore-parked")))]);

  const failed = await run(async () => {
    throw new Error("복원 실패");
  });
  assert.deepEqual(failed.shown(), [post(noticeFrame(errors.notice("restore-failed")))]);
  assert.equal(failed.w.bot.players.has("g1"), false, "실패하면 레지스트리에서 뺀다");
});

// ── /autoplay ─────────────────────────────────────────────────────────

test("/autoplay: 켜져 있으면 끄고 다시 선택 메뉴를, 꺼져 있으면 장르 메뉴를", async () => {
  const on = world();
  on.player.autoplay = "가요";
  const a = interaction(on);
  await runCommand(await command("autoplay"), a.it, on.bot);
  assert.deepEqual(on.seen, ["autoplay:off", "update"]);
  assert.match(JSON.stringify(a.log[0][1]), /autoplay:genre/);

  const off = world();
  const b = interaction(off);
  await runCommand(await command("autoplay"), b.it, off.bot);
  assert.deepEqual(off.seen, []);
  assert.match(JSON.stringify(b.log[0][1]), /autoplay:genre/);
});

test("/autoplay: DJ 계층이 필요하고, 봇이 쉬면 소환할 수 있어야 한다. 플레이어가 없으면 만들지 않고 메뉴만 표시한다", async () => {
  await settings.setDjRoles("g1", ["dj"]);
  const denied = world();
  const d = interaction(denied);
  await runCommand(await command("autoplay"), d.it, denied.bot);
  assert.deepEqual(d.log, [["reply", noticeReply(errors.notice("must-dj"))]]);

  const idle = world({ botVoice: null, userVoice: null, roles: ["dj"] });
  const i = interaction(idle);
  await runCommand(await command("autoplay"), i.it, idle.bot);
  assert.deepEqual(i.log, [["reply", noticeReply(errors.notice("must-be-in-voice"))]]);

  const fresh = world({ player: null, roles: ["dj"] });
  const f = interaction(fresh);
  await runCommand(await command("autoplay"), f.it, fresh.bot);
  assert.equal(fresh.bot.players.has("g1"), false, "메뉴만 닫아도 빈 플레이어가 남지 않게, 고른 뒤에 만든다");
  assert.match(JSON.stringify(f.log[0][1]), /"autoplay:genre"/);
});

test("/autoplay 장르 선택: 플레이어가 없으면 선택한 그때 만들어 장르를 걸고 첫 곡을 선택해 튼다", async () => {
  const fresh = world({ player: null, roles: ["dj"] });
  const [genre] = Object.keys(genreConfig.genres().genres); // 지금 설정에 있는 장르
  behavior.autoplay = () => tracks.youtube("apapapapapa", { title: "뽑은 곡" });
  behavior.stream = () => ({ url: "https://media.test/ap", duration: 100 });
  const log: unknown[] = [];
  const pick = fakeWith<StringSelectMenuInteraction<"cached">>()({
    guild: fresh.guild,
    member: fresh.member,
    client: fresh.client,
    channel: { id: "c1", send: async () => ({}) },
    customId: "autoplay:genre",
    values: [genre],
    ...interactionKind("select"),
    reply: async (m: unknown) => log.push(["reply", m]),
    async deferUpdate(this: { deferred: boolean }) {
      this.deferred = true;
      log.push("deferUpdate");
    },
    deleteReply: async () => log.push("deleteReply"),
  });
  let answeredAtConnect: unknown[] = [];
  behavior.connect = () => void (answeredAtConnect = [...log]);

  try {
    await interactionCreate.execute(fresh.bot, pick);
  } finally {
    behavior.connect = null;
  }
  assert.deepEqual(answeredAtConnect, ["deferUpdate"], "음성 연결을 기다리기 전에 받아 둔다(3초 안에)");

  const created = fresh.bot.players.get("g1");
  assert.ok(created instanceof h.Player, JSON.stringify(log));
  assert.equal(created.autoplay, genre);
  assert.equal(created.currentTrack?.title, "뽑은 곡", "틀고 있지 않았으니 첫 곡을 뽑아 튼다");
  h.dispose(created);
  behavior.autoplay = null;
  behavior.stream = null;
});

test("/autoplay 장르 선택: 플레이어가 없는데 부를 수 없으면(음성 채널 밖) 만들지 않고 거절한다", async () => {
  const away = world({ player: null, roles: ["dj"], botVoice: null, userVoice: null });
  const [genre] = Object.keys(genreConfig.genres().genres);
  const log: unknown[] = [];
  const menuComponents = [{ type: "떠 있는 장르 메뉴" }];
  const pick = fakeWith<StringSelectMenuInteraction<"cached">>()({
    guild: away.guild,
    member: away.member,
    client: away.client,
    channel: { id: "c1", send: async () => ({}) },
    customId: "autoplay:genre",
    values: [genre],
    ...interactionKind("select"),
    message: { components: menuComponents },
    reply: async (m: unknown) => log.push(m),
    editReply: async (m: { components?: unknown }) => log.push(m.components === menuComponents ? "editReply:같은 메뉴" : "editReply:다른 화면"),
    update: async () => log.push("update"),
    async deferUpdate(this: { deferred: boolean }) {
      this.deferred = true;
      log.push("deferUpdate");
    },
    followUp: async (m: unknown) => (log.push(m), { id: "follow" }),
  });

  await interactionCreate.execute(away.bot, pick);

  assert.deepEqual(log, ["deferUpdate", "editReply:같은 메뉴", noticeReply(errors.notice("must-be-in-voice"))], "먼저 받아 두고, 메뉴를 그대로 다시 그려 고른 값을 비운 뒤 거절은 후속 메시지로 알린다");
  assert.equal(away.bot.players.has("g1"), false);
});

// ── /dashboard ────────────────────────────────────────────────────────

test("/dashboard: 전용 채널이 있으면 그 채널에서만(권한 무관), 없으면 DJ 계층", async () => {
  await settings.setBotChannel("g1", "panel-channel");
  await settings.setDjRoles("g1", ["dj"]);
  const w = world();
  const elsewhere = interaction(w, { channelId: "c1" });
  await runCommand(await command("dashboard"), elsewhere.it, w.bot);
  assert.deepEqual(elsewhere.log, [["reply", noticeReply(errors.notice("only-in-bot-channel", { channelId: "panel-channel" }, discordLook(textFor("ko"), "g1")))]]);

  const inPanel = interaction(w, { channelId: "panel-channel" });
  await runCommand(await command("dashboard"), inPanel.it, w.bot);
  assert.ok(w.seen.includes("repost:panel-channel"), "DJ가 아니어도 전용 채널에서는 된다");

  await settings.clearBotChannel("g1");
  const noChannel = world();
  const n = interaction(noChannel);
  await runCommand(await command("dashboard"), n.it, noChannel.bot);
  assert.deepEqual(n.log, [["reply", noticeReply(errors.notice("must-dj"))]]);
});

// 봇이 패널을 올릴 수 있는 채널(보기, 보내기, 첨부). allowed가 거짓이면 그 권한이 없다
const postable = (it: { channel: object }, allowed = true) => Object.assign(it.channel, { viewable: true, isTextBased: () => true, isThread: () => false, permissionsFor: () => ({ has: () => allowed }), guild: { members: { me: { isCommunicationDisabled: () => false } } } });

test("/dashboard(곡 있음): 패널을 올리기 전에 본인 표시로 미뤄 두고 올린 뒤 지운다. 패널을 올릴 수 없는 채널이면 옮기지 않고, 올리다 권한 오류가 나도 같은 안내", async () => {
  const busy = world();
  busy.player.currentTrack = tracks.youtube("ddddddddddd", { title: "지금 곡" });
  const ok = interaction(busy, { channelId: "c8" });
  postable(ok.it);
  let answeredAtPost: unknown[] = [];
  busy.bot.panels.postPlaying = async () => {
    answeredAtPost = ok.log.map((one) => one[0]);
    return { success: true };
  };
  await runCommand(await command("dashboard"), ok.it, busy.bot);
  assert.deepEqual(answeredAtPost, ["deferReply"], "패널을 올리기 전에 미뤄 둔다(3초 안에)");
  assert.deepEqual(ok.log, [["deferReply", { flags: MessageFlags.Ephemeral }], ["deleteReply"]]);

  const locked = world();
  locked.player.currentTrack = tracks.youtube("ddddddddddd", { title: "지금 곡" });
  const before = locked.player.textChannel;
  const denied = interaction(locked, { channelId: "c9" });
  postable(denied.it, false);
  locked.bot.panels.postPlaying = async () => assert.fail("올리지 않는다");
  await runCommand(await command("dashboard"), denied.it, locked.bot);
  assert.equal(locked.player.textChannel, before, "패널을 옮기지 않는다");
  assert.deepEqual(lastSent(denied.log), noticeReply(errors.notice("permission-text")));

  const refused = world();
  refused.player.currentTrack = tracks.youtube("ddddddddddd", { title: "지금 곡" });
  const late = interaction(refused, { channelId: "c10" });
  postable(late.it);
  refused.bot.panels.postPlaying = async () => {
    throw Object.assign(new Error("Missing Permissions"), { code: 50013 });
  };
  await runCommand(await command("dashboard"), late.it, refused.bot);
  assert.deepEqual(lastSent(late.log), noticeReply(errors.notice("permission-text")));
});

test("/dashboard: 곡이 없으면 끝난 패널을 여기에 다시 올리고, 있으면 새 패널을 여기에 만든다", async () => {
  const idle = world();
  const a = interaction(idle, { channelId: "c7" });
  await runCommand(await command("dashboard"), a.it, idle.bot);
  assert.deepEqual(a.log, [["deferReply", { flags: MessageFlags.Ephemeral }], ["deleteReply"]]);
  assert.deepEqual(idle.seen, ["repost:c7"]);

  const busy = world();
  busy.player.currentTrack = tracks.youtube("ddddddddddd", { title: "지금 곡" });
  busy.player.nowPlayingMessage = fake<PanelMessage>({});
  const b = interaction(busy, { channelId: "c8" });
  postable(b.it);
  await runCommand(await command("dashboard"), b.it, busy.bot);
  assert.equal(busy.player.nowPlayingMessage, null);
  assert.equal(busy.player.textChannel?.id, "c8");
  assert.deepEqual(busy.seen, ["stopProgress:g1", { newEmbed: "지금 곡", opts: { reuse: false } }]);
});
