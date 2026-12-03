// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/usecases/permissions.ts: 권한 3계층(서버 관리자/DJ/일반) 판정.
// 서버 설정은 진짜를 임시 DB로 쓴다.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { ChannelType, PermissionFlagsBits, type GuildMember, type VoiceBasedChannel } from "discord.js";
import { fake } from "../helpers/fake.ts";

import { openTempStore, setGuild } from "../helpers/temp-store.ts";
const store = openTempStore("perm-");
after(() => store.close());

const { isServerManager, isDj, checkVoice, checkControl, checkAdd, checkSummon, checkSkip, checkRemoveTracks, voiceEntryRefusal } = await import("../../src/usecases/permissions.ts");

// perms: 보유 권한 비트 배열 / roles: 유저 보유 역할 / guildRoles: 서버에 존재하는 역할
// voice: 유저가 있는 음성 채널 id / botVoice: 봇이 있는 음성 채널 id
// botChannelPerms: 유저의 음성 채널에서 봇이 가지는 권한 (checkSummon 검사 대상)
type MemberOptions = { id?: string; perms?: bigint[]; roles?: string[]; guildRoles?: string[]; voice?: string | null; botVoice?: string | null; botChannelPerms?: bigint[] | null };

function fakeMember({ id = "u0", perms = [], roles = [], guildRoles = ["r1", "r2"], voice = null, botVoice = null, botChannelPerms = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.Speak] }: MemberOptions = {}) {
  return fake<GuildMember>({
    id,
    permissions: { has: (p: bigint) => perms.includes(p) },
    guild: {
      id: "g",
      // rbot은 봇 역할(디스코드가 봇에 붙인 역할)
      roles: { cache: new Map(guildRoles.map((id) => [id, { id, tags: id === "rbot" ? { botId: "bot" } : null }])) },
      members: { me: { voice: { channel: botVoice ? { id: botVoice } : null }, isCommunicationDisabled: () => false } },
    },
    roles: { cache: { has: (id: string) => roles.includes(id) } },
    voice: {
      channel: voice ? { id: voice, permissionsFor: () => (botChannelPerms === null ? null : { has: (p: bigint) => botChannelPerms.includes(p) }) } : null,
    },
  });
}

// ── isServerManager ──────────────────────────────────────────

test("DJ 역할 후보: 서버에 있는 역할 가운데 @everyone, 봇 역할은 아니다. 봇 역할뿐이면 미설정과 같아 전원 DJ", async () => {
  const { isDjRoleCandidate } = await import("../../src/usecases/permissions.ts");
  const guild = fakeMember({ guildRoles: ["r1", "rbot", "g"] }).guild;
  assert.deepEqual(
    ["r1", "rbot", "g", "gone"].filter((id) => isDjRoleCandidate(guild, id)),
    ["r1"],
  );
  setGuild("g", { djRoles: ["rbot"] });
  try {
    assert.equal(await isDj(fakeMember({ guildRoles: ["r1", "rbot"] })), true, "봇 역할은 사람에게 줄 수 없어 전원 잠금이 된다");
  } finally {
    setGuild("g", { djRoles: [] });
  }
});

test("서버 관리자: 서버 관리 권한만 인정되고 차단, 추방, 타임아웃 권한은 해당하지 않는다", () => {
  assert.equal(isServerManager(fakeMember({ perms: [PermissionFlagsBits.ManageGuild] })), true);
  for (const perm of [PermissionFlagsBits.BanMembers, PermissionFlagsBits.KickMembers, PermissionFlagsBits.ModerateMembers, PermissionFlagsBits.SendMessages]) {
    assert.equal(isServerManager(fakeMember({ perms: [perm] })), false);
  }
  assert.equal(isServerManager(fakeMember()), false);
});

// ── isDj (복수 역할) ─────────────────────────────────────────

test("DJ 판정: 미설정 서버는 전원 DJ", async () => {
  setGuild("g", { djRoles: [] });
  assert.equal(await isDj(fakeMember()), true);
});

test("DJ 판정: 복수 역할 중 하나만 보유해도 DJ", async () => {
  setGuild("g", { djRoles: ["r1", "r2"] });
  assert.equal(await isDj(fakeMember({ roles: ["r2"] })), true);
  assert.equal(await isDj(fakeMember({ roles: ["r1", "r2"] })), true);
  assert.equal(await isDj(fakeMember({ roles: ["other"] })), false);
});

test("DJ 판정: 미보유라도 서버 관리자는 항상 DJ", async () => {
  setGuild("g", { djRoles: ["r1"] });
  assert.equal(await isDj(fakeMember({ perms: [PermissionFlagsBits.ManageGuild] })), true);
});

test("DJ 판정: 설정 역할이 전부 삭제되면 전원 잠금 방지 위해 전원 DJ", async () => {
  setGuild("g", { djRoles: ["r1", "r2"] });
  assert.equal(await isDj(fakeMember({ guildRoles: [] })), true);
});

test("DJ 판정: 일부만 삭제되면 남은 역할로 판정", async () => {
  setGuild("g", { djRoles: ["r1", "r2"] });
  assert.equal(await isDj(fakeMember({ roles: ["r2"], guildRoles: ["r2"] })), true);
  assert.equal(await isDj(fakeMember({ roles: ["r1"], guildRoles: ["r2"] })), false);
});

// ── checkVoice (동일 음성 채널 규칙) ───────────────────────────────────

test("동일 음성 채널 규칙: 봇 유휴(음성 미접속)면 제약 없음", () => {
  assert.equal(checkVoice(fakeMember()), null);
});

test("동일 음성 채널 규칙: 봇과 같은 채널이면 통과", () => {
  assert.equal(checkVoice(fakeMember({ voice: "vc1", botVoice: "vc1" })), null);
});

test("동일 음성 채널 규칙: 다른 채널이면 거부", () => {
  assert.equal(checkVoice(fakeMember({ voice: "vc2", botVoice: "vc1" })), "must-be-in-same-voice");
});

test("동일 음성 채널 규칙: 봇이 음성 채널에 있으면 음성 미참가도 같은 채널에 오라고 거부", () => {
  assert.equal(checkVoice(fakeMember({ botVoice: "vc1" })), "must-be-in-same-voice");
});

test("동일 음성 채널 규칙: 서버 관리자는 어디서든 면제. 차단 권한만으로는 면제가 아니다", () => {
  assert.equal(checkVoice(fakeMember({ perms: [PermissionFlagsBits.ManageGuild], botVoice: "vc1" })), null);
  assert.equal(checkVoice(fakeMember({ perms: [PermissionFlagsBits.BanMembers], botVoice: "vc1" })), "must-be-in-same-voice");
});

// ── checkControl (재생 조작 = 동일 음성 채널 + DJ) ─────────────────────

test("재생 조작: 같은 채널 + DJ면 허용", async () => {
  setGuild("g", { djRoles: ["r1"] });
  assert.equal(await checkControl(fakeMember({ roles: ["r1"], voice: "vc1", botVoice: "vc1" })), null);
});

test("재생 조작: 동일 음성 채널 위반이 DJ 판정보다 먼저", async () => {
  setGuild("g", { djRoles: ["r1"] });
  assert.equal(await checkControl(fakeMember({ roles: ["r1"], voice: "vc2", botVoice: "vc1" })), "must-be-in-same-voice");
});

test("재생 조작: 같은 채널이어도 비-DJ는 거부", async () => {
  setGuild("g", { djRoles: ["r1"] });
  assert.equal(await checkControl(fakeMember({ roles: [], voice: "vc1", botVoice: "vc1" })), "must-dj");
});

// ── checkSkip / checkRemoveTracks (요청자 본인 예외) ──────────

test("스킵: 비-DJ여도 현재 곡 요청자 본인은 가능 (동일 음성 채널 규칙은 적용)", async () => {
  setGuild("g", { djRoles: ["r1"] });
  const player = { currentTrack: { requestedBy: { id: "u1" } } };

  const requester = fakeMember({ id: "u1", voice: "vc1", botVoice: "vc1" });
  assert.equal(await checkSkip(requester, player), null);

  const requesterWrongChannel = fakeMember({ id: "u1", voice: "vc2", botVoice: "vc1" });
  assert.notEqual(await checkSkip(requesterWrongChannel, player), null, "요청자도 동일 음성 채널 규칙은 적용");

  const other = fakeMember({ id: "u2", voice: "vc1", botVoice: "vc1" });
  assert.equal(await checkSkip(other, player), "must-dj");
});

test("대기열 제거: 비-DJ여도 그 곡 요청자 본인은 가능", async () => {
  setGuild("g", { djRoles: ["r1"] });
  const track = { requestedBy: { id: "u1" } };

  const requester = fakeMember({ id: "u1", voice: "vc1", botVoice: "vc1" });
  assert.equal(await checkRemoveTracks(requester, [track]), null);

  const other = fakeMember({ id: "u2", voice: "vc1", botVoice: "vc1" });
  assert.equal(await checkRemoveTracks(other, [track]), "must-dj");

  assert.equal(await checkRemoveTracks(requester, [track, track]), null, "여러 곡이 모두 자기 곡");
  assert.equal(await checkRemoveTracks(requester, [track, { requestedBy: { id: "u2" } }]), "must-dj", "한 곡이라도 남의 곡이면 DJ 판정");
  assert.equal(await checkRemoveTracks(requester, [{ requestedBy: null }]), "must-dj", "넣은 사람이 없는 곡(자동재생)은 DJ만");
  assert.equal(await checkRemoveTracks(requester, []), "must-dj", "빈 목록은 자기 곡으로 치지 않는다");
});

// ── checkSummon (봇 유휴 시 소환 가능 여부) ─────────────────

test("소환: 봇이 이미 음성 채널에 있으면 검사하지 않는다", () => {
  assert.equal(checkSummon(fakeMember({ botVoice: "vc1" })), null);
  assert.equal(checkSummon(fakeMember({ botVoice: "vc1", botChannelPerms: [] })), null, "봇이 접속 중이면 채널 권한을 보지 않음");
});

test("소환: 봇 유휴 + 요청자 음성 미참가는 거부", () => {
  assert.equal(checkSummon(fakeMember()), "must-be-in-voice");
});

test("소환: 서버 관리자여도 본인이 음성 채널에 있어야 한다 (동일 음성 채널 규칙과 달리 면제 없음)", () => {
  assert.equal(checkSummon(fakeMember({ perms: [PermissionFlagsBits.ManageGuild] })), "must-be-in-voice");
});

test("소환: 봇에게 보기, Connect, Speak가 없으면 거부", () => {
  assert.equal(checkSummon(fakeMember({ voice: "vc1", botChannelPerms: [PermissionFlagsBits.Connect, PermissionFlagsBits.Speak] })), "permission-voice", "보기 없음");
  assert.equal(checkSummon(fakeMember({ voice: "vc1", botChannelPerms: [PermissionFlagsBits.Speak] })), "permission-voice", "Connect 없음");
  assert.equal(checkSummon(fakeMember({ voice: "vc1", botChannelPerms: [PermissionFlagsBits.Connect] })), "permission-voice", "Speak 없음");
  assert.equal(checkSummon(fakeMember({ voice: "vc1", botChannelPerms: null })), "permission-voice", "권한 조회 실패");
});

test("소환: 요청자가 음성에 있고 봇 권한이 갖춰지면 통과", () => {
  assert.equal(checkSummon(fakeMember({ voice: "vc1" })), null);
});

// ── voiceEntryRefusal (봇이 음성 채널에 들어갈 수 있나) ──

const VOICE_OK = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.Speak];
// full: 인원 제한이 찼다 / timedOut: 봇이 타임아웃 / botIn: 봇이 지금 있는 채널
function entry({ perms = VOICE_OK, full = false, timedOut = false, botIn = null as string | null, stage = false } = {}) {
  const channel = fake<VoiceBasedChannel>({ id: "vc1", type: stage ? ChannelType.GuildStageVoice : ChannelType.GuildVoice, full, permissionsFor: () => ({ has: (p: bigint) => perms.includes(p) }) });
  const me = fake<GuildMember>({ voice: { channelId: botIn }, isCommunicationDisabled: () => timedOut });
  return voiceEntryRefusal(me, channel);
}

test("들어갈 수 있나: 권한, 타임아웃, 인원 제한을 원인별로 구분한다(discord.js joinable과 같은 조건)", () => {
  assert.equal(entry(), null);
  assert.equal(entry({ perms: [] }), "permission-voice");
  assert.equal(voiceEntryRefusal(null, fake<VoiceBasedChannel>({ permissionsFor: () => null })), "permission-voice", "봇 멤버를 모르면");
  assert.equal(entry({ timedOut: true }), "bot-timed-out");
  assert.equal(entry({ timedOut: true, perms: [...VOICE_OK, PermissionFlagsBits.Administrator] }), null, "관리자는 타임아웃이어도 들어간다");
  assert.equal(entry({ full: true }), "voice-full");
  assert.equal(entry({ full: true, perms: [...VOICE_OK, PermissionFlagsBits.MoveMembers] }), null, "멤버 옮기기 권한이면 인원 제한을 넘는다");
  assert.equal(entry({ full: true, botIn: "vc1" }), null, "인원에 봇도 들므로 이미 그 채널에 있으면 찬 것이 아니다");
  assert.equal(entry({ full: true, botIn: "vc2" }), "voice-full");
  assert.equal(entry({ full: true, stage: true }), null, "스테이지는 인원 제한을 보지 않는다");
  assert.equal(entry({ perms: [], timedOut: true, full: true }), "permission-voice", "권한이 먼저");
});

test("소환도 같은 판정이다: 타임아웃, 인원 제한", () => {
  const member = fakeMember({ voice: "vc1" });
  Object.assign(member.voice.channel!, { type: ChannelType.GuildVoice, full: true });
  assert.equal(checkSummon(member), "voice-full");
  Object.assign(member.guild.members.me!, { isCommunicationDisabled: () => true });
  assert.equal(checkSummon(member), "bot-timed-out");
});

// 곡 추가 진입점(/play, /playfirst, 전용 채널)은 동일 음성 채널 규칙과 소환 검사를 이어 붙인다.
// 둘 중 하나만 쓰면 한쪽 상태가 빈다. checkAdd는 봇 유휴 시 항상 통과, checkSummon은 봇 접속 시 항상 통과.
test("진입점 조합: checkAdd + checkSummon이 봇의 두 상태를 모두 덮는다", () => {
  // 봇 유휴 → 소환 검사가 담당
  assert.equal(checkAdd(fakeMember()), null, "checkAdd 단독은 봇 유휴 시 통과시킨다");
  assert.equal(checkAdd(fakeMember()) || checkSummon(fakeMember()), "must-be-in-voice");

  // 봇 접속 중 → 동일 음성 채널 규칙이 담당
  const other = { voice: "vc2", botVoice: "vc1" };
  assert.equal(checkSummon(fakeMember(other)), null, "checkSummon 단독은 봇 접속 시 통과시킨다");
  assert.equal(checkAdd(fakeMember(other)) || checkSummon(fakeMember(other)), "must-be-in-same-voice");

  // 정상 경로
  const ok = { voice: "vc1", botVoice: "vc1" };
  assert.equal(checkAdd(fakeMember(ok)) || checkSummon(fakeMember(ok)), null);
});

test("canKickBot: 멤버 추방 권한이 있고, 서버 소유자이거나 가장 높은 역할이 봇보다 위여야 한다(디스코드의 역할 순서 규칙). 타임아웃 중이면 아니다(소유자, 관리자는 그대로)", async () => {
  const { canKickBot } = await import("../../src/usecases/permissions.ts");
  const role = (position: number) => ({ position, comparePositionTo: (other: { position: number }) => position - other.position });
  type Options = { kick?: boolean; admin?: boolean; owner?: boolean; mine?: number; bots?: number | null; timedOut?: boolean; botRoles?: string[] };
  const member = ({ kick = true, admin = false, owner = false, mine = 5, bots = 3, timedOut = false, botRoles = ["rb"] }: Options) =>
    fake<GuildMember>({
      id: "u1",
      permissions: { has: (p: bigint) => (kick && p === PermissionFlagsBits.KickMembers) || (admin && p === PermissionFlagsBits.Administrator) },
      isCommunicationDisabled: () => timedOut,
      roles: { highest: role(mine) },
      guild: { ownerId: owner ? "u1" : "owner", roles: { cache: new Map([["rb", {}]]) }, members: { me: bots === null ? null : { _roles: botRoles, roles: { highest: role(bots) } } } },
    });
  assert.equal(canKickBot(member({})), true);
  assert.equal(canKickBot(member({ kick: false })), false, "추방 권한이 없으면 역할이 높아도 안 된다");
  assert.equal(canKickBot(member({ mine: 3 })), false, "봇과 같은 높이면 안 된다");
  assert.equal(canKickBot(member({ mine: 1 })), false);
  assert.equal(canKickBot(member({ mine: 1, owner: true })), true, "서버 소유자는 역할 순서와 상관없다");
  assert.equal(canKickBot(member({ owner: true, kick: false })), false, "권한 판정을 따른다(디스코드는 소유자에게 모든 권한을 준다)");
  assert.equal(canKickBot(member({ bots: null })), false, "봇 멤버를 모르면 아니다");
  assert.equal(canKickBot(member({ timedOut: true })), false, "타임아웃 중이면 디스코드가 권한을 거둔다");
  assert.equal(canKickBot(member({ timedOut: true, admin: true })), true, "관리자는 타임아웃 중에도 권한이 남는다");
  assert.equal(canKickBot(member({ timedOut: true, owner: true })), true);
  assert.equal(canKickBot(member({ botRoles: ["rb", "missing"] })), false, "봇의 역할 가운데 캐시에 없는 것이 있으면 봇의 높이를 알 수 없다");
});
