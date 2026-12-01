// /recap: 서버 리캡과 내 리캡을 본인에게만 보여 준다. 서버 리캡은 채널에 올릴 수 있고, DM에서는 내 리캡만 보여 준다.
// 조회가 3초를 넘을 수 있어 먼저 응답을 미뤄 둔다. 리캡 카드(그리기 워커)는 응답을 미뤄 두었으니 끊지 않고 기다리고, 그리지 못하면 이미지 없이 보낸다

import { MessageFlags, SlashCommandBuilder, type ButtonInteraction, type ChatInputCommandInteraction, type StringSelectMenuInteraction } from "discord.js";
import type { AnywhereCommand } from "../../app/command-loader.ts";
import { LIFETIME, expireSelf, noticeSelf } from "../../ui/delivery.ts";
import { post } from "../../ui/frame.ts";
import { guildLanguage, personLanguage, privateText, publicText } from "../../ui/language.ts";
import { recapPanel } from "../../ui/recap-panel.ts";
import { recapCardImage, type RecapCardInput } from "../../ui/recap-card/view.ts";
import type { StatsScope } from "../../ui/stats-panel.ts";
import { guildRecap, userRecap } from "../../usecases/listening-recap.ts";
import { clockOf, recapAt, recapBefore, RECAP_KINDS, type RecapPeriod } from "../../rules/local-clock.ts";

type Opener = ChatInputCommandInteraction | StringSelectMenuInteraction | ButtonInteraction;
/** 패널의 상태. period가 null이면 가장 최근에 끝난 월. shared: 채널에 올릴 리캡(서버 언어. 서버 리캡은 그 채널을 보는 사람이 모두 볼 수 있는 음성 채널만, 개인 리캡은 본인이 보던 그대로) */
type RecapState = { scope: StatsScope; period: RecapPeriod | null; shared?: boolean };

/** 기간 메뉴에 넣는 기간 수(이번 기간 포함). 합이 메뉴의 상한(25) 안이다 */
const CHOICES: Record<RecapPeriod["kind"], number> = { month: 13, quarter: 5, year: 3 };

// 기간 메뉴의 기간: 종류별로 이번 기간부터 과거 순으로
function choicesOf(timeZone: string, now = Date.now()): RecapPeriod[] {
  const clock = clockOf(timeZone);
  return RECAP_KINDS.flatMap((kind) => {
    const out = [recapAt(kind, now, clock)];
    while (out.length < CHOICES[kind]) out.push(recapBefore(out[out.length - 1] as RecapPeriod));
    return out;
  });
}

// 리캡 카드. 그리지 못하면 null(실패는 그리기 워커가 로그에 남긴다)
const cardImageOf = (input: RecapCardInput): Promise<Buffer | null> => recapCardImage(input).catch(() => null);

// 리캡 카드의 이름과 언어: 채널에 올리면 서버 언어와 올린 사람의 서버 표시 이름(개인 리캡), 아니면 보는 사람의 언어
function cardWhoOf(interaction: Opener, scope: StatsScope, shared: boolean): Pick<RecapCardInput, "scope" | "name" | "owner" | "ownerId" | "language" | "brand" | "brandArt"> {
  const member = interaction.inCachedGuild() ? interaction.member : null;
  return { scope, name: scope === "guild" ? (interaction.guild?.name ?? null) : null, owner: shared && scope === "me" ? (member?.displayName ?? null) : null, ownerId: scope === "guild" ? (interaction.guildId ?? interaction.user.id) : interaction.user.id, brand: interaction.client.user.username, brandArt: interaction.client.user.displayAvatarURL({ extension: "png", size: 128, forceStatic: true }), language: shared ? guildLanguage(interaction.guildId) : personLanguage(interaction) };
}

/** 그 상태의 패널과 첨부. 서버 밖(DM, 봇이 없는 서버)에서는 내 리캡을 그린다. 조회가 실패하면 문제 코드를 돌려준다 */
async function recapView(interaction: Opener, state: RecapState) {
  const inGuild = interaction.inCachedGuild();
  const scope: StatsScope = inGuild ? state.scope : "me";
  const shared = inGuild && Boolean(state.shared);
  const postTo = shared && interaction.inCachedGuild() ? interaction.channel : null;
  const r = scope === "guild" && interaction.inCachedGuild() ? await guildRecap(interaction.guild, interaction.member, state.period, { postTo }) : await userRecap(interaction.user.id, state.period);
  if (!r.ok) return { ok: false as const, code: r.code };
  const T = shared ? publicText(interaction.guildId) : privateText(interaction);
  const who = cardWhoOf(interaction, scope, shared);
  const card = r.recording && r.recap.opened ? await cardImageOf({ ...who, recap: r.recap, period: r.period, ongoing: r.ongoing }) : null;
  const panel = recapPanel(T, { scope, period: r.period, choices: choicesOf(r.timeZone), guildId: interaction.guildId, owner: who.owner, canSwitch: inGuild, canShare: inGuild, shared, recording: r.recording, ongoing: r.ongoing, timeZone: r.timeZone, recap: r.recap, card });
  return { ok: true as const, panel };
}

const exported: AnywhereCommand = {
  help: { section: "explore", tier: "everyone" },
  anywhere: true,
  name: "recap",
  data: (C) => new SlashCommandBuilder().setName("recap").setDescription(C.recap.description),

  async execute(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const view = await recapView(interaction, { scope: "guild", period: null });
    if (!view.ok) return noticeSelf(interaction, privateText(interaction).errors.notice(view.code));
    await interaction.editReply(post(view.panel.view, view.panel.files));
    expireSelf(interaction, LIFETIME.screen);
  },
};
export default exported;
export { recapView };
export type { RecapState };
