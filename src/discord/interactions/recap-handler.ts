// /recap 패널의 메뉴와 버튼. 누구나 누를 수 있고 DM에서도 받는다. 기간, 서버 리캡과 내 리캡을 바꿔 다시 조회하고 패널을 다시 그린다.
// 채널에 올리기는 서버 언어로 채널에 새로 보낸다(지우지 않는다). 서버 리캡은 그 채널을 보는 사람이 모두 볼 수 있는 음성 채널의 재생만으로 다시 계산한다. 조회가 3초를 넘을 수 있어 먼저 응답을 미뤄 둔다

import type { ButtonInteraction, StringSelectMenuInteraction } from "discord.js";
import { RECAP, customId, partsOf } from "../../ui/custom-ids.ts";
import { LIFETIME, keepSelf, noticeSelf, postNew } from "../../ui/delivery.ts";
import { post } from "../../ui/frame.ts";
import { privateText } from "../../ui/language.ts";
import type { StatsScope } from "../../ui/stats-panel.ts";
import { parseRecap } from "../../rules/local-clock.ts";
import { recapView, type RecapState } from "../commands/recap.ts";
import { route, type Route } from "./route.ts";

const scopeOf = (v: string | undefined): StatsScope => (v === "me" ? "me" : "guild");

// custom_id와 고른 값으로 만든 새 상태. 기간 키에 콜론(:)이 들어 있어 남은 필드를 다시 잇는다. 모르는 값이면 null
function stateOf(id: string, picked: string | undefined): RecapState | null {
  const { action, rest } = partsOf(id);
  if (action === "period") {
    const period = parseRecap(picked ?? "");
    return period ? { scope: scopeOf(rest[0]), period } : null;
  }
  if (action === "scope") {
    const period = parseRecap(rest.slice(1).join(":"));
    return period ? { scope: scopeOf(rest[0]), period } : null;
  }
  const period = parseRecap(rest.slice(1).join(":"));
  return action === "share" && period ? { scope: scopeOf(rest[0]), period, shared: true } : null;
}

async function change(interaction: StringSelectMenuInteraction | ButtonInteraction) {
  const state = stateOf(interaction.customId, interaction.isStringSelectMenu() ? interaction.values[0] : undefined);
  if (!state) return noticeSelf(interaction, privateText(interaction).errors.notice("unknown-interaction"));
  await interaction.deferUpdate();
  const view = await recapView(interaction, state);
  if (!view.ok) return noticeSelf(interaction, privateText(interaction).errors.notice(view.code));
  if (state.shared) return postNew(interaction, view.panel.view, null, view.panel.files);
  await interaction.editReply(post(view.panel.view, view.panel.files));
  keepSelf(interaction, LIFETIME.screen);
}

const routes: Route[] = [route("select", customId(RECAP), change), route("dmSelect", customId(RECAP), change), route("button", customId(RECAP), change), route("dmButton", customId(RECAP), change)];

export { routes };
