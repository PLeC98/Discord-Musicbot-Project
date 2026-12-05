// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 봇이 새 서버에 들어왔을 때 올리는 안내 메시지 하나. 운영 설정값 WELCOME_MESSAGE_ENABLED로 끈다.
// 공개로 올려 지울 수 없으니, 들어온 지 얼마 안 된 서버에만 올린다(이벤트가 이미 있던 서버로 와도 올리지 않게)

import { readsMessageContent } from "../infra/gateway-intents.ts";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, MessageFlags, PermissionFlagsBits, SeparatorBuilder, SeparatorSpacingSize, TextDisplayBuilder, escapeMarkdown, type Guild, type GuildTextBasedChannel } from "discord.js";
import config from "../config/index.ts";
import * as guildSettings from "../store/guild-settings.ts";
import { commandMention } from "../ui/command-mentions.ts";
import { frame } from "../ui/frame.ts";
import { dashboardButton } from "../ui/dashboard-link.ts";
import { languagesNow, publicText } from "../ui/language.ts";
import logger from "../infra/log/logger.ts";
import { L } from "../infra/log/text.ts";
const log = logger.child({ category: "core" });

/** 들어온 지 이만큼 안이면 새로 들어온 서버로 본다 */
const RECENT_MS = 10 * 60_000;

/** 봇이 보고 글을 쓸 수 있는 텍스트 채널인가 */
function writable(guild: Guild, channel: GuildTextBasedChannel | null | undefined): channel is GuildTextBasedChannel {
  const me = guild.members.me;
  return Boolean(me && channel && channel.permissionsFor(me)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]));
}

/** 올릴 채널: 봇 전용 채널(다시 초대한 서버), 시스템 채널, 위치 순서의 텍스트 채널 가운데 봇이 쓸 수 있는 첫 곳. 스레드는 보지 않는다(쓰는 권한이 따로다). 없으면 null */
async function welcomeChannel(guild: Guild): Promise<GuildTextBasedChannel | null> {
  const botChannelId = await guildSettings.getBotChannel(guild.id);
  const botChannel = botChannelId ? guild.channels.cache.get(botChannelId) : undefined;
  const candidates: Array<GuildTextBasedChannel | null> = [
    botChannel?.type === ChannelType.GuildText ? botChannel : null,
    guild.systemChannel,
    ...guild.channels.cache
      .filter((channel) => channel.type === ChannelType.GuildText)
      .sort((a, b) => a.rawPosition - b.rawPosition)
      .values(),
  ];
  return candidates.find((channel) => writable(guild, channel)) ?? null;
}

const link = (label: string, url: string) => new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(label).setURL(url);
const divider = () => new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);

/** 안내 메시지. 버튼은 컨테이너 밖 줄에 둔다. 서버 이름에 든 멘션이 울리지 않게 멘션을 모두 끈다 */
function welcomeView(guild: Guild) {
  // 채널에 남는 공개 메시지라 서버 언어로 쓴다
  const T = publicText(guild.id);
  const mention = (name: string) => commandMention(name, guild.id);
  const { projectRepo, sourceRepo } = config.bot;
  const fork = sourceRepo !== projectRepo;
  const labels = T.welcome.buttons(fork);
  const dashboard = dashboardButton(labels.dashboard);
  const t = T.welcome.welcome({ server: escapeMarkdown(guild.name, { maskedLink: true }), play: mention("play"), setchannel: mention("setchannel"), help: mention("help"), language: languagesNow().length > 1 ? mention("language") : null, dashboard: dashboard !== null, projectRepo, sourceRepo, fork, typed: readsMessageContent() });
  const container = frame({ icon: "music", title: t.title, body: t.intro.join("\n"), thumbnail: guild.client.user.displayAvatarURL() })
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(t.usage.join("\n")))
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(t.source.join("\n")))
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${t.license}`));
  const buttons = [dashboard, link(labels.project, projectRepo), fork ? link(labels.source, sourceRepo) : null].filter((button) => button !== null);
  return { components: [container, new ActionRowBuilder<ButtonBuilder>().addComponents(buttons)], flags: [MessageFlags.IsComponentsV2] as const, allowedMentions: { parse: [] } };
}

/** 새 서버에 안내를 올린다. 보내다 실패하면 예외를 던진다(호출부가 남긴다) */
async function welcomeGuild(guild: Guild, now = Date.now()) {
  if (!config.bot.welcomeMessage) return;
  if (!guild.joinedTimestamp || now - guild.joinedTimestamp > RECENT_MS) {
    log.debug(L.core.welcomeSkippedOld({ guildId: guild.id }));
    return;
  }
  const channel = await welcomeChannel(guild);
  if (!channel) {
    log.warn(L.core.welcomeNoChannel({ guild: guild.name, guildId: guild.id }));
    return;
  }
  await channel.send(welcomeView(guild));
}

export { welcomeGuild, welcomeChannel, welcomeView, RECENT_MS };
