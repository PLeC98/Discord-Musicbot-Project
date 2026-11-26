// /stats 패널: 서버 통계나 내 통계의 요약 숫자와 목록 하나의 Top 5. 기간과 목록은 메뉴로, 서버 통계와 내 통계는 버튼으로 바꾼다
// (discord/interactions/stats-handler). 바꿀 때마다 다시 조회해 다시 그린다. T는 보는 사람의 문구표(본인에게만 보이는 패널)

import { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } from "discord.js";
import { frame } from "./frame.ts";
import { STATS, customId } from "./custom-ids.ts";
import { escapeMd } from "./mentions.ts";
import { dashboardPageButton } from "./dashboard-link.ts";
import type { BotText } from "./text/index.ts";
import { PERIODS, type Period } from "../rules/local-clock.ts";
import type { StatEntry, Stats } from "../rules/listening-stats.ts";

/** 목록 하나에 보이는 줄 수 */
const TOP = 5;

const LISTS = ["songs", "artists", "channels", "broadcasts"] as const;
type StatsList = (typeof LISTS)[number];
const isStatsList = (v: unknown): v is StatsList => LISTS.some((l) => l === v);
type StatsScope = "guild" | "me";

/**
 * 그릴 것. scope: 서버 통계(guild)나 내 통계(me), guildId: 서버 통계의 서버(자세히 보기 링크), canSwitch: 서버 통계와 내 통계를 오갈 수 있다(서버 안).
 * recording: 기록이 켜져 있다, timeZone: 날짜를 낸 시간대
 */
type StatsView = { scope: StatsScope; period: Period; list: StatsList; guildId: string | null; canSwitch: boolean; recording: boolean; timeZone: string; stats: Stats };

type Text = ReturnType<BotText["stats"]["panel"]>;

// 목록 한 줄의 이름
function nameOf(t: Text, T: BotText, list: StatsList, e: StatEntry): string {
  if (list === "artists") return escapeMd(e.title);
  if (list === "channels") return e.title ? escapeMd(e.title) : e.platform === "direct" ? T.labels.platform("direct") : t.unknownUploader;
  const title = escapeMd(T.labels.songTitle(e.title));
  if (list === "broadcasts") return title;
  return e.confirmed ? t.song(title, escapeMd(e.artists.join(", "))) : t.video(title, e.uploader ? escapeMd(e.uploader) : null);
}

// 요약 숫자 줄
function summaryOf(t: Text, view: StatsView): string[] {
  const s = view.stats.summary;
  const together = [t.together(s.togetherMs), s.avgListeners === null ? null : t.avgListeners(s.avgListeners)].filter(Boolean).join(", ");
  return [t.heard(s.heardMs, s.plays), together, view.scope === "me" ? t.days(s.days, s.longestStreak) : null].filter((line): line is string => Boolean(line));
}

// 본문: 기록이 꺼졌으면 그 안내, 기록이 없으면 빈 상태 안내, 있으면 요약과 목록
function bodyOf(t: Text, T: BotText, view: StatsView): string {
  if (!view.recording) return view.scope === "guild" ? t.guildOff : t.meOff;
  if (view.stats.summary.heardMs === 0 && view.stats.summary.plays === 0) return t.empty;
  const rows = view.stats[view.list].slice(0, TOP);
  const byTime = view.list === "channels" || view.list === "broadcasts";
  const lines = rows.map((e, i) => (byTime ? t.byTime(i + 1, nameOf(t, T, view.list, e), e.heardMs, e.days) : t.byPlays(i + 1, nameOf(t, T, view.list, e), e.plays, e.heardMs)));
  return [...summaryOf(t, view), "", `**${t.list(view.list)}**`, ...(lines.length ? lines : [t.empty])].join("\n");
}

// 메뉴의 custom_id에 지금 상태를 싣는다
const periodMenu = (t: Text, view: StatsView) =>
  new StringSelectMenuBuilder()
    .setCustomId(customId(STATS, "period", view.scope, view.list))
    .setPlaceholder(t.periodPlaceholder)
    .addOptions(PERIODS.map((p) => ({ label: t.period(p), value: p, default: p === view.period })));
const listMenu = (t: Text, view: StatsView) =>
  new StringSelectMenuBuilder()
    .setCustomId(customId(STATS, "list", view.scope, view.period))
    .setPlaceholder(t.listPlaceholder)
    .addOptions(LISTS.map((l) => ({ label: t.list(l), value: l, default: l === view.list })));

/** 패널 한 화면 */
function statsPanel(T: BotText, view: StatsView) {
  const t = T.stats.panel();
  const footer = [`${t.period(view.period)} | ${t.timeZone(view.timeZone)}`, view.scope === "guild" && view.recording ? t.visibleOnly : null];
  const container = frame({ icon: "stats", title: t.title(view.scope), body: bodyOf(t, T, view), footer });
  if (view.recording) {
    container.addActionRowComponents(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(periodMenu(t, view)));
    container.addActionRowComponents(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(listMenu(t, view)));
  }
  const buttons: ButtonBuilder[] = [];
  if (view.canSwitch) {
    const other: StatsScope = view.scope === "guild" ? "me" : "guild";
    buttons.push(
      new ButtonBuilder()
        .setCustomId(customId(STATS, "scope", other, view.period, view.list))
        .setLabel(other === "me" ? t.toMine : t.toGuild)
        .setStyle(ButtonStyle.Secondary),
    );
  }
  const more = dashboardPageButton(t.more, view.scope === "guild" && view.guildId ? `servers/${view.guildId}/stats` : "me/stats");
  if (more && view.recording) buttons.push(more);
  if (buttons.length) container.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(buttons));
  return container;
}

export { statsPanel, isStatsList, LISTS, TOP };
export type { StatsView, StatsList, StatsScope };
