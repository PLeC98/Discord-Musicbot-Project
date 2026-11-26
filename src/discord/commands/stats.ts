// /stats: 서버 통계와 내 통계를 본인에게만 보여 준다. DM에서는 내 통계만.
// 워커를 띄워 조회하는 데 3초를 넘길 수 있어 먼저 응답을 미뤄 둔다. 메뉴와 버튼은 discord/interactions/stats-handler가 받는다

import { MessageFlags, SlashCommandBuilder, type ButtonInteraction, type ChatInputCommandInteraction, type StringSelectMenuInteraction } from "discord.js";
import type { AnywhereCommand } from "../../app/command-loader.ts";
import { LIFETIME, noticeSelf, replaceSelf } from "../../ui/delivery.ts";
import { privateText } from "../../ui/language.ts";
import { statsPanel, type StatsList, type StatsScope } from "../../ui/stats-panel.ts";
import { guildStats, userStats } from "../../usecases/listening-stats.ts";
import type { Period } from "../../rules/local-clock.ts";

type Opener = ChatInputCommandInteraction | StringSelectMenuInteraction | ButtonInteraction;
/** 패널의 상태. 메뉴와 버튼의 custom_id에 실린다 */
type StatsState = { scope: StatsScope; period: Period; list: StatsList };

/** 그 상태의 패널. 서버 밖(DM, 봇이 없는 서버)에서는 내 통계만. 조회가 실패하면 문제 코드 */
async function statsView(interaction: Opener, state: StatsState) {
  const inGuild = interaction.inCachedGuild();
  const scope: StatsScope = inGuild ? state.scope : "me";
  const r = scope === "guild" && interaction.inCachedGuild() ? await guildStats(interaction.guild, interaction.member, state.period) : await userStats(interaction.user.id, state.period);
  if (!r.ok) return { ok: false as const, code: r.code };
  const panel = statsPanel(privateText(interaction), { ...state, scope, guildId: interaction.guildId, canSwitch: inGuild, recording: r.recording, timeZone: r.timeZone, stats: r.stats });
  return { ok: true as const, panel };
}

const exported: AnywhereCommand = {
  help: { section: "explore", tier: "everyone" },
  anywhere: true,
  name: "stats",
  data: (C) => new SlashCommandBuilder().setName("stats").setDescription(C.stats.description),

  async execute(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const view = await statsView(interaction, { scope: "guild", period: "weeks4", list: "songs" });
    if (!view.ok) return noticeSelf(interaction, privateText(interaction).errors.notice(view.code));
    await replaceSelf(interaction, view.panel, LIFETIME.screen);
  },
};
export default exported;
export { statsView };
export type { StatsState };
