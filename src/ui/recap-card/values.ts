// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 리캡 카드에 들어갈 값을 리캡에서 고른다: 기간, 청취 시간, 많이 들은 곡 다섯(1위 곡이 맨 앞, 앨범 아트를 받을 줄), 가수 다섯, 1위 장르, 성향, 곡 목록이 없을 때 큰 칸에 넣을 항목,
// 배경(고른 것)과 색 체계 변형(리캡 주인과 기간으로 정해진다), 기준 색상 후보. 이미지는 받지 않는다(호출하는 쪽이 arts, extraArts의 주소로 받는다)

import type { Recap } from "../../rules/listening-recap.ts";
import { recapCardContent } from "../../rules/recap-card-content.ts";
import { recapKey, type RecapPeriod } from "../../rules/local-clock.ts";
import { lookKey, storyScheme, type CardStyle } from "../../rules/recap-look.ts";
import type { Language } from "../../rules/languages.ts";
import { sharedTextFor } from "../text/shared.ts";
import { colorOf } from "../colors.ts";
import type { RecapCardData } from "./draw.ts";

/** 이름 하나의 글자 수 상한. 카드 칸은 이보다 훨씬 짧아 넘는 것은 어차피 잘린다(아주 긴 이름을 그리기와 기억 열쇠에 담지 않게) */
const NAME_MAX = 120;
const clip = (s: string) => [...s].slice(0, NAME_MAX).join("");
const clipOrNull = (s: string | null) => (s === null ? null : clip(s));

/**
 * 리캡 카드에 넣을 값. name은 서버 이름, owner는 채널에 올린 개인 리캡의 주인 이름, ownerId는 무늬를 정하는 리캡 주인(서버 리캡은 서버 id, 내 리캡은 사람 id),
 * style은 배경(없으면 대표 색), brand는 카드 아래의 서명(봇 이름, 없으면 서명 생략), brandArt는 서명 옆 봇 아바타 주소(디스코드 CDN)
 */
type RecapCardInput = { recap: Recap; scope: "guild" | "me"; name: string | null; owner: string | null; ownerId: string; period: RecapPeriod; ongoing: boolean; language: Language; style?: CardStyle; brand?: string | null; brandArt?: string | null };

/** 그릴 값(이미지 빼고)과 이미지를 받을 주소(arts는 곡 줄마다, artistArts는 가수 줄마다, extraArts는 rules/recap-card-content의 것, brandArt는 봇 아바타, 없으면 null). 열리지 않은 리캡이면 null */
function recapCardValues(input: RecapCardInput): { values: Omit<RecapCardData, "arts" | "extraArts" | "artistArts" | "brandArt">; arts: Array<string | null>; extraArts: Array<string | null>; artistArts: Array<string | null>; brandArt: string | null } | null {
  const content = recapCardContent(input.recap);
  if (!content) return null;
  const { summary, songs, artists, genre, genrePlays, lead } = content;
  const labels = sharedTextFor(input.language).labels;
  return {
    values: {
      language: input.language,
      scope: input.scope,
      name: input.name,
      owner: input.owner,
      period: input.period,
      ongoing: input.ongoing,
      heardMs: summary.heardMs,
      plays: summary.plays,
      days: summary.days,
      songs: songs.map((e) => ({ title: clip(labels.songTitle(e.title)), artist: clipOrNull(e.artists?.[0] ?? e.uploader ?? null) })),
      artists: artists.map((e) => clip(e.title ?? "")),
      genre,
      genrePlays,
      personality: summary.personality,
      lead: lead ? { kind: lead.kind, name: clip(lead.kind === "artist" ? (lead.entry.title ?? "") : labels.songTitle(lead.entry.title)), sub: lead.kind === "song" ? clipOrNull(lead.entry.artists?.[0] ?? lead.entry.uploader ?? null) : null } : null,
      style: input.style ?? "art",
      brand: input.brand ?? null,
      brandColor: colorOf("brand"),
      scheme: storyScheme(lookKey(input.scope, input.ownerId, recapKey(input.period))),
    },
    arts: songs.map((e) => e.thumbnail ?? null),
    artistArts: artists.map((e) => e.thumbnail ?? null),
    extraArts: content.extraArts,
    brandArt: input.brandArt ?? null,
  };
}

export { recapCardValues };
export type { RecapCardInput };
