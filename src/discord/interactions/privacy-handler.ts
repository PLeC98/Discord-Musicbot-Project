// /privacy 패널의 버튼과 메뉴(설정 바꾸기, 보관 기간), /incognito 답의 끄기 버튼. 누구나 누를 수 있고 DM에서도 받는다. 켜기, 비공개 세션, 사용 중지, 보관 기간은 바로 저장하고, 삭제는 확인 화면을 거친다.
// 열린 재생의 누적 정리는 사용자 설정이 바뀌었다는 알림에 맡긴다

import type { ButtonInteraction, StringSelectMenuInteraction } from "discord.js";
import { PRIVACY, customId, partsOf } from "../../ui/custom-ids.ts";
import { LIFETIME, noticeSelf, updateSelf } from "../../ui/delivery.ts";
import { post } from "../../ui/frame.ts";
import { incognitoReply } from "../../ui/privacy-panel.ts";
import { privateText } from "../../ui/language.ts";
import { setIncognito, setPersonalListening, type PersonalAction } from "../../usecases/listening-settings.ts";
import { INCOGNITO_DEFAULT_MINUTES } from "../../rules/listening.ts";
import { setMyRetention } from "../../usecases/listening-retention.ts";
import * as userSettings from "../../store/user-settings.ts";
import { isRetention, shortens } from "../../rules/listening.ts";
import { panelView } from "../commands/privacy.ts";
import { route, type Route } from "./route.ts";

// 할 일과 저장할 일. delete는 확인 화면만 그린다(저장하지 않는다)
const SAVES: Record<string, PersonalAction> = { on: "on", pause: "pause", "delete-ok": "delete" };

async function press(interaction: ButtonInteraction) {
  const { action, rest } = partsOf(interaction.customId);
  if (action === "retention-ok") return saveRetention(interaction, Number(rest[0]));
  return act(interaction, action, rest[0] === "reply");
}

// 설정 바꾸기 메뉴. 값은 버튼과 같은 할 일
const choose = (interaction: StringSelectMenuInteraction) => act(interaction, interaction.values[0] ?? "", false);

// 할 일 하나. reply면 /incognito 답의 버튼이다
async function act(interaction: ButtonInteraction | StringSelectMenuInteraction, action: string, reply: boolean) {
  if (action === "incognito" || action === "incognito-off") return incognito(interaction, action === "incognito" ? INCOGNITO_DEFAULT_MINUTES : null, reply);
  const save = SAVES[action];
  if (save) {
    const result = setPersonalListening(interaction.user.id, save);
    if (!result.ok) return noticeSelf(interaction, privateText(interaction).errors.notice(result.code));
  }
  await updateSelf(interaction, post(panelView(interaction, action === "delete")), LIFETIME.screen);
}

// 비공개 세션을 켜거나(기본 길이) 끈다. reply면 /incognito의 답을, 아니면 패널을 다시 그린다
async function incognito(interaction: ButtonInteraction | StringSelectMenuInteraction, minutes: number | null, reply: boolean) {
  const result = setIncognito(interaction.user.id, minutes);
  if (!result.ok) return noticeSelf(interaction, privateText(interaction).errors.notice(result.code));
  await updateSelf(interaction, post(reply ? incognitoReply(privateText(interaction), result.state) : panelView(interaction)), LIFETIME.screen);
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

const routes: Route[] = [route("button", customId(PRIVACY), press), route("dmButton", customId(PRIVACY), press), route("select", customId(PRIVACY, "retention"), pick), route("dmSelect", customId(PRIVACY, "retention"), pick), route("select", customId(PRIVACY, "action"), choose), route("dmSelect", customId(PRIVACY, "action"), choose)];

export { routes };
