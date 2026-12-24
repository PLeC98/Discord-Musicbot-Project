// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// /recap 패널. 맨 위에 누구의 어느 기간 리캡인지 제목 한 줄을 둔다. 이미지 보기는 그 아래 가로 리캡 이미지(ui/recap-card의 wide, 위 2:1과 아래 3:1)만 두고 글을 붙이지 않는다(이미지에 다 있다).
// 상세 보기는 장(rules/listening-recap의 chapters)마다 한 페이지 글로, 장의 첫 카드(1위)는 앨범 아트를 옆에 둔다. 요약 장은 이미지 보기가 맡는다.
// 본문 아래 조작은 선으로 가른 세 칸이다. 상세 보기의 페이지 칸(장 메뉴, 이전, 페이지 번호, 다음, 범위 바꾸기, 채널에 공유, 첫 페이지의 집계 안내), 기간 칸(종류 버튼, 기간 메뉴),
// 보기 칸(이미지와 상세 바꾸기, 대시보드 링크. 페이지 칸이 없으면 범위 바꾸기와 채널에 공유도 여기). 채널에 올린 리캡(shared)은 조작 없이 그린다.
// 디스코드의 한도(메시지 하나에 컴포넌트 40개, 글 4000자)는 가장 빽빽한 장으로 테스트해 지킨다

import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, SectionBuilder, SeparatorBuilder, SeparatorSpacingSize, StringSelectMenuBuilder, TextDisplayBuilder, ThumbnailBuilder, resolveColor } from "discord.js";
import type { Attachment } from "./frame.ts";
import { colorOf } from "./colors.ts";
import * as discordArt from "./discord-art.ts";
import { PRIVACY, RECAP, customId } from "./custom-ids.ts";
import { escapeMd } from "./mentions.ts";
import { commandMention } from "./command-mentions.ts";
import { dashboardPageButton } from "./dashboard-link.ts";
import { buttonEmoji, icon, type IconKey } from "./icons.ts";
import type { BotText } from "./text/index.ts";
import { DAY_MS, RECAP_KINDS, recapKey, type RecapPeriod } from "../rules/local-clock.ts";
import type { ChapterKind, Recap, RecapCard, RecapChapter, RecapEntry, RankedEntry } from "../rules/listening-recap.ts";

/** 서버 리캡(guild)이나 내 리캡(me) */
type RecapScope = "guild" | "me";
/** 이미지 보기(image)나 상세 보기(detail) */
type RecapMode = "image" | "detail";

/** 이미지 첨부 이름(위, 아래) */
const IMAGE_FILES = ["recap.jpg", "recap-list.jpg"] as const;
/** 이름의 글자 수 상한: 곡 제목, 방송, 가수(가수 목록의 줄)와 곡 줄 뒤에 붙는 가수나 올린 사람. 다섯 줄인 카드가 여럿이어도 글 한도 안에 들게 */
const NAME_MAX = 40;
const BY_MAX = 24;
/** 페이지 글의 상한(디스코드는 메시지의 글 컴포넌트 합을 4000자로 묶는다. 머리, 푸터가 쓸 글자 수를 남긴다). 넘으면 뒤 카드를 덜어 낸다 */
const PAGE_TEXT = 3600;

/**
 * 그릴 것. scope, mode: 리캡의 범위와 보기, period: 지금 기간, choices: 기간 메뉴의 기간(그 종류의 것, 최근 것부터), chapter: 상세 보기의 장(없으면 첫 장),
 * guildId: 서버 리캡의 서버(대시보드 링크), name: 제목의 이름(서버 리캡은 서버 이름, 내 리캡은 그 사람의 표시 이름), canSwitch: 서버 리캡과 내 리캡을 오갈 수 있다(서버 안),
 * canShare: 채널에 공유 버튼을 단다(서버 안. 내 리캡은 본인이 올리는 것이라 주인 이름을 붙여 올린다), shared: 채널에 올린 리캡(조작 없이), recording: 기록이 켜져 있다, ongoing: 기간이 끝나지 않았다,
 * timeZone: 리캡의 시간대(날짜), images: 가로 리캡 이미지(JPEG, 위와 아래, 없으면 null)
 */
type RecapView = {
  scope: RecapScope;
  mode: RecapMode;
  period: RecapPeriod;
  choices: RecapPeriod[];
  chapter: ChapterKind | null;
  guildId: string | null;
  name: string;
  canSwitch: boolean;
  canShare: boolean;
  shared: boolean;
  recording: boolean;
  ongoing: boolean;
  timeZone: string;
  recap: Recap;
  images: Buffer[] | null;
};

type PanelText = ReturnType<BotText["recap"]["panel"]>;
type DetailText = ReturnType<BotText["recap"]["detail"]>;

function periodName(t: PanelText, p: RecapPeriod): string {
  if (p.kind === "month") return t.month(p.y, p.m);
  if (p.kind === "quarter") return t.quarter(p.y, p.q);
  return t.year(p.y);
}

/** 상세 보기가 페이지로 보여 주는 장(요약 장은 이미지 보기가 맡는다) */
const pagesOf = (recap: Recap): RecapChapter[] => recap.chapters.filter((c) => c.kind !== "outro" && c.cards.length > 0);

const clip = (s: string, max = NAME_MAX) => {
  const chars = [...s];
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : s;
};
const percent = (ratio: number) => `${Math.round(ratio * 100)}%`;

// 줄의 이름: 가수는 이름, 채널은 올린 사람, 방송은 제목, 곡은 확인됐으면 제목과 가수, 아니면 제목과 올린 사람
function nameOf(T: BotText, d: DetailText, e: RecapEntry, as: "song" | "artist" | "channel" | "broadcast"): string {
  if (as === "artist") return escapeMd(clip(e.title ?? ""));
  if (as === "channel") return e.title ? escapeMd(clip(e.title)) : e.platform === "direct" ? T.labels.platform("direct") : d.unknownUploader;
  const title = escapeMd(clip(T.labels.songTitle(e.title)));
  if (as === "broadcast") return title;
  return e.confirmed && e.artists.length ? d.song(title, escapeMd(clip(e.artists.join(", "), BY_MAX))) : d.video(title, e.uploader ? escapeMd(clip(e.uploader, BY_MAX)) : null);
}

const moveOf = (d: DetailText, { move }: RankedEntry) => (move === null ? "" : move === "new" ? d.fresh : move === "re" ? d.re : move === 0 ? d.same : move > 0 ? d.up(move) : d.down(-move));

/**
 * 카드 하나의 글. title은 카드 제목(앞에 아이콘), head는 제목 뒤 같은 줄의 값(1위 곡, 성향 이름 등), lines는 그 아래 줄, thumbnail은 장의 첫 카드일 때 옆에 붙일 앨범 아트.
 * 제목이 없으면 lines만(청취 시간 카드)
 */
type Block = { title: string | null; icon: IconKey | null; head: string | null; lines: string[]; thumbnail?: string | null };

/** 카드 글을 만드는 재료: 문구(근거 문장은 대시보드와 같은 recapCards), 패널 상태 */
type Ctx = { T: BotText; d: DetailText; C: BotText["recapCards"]["cards"]; view: RecapView };

// 글의 단계: 장 이름(맨 위 제목 하나, 아이콘) > 카드 제목(아이콘과 굵은 글씨, 모든 카드가 같은 모양) > 보통 글. 카드 제목을 작은 글씨로 두면 앞 카드의 덧말처럼 붙어 보이고,
// 글 중간의 제목(###)은 디스코드가 위에 큰 여백을 붙여 카드 제목과 값 사이가 벌어진다. 그래서 주인공 값은 카드 제목 뒤 같은 줄에 둔다
const bold = (title: string) => `**${title}**`;
// 순위 목록: 제목 아래 한 줄에 하나
const listBlock = (title: string, key: IconKey, rows: string[]): Block => ({ title, icon: key, head: null, lines: rows });
// 짧은 목록: 제목(뒤에 개수 같은 덧말) 아래 한 줄에 쉼표로 잇는다(디스코드가 줄을 바꾼다)
const inlineBlock = (title: string, key: IconKey, items: string[], lead?: string): Block => ({ title, icon: key, head: lead ?? null, lines: [items.join(", ")] });
// 주인공 카드: 제목 뒤 같은 줄에 값, 그 아래 근거 한 줄(빈 것은 빼고 쉼표로 잇는다)
const heroBlock = (title: string, key: IconKey, name: string, facts: Array<string | null>, thumbnail?: string | null): Block => ({ title, icon: key, head: name, lines: [facts.filter(Boolean).join(", ")].filter(Boolean), thumbnail });

/** 블록을 글로. 장 이름과 같은 제목이면 제목을 되풀이하지 않고 값만 굵게(예: "함께 들은 시간" 장의 "함께 들은 시간" 카드) */
function textOf(b: Block, chapterName: string): string {
  if (!b.title) return b.lines.join("\n");
  const first = b.title === chapterName ? (b.head ? bold(b.head) : null) : `${b.icon ? `${icon(b.icon)} ` : ""}${bold(b.title)}${b.head ? ` ${b.head}` : ""}`;
  return [first, ...b.lines].filter(Boolean).join("\n");
}

type CardOfKind<K extends RecapCard["kind"]> = RecapCard & { kind: K };
type BlockMaker = { [K in RecapCard["kind"]]: (c: Ctx, card: CardOfKind<K>) => Block | null };

// 이전 같은 기간과 견준 한 줄(지난 기록이 없으면 null). 5% 안쪽 차이는 비슷하다고 본다
function compareLine({ T, C, view }: Ctx, now: number, was: number | undefined): string | null {
  if (!was) return null;
  const when = (view.ongoing ? T.recapCards.beforeSoFar : T.recapCards.before)[view.period.kind] ?? "";
  const ratio = now / was - 1;
  if (Math.abs(ratio) < 0.05) return C.total.same(when);
  return ratio > 0 ? C.total.more(when, percent(ratio)) : C.total.less(when, percent(-ratio));
}

// 장르, 연대의 비율 다섯(알 수 없음은 빼고 아는 것끼리)
function shares({ T, d }: Ctx, card: CardOfKind<"genres" | "decades">): string[] {
  const known = card.shares.shares.filter((s) => s.heardMs > 0);
  const total = known.reduce((n, s) => n + s.heardMs, 0) || 1;
  const label = (key: string) => (card.kind === "genres" ? (T.recapCard.genres[key] ?? key) : d.decade(key));
  return [...known]
    .sort((a, b) => b.heardMs - a.heardMs)
    .slice(0, 5)
    .map((s) => d.part(label(s.key), percent(s.heardMs / total)));
}

const ranks = (c: Ctx, card: CardOfKind<"songs" | "artists">) => card.entries.map((e, i) => c.d.rank(i + 1, nameOf(c.T, c.d, e, card.kind === "songs" ? "song" : "artist"), e.plays, moveOf(c.d, e)));
const names = (c: Ctx, entries: RecapEntry[], as: "song" | "artist") => entries.map((e) => nameOf(c.T, c.d, e, as));
const count = (n: number) => n.toLocaleString("en-US");

// 카드 종류별 글(장이 상세 보기에서 쓰지 않는 요약 카드는 null). 순위 목록 말고는 짧게 한두 줄로
const BLOCKS: BlockMaker = {
  total: (c, card) => ({
    title: null,
    icon: null,
    head: null,
    lines: [bold(c.d.heard(card.heardMs)), c.d.totals(card.plays, card.days, card.longestStreak), [compareLine(c, card.heardMs, card.before?.heardMs), card.first ? c.C.total.firstOf(nameOf(c.T, c.d, card.first.entry, "song"), c.d.date(card.first.at, c.view.timeZone)) : null].filter(Boolean).join(". ")].filter(Boolean),
    thumbnail: card.first?.entry.thumbnail ?? null,
  }),
  topSong: (c, card) => heroBlock(c.C.topSong.title, "recap_top", nameOf(c.T, c.d, card.entry, "song"), [c.d.times(card.entry.plays), c.d.share(percent(card.share)), card.bestDay ? c.d.bestDay(c.d.date(card.bestDay.day * DAY_MS, "UTC"), card.bestDay.plays) : null], card.entry.thumbnail),
  topArtist: (c, card) => heroBlock(c.C.topArtist.title, "recap_top", nameOf(c.T, c.d, card.entry, "artist"), [c.d.times(card.entry.plays), c.d.share(percent(card.share)), card.topMonths ? c.C.topArtist.months(String(card.topMonths)) : null], card.entry.thumbnail),
  songs: (c, card) => listBlock(c.C.songs, "stats", ranks(c, card)),
  artists: (c, card) => listBlock(c.C.artists, "stats", ranks(c, card)),
  channels: (c, card) =>
    listBlock(
      c.C.channels,
      "recap_channel",
      card.entries.map((e, i) => c.d.byTime(i + 1, nameOf(c.T, c.d, e, "channel"), e.heardMs)),
    ),
  broadcasts: (c, card) =>
    listBlock(
      c.C.broadcasts,
      "recap_broadcast",
      card.entries.map((e, i) => c.d.byTime(i + 1, nameOf(c.T, c.d, e, "broadcast"), e.heardMs)),
    ),
  mine: (c, card) => inlineBlock(c.C.mine, "person", names(c, card.entries, "song")),
  autoplayFound: (c, card) => inlineBlock(c.C.autoplayFound.title, "autoplay", names(c, card.entries, "song")),
  newSongs: (c, card) => inlineBlock(c.C.newSongs.title, "recap_new", names(c, card.entries, "song")),
  newArtists: (c, card) => inlineBlock(c.C.newArtists.title, "recap_new", names(c, card.entries, "artist")),
  onlyOnce: (c, card) => inlineBlock(c.C.onlyOnce.title, "recap_once", names(c, card.entries, "song"), c.C.onlyOnce.count(count(card.count))),
  faded: (c, card) =>
    inlineBlock(
      c.C.faded.title,
      "recap_faded",
      card.entries.map((e) => `${escapeMd(clip(e.title))} (${c.C.faded.rank(c.T.recapCards.before[c.view.period.kind] ?? "", e.rank)})`),
    ),
  artistMonths: (c, card) =>
    inlineBlock(
      c.C.artistMonths.title,
      "recap_months",
      card.months.filter((m) => m.artist).map((m) => c.d.monthRow(m.m, escapeMd(clip(m.artist ?? "")))),
    ),
  genres: (c, card) => inlineBlock(c.C.genres, "recap_genre", shares(c, card)),
  decades: (c, card) => inlineBlock(c.C.decades, "recap_decade", shares(c, card)),
  personality: (c, card) => {
    const evidence = card.type !== "even" && card.value !== null ? (c.C.personality.evidence[card.type]?.(percent(card.value)) ?? null) : null;
    return heroBlock(c.C.personality.title, "recap_mood", c.C.personality.names[card.type] ?? card.type, [evidence]);
  },
  busiest: (c, card) => heroBlock(c.C.busiest.title, "recap_day", `${c.d.date(card.day * DAY_MS, "UTC")}, ${c.d.hour(card.hour)}, ${c.C.busiest.people(count(card.people))}`, [card.song ? `${c.C.busiest.song}: ${nameOf(c.T, c.d, card.song, "song")}` : null], card.song?.thumbnail ?? null),
  milestones: (c, card) =>
    inlineBlock(
      c.C.milestones.title,
      "recap_milestone",
      card.items.map((m) => `${c.C.milestones.what[m.what]?.(count(m.value)) ?? m.what} (${c.d.date(m.at, c.view.timeZone)})`),
    ),
  together: (c, card) => heroBlock(c.C.together.title, "recap_together", c.d.span(card.togetherMs), [c.C.together.share(percent(card.share))]),
  awards: (c, card) =>
    listBlock(
      c.C.awards.titles[c.view.period.kind] ?? c.C.awards.title,
      "recap_award",
      card.awards.map((a) => c.d.item(`${c.C.awards.names[a.kind] ?? a.kind}: ${nameOf(c.T, c.d, a.entry, "song")} (${c.C.awards.value[a.kind]?.(count(a.value)) ?? String(a.value)})`)),
    ),
  summary: () => null,
};

/** 장 이름 앞의 아이콘 */
const CHAPTER_ICON: Partial<Record<ChapterKind, IconKey>> = { intro: "time", songs: "music", artists: "artist", facets: "recap_genre", broadcasts: "recap_broadcast", habits: "recap_habits", together: "recap_together" };

// 장 하나의 블록들(카드 차례)
function blocksOf(c: Ctx, chapter: RecapChapter): Block[] {
  const make = BLOCKS as Record<string, (c: Ctx, card: RecapCard) => Block | null>;
  return chapter.cards.map((card) => make[card.kind]?.(c, card) ?? null).filter((b): b is Block => b !== null);
}

// 기간 종류 버튼: 지금 종류는 채운 버튼(누를 수 없다)
function kindButtons(t: PanelText, view: RecapView): ButtonBuilder[] {
  return RECAP_KINDS.map((kind) =>
    new ButtonBuilder()
      .setCustomId(customId(RECAP, "kind", view.scope, view.mode, kind, recapKey(view.period)))
      .setLabel(t.kinds[kind])
      .setStyle(kind === view.period.kind ? ButtonStyle.Primary : ButtonStyle.Secondary)
      .setDisabled(kind === view.period.kind),
  );
}

const periodMenu = (t: PanelText, view: RecapView) =>
  new StringSelectMenuBuilder()
    .setCustomId(customId(RECAP, "period", view.scope, view.mode))
    .setPlaceholder(t.periodPlaceholder)
    .addOptions(view.choices.map((p) => ({ label: periodName(t, p), value: recapKey(p), default: recapKey(p) === recapKey(view.period) })));

const button = (id: string, label: string, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);

const present = <T>(list: Array<T | null>): T[] => list.filter((x): x is T => x !== null);

// 서버 리캡과 내 리캡 바꾸기, 채널에 공유
function scopeButtons(t: PanelText, view: RecapView, opened: boolean): ButtonBuilder[] {
  const key = recapKey(view.period);
  const otherScope: RecapScope = view.scope === "guild" ? "me" : "guild";
  return present([view.canSwitch ? button(customId(RECAP, "scope", otherScope, view.mode, key), otherScope === "me" ? t.toMine : t.toGuild) : null, view.canShare && opened ? button(customId(RECAP, "share", view.scope, key), t.shareButton, ButtonStyle.Primary) : null]);
}

// 꺼진 내 기록 켜기. 누르면 /privacy에서 사용 설정을 누른 것처럼 이 메시지가 바뀐다(처음이면 만 14세 확인 화면). 확인 화면에서 취소하면 보던 리캡으로 돌아오도록 보기와 기간을 싣는다
const turnOnButton = (t: PanelText, view: RecapView) => (view.scope === "me" && !view.recording ? button(customId(PRIVACY, "on", "recap", view.mode, recapKey(view.period)), t.turnOn, ButtonStyle.Success) : null);

// 이미지와 상세 바꾸기(리캡이 열렸을 때)
const modeButton = (t: PanelText, view: RecapView) => {
  const otherMode: RecapMode = view.mode === "image" ? "detail" : "image";
  return button(customId(RECAP, "mode", view.scope, otherMode, recapKey(view.period)), otherMode === "detail" ? t.toDetail : t.toImage);
};

// 페이지 고르기 메뉴와 이전, 페이지 번호, 다음 버튼(상세 보기). 페이지 번호는 비활성 버튼이다
function chapterControls(d: DetailText, view: RecapView, pages: RecapChapter[], at: number) {
  const key = recapKey(view.period);
  const menu = new StringSelectMenuBuilder()
    .setCustomId(customId(RECAP, "chapter", view.scope, key))
    .setPlaceholder(d.chapterPlaceholder)
    .addOptions(pages.map((c, i) => ({ label: d.chapters[c.kind] ?? c.kind, value: c.kind, default: i === at })));
  const step = (action: "prev" | "next", to: RecapChapter | undefined) =>
    button(customId(RECAP, action, view.scope, to?.kind ?? "none", key), action === "prev" ? d.prev : d.next)
      .setEmoji(buttonEmoji(action === "prev" ? "page_prev" : "page_next"))
      .setDisabled(!to);
  const page = button(customId(RECAP, "page", view.scope, key), d.page(at + 1, pages.length)).setDisabled(true);
  return { menu, steps: [step("prev", pages[at - 1]), page, step("next", pages[at + 1])] };
}

const container = () => new ContainerBuilder().setAccentColor(resolveColor(colorOf("brand")));

// 상세 보기의 본문: 제목, 구분선, 장 이름과 첫 블록(앨범 아트가 있으면 옆에), 구분선, 나머지 블록. 페이지 번호는 페이지 칸의 버튼에 표시한다
function detailBody(c: Ctx, chapter: RecapChapter): ContainerBuilder {
  const t = c.T.recap.panel();
  const box = container();
  const name = c.d.chapters[chapter.kind] ?? chapter.kind;
  const [first, ...rest] = blocksOf(c, chapter).map((b) => ({ text: textOf(b, name), thumbnail: b.thumbnail }));
  const mark = CHAPTER_ICON[chapter.kind];
  const head = `### ${mark ? `${icon(mark)} ` : ""}${name}`;
  const heading = headingOf(t, c.view);
  box.addTextDisplayComponents(new TextDisplayBuilder().setContent(heading));
  box.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));
  if (first) {
    const art = discordArt.urlOf(first.thumbnail ?? null);
    const text = new TextDisplayBuilder().setContent(`${head}\n${first.text}`);
    if (art) box.addSectionComponents(new SectionBuilder().addTextDisplayComponents(text).setThumbnailAccessory(new ThumbnailBuilder().setURL(art)));
    else box.addTextDisplayComponents(text);
  } else box.addTextDisplayComponents(new TextDisplayBuilder().setContent(head));
  // 글 한도를 넘으면 뒤 카드를 덜어 낸다(이름 길이 상한으로 보통은 넘지 않는다)
  let room = PAGE_TEXT - heading.length - head.length - (first?.text.length ?? 0);
  const kept = rest.filter((b) => (room -= b.text.length + 2) >= 0);
  if (kept.length) {
    box.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));
    box.addTextDisplayComponents(new TextDisplayBuilder().setContent(kept.map((b) => b.text).join("\n\n")));
  }
  return box;
}

// 이미지 보기: 제목, 구분선, 이미지만. 채널에 올린 서버 리캡은 집계한 채널의 기준을 작게 붙인다
function imageBody(t: PanelText, view: RecapView, files: Attachment[], note: string | null): ContainerBuilder {
  const box = container().addTextDisplayComponents(new TextDisplayBuilder().setContent(headingOf(t, view)));
  box.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));
  const images = (view.images ?? []).slice(0, IMAGE_FILES.length);
  images.forEach((image, i) => {
    const name = IMAGE_FILES[i] as string;
    files.push({ attachment: image, name });
    box.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${name}`).setDescription(i === 0 ? t.imageAlt : t.listAlt)));
  });
  if (view.shared && note) box.addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${note}`));
  return box;
}

// 열리지 않은 리캡의 안내: 더 들어야 하는 시간, 꺼진 서버 기록을 켜는 명령, 내 기록이 무엇을 남기는지(켜기 버튼은 조작 칸에)
function closedNote(T: BotText, view: RecapView): string {
  const t = T.recap.panel();
  if (view.recording) return `${t.closed}\n${t.need(view.recap.needMs)}`;
  return view.scope === "guild" ? t.guildOff(commandMention("setting", view.guildId)) : `${t.meOff}\n${T.privacy.panel().about}`;
}
const closedBody = (T: BotText, view: RecapView) => container().addTextDisplayComponents(new TextDisplayBuilder().setContent(`${headingOf(T.recap.panel(), view)}\n${closedNote(T, view)}`));

// 메시지 맨 위의 제목(누구의 어느 기간 리캡)
const headingOf = (t: PanelText, view: RecapView) => `### ${icon("recap")} ${t.heading(view.scope, escapeMd(view.name), periodName(t, view.period), view.ongoing)}`;

type Row = ActionRowBuilder<ButtonBuilder> | ActionRowBuilder<StringSelectMenuBuilder>;
/** 조작 칸 하나(버튼이나 메뉴 줄과 작은 글, 놓는 차례대로) */
type Section = Array<Row | TextDisplayBuilder>;
const buttonRow = (buttons: ButtonBuilder[]) => (buttons.length ? new ActionRowBuilder<ButtonBuilder>().addComponents(buttons) : null);

// 조작 칸들. 상세 보기면 페이지 칸(장 메뉴, 이전, 페이지 번호, 다음(장이 둘 이상일 때), 범위 바꾸기, 채널에 공유, 맨 아래 작은 글(small)), 기록이 켜져 있으면 기간 칸, 마지막에 보기 칸.
// 한 줄의 버튼은 디스코드 한도인 다섯 개까지(이전, 페이지 번호, 다음, 범위, 공유 또는 보기, 범위, 공유, 대시보드의 네 개)
function controlSections(T: BotText, view: RecapView, opened: boolean, detail: { pages: RecapChapter[]; at: number } | null, small: string[]): Section[] {
  const t = T.recap.panel();
  const page = view.scope === "guild" && view.guildId ? `servers/${view.guildId}/recap` : "me/recap";
  const more = view.recording ? dashboardPageButton(t.more, `${page}?period=${encodeURIComponent(recapKey(view.period))}`) : null;
  const scope = scopeButtons(t, view, opened);
  const sections: Section[] = [];
  if (detail) {
    const paging = detail.pages.length > 1 ? chapterControls(T.recap.detail(), view, detail.pages, detail.at) : null;
    sections.push(present<Row | TextDisplayBuilder>([paging ? new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(paging.menu) : null, buttonRow([...(paging?.steps ?? []), ...scope]), small.length ? new TextDisplayBuilder().setContent(small.join("\n")) : null]));
  }
  if (view.recording) sections.push([new ActionRowBuilder<ButtonBuilder>().addComponents(kindButtons(t, view)), new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(periodMenu(t, view))]);
  const last = buttonRow(present([opened ? modeButton(t, view) : null, ...(detail ? [] : scope), turnOnButton(t, view), more]));
  if (last) sections.push([last]);
  return sections.filter((s) => s.length);
}

// 본문 아래 조작 칸. 칸마다 위에 보이는 구분선을 긋는다
function addControls(box: ContainerBuilder, sections: Section[]): void {
  for (const section of sections) {
    box.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));
    for (const part of section) {
      if (part instanceof TextDisplayBuilder) box.addTextDisplayComponents(part);
      else box.addActionRowComponents(part as ActionRowBuilder<ButtonBuilder>);
    }
  }
}

/** 패널과 첨부(이미지 보기의 가로 리캡 이미지) */
function recapPanel(T: BotText, view: RecapView): { view: ContainerBuilder; files: Attachment[] } {
  const t = T.recap.panel();
  const note = view.scope === "guild" && view.recording ? (view.shared ? t.sharedOnly : t.visibleOnly) : null;
  const opened = view.recording && view.recap.opened;
  const files: Attachment[] = [];
  const pages = pagesOf(view.recap);
  const at = Math.max(
    0,
    pages.findIndex((c) => c.kind === view.chapter),
  );
  const detail = opened && view.mode === "detail" && pages.length ? { pages, at } : null;
  const c: Ctx = { T, d: T.recap.detail(), C: T.recapCards.cards, view };
  let box: ContainerBuilder;
  if (!opened) box = closedBody(T, view);
  else if (detail) box = detailBody(c, pages[at] as RecapChapter);
  else box = imageBody(t, view, files, note);
  // 상세 보기의 작은 글: 집계 안내(첫 페이지만)
  const small = detail && at === 0 && note ? [`-# ${note}`] : [];
  if (view.shared) {
    if (small.length) box.addTextDisplayComponents(new TextDisplayBuilder().setContent(small.join("\n")));
    return { view: box, files };
  }
  addControls(box, controlSections(T, view, opened, detail, small));
  return { view: box, files };
}

export { recapPanel, periodName, pagesOf, IMAGE_FILES };
export type { RecapView, RecapScope, RecapMode };
