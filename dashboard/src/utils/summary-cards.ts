// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 요약 페이지의 카드 묶음에 무엇이 들어가는가: 결산(RecapCardFace), 1위 셋(가수, 곡, 장르), 정체성 순서. 데이터가 부족한 카드는 뺀다.
// 리캡과 덧붙인 집계(extras)만 읽는 순수 함수라 봇이 같은 카드를 그리게 되면 rules로 옮긴다

import type { Recap, RecapCard, RecapEntry } from "../../../src/rules/listening-recap.ts";
import type { RecapExtras } from "../../../src/rules/recap-extras.ts";

type CardOf<K extends RecapCard["kind"]> = RecapCard & { kind: K };
const cardIn = <K extends RecapCard["kind"]>(recap: Recap, kind: K) => recap.chapters.flatMap((c) => c.cards).find((c) => c.kind === kind) as CardOf<K> | undefined;

/** 1위 셋 카드의 한 줄. share: 들은 시간에서 차지한 비율(0 ~ 1), plays: 재생 수(곡만) */
export type TopItem = { kind: "song" | "artist" | "genre"; name: string; sub: string | null; art: string | null; plays: number | null; share: number | null };

/** 정체성 카드의 숫자 칸. value는 표시할 값(숫자는 쉼표를 넣는다), sub는 값 아래 덧붙임의 재료 */
export type IdentityStat = { kind: "era"; value: number } | { kind: "together"; share: number } | { kind: "busiest"; people: number; day: number } | { kind: "streak"; days: number } | { kind: "songs"; songs: number; artists: number };

export type SummaryCard = { kind: "recap" } | { kind: "tops"; items: TopItem[]; seed: string | null } | { kind: "identity"; face: string | null; stats: IdentityStat[] };

/** 1위 셋 카드는 셋 중 TOPS_MIN개, 정체성 카드는 숫자 칸이 STATS_MIN개 있어야 낸다. 정체성 숫자 칸은 STATS_MAX개까지 */
const TOPS_MIN = 2;
const STATS_MIN = 2;
const STATS_MAX = 4;
/** 연속으로 들은 날(일)이 이보다 짧으면 내세울 기록이 아니라 칸을 내지 않는다 */
const STREAK_MIN = 3;

const songOf = (e: RecapEntry) => e.artists?.[0] ?? e.uploader ?? null;

function topsOf(recap: Recap, extras: RecapExtras | null): TopItem[] {
  const items = [artistTop(recap, extras), songTop(recap), genreTop(recap, extras)];
  return items.filter((i): i is TopItem => i !== null);
}

function artistTop(recap: Recap, extras: RecapExtras | null): TopItem | null {
  const artist = cardIn(recap, "topArtist");
  if (!artist) return null;
  return { kind: "artist", name: artist.entry.title ?? "", sub: null, art: artist.entry.thumbnail ?? extras?.artists[artist.entry.key]?.arts[0] ?? null, plays: null, share: artist.share };
}

function songTop(recap: Recap): TopItem | null {
  const song = cardIn(recap, "topSong");
  return song ? { kind: "song", name: song.entry.title ?? "", sub: songOf(song.entry), art: song.entry.thumbnail ?? null, plays: song.entry.plays, share: null } : null;
}

function genreTop(recap: Recap, extras: RecapExtras | null): TopItem | null {
  const genre = cardIn(recap, "genres")?.shares.shares.find((s) => s.heardMs > 0);
  if (!genre) return null;
  const total = cardIn(recap, "total")?.heardMs ?? 0;
  const rep = extras?.genreSongs[genre.key];
  return { kind: "genre", name: genre.key, sub: rep?.title ?? null, art: rep?.thumbnail ?? null, plays: null, share: total > 0 ? genre.heardMs / total : null };
}

function identityStats(recap: Recap, extras: RecapExtras | null, guild: boolean): IdentityStat[] {
  const total = cardIn(recap, "total");
  const together = cardIn(recap, "together");
  const busiest = cardIn(recap, "busiest");
  const era: IdentityStat | null = extras?.era.median ? { kind: "era", value: extras.era.median } : null;
  const streak: IdentityStat | null = total && total.longestStreak >= STREAK_MIN ? { kind: "streak", days: total.longestStreak } : null;
  const withOthers: IdentityStat | null = together ? { kind: "together", share: together.share } : null;
  const crowd: IdentityStat | null = guild && busiest ? { kind: "busiest", people: busiest.people, day: busiest.day } : null;
  const songs: IdentityStat | null = extras && extras.counts.songs > 0 ? { kind: "songs", songs: extras.counts.songs, artists: extras.counts.artists } : null;
  const order = guild ? [era, withOthers, crowd, streak, songs] : [era, streak, withOthers, songs];
  return order.filter((s): s is IdentityStat => s !== null).slice(0, STATS_MAX);
}

/** 카드 묶음(보일 차례). face는 정체성 카드의 큰 그림(내 아바타나 서버 아이콘). 열리지 않은 리캡이면 빈 목록 */
export function summaryCards(recap: Recap, extras: RecapExtras | null, guild: boolean, face: string | null): SummaryCard[] {
  if (!recap.opened) return [];
  const out: SummaryCard[] = [{ kind: "recap" }];
  const items = topsOf(recap, extras);
  if (items.length >= TOPS_MIN) out.push({ kind: "tops", items, seed: items[0]?.art ?? null });
  const stats = identityStats(recap, extras, guild);
  if (stats.length >= STATS_MIN) out.push({ kind: "identity", face, stats });
  return out;
}
