// /privacy 패널의 버튼과 보관 기간 메뉴. 누구나 누를 수 있고 DM에서도 받는다. 켜기, 사용 중지, 보관 기간은 바로 저장하고, 삭제는 확인 화면을 거친다.
// 열린 재생의 누적 정리는 사용자 설정이 바뀌었다는 알림에 맡긴다

import type { ButtonInteraction, StringSelectMenuInteraction } from "discord.js";
import { PRIVACY, customId, partsOf } from "../../ui/custom-ids.ts";
import { LIFETIME, noticeSelf, updateSelf } from "../../ui/delivery.ts";
import { post } from "../../ui/frame.ts";
import { privateText } from "../../ui/language.ts";
import { setPersonalListening, type PersonalAction } from "../../usecases/listening-settings.ts";
import { setMyRetention } from "../../usecases/listening-retention.ts";
import * as userSettings from "../../store/user-settings.ts";
import { isRetention, shortens } from "../../rules/listening.ts";
import { panelView } from "../commands/privacy.ts";
import { route, type Route } from "./route.ts";

// 버튼의 동작과 저장할 일. delete는 확인 화면만 그린다(저장하지 않는다)
const SAVES: Record<string, PersonalAction> = { on: "on", pause: "pause", "delete-ok": "delete" };

async function press(interaction: ButtonInteraction) {
  const { action, rest } = partsOf(interaction.customId);
  if (action === "retention-ok") return saveRetention(interaction, Number(rest[0]));
  const save = SAVES[action];
  if (save) {
    const result = setPersonalListening(interaction.user.id, save);
    if (!result.ok) return noticeSelf(interaction, privateText(interaction).errors.notice(result.code));
  }
  await updateSelf(interaction, post(panelView(interaction, action === "delete")), LIFETIME.screen);
}

// 보관 기간 메뉴. 값은 개월 수, 무기한은 forever. 줄이면 확인(privacy:retention-ok:개월)을 먼저 받는다
async function pick(interaction: StringSelectMenuInteraction) {
  const value = interaction.values[0];
  const months = value === "forever" ? null : Number(value);
  if (months !== null && isRetention(months) && shortens(months, userSettings.retentionOf(interaction.user.id))) return updateSelf(interaction, post(panelView(interaction, false, months)), LIFETIME.screen);
  return saveRetention(interaction, months);
}

async function saveRetention(interaction: StringSelectMenuInteraction | ButtonInteraction, months: number | null) {
  const result = setMyRetention(interaction.user.id, months);
  if (!result.ok) return noticeSelf(interaction, privateText(interaction).errors.notice(result.code));
  await updateSelf(interaction, post(panelView(interaction)), LIFETIME.screen);
}

const routes: Route[] = [route("button", customId(PRIVACY), press), route("dmButton", customId(PRIVACY), press), route("select", customId(PRIVACY, "retention"), pick), route("dmSelect", customId(PRIVACY, "retention"), pick)];

export { routes };
