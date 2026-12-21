// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// /recap 패널의 메뉴와 버튼. 누구나 누를 수 있고 DM에서도 받는다. 기간 종류와 기간, 서버 리캡과 내 리캡, 이미지 보기와 상세 보기, 상세 보기의 장을 바꿔 패널을 다시 그린다.
// 채널에 올리기는 서버 언어로 채널에 새로 보낸다(지우지 않는다). 서버 리캡은 그 채널을 보는 사람이 모두 볼 수 있는 음성 채널의 재생만으로 다시 계산한다. 조회가 3초를 넘을 수 있어 먼저 응답을 미뤄 둔다.
// 같은 채널에 같은 리캡을 잇달아 올리거나, 한 사람이나 한 채널에 잇달아 올리지 못하게 간격을 둔다(봇이 켜져 있는 동안만 기억한다).
// 올린 뒤에만 기억한다(실패한 올리기가 다른 사람의 올리기를 막지 않게). 올리는 중인 같은 리캡은 다시 받지 않는다

import { MessageFlags, type ButtonInteraction, type StringSelectMenuInteraction } from "discord.js";
import { RECAP, customId, partsOf } from "../../ui/custom-ids.ts";
import { LIFETIME, expireSelf, keepSelf, noticeSelf, postNew } from "../../ui/delivery.ts";
import { post } from "../../ui/frame.ts";
import { privateText } from "../../ui/language.ts";
import type { RecapMode, RecapScope } from "../../ui/recap-panel.ts";
import { parseRecap, recapKey, RECAP_KINDS, type RecapPeriod } from "../../rules/local-clock.ts";
import { CHAPTER_KINDS, type ChapterKind } from "../../rules/listening-recap.ts";
import { recapView, type RecapState } from "../commands/recap.ts";
import { route, type Route } from "./route.ts";

const scopeOf = (v: string | undefined): RecapScope => (v === "me" ? "me" : "guild");
const modeOf = (v: string | undefined): RecapMode => (v === "detail" ? "detail" : "image");
const kindOf = (v: string | undefined): RecapPeriod["kind"] | null => RECAP_KINDS.find((k) => k === v) ?? null;
const chapterOf = (v: string | undefined): ChapterKind | null => CHAPTER_KINDS.find((k) => k === v) ?? null;

/** 같은 채널에 같은 리캡(종류, 기간, 개인 리캡이면 해당 사용자)을 다시 올릴 수 있을 때까지의 간격(ms) */
const REPOST_MS = 10 * 60_000;
/** 한 사람이 다음 리캡을 올릴 수 있을 때까지의 간격(ms) */
const USER_GAP_MS = 60_000;
/** 한 채널에 다음 리캡을 올릴 수 있을 때까지의 간격(ms, 누가 무엇을 올리든) */
const CHANNEL_GAP_MS = 15_000;
const posted = new Map<string, number>();
const posting = new Set<string>();

type Pressed = StringSelectMenuInteraction | ButtonInteraction;

// 기억하는 열쇠: 같은 리캡(채널, 종류, 개인 리캡이면 해당 사용자, 기간), 해당 사용자, 그 채널
function keysOf(interaction: Pressed, state: RecapState) {
  const period = state.period ? recapKey(state.period) : "";
  return { same: `${interaction.channelId}:${state.scope}:${state.scope === "me" ? interaction.user.id : ""}:${period}`, user: `user:${interaction.user.id}`, channel: `channel:${interaction.channelId}` };
}

// 지금 올려도 되는지. 기간이 없는 올리기는 받지 않는다. 지난 기록은 볼 때마다 걷어 낸다(REPOST_MS 안의 것만 남는다)
function mayPost(interaction: Pressed, state: RecapState, now = Date.now()): boolean {
  for (const [key, at] of posted) if (now - at >= REPOST_MS) posted.delete(key);
  if (!state.period) return false;
  const keys = keysOf(interaction, state);
  const within = (key: string, ms: number) => {
    const at = posted.get(key);
    return at !== undefined && now - at < ms;
  };
  return !posting.has(keys.same) && !posted.has(keys.same) && !within(keys.user, USER_GAP_MS) && !within(keys.channel, CHANNEL_GAP_MS);
}

function markPosted(interaction: Pressed, state: RecapState, now = Date.now()) {
  const keys = keysOf(interaction, state);
  posted.set(keys.same, now);
  posted.set(keys.user, now);
  posted.set(keys.channel, now);
}

// 채널에 올리기: 서버 언어로 새 메시지. 조회가 실패하거나 이미지를 그리지 못하면 올리지 않고 본인에게만 알린다(글 없는 빈 리캡을 올리지 않게)
async function share(interaction: Pressed, state: RecapState) {
  if (!mayPost(interaction, state)) return noticeSelf(interaction, { topic: "waiting", severity: "warning", title: privateText(interaction).recap.panel().postedRecently });
  const key = keysOf(interaction, state).same;
  posting.add(key);
  try {
    await interaction.deferUpdate();
    const view = await recapView(interaction, state);
    if (!view.ok) return noticeSelf(interaction, privateText(interaction).errors.notice(view.code));
    if (!view.panel.files.length) return noticeSelf(interaction, { topic: "failed", severity: "error", title: privateText(interaction).recap.panel().shareNoImage });
    await postNew(interaction, view.panel.view, null, view.panel.files);
    markPosted(interaction, state);
  } finally {
    posting.delete(key);
  }
}

// 조작마다 새 상태를 만드는 법(형식은 ui/custom-ids의 RECAP). rest는 custom_id의 남은 필드, key(n)은 n번째부터 다시 이은 기간 키(기간 키에 콜론이 들어 있다), picked는 메뉴에서 고른 값
type Parse = (rest: string[], key: (at: number) => RecapPeriod | null, picked: string | undefined) => RecapState | null;
const PARSE: Record<string, Parse> = {
  period: (rest, _key, picked) => {
    const period = parseRecap(picked ?? "");
    return period ? { scope: scopeOf(rest[0]), mode: modeOf(rest[1]), period } : null;
  },
  kind: (rest, key) => {
    const kind = kindOf(rest[2]);
    const period = key(3);
    return kind && period ? { scope: scopeOf(rest[0]), mode: modeOf(rest[1]), period, kind } : null;
  },
  chapter: (rest, key, picked) => {
    const period = key(1);
    return period ? { scope: scopeOf(rest[0]), mode: "detail", period, chapter: chapterOf(picked) } : null;
  },
  prev: (rest, key) => page(rest, key),
  next: (rest, key) => page(rest, key),
  mode: (rest, key) => switched(rest, key),
  scope: (rest, key) => switched(rest, key),
  share: (rest, key) => {
    const period = key(1);
    return period ? { scope: scopeOf(rest[0]), mode: "image", period, shared: true } : null;
  },
  open: (rest, key) => {
    const period = key(1);
    return period ? { scope: scopeOf(rest[0]), mode: "image", period } : null;
  },
};
// 장 넘기기: 범위, 이동할 장, 기간
function page(rest: string[], key: (at: number) => RecapPeriod | null): RecapState | null {
  const period = key(2);
  return period ? { scope: scopeOf(rest[0]), mode: "detail", period, chapter: chapterOf(rest[1]) } : null;
}
// 보기, 범위 바꾸기: 새 범위, 새 보기, 기간
function switched(rest: string[], key: (at: number) => RecapPeriod | null): RecapState | null {
  const period = key(2);
  return period ? { scope: scopeOf(rest[0]), mode: modeOf(rest[1]), period } : null;
}

// custom_id와 고른 값으로 만든 새 상태. 모르는 조작이나 값이면 null
function stateOf(id: string, picked: string | undefined): RecapState | null {
  const { action, rest } = partsOf(id);
  const parse = Object.hasOwn(PARSE, action) ? PARSE[action] : undefined;
  return parse ? parse(rest, (at) => parseRecap(rest.slice(at).join(":")), picked) : null;
}

// 공지에서 열기: 채널에 남은 공지는 그대로 두고 누른 사람에게만 새로 연다(몇 달 뒤에 눌러도 그 해의 리캡)
async function open(interaction: Pressed, state: RecapState) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const view = await recapView(interaction, state);
  if (!view.ok) return noticeSelf(interaction, privateText(interaction).errors.notice(view.code));
  await interaction.editReply(post(view.panel.view, view.panel.files));
  expireSelf(interaction, LIFETIME.screen);
}

async function change(interaction: StringSelectMenuInteraction | ButtonInteraction) {
  const state = stateOf(interaction.customId, interaction.isStringSelectMenu() ? interaction.values[0] : undefined);
  if (!state) return noticeSelf(interaction, privateText(interaction).errors.notice("unknown-interaction"));
  if (state.shared) return share(interaction, state);
  if (partsOf(interaction.customId).action === "open") return open(interaction, state);
  await interaction.deferUpdate();
  const view = await recapView(interaction, state);
  if (!view.ok) return noticeSelf(interaction, privateText(interaction).errors.notice(view.code));
  // 이전 화면의 이미지를 남기지 않는다(상세 보기에는 첨부가 없다)
  await interaction.editReply({ ...post(view.panel.view, view.panel.files), attachments: [] });
  keepSelf(interaction, LIFETIME.screen);
}

const routes: Route[] = [route("select", customId(RECAP), change), route("dmSelect", customId(RECAP), change), route("button", customId(RECAP), change), route("dmButton", customId(RECAP), change)];

export { routes };
export const _internals = {
  mayPost,
  markPosted,
  stateOf,
  reset: () => {
    posted.clear();
    posting.clear();
  },
};
