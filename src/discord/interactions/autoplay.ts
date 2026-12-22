// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 자동재생 진입점: /autoplay와 패널의 자동재생 버튼이 같은 절차(answerAutoplay)를 쓰고, 장르 메뉴에서 선택한 것을 받는다.
// 켜기, 끄기, 권한, 플레이어 만들기는 usecases/controls의 autoplay가 한다

import { RESTJSONErrorCodes, type ButtonInteraction, type RepliableInteraction, type StringSelectMenuInteraction } from "discord.js";
import * as controls from "../../usecases/controls.ts";
import { ensurePlayer } from "../../usecases/add-tracks.ts";
import { waitForRestore } from "../../player/session-restore.ts";
import { controlMessage } from "../../ui/control-messages.ts";
import { buildGenreMenu, buildAutoplayOffMenu, autoplayOn } from "../../ui/genre-menu.ts";
import { PANEL, AUTOPLAY, IDLE_SESSION, customId, partsOf } from "../../ui/custom-ids.ts";
import { route, type Route } from "./route.ts";
import { codeOf } from "../../infra/error-text.ts";
import { autoplayReady } from "../../config/genres.ts";
import type { BotContext } from "../../app/bot-context.ts";
import type { Player } from "../../player/player.ts";
import type { AppEmojis } from "../../app/app-emojis.ts";
import { LIFETIME, noticeSelf, toAll, toSelf, unlessGone } from "../../ui/delivery.ts";
import logger from "../../infra/log/logger.ts";
import { privateText, publicText } from "../../ui/language.ts";
import { L } from "../../infra/log/text.ts";
import { AUTOPLAY_OFF, autoplayGenre } from "../../rules/autoplay-mode.ts";

const log = logger.child({ category: "events" });

type Menu = ReturnType<typeof buildGenreMenu>;

/**
 * 장르 메뉴를 본인에게 보낸다. 봇이 아는 앱 이모지 목록이 낡으면(개발자 포털에서 지운 이모지) 디스코드가 메뉴 전체를 거절한다.
 * 그러면 목록을 다시 읽어 메뉴가 달라졌을 때만 한 번 더 보낸다. 같거나 다시 읽지 못하면 처음 오류를 던진다
 */
async function sendMenu(interaction: RepliableInteraction, build: () => Menu, emojis: AppEmojis | undefined) {
  const first = build();
  try {
    await toSelf(interaction, first, LIFETIME.menu);
  } catch (error) {
    if (codeOf(error) !== RESTJSONErrorCodes.InvalidFormBodyOrContentType || !emojis) throw error;
    await emojis.reload().catch(() => {
      throw error;
    });
    const again = build();
    if (JSON.stringify(again) === JSON.stringify(first)) throw error;
    await toSelf(interaction, again, LIFETIME.menu);
  }
}

/**
 * 켜져 있으면 끄고 메뉴가 떠 있는 동안 장르를 다시 선택할 기회를 준다(선택하면 변경, 두면 종료).
 * 꺼져 있으면 장르 메뉴를 표시한다. 플레이어가 없어도 표시한다(선택한 뒤에 만든다)
 */
async function answerAutoplay(interaction: RepliableInteraction<"cached">, player: Player | undefined, emojis: AppEmojis | undefined) {
  const actor = { member: interaction.member };
  if (autoplayGenre(player?.autoplay)) {
    const r = await controls.autoplay(player, actor, AUTOPLAY_OFF, { onAccepted: () => sendMenu(interaction, () => buildAutoplayOffMenu(privateText(interaction)), emojis) });
    if (!r.ok) return noticeSelf(interaction, controlMessage(privateText(interaction), r));
    return;
  }
  const blocked = await controls.autoplayBlocked(actor);
  if (blocked) return noticeSelf(interaction, controlMessage(privateText(interaction), blocked));
  return sendMenu(interaction, () => buildGenreMenu(privateText(interaction)), emojis);
}

// 끝난 패널, 재생 중 패널 양쪽에서 온다. 재생 중 패널의 버튼은 패널의 세션이 지금 세션이어야 하고,
// 끝난 패널의 버튼(idle)은 세션이 없어 /autoplay처럼 어느 플레이어에도 통한다
async function handleAutoplayButton(interaction: ButtonInteraction<"cached">, { players, appEmojis }: BotContext) {
  const player = players.get(interaction.guild.id);
  const sessionId = partsOf(interaction.customId).rest[0];
  if (player && sessionId && sessionId !== IDLE_SESSION && player.sessionId && sessionId !== player.sessionId) return noticeSelf(interaction, privateText(interaction).errors.notice("stale-session"));
  return answerAutoplay(interaction, player, appEmojis);
}

// 장르 메뉴에서 선택했다. 메뉴(본인)를 삭제하고 켠 결과는 모두에게 알린다.
// 플레이어 만들기(기동 복원), 음성 연결이 3초를 넘을 수 있어 먼저 받아 둔다. 거절은 후속 메시지로 본인에게 알린다(메뉴는 남는다).
// 거절하면 메뉴를 떠 있는 그대로 다시 그린다. 고른 값을 디스코드 앱이 들고 있으면 같은 장르를 다시 고를 수 없다
async function handleAutoplayGenre(interaction: StringSelectMenuInteraction<"cached">, bot: BotContext) {
  const { guild, member } = interaction;
  const genre = interaction.values[0];
  await interaction.deferUpdate();
  // 기동 복원을 기다리는 서버면 먼저 복원한다(복원한 플레이어가 있으면 그것을 쓴다)
  const create = async () => {
    await waitForRestore(guild.id);
    return ensurePlayer(bot, { guild, textChannel: interaction.channel, voiceChannel: member.voice?.channel ?? null });
  };
  const r = await controls.autoplay(bot.players.get(guild.id), { member }, genre, {
    create,
    onAccepted: () => toAll(interaction, autoplayOn(publicText(interaction.guildId), genre, member), LIFETIME.result),
  });
  if (!r.ok) {
    await interaction.editReply({ components: interaction.message.components }).catch(unlessGone(log, L.events.genreMenuClear()));
    return noticeSelf(interaction, controlMessage(privateText(interaction), r));
  }
}

// 접두사가 재생 패널 버튼(panel:)보다 좁아 자동재생 버튼은 여기로 온다
const routes: Route[] = [route("button", customId(PANEL, "autoplay", ""), handleAutoplayButton, { enabled: autoplayReady }), route("select", customId(AUTOPLAY, "genre"), handleAutoplayGenre, { enabled: autoplayReady })];

export { routes, answerAutoplay, handleAutoplayButton, handleAutoplayGenre };
