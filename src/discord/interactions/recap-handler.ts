// /recap 패널의 메뉴와 버튼. 누구나 누를 수 있고 DM에서도 받는다. 기간, 서버 리캡과 내 리캡을 바꿔 다시 조회하고 패널을 다시 그린다.
// 채널에 올리기는 서버 언어로 채널에 새로 보낸다(지우지 않는다). 서버 리캡은 그 채널을 보는 사람이 모두 볼 수 있는 음성 채널의 재생만으로 다시 계산한다. 조회가 3초를 넘을 수 있어 먼저 응답을 미뤄 둔다.
// 같은 채널에 같은 리캡을 잇달아 올리거나, 한 사람이나 한 채널에 잇달아 올리지 못하게 간격을 둔다(봇이 켜져 있는 동안만 기억한다).
// 올린 뒤에만 기억한다(실패한 올리기가 다른 사람의 올리기를 막지 않게). 올리는 중인 같은 리캡은 다시 받지 않는다

import type { ButtonInteraction, StringSelectMenuInteraction } from "discord.js";
import { RECAP, customId, partsOf } from "../../ui/custom-ids.ts";
import { LIFETIME, keepSelf, noticeSelf, postNew } from "../../ui/delivery.ts";
import { post } from "../../ui/frame.ts";
import { privateText } from "../../ui/language.ts";
import type { StatsScope } from "../../ui/stats-panel.ts";
import { parseRecap, recapKey } from "../../rules/local-clock.ts";
import { recapView, type RecapState } from "../commands/recap.ts";
import { route, type Route } from "./route.ts";

const scopeOf = (v: string | undefined): StatsScope => (v === "me" ? "me" : "guild");

/** 같은 채널에 같은 리캡(종류, 기간, 개인 리캡이면 그 사람)을 다시 올릴 수 있을 때까지의 간격(ms) */
const REPOST_MS = 10 * 60_000;
/** 한 사람이 다음 리캡을 올릴 수 있을 때까지의 간격(ms) */
const USER_GAP_MS = 60_000;
/** 한 채널에 다음 리캡을 올릴 수 있을 때까지의 간격(ms, 누가 무엇을 올리든) */
const CHANNEL_GAP_MS = 15_000;
const posted = new Map<string, number>();
const posting = new Set<string>();

type Pressed = StringSelectMenuInteraction | ButtonInteraction;

// 기억하는 열쇠: 같은 리캡(채널, 종류, 개인 리캡이면 그 사람, 기간), 그 사람, 그 채널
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

// 채널에 올리기: 서버 언어로 새 메시지. 조회가 실패하면 본인에게만 알린다
async function share(interaction: Pressed, state: RecapState) {
  if (!mayPost(interaction, state)) return noticeSelf(interaction, { topic: "waiting", severity: "warning", title: privateText(interaction).recap.panel().postedRecently });
  const key = keysOf(interaction, state).same;
  posting.add(key);
  try {
    await interaction.deferUpdate();
    const view = await recapView(interaction, state);
    if (!view.ok) return noticeSelf(interaction, privateText(interaction).errors.notice(view.code));
    await postNew(interaction, view.panel.view, null, view.panel.files);
    markPosted(interaction, state);
  } finally {
    posting.delete(key);
  }
}

// custom_id와 고른 값으로 만든 새 상태. 기간 키에 콜론(:)이 들어 있어 남은 필드를 다시 잇는다. 모르는 값이면 null
function stateOf(id: string, picked: string | undefined): RecapState | null {
  const { action, rest } = partsOf(id);
  if (action === "period") {
    const period = parseRecap(picked ?? "");
    return period ? { scope: scopeOf(rest[0]), period } : null;
  }
  if (action === "scope") {
    const period = parseRecap(rest.slice(1).join(":"));
    return period ? { scope: scopeOf(rest[0]), period } : null;
  }
  const period = parseRecap(rest.slice(1).join(":"));
  return action === "share" && period ? { scope: scopeOf(rest[0]), period, shared: true } : null;
}

async function change(interaction: StringSelectMenuInteraction | ButtonInteraction) {
  const state = stateOf(interaction.customId, interaction.isStringSelectMenu() ? interaction.values[0] : undefined);
  if (!state) return noticeSelf(interaction, privateText(interaction).errors.notice("unknown-interaction"));
  if (state.shared) return share(interaction, state);
  await interaction.deferUpdate();
  const view = await recapView(interaction, state);
  if (!view.ok) return noticeSelf(interaction, privateText(interaction).errors.notice(view.code));
  await interaction.editReply(post(view.panel.view, view.panel.files));
  keepSelf(interaction, LIFETIME.screen);
}

const routes: Route[] = [route("select", customId(RECAP), change), route("dmSelect", customId(RECAP), change), route("button", customId(RECAP), change), route("dmButton", customId(RECAP), change)];

export { routes };
export const _internals = {
  mayPost,
  markPosted,
  reset: () => {
    posted.clear();
    posting.clear();
  },
};
