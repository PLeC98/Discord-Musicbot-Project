// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// /privacy 패널: 내 청취 기록(개인 기록) 켜기, 비공개 세션, 사용 중지, 삭제, 개인 데이터 받기, 계정 삭제. /incognito의 답도 그린다.
// 설정 바꾸기는 선택 메뉴 하나(항목마다 무엇이 되는지 한 줄), 꺼져 있으면 사용 설정 버튼 하나다.
// 기록 삭제, 계정 삭제, 처음 켜기(만 14세 확인)는 바로 하지 않고 이 자리에 확인과 취소 버튼을 그린다. T는 보는 사람의 문구표(본인에게만 보이는 패널)

import { ActionRowBuilder, ButtonBuilder, ButtonStyle, FileBuilder, StringSelectMenuBuilder, TextDisplayBuilder } from "discord.js";
import { frame } from "./frame.ts";
import { PRIVACY, customId } from "./custom-ids.ts";
import { buttonEmoji, icon } from "./icons.ts";
import { commandMention } from "./command-mentions.ts";
import type { BotText } from "./text/index.ts";
import { RETENTIONS, type PersonalState, type Retention } from "../rules/listening.ts";

/** 확인 중인 할 일. delete: 기록 삭제, on: 처음 켜기(만 14세 확인), erase: 계정 삭제 */
type PrivacyConfirm = "delete" | "on" | "erase";
/**
 * 그릴 것. state: 지금 상태, confirm: 확인 중인 할 일(없으면 null), retention: 내 기록의 보관 기간(개월, 무기한이면 null), shrinkTo: 보관 기간 줄이기를 확인하는 중이면 고른 기간,
 * guildId: 패널을 보여 주는 서버(안내의 명령 멘션에 쓴다. DM이면 null), cancelTo: 켜기 확인의 취소 버튼 custom_id(없으면 이 패널로 돌아간다)
 */
type PrivacyPanel = { state: PersonalState; confirm?: PrivacyConfirm | null; retention: Retention | null; shrinkTo?: Retention | null; guildId?: string | null; cancelTo?: string | null };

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

// 확인 화면: 글 한 줄과 확인, 취소 버튼
function confirmRow(container: ReturnType<typeof frame>, text: string, ok: ButtonBuilder, cancel: string, cancelTo: string | null = null) {
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(text));
  container.addActionRowComponents(
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      ok,
      new ButtonBuilder()
        .setCustomId(cancelTo ?? customId(PRIVACY, "cancel"))
        .setLabel(cancel)
        .setStyle(ButtonStyle.Secondary),
    ),
  );
  return container;
}

// 계정 삭제 확인 문구: 설명, 삭제되는 데이터, 주의(되돌릴 수 없음을 굵게). 단락마다 빈 줄을 둬 한눈에 보이게 한다
const strong = (text: string) => `**${text}**`;
function eraseText(a: ReturnType<BotText["privacy"]["account"]>) {
  return [a.eraseBody, `${strong(a.eraseItems.label)}: ${a.eraseItems.list}`, `${icon("state", "warning")} ${strong(a.eraseWarningLabel)}: ${a.eraseWarning(strong)}`].join("\n\n");
}

function privacyPanel(T: BotText, { state, confirm = null, retention, shrinkTo = null, guildId = null, cancelTo = null }: PrivacyPanel) {
  const t = T.privacy.panel();
  const a = T.privacy.account();
  // 확인(기록 삭제, 처음 켤 때의 만 14세 확인, 계정 삭제)은 지금 설정을 보여 줄 일이 아니라 패널 머리말 없이 따로 묻는다
  if (confirm === "delete") return confirmRow(frame({ icon: "stats", title: t.confirmTitle }), t.confirm, button("delete-ok", t.confirmDelete, ButtonStyle.Danger), t.cancel);
  if (confirm === "on") return confirmRow(frame({ icon: "person", title: a.onTitle }), a.onConfirm, button("on-ok", a.onAgree, ButtonStyle.Success), t.cancel, cancelTo);
  if (confirm === "erase") return confirmRow(frame({ icon: "person", title: a.eraseTitle }), eraseText(a), button("erase-ok", a.erase, ButtonStyle.Danger), t.cancel);
  const container = frame({ icon: "stats", title: t.title, body: `${t.about}\n${t.state(state)}` });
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
  // 보관 기간 줄이기를 확인하는 중에는 그 확인 버튼만 둔다
  if (shrinkTo === null) container.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(button("export", a.export, ButtonStyle.Secondary), button("erase", a.erase, ButtonStyle.Secondary)));
  return container;
}

/** 개인 데이터 받기의 응답. name: 첨부한 묶음 파일 이름(attachment://로 연결한다) */
function exportReply(T: BotText, name: string) {
  const a = T.privacy.account();
  const container = frame({ icon: "stats", title: a.exportTitle, body: a.exportBody });
  container.addFileComponents(new FileBuilder().setURL(`attachment://${name}`));
  return container;
}

/** 계정 삭제의 응답 */
function erasedReply(T: BotText) {
  const a = T.privacy.account();
  return frame({ icon: "person", title: a.erasedTitle, body: a.erased });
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

export { privacyPanel, incognitoReply, exportReply, erasedReply };
export type { PrivacyPanel, PrivacyConfirm };
