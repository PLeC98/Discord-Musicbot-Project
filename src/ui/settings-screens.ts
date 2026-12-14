// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 서버 설정 화면(/setting, /setchannel, /setplaylistlimit)과 그 결과. 응답 템플릿(ui/frame)으로 그린다.
// 서버 설정을 바꿔 저장한 결과는 완료 색, 설정 화면, 취소, 현재 값은 기본 색

import { readsMessageContent } from "../infra/gateway-intents.ts";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, RoleSelectMenuBuilder, SectionBuilder, SeparatorBuilder, SeparatorSpacingSize, StringSelectMenuBuilder, TextDisplayBuilder } from "discord.js";
import { frame } from "./frame.ts";
import { commandMention } from "./command-mentions.ts";
import type { IconKey } from "./icons.ts";
import type { BotText } from "./text/index.ts";
import { DJ_ROLE_MAX } from "../rules/limits.ts";
import type { AgePlace } from "../rules/age-place.ts";
import { RETENTIONS, type Retention } from "../rules/listening.ts";
import { SKIP_CATEGORIES } from "../rules/sponsor-categories.ts";
import { RECAP_CADENCES, type RecapCadence } from "../rules/recap-announce.ts";

/** 헤더 줄(아이콘 키 + 제목)과 본문 */
type Card = { icon?: IconKey; title: string; description: string };

/** 설정을 바꿔 저장했다 */
const saved = ({ icon, title, description }: Card) => frame({ icon, title, body: description, color: "done" });
/** 설정 화면을 닫았다, 현재 값을 표시한다 */
const shown = ({ icon, title, description }: Card) => frame({ icon, title, body: description });

/** 전용 채널을 정했다. T는 그 서버의 문구표(채널에 보이는 결과), guildId는 그 서버, channel은 채널 멘션 */
function channelSet(T: BotText, guildId: string, channel: string) {
  // 메시지 내용을 읽지 못하면(Message Content Intent 꺼짐) 입력할 수 있는 것을 표시하지 않는다
  const typed = readsMessageContent();
  const t = T.settings.channelSet(channel, typed, commandMention("play", guildId));
  return saved({ icon: t.icon, title: t.title, description: typed ? `${t.description}\n\n**${t.inputs}**\n${t.inputsValue}` : t.description });
}

/**
 * /setting에 그릴 것. sponsor는 자동 스킵을 켰는지와 건너뛸 구간 id. sponsor, agePlace가 null이면 그 부분이 없다(봇 전체에서 SponsorBlock, 연령 제한 콘텐츠를 껐다).
 * listening: 서버 청취 기록이 켜져 있나, 끄기를 눌러 확인을 기다리나(끄면 기록을 삭제한다), 보관 기간(개월, 무기한이면 null), 리캡 공지 주기
 */
type PanelView = { djRoleIds: string[]; sponsor: { enabled: boolean; chosen: readonly string[] } | null; agePlace: AgePlace | null; listening: { on: boolean; confirming: boolean; retention: Retention | null; shrinkTo: Retention | null; recapAnnounce: RecapCadence } };

/**
 * /setting 한 화면. 박스 하나를 부분마다 구분선으로 나눈다.
 * 선택하면 바로 저장하고 이 화면을 다시 그린다. 받는 쪽은 src/discord/interactions/settings-panel-handler
 */
function settingsPanel(T: BotText, { djRoleIds, sponsor, agePlace, listening }: PanelView) {
  const t = T.settings.panel;
  const container = frame({ icon: t.icon, title: t.title, body: t.description });
  const divide = () => container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));
  const text = (content: string) => new TextDisplayBuilder().setContent(content);

  divide();
  container.addTextDisplayComponents(text(t.dj(djRoleIds)));
  const roles = new RoleSelectMenuBuilder().setCustomId("setting:dj").setPlaceholder(t.djPlaceholder).setMinValues(0).setMaxValues(DJ_ROLE_MAX);
  if (djRoleIds.length) roles.setDefaultRoles(djRoleIds);
  container.addActionRowComponents(new ActionRowBuilder<RoleSelectMenuBuilder>().addComponents(roles));

  if (sponsor) {
    divide();
    const toggle = new ButtonBuilder()
      .setCustomId("setting:sb-toggle")
      .setLabel(t.sponsorToggle(sponsor.enabled))
      .setStyle(sponsor.enabled ? ButtonStyle.Secondary : ButtonStyle.Success);
    container.addSectionComponents(new SectionBuilder().addTextDisplayComponents(text(t.sponsor(sponsor.enabled))).setButtonAccessory(toggle));
    // 끄면 구간은 선택할 수 없다(선택한 것은 남는다)
    const options = SKIP_CATEGORIES.map((id) => ({ label: T.sponsor.category(id), value: id, default: sponsor.chosen.includes(id) }));
    const categories = new StringSelectMenuBuilder().setCustomId("setting:sb-cats").setPlaceholder(t.sponsorPlaceholder).setMinValues(0).setMaxValues(options.length).addOptions(options).setDisabled(!sponsor.enabled);
    container.addActionRowComponents(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(categories));
  }

  if (agePlace) {
    divide();
    container.addTextDisplayComponents(text(t.age()));
    // 선택한 쪽이 색 버튼
    const pick = (place: AgePlace, label: string) =>
      new ButtonBuilder()
        .setCustomId(`setting:age-${place}`)
        .setLabel(label)
        .setStyle(agePlace === place ? ButtonStyle.Primary : ButtonStyle.Secondary);
    container.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(pick("channel", t.ageChannel), pick("all", t.ageAll)));
    if (agePlace === "all") container.addTextDisplayComponents(text(t.ageAllWarning));
  }

  divide();
  // 끄기를 누르면 바로 끄지 않고 이 자리에 확인 버튼 둘을 그린다(끄면 기록을 삭제해 되돌릴 수 없다)
  if (listening.confirming) {
    container.addTextDisplayComponents(text(t.listening(listening.on)), text(t.listeningConfirm));
    const yes = new ButtonBuilder().setCustomId("setting:listen-off").setLabel(t.listeningOff).setStyle(ButtonStyle.Danger);
    const no = new ButtonBuilder().setCustomId("setting:listen-cancel").setLabel(t.listeningCancel).setStyle(ButtonStyle.Secondary);
    container.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(yes, no));
  } else if (listening.shrinkTo !== null) {
    // 보관 기간 줄이기 확인. 고른 기간은 확인 버튼의 custom_id에 담는다
    container.addTextDisplayComponents(text(t.listening(listening.on)), text(t.retentionConfirm(listening.shrinkTo)));
    const yes = new ButtonBuilder().setCustomId(`setting:listen-retention-ok:${listening.shrinkTo}`).setLabel(t.retentionConfirmOk).setStyle(ButtonStyle.Danger);
    const no = new ButtonBuilder().setCustomId("setting:listen-cancel").setLabel(t.listeningCancel).setStyle(ButtonStyle.Secondary);
    container.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(yes, no));
  } else {
    const toggle = new ButtonBuilder()
      .setCustomId("setting:listen-toggle")
      .setLabel(t.listeningToggle(listening.on))
      .setStyle(listening.on ? ButtonStyle.Secondary : ButtonStyle.Success);
    container.addSectionComponents(new SectionBuilder().addTextDisplayComponents(text(t.listening(listening.on))).setButtonAccessory(toggle));
    if (listening.on) {
      const menu = new StringSelectMenuBuilder()
        .setCustomId("setting:listen-retention")
        .setPlaceholder(t.retentionPlaceholder)
        .addOptions([null, ...RETENTIONS].map((months) => ({ label: t.retention(months), value: months === null ? "forever" : String(months), default: months === listening.retention })));
      container.addActionRowComponents(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu));
    }
  }

  // 리캡 공지는 청취 기록이 켜져 있을 때만 보인다(꺼져 있으면 보낼 리캡이 없다). 청취 기록 끄기를 확인하는 동안은 그 확인만 보인다
  if (listening.on && !listening.confirming && listening.shrinkTo === null) {
    divide();
    container.addTextDisplayComponents(text(t.recapAnnounce()));
    const menu = new StringSelectMenuBuilder().setCustomId("setting:recap-announce").addOptions(RECAP_CADENCES.map((cadence) => ({ label: T.recap.cadence.name[cadence] ?? cadence, description: T.recap.cadence.does[cadence], value: cadence, default: cadence === listening.recapAnnounce })));
    container.addActionRowComponents(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu));
  }

  divide();
  container.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("setting:close").setLabel(t.close).setStyle(ButtonStyle.Secondary)));
  return container;
}

export { saved, shown, channelSet, settingsPanel };
export type { PanelView };
