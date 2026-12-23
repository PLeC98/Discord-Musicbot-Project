// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// /recap 대상:{서버, 나} 보기:{이미지, 상세}: 서버 리캡이나 내 리캡을 본인에게만 보여 준다. 비우면 내 리캡과 이미지, DM이나 봇이 없는 서버에서는 늘 내 리캡.
// 서버 리캡은 채널에 올릴 수 있다. 조회가 3초를 넘을 수 있어 먼저 응답을 미뤄 둔다. 가로 리캡 이미지(그리기 워커)는 응답을 미뤄 두었으니 끊지 않고 기다리고, 그리지 못하면 이미지 없이 보낸다.
// 계산한 리캡은 화면 수명 동안 기억해 장을 넘기거나 보기를 바꿀 때 다시 조회하지 않는다

import { MessageFlags, SlashCommandBuilder, type ButtonInteraction, type ChatInputCommandInteraction, type StringSelectMenuInteraction } from "discord.js";
import type { AnywhereCommand } from "../../app/command-loader.ts";
import { LIFETIME, expireSelf, noticeSelf } from "../../ui/delivery.ts";
import { post } from "../../ui/frame.ts";
import { guildLanguage, personLanguage, privateText, publicText } from "../../ui/language.ts";
import { recapPanel, type RecapMode, type RecapScope } from "../../ui/recap-panel.ts";
import { recapWideImages, type RecapCardInput } from "../../ui/recap-card/view.ts";
import { guildRecap, userRecap, type RecapResult } from "../../usecases/listening-recap.ts";
import { clockOf, parseRecap, recapDefault, recapKey, type RecapPeriod } from "../../rules/local-clock.ts";
import type { ChapterKind } from "../../rules/listening-recap.ts";
import { onHistoryDeleted } from "../../store/listening.ts";

type Opener = ChatInputCommandInteraction | StringSelectMenuInteraction | ButtonInteraction;
/**
 * 패널의 상태. period가 null이면 기본 기간(가장 최근에 끝난 월). kind가 period의 종류와 다르면 그 종류의 가장 최근에 끝난 기간(시간대는 period의 리캡에서). chapter는 상세 보기의 장(없으면 첫 장).
 * shared: 채널에 올릴 리캡(서버 언어. 그 채널을 보는 사람이 모두 볼 수 있는 음성 채널만)
 */
type RecapState = { scope: RecapScope; mode: RecapMode; period: RecapPeriod | null; kind?: RecapPeriod["kind"]; chapter?: ChapterKind | null; shared?: boolean };

/** 기간 메뉴에 넣는 기간 수의 상한(디스코드 메뉴의 상한) */
const CHOICES = 25;

// 그 종류의 기간 메뉴: 기록이 있는 기간만 최근 것부터. 지금 보는 기간은 기록이 없어도 넣는다(메뉴가 지금 기간을 가리키게)
function choicesOf(period: RecapPeriod, available: readonly string[]): RecapPeriod[] {
  const keys = new Set([...available.filter((key) => key.startsWith(`${period.kind}:`)), recapKey(period)]);
  return [...keys]
    .sort()
    .reverse()
    .slice(0, CHOICES)
    .map((key) => parseRecap(key))
    .filter((p): p is RecapPeriod => p !== null);
}

/** 계산한 리캡을 기억하는 시간(ms)과 개수 */
const KEEP_MS = 5 * 60_000;
const KEEP = 50;
const kept = new Map<string, { result: RecapResult & { ok: true }; at: number }>();
// 누가 청취 기록을 지우면 지운 재생이 든 리캡을 다시 보여 주지 않게 모두 버린다
onHistoryDeleted(() => kept.clear());

// 같은 사람이 같은 서버에서 본 같은 리캡의 키(볼 수 있는 채널이 사람마다 달라 사람도 넣는다). 올리는 리캡은 그 채널까지 넣는다
function keyOf(interaction: Opener, scope: RecapScope, period: RecapPeriod | null, postTo: string | null) {
  return [scope, interaction.guildId ?? "", interaction.user.id, period ? recapKey(period) : "", postTo ?? ""].join("|");
}

// 계산한 리캡을 키마다 기억한다. 기록이 꺼져 있던 결과는 기억하지 않는다(켠 뒤 다시 열면 바로 리캡이 보이게)
function keep(result: RecapResult & { ok: true }, keys: string[]) {
  if (!result.recording) return;
  const at = Date.now();
  for (const [k, v] of kept) if (at - v.at >= KEEP_MS) kept.delete(k);
  for (const key of keys) kept.set(key, { result, at });
  while (kept.size > KEEP) kept.delete(kept.keys().next().value as string);
}

// 리캡 조회. 같은 리캡이면 기억해 둔 것을 쓴다(올리기는 늘 새로 계산한다)
async function recapOf(interaction: Opener, scope: RecapScope, period: RecapPeriod | null, shared: boolean): Promise<RecapResult> {
  const postTo = shared && interaction.inCachedGuild() ? interaction.channel : null;
  const key = keyOf(interaction, scope, period, postTo?.id ?? null);
  const hit = kept.get(key);
  if (!shared && hit && Date.now() - hit.at < KEEP_MS) return hit.result;
  const r = scope === "guild" && interaction.inCachedGuild() ? await guildRecap(interaction.guild, interaction.member, period, { postTo }) : await userRecap(interaction.user.id, period);
  // 기본 기간으로 조회한 것도 그 기간의 키로 기억한다(다음 조작은 기간을 담아 온다)
  if (r.ok && !shared) keep(r, [key, keyOf(interaction, scope, r.period, null)]);
  return r;
}

// 가로 리캡 이미지. 그리기 대기열이 차 있거나 그리지 못하면 null(이미지 없이 보낸다. 그리기 실패는 그리기 워커가 로그에 남긴다)
const imagesOf = (input: RecapCardInput, by: string): Promise<Buffer[] | null> =>
  recapWideImages(input, by)
    .then((images) => (images === "busy" ? null : images))
    .catch(() => null);

// 이미지의 이름과 언어: 채널에 올리면 서버 언어와 올린 사람의 서버 표시 이름(개인 리캡), 아니면 보는 사람의 언어
function cardWhoOf(interaction: Opener, scope: RecapScope, shared: boolean): Pick<RecapCardInput, "scope" | "name" | "owner" | "ownerId" | "language" | "brand" | "brandArt"> {
  const member = interaction.inCachedGuild() ? interaction.member : null;
  return {
    scope,
    name: scope === "guild" ? (interaction.guild?.name ?? null) : null,
    owner: shared && scope === "me" ? (member?.displayName ?? null) : null,
    ownerId: scope === "guild" ? (interaction.guildId ?? interaction.user.id) : interaction.user.id,
    language: shared ? guildLanguage(interaction.guildId) : personLanguage(interaction),
    brand: interaction.client.user.displayName,
    brandArt: interaction.client.user.displayAvatarURL({ extension: "png", size: 128, forceStatic: true }),
  };
}

// 패널 제목의 이름: 서버 리캡은 서버 이름, 내 리캡은 서버 표시 이름(서버 밖에서는 디스코드 표시 이름)
function headingNameOf(interaction: Opener, scope: RecapScope): string {
  const member = interaction.inCachedGuild() ? interaction.member : null;
  if (scope === "guild") return member?.guild.name ?? "";
  return member?.displayName ?? interaction.user.displayName;
}

/** 그 상태의 패널과 첨부. 서버 밖(DM, 봇이 없는 서버)에서는 내 리캡을 그린다. 조회가 실패하면 문제 코드를 반환한다 */
async function recapView(interaction: Opener, state: RecapState) {
  const inGuild = interaction.inCachedGuild();
  const scope: RecapScope = inGuild ? state.scope : "me";
  const shared = inGuild && Boolean(state.shared);
  let period = state.period;
  // 종류를 바꾸면 그 종류에서 처음 열 기간(가장 최근에 끝난 기간, 기록이 없으면 기록이 있는 가장 최근 기간). 시간대와 기록이 있는 기간은 현재 기간의 리캡(기억해 둔 것)에서 읽는다
  if (state.kind && state.kind !== period?.kind) {
    const now = await recapOf(interaction, scope, period, false);
    if (!now.ok) return { ok: false as const, code: now.code };
    period = recapDefault(state.kind, new Set(now.available), Date.now(), clockOf(now.timeZone));
  }
  const r = await recapOf(interaction, scope, period, shared);
  if (!r.ok) return { ok: false as const, code: r.code };
  const T = shared ? publicText(interaction.guildId) : privateText(interaction);
  const who = cardWhoOf(interaction, scope, shared);
  // 채널에 올리는 리캡은 늘 이미지
  const mode: RecapMode = shared ? "image" : state.mode;
  const images = mode === "image" && r.recording && r.recap.opened ? await imagesOf({ ...who, recap: r.recap, period: r.period, ongoing: r.ongoing }, interaction.user.id) : null;
  const panel = recapPanel(T, {
    scope,
    mode,
    period: r.period,
    choices: choicesOf(r.period, r.available),
    chapter: state.chapter ?? null,
    guildId: interaction.guildId,
    name: headingNameOf(interaction, scope),
    canSwitch: inGuild,
    canShare: inGuild,
    shared,
    recording: r.recording,
    ongoing: r.ongoing,
    timeZone: r.timeZone,
    recap: r.recap,
    images,
  });
  return { ok: true as const, panel };
}

const exported: AnywhereCommand = {
  help: { section: "explore", tier: "everyone" },
  anywhere: true,
  name: "recap",
  data: (C) =>
    new SlashCommandBuilder()
      .setName("recap")
      .setDescription(C.recap.description)
      .addStringOption((option) => option.setName("target").setDescription(C.recap.options.target.description).addChoices({ name: C.recap.options.target.choices.guild, value: "guild" }, { name: C.recap.options.target.choices.me, value: "me" }).setRequired(false))
      .addStringOption((option) => option.setName("view").setDescription(C.recap.options.view.description).addChoices({ name: C.recap.options.view.choices.image, value: "image" }, { name: C.recap.options.view.choices.detail, value: "detail" }).setRequired(false)),

  async execute(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const scope: RecapScope = interaction.options.getString("target") === "guild" ? "guild" : "me";
    const mode: RecapMode = interaction.options.getString("view") === "detail" ? "detail" : "image";
    const view = await recapView(interaction, { scope, mode, period: null });
    if (!view.ok) return noticeSelf(interaction, privateText(interaction).errors.notice(view.code));
    await interaction.editReply(post(view.panel.view, view.panel.files));
    expireSelf(interaction, LIFETIME.screen);
  },
};
export default exported;
export { recapView };
export type { RecapState };
export const _internals = { reset: () => kept.clear() };
