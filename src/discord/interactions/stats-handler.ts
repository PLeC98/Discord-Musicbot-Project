// /stats 패널의 메뉴와 버튼. 누구나, DM에서도. 기간과 목록, 서버 통계와 내 통계를 바꿔 다시 조회하고 패널을 다시 그린다.
// 조회가 3초를 넘을 수 있어 먼저 응답을 미뤄 둔다

import type { ButtonInteraction, StringSelectMenuInteraction } from "discord.js";
import { STATS, customId, partsOf } from "../../ui/custom-ids.ts";
import { LIFETIME, keepSelf, noticeSelf } from "../../ui/delivery.ts";
import { post } from "../../ui/frame.ts";
import { privateText } from "../../ui/language.ts";
import { isStatsList, type StatsScope } from "../../ui/stats-panel.ts";
import { isPeriod } from "../../rules/local-clock.ts";
import { statsView, type StatsState } from "../commands/stats.ts";
import { route, type Route } from "./route.ts";

const scopeOf = (v: string | undefined): StatsScope => (v === "me" ? "me" : "guild");

// custom_id와 고른 값으로 만든 새 상태. 모르는 값이면 null
function stateOf(id: string, picked: string | undefined): StatsState | null {
  const { action, rest } = partsOf(id);
  const scope = scopeOf(rest[0]);
  const [period, list] = action === "period" ? [picked, rest[1]] : action === "list" ? [rest[1], picked] : [rest[1], rest[2]];
  return isPeriod(period) && isStatsList(list) ? { scope, period, list } : null;
}

async function change(interaction: StringSelectMenuInteraction | ButtonInteraction) {
  const state = stateOf(interaction.customId, interaction.isStringSelectMenu() ? interaction.values[0] : undefined);
  if (!state) return noticeSelf(interaction, privateText(interaction).errors.notice("unknown-interaction"));
  await interaction.deferUpdate();
  const view = await statsView(interaction, state);
  if (!view.ok) return noticeSelf(interaction, privateText(interaction).errors.notice(view.code));
  await interaction.editReply(post(view.panel));
  keepSelf(interaction, LIFETIME.screen);
}

// 서버 안의 메뉴, 버튼과 DM의 것(dmSelect, dmButton)
const routes: Route[] = [route("select", customId(STATS), change), route("dmSelect", customId(STATS), change), route("button", customId(STATS), change), route("dmButton", customId(STATS), change)];

export { routes };
