// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { type ButtonInteraction, type Guild, type RoleSelectMenuInteraction, type StringSelectMenuInteraction } from "discord.js";
import logger from "../../infra/log/logger.ts";
import { messageOf } from "../../rules/error-kind.ts";
const log = logger.child({ category: "events" });
import * as guildSettings from "../../store/guild-settings.ts";
import { ageContentOn } from "../../config/age-content.ts";
import { SKIP_CATEGORIES } from "../../rules/sponsor-categories.ts";
import config from "../../config/index.ts";
import { route, type Route } from "./route.ts";
import { post } from "../../ui/frame.ts";
import * as screens from "../../ui/settings-screens.ts";
import { LIFETIME, noticeInstead, noticeSelf, updateSelf } from "../../ui/delivery.ts";
import type { AgePlace } from "../../rules/age-place.ts";
import { isDjRoleCandidate, isServerManager } from "../../usecases/permissions.ts";
import { privateText } from "../../ui/language.ts";
import type { BotText } from "../../ui/text/index.ts";
import { L } from "../../infra/log/text.ts";
import * as listeningSettings from "../../usecases/listening-settings.ts";
import { guildRetention, setGuildRetention } from "../../usecases/listening-retention.ts";
import { isRetention, shortens, type Retention } from "../../rules/listening.ts";
import { isRecapCadence } from "../../rules/recap-announce.ts";
import type { BotContext } from "../../app/bot-context.ts";

// /setting 한 화면(DJ 역할, SponsorBlock, 연령 제한 콘텐츠, 서버 청취 기록) 처리. 선택하거나 누르면 바로 저장하고 화면을 현재 값으로 다시 그린다.
// 저장 전의 선택을 들고 있지 않는다(저장 버튼이 없다). 본인에게만 표시된 화면이라 호출자만 조작한다.
// 봇 전체에서 SponsorBlock, 연령 제한 콘텐츠를 껐으면 그 부분이 없다. 화면을 띄운 뒤에 껐으면 누른 것은 저장하지 않고 다시 그린다

// 저장에 실패하면 로그를 남기고 false를 반환한다. 호출부는 화면을 다시 그리지 않고 실패만 알린다(저장되지 않은 값을 그리지 않게)
async function saved(guild: Guild, field: guildSettings.GuildField, work: () => Promise<unknown>): Promise<boolean> {
  try {
    await work();
    return true;
  } catch (error) {
    log.error(L.events.settingSaveFailed({ name: guild.name, id: guild.id, field: guildSettings.FIELD_LABEL[field], error: messageOf(error) }));
    return false;
  }
}

/** confirmingListening: 기록 끄기 확인 중, shrinkTo: 보관 기간 줄이기를 확인하는 중이면 고른 기간 */
type PanelOpts = { confirmingListening?: boolean; shrinkTo?: Retention | null };

/** 현재 값으로 그릴 것. 서버에 없는 역할, 봇 역할은 뺀다 */
async function panelView(guild: Guild, { confirmingListening = false, shrinkTo = null }: PanelOpts = {}): Promise<screens.PanelView> {
  const djRoleIds = (await guildSettings.getDjRoles(guild.id)).filter((id) => isDjRoleCandidate(guild, id));
  const sb = guildSettings.resolveSponsorBlock(guild.id);
  const sponsor = config.sponsorblock.enabled ? { enabled: sb.enabled, chosen: sb.categories } : null;
  const listening = { on: listeningSettings.listeningOn(guild.id), confirming: confirmingListening, retention: guildRetention(guild.id), shrinkTo, recapAnnounce: guildSettings.resolveRecapAnnounce(guild.id) };
  return { djRoleIds, sponsor, agePlace: ageContentOn() ? guildSettings.resolveAgePlace(guild.id) : null, listening };
}

// /setting은 본인에게만 보이는 화면이다
const panel = async (T: BotText, guild: Guild, opts: PanelOpts = {}) => screens.settingsPanel(T, await panelView(guild, opts));

// 역할 메뉴(setting:dj). 비우면 DJ 역할을 푼다(모두가 조작). 선택하는 사이 삭제된 역할, 봇 역할(디스코드 메뉴는 필터링하지 못한다)은 뺀다
async function saveDjRoles(interaction: RoleSelectMenuInteraction<"cached">) {
  const guild = interaction.guild;
  const roleIds = interaction.values.filter((id) => isDjRoleCandidate(guild, id));
  if (!(await saved(guild, "djRoleIds", () => guildSettings.setDjRoles(guild.id, roleIds)))) return noticeInstead(interaction, privateText(interaction).errors.notice("dj-role-save-failed"));
  return updateSelf(interaction, post(await panel(privateText(interaction), guild)), LIFETIME.screen);
}

// 구간 메뉴(setting:sb-cats). 켜고 끄기는 그대로 둔다. 모르는 구간은 뺀다
async function saveSponsorCategories(interaction: StringSelectMenuInteraction<"cached">) {
  const guild = interaction.guild;
  if (config.sponsorblock.enabled) {
    const valid = new Set(SKIP_CATEGORIES);
    const categories = [...new Set(interaction.values.filter((c) => valid.has(c)))];
    if (!(await saved(guild, "sponsorBlock", () => guildSettings.setSponsorBlock(guild.id, { categories })))) return noticeInstead(interaction, privateText(interaction).errors.notice("settings-save-failed"));
  }
  return updateSelf(interaction, post(await panel(privateText(interaction), guild)), LIFETIME.screen);
}

/** 보관 기간을 줄이는 확인 버튼. 뒤에 개월 수가 붙는다 */
const RETENTION_OK = "setting:listen-retention-ok:";
const AGE_BUTTONS: Record<string, AgePlace> = { "setting:age-channel": "channel", "setting:age-all": "all" };

// 버튼: SponsorBlock 켜기, 끄기(setting:sb-toggle), 연령 제한 콘텐츠를 틀 곳(setting:age-*), 닫기(setting:close)
async function pressButton(interaction: ButtonInteraction<"cached">) {
  const guild = interaction.guild;
  // 닫기: 본인에게만 표시된 화면을 바로 지운다
  if (interaction.customId === "setting:close") {
    await interaction.deferUpdate();
    return interaction.deleteReply();
  }
  if (interaction.customId === "setting:sb-toggle" && config.sponsorblock.enabled) {
    const enabled = !guildSettings.resolveSponsorBlock(guild.id).enabled;
    if (!(await saved(guild, "sponsorBlock", () => guildSettings.setSponsorBlock(guild.id, { enabled })))) return noticeInstead(interaction, privateText(interaction).errors.notice("settings-save-failed"));
  }
  const place = AGE_BUTTONS[interaction.customId];
  if (place && ageContentOn() && !(await saved(guild, "agePlace", () => guildSettings.setAgePlace(guild.id, place)))) return noticeInstead(interaction, privateText(interaction).errors.notice("settings-save-failed"));
  return updateSelf(interaction, post(await panel(privateText(interaction), guild)), LIFETIME.screen);
}

// 서버 청취 기록 버튼. 끄면 기록을 삭제하므로 끄기는 확인(setting:listen-off)을 한 번 더 받는다
async function pressListening(interaction: ButtonInteraction<"cached">, bot: BotContext) {
  const guild = interaction.guild;
  const T = privateText(interaction);
  const id = interaction.customId;
  const on = listeningSettings.listeningOn(guild.id);
  if (id.startsWith(RETENTION_OK)) return saveRetention(interaction, Number(id.slice(RETENTION_OK.length)));
  if (id === "setting:listen-toggle" && on) return updateSelf(interaction, post(await panel(T, guild, { confirmingListening: true })), LIFETIME.screen);
  if ((id === "setting:listen-toggle" && !on) || id === "setting:listen-off") {
    const r = listeningSettings.setListening({ guild, member: interaction.member, players: bot.players }, id === "setting:listen-toggle");
    if (!r.ok) return noticeInstead(interaction, T.errors.notice(r.code));
  }
  return updateSelf(interaction, post(await panel(T, guild)), LIFETIME.screen);
}

// 서버 기록 보관 기간 메뉴(setting:listen-retention). 값은 개월 수, 무기한은 forever. 줄이면 확인(setting:listen-retention-ok:개월)을 먼저 받는다
async function pickRetention(interaction: StringSelectMenuInteraction<"cached">) {
  const value = interaction.values[0];
  const months = value === "forever" ? null : Number(value);
  if (months !== null && isRetention(months) && shortens(months, guildRetention(interaction.guild.id))) return updateSelf(interaction, post(await panel(privateText(interaction), interaction.guild, { shrinkTo: months })), LIFETIME.screen);
  return saveRetention(interaction, months);
}

async function saveRetention(interaction: StringSelectMenuInteraction<"cached"> | ButtonInteraction<"cached">, months: number | null) {
  const r = setGuildRetention({ guild: interaction.guild, member: interaction.member }, months);
  if (!r.ok) return noticeInstead(interaction, privateText(interaction).errors.notice(r.code));
  return updateSelf(interaction, post(await panel(privateText(interaction), interaction.guild)), LIFETIME.screen);
}

// 리캡 공지 주기 메뉴(setting:recap-announce). 청취 기록이 꺼져 있으면 보낼 리캡이 없어 바꾸지 않는다
async function pickRecapAnnounce(interaction: StringSelectMenuInteraction<"cached">) {
  const guild = interaction.guild;
  const cadence = interaction.values[0];
  if (!isRecapCadence(cadence)) return noticeSelf(interaction, privateText(interaction).errors.notice("unknown-interaction"));
  if (!listeningSettings.listeningOn(guild.id)) return noticeInstead(interaction, privateText(interaction).errors.notice("guild-listening-off"));
  if (!(await saved(guild, "recapAnnounce", () => guildSettings.setRecapAnnounce(guild.id, cadence)))) return noticeInstead(interaction, privateText(interaction).errors.notice("settings-save-failed"));
  return updateSelf(interaction, post(await panel(privateText(interaction), guild)), LIFETIME.screen);
}

// 명령 진입, 대시보드 서버 설정과 같은 기준을 다시 본다
function serverManagerOnly<I extends RoleSelectMenuInteraction<"cached"> | StringSelectMenuInteraction<"cached"> | ButtonInteraction<"cached">>(handle: (interaction: I) => unknown) {
  return (interaction: I) => (isServerManager(interaction.member) ? handle(interaction) : noticeSelf(interaction, privateText(interaction).errors.notice("must-server-manager")));
}

const routes: Route[] = [
  route("roleSelect", "setting:dj", serverManagerOnly(saveDjRoles)),
  route("select", "setting:sb-cats", serverManagerOnly(saveSponsorCategories)),
  route("select", "setting:listen-retention", serverManagerOnly(pickRetention)),
  route("select", "setting:recap-announce", serverManagerOnly(pickRecapAnnounce)),
  route("button", "setting:listen-", (interaction, bot) => (isServerManager(interaction.member) ? pressListening(interaction, bot) : noticeSelf(interaction, privateText(interaction).errors.notice("must-server-manager")))),
  route("button", "setting:", serverManagerOnly(pressButton)),
];

export { routes, panel };
