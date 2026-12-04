// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { ChannelType, OverwriteType, PermissionFlagsBits } from "discord.js";
import * as guildSettings from "../store/guild-settings.ts";
import type { Code } from "../rules/problems.ts";
import type { Guild, GuildBasedChannel, GuildMember, VoiceBasedChannel } from "discord.js";
import type { QueuedTrack } from "../player/track.ts";
import { ownTrackDenied } from "../rules/controls.ts";
import { operators } from "./app-owners.ts";
import { tracksMembers } from "../infra/gateway-intents.ts";
import { logTextError } from "../infra/log/log-text.ts";
import { L } from "../infra/log/text.ts";

type PermissionDenied = Extract<Code, "must-be-in-voice" | "must-be-in-same-voice" | "must-dj" | VoiceEntryDenied>;
type VoiceEntryDenied = Extract<Code, "permission-voice" | "bot-timed-out" | "voice-full">;

/**
 * 서버 관리자(상위 계층)인가: 서버 관리 권한. 설정 화면 버튼, 대시보드 서버 설정, 재생 조작의 면제(늘 DJ, 동일 음성 채널 규칙 면제)가 이 판정을 본다.
 * 설정 명령은 서버 관리자가 연동 탭에서 다른 역할에 열어 줄 수 있어 명령 실행 진입점에서 다시 확인한다.
 * 서버 소유자와 Administrator도 통과한다. 봇 운영자(isBotOwner)와는 다르다.
 */
function isServerManager(member: GuildMember) {
  return member.permissions.has(PermissionFlagsBits.ManageGuild);
}

/** 봇 운영자인지 확인한다. 디스코드 권한으로는 나타낼 수 없다. 운영자는 앱 소유자로 정하고 OWNER_ID가 있으면 그것이 대신한다 */
function isBotOwner(userId: string) {
  return operators().includes(userId);
}

/**
 * DJ 역할로 쓸 수 있는 역할인가: 서버에 있고, @everyone(서버 ID)이 아니고, 봇 역할이 아니다.
 * 봇 역할(디스코드가 봇에 붙인 역할, tags.botId)은 사람에게 줄 수 없고 봇이 나가면 지워진다. 서버 부스터 같은 다른 관리 역할은 사람이 가지므로 쓸 수 있다
 */
function isDjRoleCandidate(guild: Guild, roleId: string) {
  const role = guild.roles.cache.get(roleId);
  return Boolean(role && role.id !== guild.id && !role.tags?.botId);
}

/**
 * DJ 계층 이상인가. 재생 조작 권한의 기준.
 *  - 서버 관리자: 항상 DJ 취급
 *  - DJ 역할이 설정된 서버(/setting, 대시보드 서버 설정, 복수 가능): 그 중 하나라도 보유한 유저만
 *  - 미설정 서버: 전원 DJ (DJ 역할 설정은 opt-in 제한)
 *  - 설정된 역할이 서버에서 전부 삭제됐거나 봇 역할뿐인 경우: 전원 잠금 사고를 막기 위해 미설정과 동일 취급
 */
async function isDj(member: GuildMember) {
  if (isServerManager(member)) return true;

  const djRoleIds = await guildSettings.getDjRoles(member.guild.id);
  if (!djRoleIds.length) return true;

  const validIds = djRoleIds.filter((id) => isDjRoleCandidate(member.guild, id));
  if (!validIds.length) return true;

  return validIds.some((id) => member.roles.cache.has(id));
}

/**
 * 동일 음성 채널 규칙. 서버 관리자는 어디서든 면제, 그 외는:
 *  - 봇이 음성 채널에서 동작 중이면 같은 채널 접속 필수(음성 채널 밖이든 다른 채널이든 같은 이유 must-be-in-same-voice)
 *  - 봇이 유휴(음성 미접속)면 채널 제약 없음. 봇을 부를 때의 음성 채널 접속은 checkSummon이 본다
 * 통과 시 null, 거부 시 이유 코드.
 */
function checkVoice(member: GuildMember): PermissionDenied | null {
  if (isServerManager(member)) return null;

  const botChannelId = member.guild.members.me?.voice?.channel?.id;
  if (!botChannelId) return null;
  if (member.voice.channel?.id === botChannelId) return null;

  return "must-be-in-same-voice";
}

/** 모든 재생 조작(🔒)의 단일 기준: 동일 음성 채널 규칙 + DJ 계층 */
async function checkControl(member: GuildMember): Promise<PermissionDenied | null> {
  const voiceErr = checkVoice(member);
  if (voiceErr) return voiceErr;

  if (!(await isDj(member))) return "must-dj";
  return null;
}

/** 곡 추가(일반 추가): 계층과 무관하게 누구나 가능하며, 동일 음성 채널 규칙만 적용한다(우선 추가는 checkAddFirst) */
function checkAdd(member: GuildMember) {
  return checkVoice(member);
}

/** 우선 추가(대기열 맨 앞): 재생 순서를 바꾸는 조작이라 DJ 계층이어야 한다. 봇이 유휴 상태면 부를 수 있는지도 본다. /playfirst와 그 더 넣기 메뉴가 같이 쓴다 */
async function checkAddFirst(member: GuildMember): Promise<PermissionDenied | null> {
  return (await checkControl(member)) || checkSummon(member);
}

/** 봇에게 그 음성 채널의 채널 보기, 연결, 말하기 권한 가운데 하나라도 없다 */
function lacksVoicePermission(me: GuildMember | null | undefined, channel: VoiceBasedChannel) {
  const permissions = me ? channel.permissionsFor(me) : null;
  return !permissions?.has(PermissionFlagsBits.ViewChannel) || !permissions.has(PermissionFlagsBits.Connect) || !permissions.has(PermissionFlagsBits.Speak);
}

/**
 * 봇이 그 음성 채널에 들어갈 수 없는 이유. 들어갈 수 있으면 null. discord.js의 joinable과 같은 조건을 원인별로 구분한다.
 * 디스코드는 들어갈 수 없는 채널의 참가 요청에 응답하지 않아 연결 제한 시간을 다 기다리게 되므로 먼저 막는다
 */
function voiceEntryRefusal(me: GuildMember | null | undefined, channel: VoiceBasedChannel): VoiceEntryDenied | null {
  if (!me || lacksVoicePermission(me, channel)) return "permission-voice";
  const permissions = channel.permissionsFor(me);
  // 관리자는 타임아웃이어도 들어간다
  if (!permissions.has(PermissionFlagsBits.Administrator) && me.isCommunicationDisabled()) return "bot-timed-out";
  // 제한 인원이 다 찬 채널은 멤버 이동 권한으로만 들어간다. 인원수에 봇도 들어가므로 이미 그 채널에 있으면 보지 않는다. 스테이지는 discord.js와 마찬가지로 보지 않는다
  if (channel.type === ChannelType.GuildVoice && channel.full && me.voice?.channelId !== channel.id && !permissions.has(PermissionFlagsBits.MoveMembers)) return "voice-full";
  return null;
}

/**
 * 봇이 유휴 상태일 때 소환할 수 있는지 확인한다. 요청자의 채널로 들어가야 하므로 서버 관리자여도 본인이 접속해 있어야 하며,
 * 봇이 그 채널에 들어갈 수 있어야 한다(voiceEntryRefusal). 봇이 이미 음성 채널에 있으면 검사 불필요(null).
 *
 * 동일 음성 채널 규칙(checkVoice)은 봇 유휴 시 항상 통과시키므로, 곡 추가 진입점은 checkAdd/checkControl에
 * 이 검사를 이어 붙여야 두 상태가 모두 덮인다.
 */
function checkSummon(member: GuildMember): PermissionDenied | null {
  const me = member.guild.members.me;
  if (me?.voice?.channel) return null;

  const target = member.voice.channel;
  if (!target) return "must-be-in-voice";

  return voiceEntryRefusal(me, target);
}

/** 그 곡을 넣은 사람도 하는 조작: DJ 계층이거나, 그 곡의 요청자 본인 (요청자도 동일 음성 채널 규칙은 적용. rules/controls) */
async function checkOwnTrack(member: GuildMember, track: Pick<QueuedTrack, "requestedBy"> | null | undefined) {
  const requesterId = track?.requestedBy?.id;
  return ownTrackDenied({ control: await checkControl(member), requester: Boolean(requesterId) && requesterId === member.id, voice: () => checkVoice(member) });
}

/** 스킵: 지금 곡을 넣은 사람도 된다 */
const checkSkip = (member: GuildMember, player: { currentTrack?: Pick<QueuedTrack, "requestedBy"> | null } | null | undefined) => checkOwnTrack(member, player?.currentTrack);

/** 대기열 곡 제거: DJ 계층이거나, 빼는 곡이 모두 본인이 넣은 곡이면 허용(요청자도 동일 음성 채널 규칙은 적용). 한 곡이라도 남의 곡이면 조작 권한(checkControl)이 막은 이유 */
async function checkRemoveTracks(member: GuildMember, tracks: ReadonlyArray<Pick<QueuedTrack, "requestedBy">>) {
  const ownsAll = tracks.length > 0 && tracks.every((t) => Boolean(t.requestedBy?.id) && t.requestedBy?.id === member.id);
  return ownTrackDenied({ control: await checkControl(member), requester: ownsAll, voice: () => checkVoice(member) });
}

/**
 * 디스코드에서 봇을 추방할 수 있는 사람인가: 멤버 추방 권한(관리자 포함)이 있고, 서버 소유자이거나 가장 높은 역할이 봇의 가장 높은 역할보다 위(디스코드의 역할 순서 규칙).
 * 타임아웃 중이면 디스코드가 권한을 거두므로 아니다(소유자, 관리자는 그대로). 봇의 역할 가운데 캐시에 없는 것이 있으면 봇의 높이를 알 수 없어 아니다.
 * 대시보드 서버 설정의 봇 내보내기가 본다
 */
function canKickBot(member: GuildMember) {
  const owner = member.guild.ownerId === member.id;
  if (!member.permissions.has(PermissionFlagsBits.KickMembers)) return false;
  if (!owner && member.isCommunicationDisabled() && !member.permissions.has(PermissionFlagsBits.Administrator)) return false;
  if (owner) return true;
  const me = member.guild.members.me;
  // 역할 id 목록은 discord.js가 캐시에 없는 역할을 빼고 roles로 보여 주기 전의 원본이다
  if (!me || me["_roles"].some((id) => !member.guild.roles.cache.has(id))) return false;
  return member.roles.highest.comparePositionTo(me.roles.highest) > 0;
}

/**
 * 그 채널(올리는 곳)을 볼 수 있는 사람이 모두 볼 수 있는 음성 채널. 채널에 올리는 서버 리캡이 이 채널들의 재생만 집계한다(지금 권한 기준).
 * 그 채널을 보는 사람(봇은 빼고)을 역할 조합마다 한 명씩 골라 실제 권한을 확인한다. 멤버 목록을 가져오지 못하면 예외를 던진다(호출한 쪽이 실패로 답한다. 빈 목록을 돌려주면 기록이 부족한 것으로 처리된다)
 */
async function audienceVoiceChannels(guild: Guild, target: GuildBasedChannel): Promise<string[]> {
  const where = target.isThread() ? target.parent : target;
  if (!where) return [];
  if (!tracksMembers()) throw logTextError(L.player.membersIntentOff());
  const members = await guild.members.fetch();
  const View = PermissionFlagsBits.ViewChannel;
  const voice = [...guild.channels.cache.values()].filter((channel) => channel.isVoiceBased());
  // 멤버별 권한 덮어쓰기가 걸린 사람과 서버 소유자는 역할 조합이 같아도 권한이 달라 따로 확인한다
  const special = new Set([guild.ownerId]);
  for (const channel of [where, ...voice]) for (const o of channel.permissionOverwrites.cache.values()) if (o.type === OverwriteType.Member) special.add(o.id);
  const picked = new Map<string, GuildMember>();
  for (const m of members.values()) {
    if (m.user.bot || !where.permissionsFor(m).has(View)) continue;
    const key = special.has(m.id) ? `member:${m.id}` : [...m.roles.cache.keys()].sort().join(",");
    if (!picked.has(key)) picked.set(key, m);
  }
  const audience = [...picked.values()];
  return voice.filter((v) => audience.every((m) => v.permissionsFor(m).has(View))).map((v) => v.id);
}

export { audienceVoiceChannels, isServerManager, isBotOwner, isDj, isDjRoleCandidate, canKickBot, checkVoice, checkControl, checkAdd, checkAddFirst, checkSummon, voiceEntryRefusal, lacksVoicePermission, checkSkip, checkRemoveTracks };
export type { PermissionDenied, VoiceEntryDenied };
