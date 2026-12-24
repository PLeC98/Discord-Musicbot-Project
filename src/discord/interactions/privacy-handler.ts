// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// /privacy 패널의 버튼과 메뉴(설정 바꾸기, 보관 기간, 개인 데이터), /incognito 답의 끄기 버튼. 누구나 누를 수 있고 DM에서도 동작한다.
// 비공개 세션, 사용 중지, 보관 기간은 바로 저장하고, 기록 삭제와 계정 삭제는 확인 화면을, 처음 켜기는 만 14세 확인을 거친다.
// 열린 재생의 누적 정리는 사용자 설정이 바뀌었다는 알림에 맡긴다

import type { ButtonInteraction, StringSelectMenuInteraction } from "discord.js";
import type { BotContext } from "../../app/bot-context.ts";
import { PRIVACY, RECAP, customId, partsOf } from "../../ui/custom-ids.ts";
import { LIFETIME, noticeSelf, updateSelf } from "../../ui/delivery.ts";
import { frame, post } from "../../ui/frame.ts";
import { erasedReply, exportReply, incognitoReply } from "../../ui/privacy-panel.ts";
import { privateText } from "../../ui/language.ts";
import { reply as selfReply } from "../../ui/frame.ts";
import { toSelf } from "../../ui/delivery.ts";
import { exportWait, exportZip, forgetExport } from "../../usecases/account-export.ts";
import { codeOf } from "../../rules/error-kind.ts";
import { eraseAccount } from "../../usecases/account-erase.ts";
import { setIncognito, setPersonalListening, type PersonalAction } from "../../usecases/listening-settings.ts";
import { INCOGNITO_DEFAULT_MINUTES } from "../../rules/listening.ts";
import { setMyRetention } from "../../usecases/listening-retention.ts";
import * as userSettings from "../../store/user-settings.ts";
import { isRetention, shortens } from "../../rules/listening.ts";
import { panelView } from "../commands/privacy.ts";
import { route, type Route } from "./route.ts";

// 저장할 일. delete, erase는 확인 화면만 그린다(저장하지 않는다)
const SAVES: Record<string, PersonalAction> = { pause: "pause", "delete-ok": "delete" };
// 디스코드 첨부로 보내는 개인 데이터 묶음의 상한(바이트). 디스코드의 첨부 상한(서버 부스트에 따라 다르다)보다 낮게 잡는다. 넘으면 대시보드로 안내한다
const ATTACHMENT_MAX = 8 * 1024 * 1024;
const EXPORT_NAME = "my-data.zip";

async function press(interaction: ButtonInteraction, bot: BotContext) {
  const { action, rest } = partsOf(interaction.customId);
  if (action === "retention-ok") return saveRetention(interaction, Number(rest[0]));
  // 꺼진 내 리캡의 켜기 버튼. 확인 화면에서 취소하면 그 리캡을 다시 그린다
  if (action === "on" && rest[0] === "recap") return turnOn(interaction, false, customId(RECAP, "scope", "me", ...rest.slice(1)));
  return act(interaction, action, rest[0] === "reply", bot);
}

// 설정 바꾸기 메뉴. 값은 버튼과 같은 할 일
const choose = (interaction: StringSelectMenuInteraction, bot: BotContext) => act(interaction, interaction.values[0] ?? "", false, bot);

// 할 일 하나. reply면 /incognito 답의 버튼이다
async function act(interaction: ButtonInteraction | StringSelectMenuInteraction, action: string, reply: boolean, bot: BotContext) {
  if (action === "incognito" || action === "incognito-off") return incognito(interaction, action === "incognito" ? INCOGNITO_DEFAULT_MINUTES : null, reply);
  if (action === "on" || action === "on-ok") return turnOn(interaction, action === "on-ok");
  if (action === "export") return exportData(interaction);
  if (action === "erase-ok") return erase(interaction, bot);
  const save = SAVES[action];
  if (save) {
    const result = setPersonalListening(interaction.user.id, save);
    if (!result.ok) return noticeSelf(interaction, privateText(interaction).errors.notice(result.code));
  }
  const confirm = action === "delete" || action === "erase" ? action : null;
  await updateSelf(interaction, post(panelView(interaction, confirm)), LIFETIME.screen);
}

// 켜기. 만 14세 이상을 확인한 적이 없으면 확인 화면을 먼저 그린다(agreed: 확인 버튼을 눌렀는지, cancelTo: 그 화면의 취소 버튼 custom_id)
async function turnOn(interaction: ButtonInteraction | StringSelectMenuInteraction, agreed: boolean, cancelTo: string | null = null) {
  if (!agreed && userSettings.agreedAtOf(interaction.user.id) === null) return updateSelf(interaction, post(panelView(interaction, "on", null, cancelTo)), LIFETIME.screen);
  const result = setPersonalListening(interaction.user.id, "on", Date.now(), { agreed });
  if (!result.ok) return noticeSelf(interaction, privateText(interaction).errors.notice(result.code));
  await updateSelf(interaction, post(panelView(interaction)), LIFETIME.screen);
}

// 개인 데이터 받기: 본인에게만 보이는 새 답에 묶음을 첨부한다(기기 기록은 넣지 않는다). 크면 대시보드로 안내한다. 간격은 디스코드 쪽을 따로 센다.
// 기록이 많으면 묶는 데 3초를 넘을 수 있어 버튼을 먼저 받아 두고 답은 후속 메시지로 보낸다
async function exportData(interaction: ButtonInteraction | StringSelectMenuInteraction) {
  const T = privateText(interaction);
  const wait = exportWait(interaction.user.id, "discord");
  if (wait) return noticeSelf(interaction, T.errors.notice("export-too-soon", { minutes: Math.ceil(wait / 60_000) }));
  await interaction.deferUpdate();
  let zip: Buffer;
  try {
    zip = await exportZip(interaction.user.id, { via: "discord", readme: (generatedAt, dashboard) => T.privacy.account().readme({ generatedAt, dashboard }) });
  } catch (error) {
    // 개인 기록을 묶는 통계 워커가 바쁘거나 실패했다(받기 간격은 유스케이스가 되돌렸다)
    const code = codeOf(error);
    if (code === "STATS_BUSY" || code === "STATS_FAILED") return noticeSelf(interaction, T.errors.notice(code === "STATS_BUSY" ? "stats-busy" : "stats-failed"));
    throw error;
  }
  if (zip.length > ATTACHMENT_MAX) {
    // 대시보드에서 곧바로 받을 수 있게 이번 받기는 간격에 포함하지 않는다
    forgetExport(interaction.user.id, "discord");
    return toSelf(interaction, selfReply(frame({ icon: "stats", title: T.privacy.account().exportTitle, body: T.privacy.account().exportTooLarge })), LIFETIME.screen);
  }
  // 받을 시간을 주려고 지우지 않는다(본인에게만 보이는 답이라 새로고침하면 사라진다). 보내지 못했으면 받기 간격에 포함하지 않는다
  try {
    await toSelf(interaction, selfReply(exportReply(T, EXPORT_NAME), [{ attachment: zip, name: EXPORT_NAME }]), null);
  } catch (error) {
    forgetExport(interaction.user.id, "discord");
    throw error;
  }
}

// 계정 삭제. 결과를 패널 자리에 그린다(지울 기록이 많으면 3초를 넘을 수 있어 버튼을 먼저 받아 둔다)
async function erase(interaction: ButtonInteraction | StringSelectMenuInteraction, bot: BotContext) {
  await interaction.deferUpdate();
  const result = await eraseAccount(interaction.user.id, "discord", { players: () => bot.players.values(), endSessions: () => bot.accounts?.endSessions ?? null });
  if (!result.ok) return noticeSelf(interaction, privateText(interaction).errors.notice(result.code));
  await updateSelf(interaction, post(erasedReply(privateText(interaction))), LIFETIME.screen);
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
  if (months !== null && isRetention(months) && shortens(months, userSettings.retentionOf(interaction.user.id))) return updateSelf(interaction, post(panelView(interaction, null, months)), LIFETIME.screen);
  return saveRetention(interaction, months);
}

async function saveRetention(interaction: StringSelectMenuInteraction | ButtonInteraction, months: number | null) {
  const result = setMyRetention(interaction.user.id, months);
  if (!result.ok) return noticeSelf(interaction, privateText(interaction).errors.notice(result.code));
  await updateSelf(interaction, post(panelView(interaction)), LIFETIME.screen);
}

const routes: Route[] = [route("button", customId(PRIVACY), press), route("dmButton", customId(PRIVACY), press), route("select", customId(PRIVACY, "retention"), pick), route("dmSelect", customId(PRIVACY, "retention"), pick), route("select", customId(PRIVACY, "action"), choose), route("dmSelect", customId(PRIVACY, "action"), choose)];

export { routes };
