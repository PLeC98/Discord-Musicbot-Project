// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 재생 패널의 입력: 곡으로 건너뛰기 메뉴와 볼륨 입력 모달(모달은 button-handler가 연다)

import { type ModalSubmitInteraction, type StringSelectMenuInteraction } from "discord.js";
import type { BotContext } from "../../app/bot-context.ts";
import * as replies from "../../ui/control-replies.ts";
import * as controls from "../../usecases/controls.ts";
import { controlMessage } from "../../ui/control-messages.ts";
import { answerVolume } from "./control-answers.ts";
import { route, type Route } from "./route.ts";
import { PANEL, customId, partsOf, entryOfJump } from "../../ui/custom-ids.ts";
import { LIFETIME, noticeSelf, toAll } from "../../ui/delivery.ts";
import { privateText, publicText } from "../../ui/language.ts";

async function handleJumpTo(interaction: StringSelectMenuInteraction<"cached">, { players }: BotContext) {
  const player = players.get(interaction.guild.id);
  const sessionId = partsOf(interaction.customId).rest[0];
  if (player && sessionId && player.sessionId && sessionId !== player.sessionId) {
    return await noticeSelf(interaction, privateText(interaction).errors.notice("stale-session"));
  }

  // 대기열 ID가 아닌 값은 번호를 값으로 쓰던 옛 메뉴의 값이다(재기동과 맞물린 패널)
  const entry = entryOfJump(interaction.values[0]);
  if (entry === null) return await noticeSelf(interaction, privateText(interaction).errors.notice("jump-target-gone"));
  const r = await controls.jump(player, { member: interaction.member }, entry);
  if (!r.ok && r.code === "entry-gone") return await noticeSelf(interaction, privateText(interaction).errors.notice("jump-target-gone"));
  if (!r.ok) return await noticeSelf(interaction, controlMessage(privateText(interaction), r));

  await toAll(interaction, replies.jumped(publicText(interaction.guildId), r.track), LIFETIME.result);
}

async function handleVolumeSubmit(interaction: ModalSubmitInteraction<"cached">, { players }: BotContext) {
  // 숫자만 받는다. parseInt는 "50abc"를 50으로 읽는다. 범위는 controls.volume이 본다
  const raw = interaction.fields.getTextInputValue("level").trim();
  const volume = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  await answerVolume(interaction, players.get(interaction.guild.id), volume);
}

const routes: Route[] = [route("select", customId(PANEL, "jump", ""), handleJumpTo), route("modal", customId(PANEL, "volume"), handleVolumeSubmit)];

export { routes, handleJumpTo, handleVolumeSubmit };
