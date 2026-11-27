// /privacy 패널: 내 청취 기록(개인 기록) 켜기, 사용 중지, 삭제.
// 삭제는 바로 하지 않고 이 자리에 확인 버튼 둘을 그린다(되돌릴 수 없다). T는 보는 사람의 문구표(본인에게만 보이는 패널)

import { ActionRowBuilder, ButtonBuilder, ButtonStyle, TextDisplayBuilder } from "discord.js";
import { frame } from "./frame.ts";
import { PRIVACY, customId } from "./custom-ids.ts";
import type { BotText } from "./text/index.ts";
import type { PersonalState } from "../rules/listening.ts";

/** 그릴 것. state: 지금 상태, confirming: 삭제 확인 중 */
type PrivacyPanel = { state: PersonalState; confirming: boolean };

const button = (action: string, label: string, style: ButtonStyle) => new ButtonBuilder().setCustomId(customId(PRIVACY, action)).setLabel(label).setStyle(style);

function buttonsOf(t: ReturnType<BotText["privacy"]["panel"]>, state: PersonalState) {
  if (state.kind === "on") return [button("pause", t.pause, ButtonStyle.Secondary), button("delete", t.pauseAndDelete, ButtonStyle.Danger)];
  if (state.kind === "paused") return [button("on", t.resume, ButtonStyle.Success), button("delete", t.delete, ButtonStyle.Danger)];
  return [button("on", t.turnOn, ButtonStyle.Success)];
}

function privacyPanel(T: BotText, { state, confirming }: PrivacyPanel) {
  const t = T.privacy.panel();
  const container = frame({ icon: "stats", title: t.title, body: `${t.about}\n${t.state(state)}` });
  if (confirming) {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(t.confirm));
    container.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(button("delete-ok", t.confirmDelete, ButtonStyle.Danger), button("cancel", t.cancel, ButtonStyle.Secondary)));
    return container;
  }
  container.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(buttonsOf(t, state)));
  return container;
}

export { privacyPanel };
export type { PrivacyPanel };
