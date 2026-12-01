// /privacy 패널: 내 청취 기록(개인 기록) 켜기, 비공개 세션, 사용 중지, 삭제. /incognito의 답도 그린다.
// 설정 바꾸기는 선택 메뉴 하나(항목마다 무엇이 되는지 한 줄), 꺼져 있으면 사용 설정 버튼 하나다.
// 삭제는 바로 하지 않고 이 자리에 확인 버튼 둘을 그린다(되돌릴 수 없다). T는 보는 사람의 문구표(본인에게만 보이는 패널)

import { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, TextDisplayBuilder } from "discord.js";
import { frame } from "./frame.ts";
import { PRIVACY, customId } from "./custom-ids.ts";
import { buttonEmoji } from "./icons.ts";
import { commandMention } from "./command-mentions.ts";
import type { BotText } from "./text/index.ts";
import { RETENTIONS, type PersonalState, type Retention } from "../rules/listening.ts";

/**
 * 그릴 것. state: 지금 상태, confirming: 삭제 확인 중, retention: 내 기록의 보관 기간(개월, 무기한이면 null), shrinkTo: 보관 기간 줄이기를 확인하는 중이면 고른 기간,
 * guildId: 패널을 보여 주는 서버(DM이면 null, 안내의 명령 멘션)
 */
type PrivacyPanel = { state: PersonalState; confirming: boolean; retention: Retention | null; shrinkTo?: Retention | null; guildId?: string | null };

const button = (action: string, label: string, style: ButtonStyle) => new ButtonBuilder().setCustomId(customId(PRIVACY, action)).setLabel(label).setStyle(style);

// 설정 바꾸기 메뉴의 항목. 값은 할 일(처리기의 버튼과 같은 이름), 설명은 고르면 무엇이 되는지
function actionsOf(t: ReturnType<BotText["privacy"]["panel"]>, state: PersonalState) {
  const on = state.kind === "incognito" ? { ...t.actions.incognitoOff, value: "incognito-off" } : { ...t.actions.incognito, value: "incognito", emoji: buttonEmoji("incognito") };
  if (state.kind === "paused")
    return [
      { ...t.actions.resume, value: "on" },
      { ...t.actions.delete, value: "delete" },
    ];
  return [on, { ...t.actions.pause, value: "pause" }, { ...t.actions.pauseAndDelete, value: "delete" }];
}
const actionMenu = (t: ReturnType<BotText["privacy"]["panel"]>, state: PersonalState) => new StringSelectMenuBuilder().setCustomId(customId(PRIVACY, "action")).setPlaceholder(t.menuPlaceholder).addOptions(actionsOf(t, state));

// 보관 기간 메뉴. 값은 개월 수이고 무기한은 forever
const retentionMenu = (t: ReturnType<BotText["privacy"]["panel"]>, now: Retention | null) =>
  new StringSelectMenuBuilder()
    .setCustomId(customId(PRIVACY, "retention"))
    .setPlaceholder(t.retentionPlaceholder)
    .addOptions([null, ...RETENTIONS].map((months) => ({ label: t.retention(months), value: months === null ? "forever" : String(months), default: months === now })));

function privacyPanel(T: BotText, { state, confirming, retention, shrinkTo = null, guildId = null }: PrivacyPanel) {
  const t = T.privacy.panel();
  const container = frame({ icon: "stats", title: t.title, body: `${t.about}\n${t.state(state)}` });
  if (confirming) {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(t.confirm));
    container.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(button("delete-ok", t.confirmDelete, ButtonStyle.Danger), button("cancel", t.cancel, ButtonStyle.Secondary)));
    return container;
  }
  if (state.kind === "on") container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${t.incognitoNote(commandMention("incognito", guildId))}`));
  if (state.kind === "off") container.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(button("on", t.turnOn, ButtonStyle.Success)));
  else container.addActionRowComponents(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(actionMenu(t, state)));
  if (shrinkTo !== null) {
    // 보관 기간 줄이기를 확인하는 중에는 메뉴 대신 확인, 취소 버튼
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(t.retentionConfirm(shrinkTo)));
    container.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(button(`retention-ok:${shrinkTo}`, t.retentionConfirmOk, ButtonStyle.Danger), button("cancel", t.cancel, ButtonStyle.Secondary)));
  } else if (state.kind !== "off") {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${t.retentionNote}`));
    container.addActionRowComponents(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(retentionMenu(t, retention)));
  }
  return container;
}

/** /incognito의 답. state가 비공개 세션이면 끝나는 때와 끄기 버튼, 아니면 껐다는 한 줄 */
function incognitoReply(T: BotText, state: PersonalState) {
  const t = T.privacy.incognito();
  if (state.kind !== "incognito") return frame({ icon: "incognito", title: t.title, body: t.off });
  const container = frame({
    icon: "incognito",
    title: t.title,
    body: `${t.on(state.until)}
-# ${t.serverNote}`,
  });
  container.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(button("incognito-off:reply", t.turnOff, ButtonStyle.Secondary)));
  return container;
}

export { privacyPanel, incognitoReply };
export type { PrivacyPanel };
