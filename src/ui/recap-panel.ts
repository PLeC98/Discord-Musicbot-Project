// /recap 패널: 서버 리캡이나 내 리캡의 요약(들은 시간, 많이 들은 곡과 가수, 성향, 가장 큰 비중, 함께 들은 시간, 첫 곡)과 많이 들은 곡의 앨범아트 모자이크.
// 기간은 메뉴로, 서버 리캡과 내 리캡은 버튼으로 바꾼다. 채널에 올린 리캡(shared)은 메뉴와 버튼 없이 그린다

import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MediaGalleryBuilder, MediaGalleryItemBuilder, StringSelectMenuBuilder } from "discord.js";
import { frame, type Attachment } from "./frame.ts";
import { RECAP, customId } from "./custom-ids.ts";
import { escapeMd } from "./mentions.ts";
import { dashboardPageButton } from "./dashboard-link.ts";
import type { BotText } from "./text/index.ts";
import { recapKey, type RecapPeriod } from "../rules/local-clock.ts";
import type { Recap, RecapCard, RecapEntry } from "../rules/listening-recap.ts";
import type { StatsScope } from "./stats-panel.ts";

/** 요약에 보이는 많이 들은 곡, 가수 수 */
const TOP = { songs: 5, artists: 3 } as const;
const MOSAIC_FILE = "recap.webp";

/**
 * 그릴 것. scope: 서버 리캡(guild)이나 내 리캡(me), choices: 기간 메뉴의 기간(최근 것부터), guildId: 서버 리캡의 서버(자세히 보기 링크),
 * owner: 채널에 올린 개인 리캡의 주인 이름(제목에 쓴다), canSwitch: 서버 리캡과 내 리캡을 오갈 수 있다(서버 안), canShare: 채널에 올리기 버튼을 단다(서버 안), shared: 채널에 올린 리캡이다(메뉴, 버튼 없음),
 * ongoing: 기간이 끝나지 않았다, mosaic: 많이 들은 곡의 앨범아트(WebP, 없으면 null)
 */
type RecapView = {
  scope: StatsScope;
  period: RecapPeriod;
  choices: RecapPeriod[];
  guildId: string | null;
  owner: string | null;
  canSwitch: boolean;
  canShare: boolean;
  shared: boolean;
  recording: boolean;
  ongoing: boolean;
  timeZone: string;
  recap: Recap;
  mosaic: Buffer | null;
};

type Text = ReturnType<BotText["recap"]["panel"]>;

function periodName(t: Text, p: RecapPeriod): string {
  if (p.kind === "month") return t.month(p.y, p.m);
  if (p.kind === "season") return t.season(p.y, p.s);
  return t.year(p.y);
}

const card = <K extends RecapCard["kind"]>(recap: Recap, kind: K) => recap.cards.find((c) => c.kind === kind) as Extract<RecapCard, { kind: K }> | undefined;

function nameOf(t: Text, T: BotText, e: RecapEntry, artist = false): string {
  if (artist) return escapeMd(e.title);
  const title = escapeMd(T.labels.songTitle(e.title));
  return e.confirmed && e.artists.length ? t.song(title, escapeMd(e.artists.join(", "))) : title;
}

// 열린 리캡의 요약 줄
function summaryOf(t: Text, T: BotText, recap: Recap): string[] {
  const lines: string[] = [];
  const total = card(recap, "total");
  if (total) lines.push(t.total(total.heardMs, total.plays, total.days));
  const personality = card(recap, "personality");
  if (personality) lines.push(t.personality(personality.type));
  const share = card(recap, "share");
  if (share) lines.push(t.share(nameOf(t, T, share.entry, share.list === "artists"), Math.round(share.share * 100)));
  const together = card(recap, "together");
  if (together) lines.push(t.together(together.togetherMs));
  const milestones = card(recap, "milestones");
  if (milestones) lines.push(t.first(nameOf(t, T, milestones.first.entry)));
  const songs = recap.cards.find((c): c is Extract<RecapCard, { entries: RecapEntry[] }> => c.kind === "songs");
  if (songs) lines.push("", `**${t.songs}**`, ...songs.entries.slice(0, TOP.songs).map((e, i) => t.row(i + 1, nameOf(t, T, e), e.plays)));
  const artists = recap.cards.find((c): c is Extract<RecapCard, { entries: RecapEntry[] }> => c.kind === "artists");
  if (artists) lines.push("", `**${t.artists}**`, ...artists.entries.slice(0, TOP.artists).map((e, i) => t.row(i + 1, nameOf(t, T, e, true), e.plays)));
  return lines;
}

function bodyOf(t: Text, T: BotText, view: RecapView): string {
  if (!view.recording) return view.scope === "guild" ? t.guildOff : t.meOff;
  if (!view.recap.opened) return `${t.closed}\n${t.need(view.recap.needMs)}`;
  return summaryOf(t, T, view.recap).join("\n");
}

const periodMenu = (t: Text, view: RecapView) =>
  new StringSelectMenuBuilder()
    .setCustomId(customId(RECAP, "period", view.scope))
    .setPlaceholder(t.periodPlaceholder)
    .addOptions(view.choices.map((p) => ({ label: periodName(t, p), value: recapKey(p), default: recapKey(p) === recapKey(view.period) })));

// 서버 리캡과 내 리캡 바꾸기, 채널에 올리기, 자세히 보기
function buttonsOf(t: Text, view: RecapView): ButtonBuilder[] {
  const buttons: ButtonBuilder[] = [];
  if (view.canSwitch) {
    const other: StatsScope = view.scope === "guild" ? "me" : "guild";
    buttons.push(
      new ButtonBuilder()
        .setCustomId(customId(RECAP, "scope", other, recapKey(view.period)))
        .setLabel(other === "me" ? t.toMine : t.toGuild)
        .setStyle(ButtonStyle.Secondary),
    );
  }
  if (view.canShare && view.recap.opened)
    buttons.push(
      new ButtonBuilder()
        .setCustomId(customId(RECAP, "share", view.scope, recapKey(view.period)))
        .setLabel(t.shareButton)
        .setStyle(ButtonStyle.Primary),
    );
  const more = dashboardPageButton(t.more, view.scope === "guild" && view.guildId ? `servers/${view.guildId}/recap` : "me/recap");
  if (more && view.recording) buttons.push(more);
  return buttons;
}

/** 패널과 첨부(모자이크) */
function recapPanel(T: BotText, view: RecapView): { view: ReturnType<typeof frame>; files: Attachment[] } {
  const t = T.recap.panel();
  const when = `${periodName(t, view.period)}${view.ongoing ? ` (${t.ongoing})` : ""}`;
  const footer = [`${when} | ${t.timeZone(view.timeZone)}`, view.scope === "guild" && view.recording ? (view.shared ? t.sharedOnly : t.visibleOnly) : null];
  const container = frame({ icon: "stats", title: `${view.owner ? t.ownerTitle(escapeMd(view.owner)) : t.title(view.scope)} ${when}`, body: bodyOf(t, T, view), footer });
  const files: Attachment[] = [];
  if (view.mosaic && view.recap.opened) {
    files.push({ attachment: view.mosaic, name: MOSAIC_FILE });
    container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${MOSAIC_FILE}`).setDescription(t.mosaicAlt)));
  }
  if (view.shared) return { view: container, files };
  if (view.recording) container.addActionRowComponents(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(periodMenu(t, view)));
  const buttons = buttonsOf(t, view);
  if (buttons.length) container.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(buttons));
  return { view: container, files };
}

export { recapPanel, periodName };
export type { RecapView };
