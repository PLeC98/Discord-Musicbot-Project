// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 리캡 카드(요약 한 장)에 무엇이 들어가는가: 많이 들은 곡과 가수 다섯씩, 1위 장르, 숫자 칸, 큰 이미지와 주변 이미지를 어느 이미지로 채우는가.
// 봇이 그리는 카드 이미지(ui/recap-card)와 대시보드 이야기의 끝 페이지가 같은 값을 쓴다. 대시보드가 import하므로 집계 모듈을 끌어오지 않게 리캡의 타입만 읽는다

import type { Recap, RecapCard, RecapEntry } from "./listening-recap.ts";

/** 목록 한 열의 줄 수 */
const CARD_LIST = 5;
/** 주변 이미지의 상한 */
const ORBIT_MAX = 2;

// 종류 여럿이 한 모양을 함께 쓰는 카드(songs | artists 등)도 좁혀지게 Extract 가 아니라 교차로
type CardOf<K extends RecapCard["kind"]> = RecapCard & { kind: K };
const cardIn = <K extends RecapCard["kind"]>(recap: Recap, kind: K) => recap.chapters.flatMap((c) => c.cards).find((c) => c.kind === kind) as CardOf<K> | undefined;

/** 카드에 넣을 값. 열리지 않은 리캡이면 null */
type RecapCardContent = {
  summary: CardOf<"summary">;
  /** 많이 들은 곡(1위 곡이 맨 앞) */
  songs: RecapEntry[];
  artists: RecapEntry[];
  genre: string | null;
  /** 가장 많이 들은 장르의 재생 수 */
  genrePlays: number;
  /**
   * 곡 목록이 비었을 때 큰 칸에 넣을 항목: 1위 곡(재생 수가 목록 기준에 못 미쳐도 요약의 1위), 없으면 1위 방송, 그것도 없으면 1위 가수.
   * 곡 목록이 있으면 null(큰 칸은 songs의 첫 줄)
   */
  lead: { kind: "song" | "broadcast" | "artist"; entry: RecapEntry } | null;
  /** 곡 앨범 아트가 없을 때 쓸 이미지: 첫 칸은 lead의 이미지(곡 목록이 있으면 1위 방송, 없으면 null), 그다음은 리캡의 다른 줄 이미지(곡 앨범 아트와 겹치지 않게) */
  extraArts: Array<string | null>;
};

// 곡 앨범 아트가 없을 때 쓸 이미지: 첫 칸은 first(없으면 null), 그다음은 리캡의 다른 줄 이미지(곡 앨범 아트와 겹치지 않게)
function extraArtsOf(recap: Recap, songs: RecapEntry[], first: string | null): Array<string | null> {
  const seen = new Set(songs.flatMap((e) => (e.thumbnail ? [e.thumbnail] : [])));
  if (first) seen.add(first);
  const entries = recap.chapters.flatMap((c) => c.cards).flatMap((card) => ("entries" in card && Array.isArray(card.entries) ? (card.entries as Array<{ thumbnail?: string | null }>) : []));
  const others: string[] = [];
  for (const e of entries) {
    if (others.length >= ORBIT_MAX) break;
    if (!e.thumbnail || seen.has(e.thumbnail)) continue;
    seen.add(e.thumbnail);
    others.push(e.thumbnail);
  }
  return [first, ...others];
}

// 곡 목록이 없을 때 큰 칸에 넣을 항목: 1위 곡, 1위 방송, 1위 가수 순
function leadOf(summary: CardOf<"summary">): RecapCardContent["lead"] {
  if (summary.topSong) return { kind: "song", entry: summary.topSong };
  if (summary.topBroadcast) return { kind: "broadcast", entry: summary.topBroadcast };
  return summary.topArtist ? { kind: "artist", entry: summary.topArtist } : null;
}

// 많이 들은 곡: 1위 곡을 맨 앞에 두고 목록의 나머지를 뒤에 잇는다(겹치지 않게)
function songsOf(recap: Recap): RecapEntry[] {
  const top = cardIn(recap, "topSong")?.entry ?? null;
  const ranked = cardIn(recap, "songs")?.entries ?? [];
  return [...(top ? [top] : []), ...ranked.filter((e) => e.key !== top?.key)].slice(0, CARD_LIST);
}

// 가장 많이 들은 장르와 그 재생 수(장르가 없으면 null, 0)
function genreOf(recap: Recap): { genre: string | null; genrePlays: number } {
  const top = cardIn(recap, "genres")?.shares.shares.find((s) => s.heardMs > 0);
  return { genre: top?.key ?? null, genrePlays: top?.plays ?? 0 };
}

function recapCardContent(recap: Recap): RecapCardContent | null {
  const summary = cardIn(recap, "summary");
  if (!recap.opened || !summary) return null;
  const songs = songsOf(recap);
  const artists = (cardIn(recap, "artists")?.entries ?? []).slice(0, CARD_LIST);
  const lead = songs.length ? null : leadOf(summary);
  const first = lead ? (lead.entry.thumbnail ?? null) : (summary.topBroadcast?.thumbnail ?? null);
  return { summary, songs, artists, ...genreOf(recap), lead, extraArts: extraArtsOf(recap, songs, first) };
}

/**
 * 큰 칸과 주변 이미지. songArts는 곡 줄마다, extraArts는 recapCardContent의 것(그리는 쪽은 받지 못한 이미지를 null로 바꿔 넘긴다).
 * 큰 칸은 1위 곡 앨범 아트(곡 목록이 없으면 lead의 이미지), 주변은 나머지 곡 앨범 아트, 모자라면 리캡의 다른 이미지
 */
function cardArts<T>(songArts: Array<T | null>, extraArts: Array<T | null>, hasSongs: boolean): { hero: T | null; around: T[] } {
  const hero = hasSongs ? (songArts[0] ?? null) : (extraArts[0] ?? null);
  const around = [...(hasSongs ? songArts.slice(1) : songArts), ...extraArts.slice(1)].filter((art): art is T => art !== null).slice(0, ORBIT_MAX);
  return { hero, around };
}

/** 기준 색상을 뽑을 이미지: 곡 앨범 아트, 이어 다른 이미지 중 처음 있는 것(그리는 쪽은 받지 못한 이미지를 null로 넘긴다) */
const seedArtOf = <T>(songArts: Array<T | null>, extraArts: Array<T | null>): T | null => [...songArts, ...extraArts].find((art): art is T => art !== null) ?? null;

/** 숫자 칸 하나: 항목(총 청취 시간, 가장 많이 들은 장르, 재생), 표시할 값과 단위, 값 아래 덧붙임(일, 시간, 분, 재생 수, 들은 날) */
type CardStatKind = "heard" | "genre" | "plays";
type CardStatSub = { kind: "duration"; days: number; hours: number; minutes: number } | { kind: "times"; count: number } | { kind: "days"; count: number };
type CardStatValue = { kind: CardStatKind; value: string; times: boolean; sub: CardStatSub | null };

/**
 * 숫자 칸: 총 청취 시간(분, 아래에 일, 시간, 분), 그다음 가장 많이 들은 장르(아래에 그 장르의 재생 수), 장르가 없으면 재생 수(아래에 들은 날).
 * genreName은 장르 그룹의 표시 이름
 */
function cardStats(input: { heardMs: number; plays: number; days: number; genre: string | null; genrePlays: number }, genreName: (key: string) => string): CardStatValue[] {
  const total = Math.round(input.heardMs / 60_000);
  const heard: CardStatValue = { kind: "heard", value: total.toLocaleString("en-US"), times: false, sub: total >= 60 ? { kind: "duration", days: Math.floor(total / 1440), hours: Math.floor((total % 1440) / 60), minutes: total % 60 } : null };
  if (input.genre) return [heard, { kind: "genre", value: genreName(input.genre), times: false, sub: input.genrePlays > 0 ? { kind: "times", count: input.genrePlays } : null }];
  if (input.plays > 0) return [heard, { kind: "plays", value: input.plays.toLocaleString("en-US"), times: true, sub: input.days > 0 ? { kind: "days", count: input.days } : null }];
  return [heard];
}

export { CARD_LIST, ORBIT_MAX, cardArts, cardStats, recapCardContent, seedArtOf };
export type { CardStatKind, CardStatSub, CardStatValue, RecapCardContent };
