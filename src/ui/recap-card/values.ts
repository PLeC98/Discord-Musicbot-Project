// 리캡 카드에 들어갈 값을 리캡에서 고른다: 기간, 들은 시간, 많이 들은 곡 다섯(1위 곡이 맨 앞, 앨범아트를 받을 줄), 가수 다섯, 1위 장르, 성향, 1위 방송,
// 바탕(고른 것)과 무늬(리캡 주인과 기간으로 정해진다), 색의 씨앗 후보. 그림은 받지 않는다(부르는 쪽이 arts, extraArts의 주소로 받는다)

import { cardOf, type Recap } from "../../rules/listening-recap.ts";
import { recapKey, type RecapPeriod } from "../../rules/local-clock.ts";
import { cardScene, lookKey, storyScheme, type CardStyle } from "../../rules/recap-look.ts";
import type { Language } from "../../rules/languages.ts";
import { sharedTextFor } from "../text/shared.ts";
import { colorOf } from "../colors.ts";
import type { RecapCardData } from "./draw.ts";

/** 카드 목록의 줄 수 */
const LIST = 5;
/** 이름 하나의 글자 수 상한. 카드 칸은 이보다 훨씬 짧아 넘는 것은 어차피 잘린다(아주 긴 이름을 그리기와 기억 열쇠에 싣지 않게) */
const NAME_MAX = 120;
const clip = (s: string) => [...s].slice(0, NAME_MAX).join("");
const clipOrNull = (s: string | null) => (s === null ? null : clip(s));

/**
 * 리캡 카드에 들어갈 것. name은 서버 이름, owner는 채널에 올린 개인 리캡의 주인 이름, ownerId는 무늬를 정하는 리캡 주인(서버 리캡은 서버 id, 내 리캡은 사람 id),
 * style은 바탕(없으면 대표 색), brand는 카드 아래의 서명(봇 이름, 모르면 없이)
 */
type RecapCardInput = { recap: Recap; scope: "guild" | "me"; name: string | null; owner: string | null; ownerId: string; period: RecapPeriod; ongoing: boolean; language: Language; style?: CardStyle; brand?: string | null };

// 많이 들은 곡 다섯: 1위 곡이 맨 앞, 이어 순위 목록에서 1위 곡을 뺀 것
function songsOf(recap: Recap) {
  const top = cardOf(recap, "topSong")?.entry ?? null;
  const ranked = cardOf(recap, "songs")?.entries ?? [];
  return [...(top ? [top] : []), ...ranked.filter((e) => e.key !== top?.key)].slice(0, LIST);
}

/** 곡 그림 말고 색을 뽑을 그림의 수(1위 방송 하나와 리캡의 다른 그림) */
const EXTRA_ARTS = 3;

// 곡 그림이 없을 때 쓸 그림: 첫 칸은 1위 방송(없으면 null, 큰 칸에 쓴다), 이어 리캡의 다른 줄의 그림(곡 그림과 겹치지 않게)
function extraArtsOf(recap: Recap, summary: { topBroadcast: { thumbnail: string | null } | null }, songArts: Array<string | null>): Array<string | null> {
  const seen = new Set(songArts.filter((a): a is string => a !== null));
  const broadcast = summary.topBroadcast?.thumbnail ?? null;
  if (broadcast) seen.add(broadcast);
  const others: string[] = [];
  for (const card of recap.chapters.flatMap((c) => c.cards)) {
    if (!("entries" in card) || !Array.isArray(card.entries)) continue;
    for (const e of card.entries as Array<{ thumbnail: string | null }>) {
      if (others.length >= EXTRA_ARTS - 1) break;
      if (e.thumbnail && !seen.has(e.thumbnail)) {
        seen.add(e.thumbnail);
        others.push(e.thumbnail);
      }
    }
  }
  return [broadcast, ...others];
}

/** 그릴 값(그림 빼고)과 그림을 받을 주소(arts는 곡 줄마다, extraArts는 extraArtsOf, 없으면 null). 열리지 않은 리캡이면 null */
function recapCardValues(input: RecapCardInput): { values: Omit<RecapCardData, "arts" | "extraArts">; arts: Array<string | null>; extraArts: Array<string | null> } | null {
  const summary = cardOf(input.recap, "summary");
  if (!input.recap.opened || !summary) return null;
  const labels = sharedTextFor(input.language).labels;
  const songs = songsOf(input.recap);
  const genre = cardOf(input.recap, "genres")?.shares.shares.find((s) => s.heardMs > 0)?.key ?? null;
  return {
    values: {
      language: input.language,
      scope: input.scope,
      name: input.name,
      owner: input.owner,
      period: input.period,
      ongoing: input.ongoing,
      heardMs: summary.heardMs,
      songs: songs.map((e) => ({ title: clip(labels.songTitle(e.title)), artist: clipOrNull(e.artists?.[0] ?? e.uploader ?? null) })),
      artists: (cardOf(input.recap, "artists")?.entries ?? []).slice(0, LIST).map((e) => clip(e.title ?? "")),
      genre,
      personality: summary.personality,
      topBroadcast: summary.topBroadcast ? clip(labels.songTitle(summary.topBroadcast.title)) : null,
      style: input.style ?? "art",
      brand: input.brand ?? null,
      brandColor: colorOf("brand"),
      scheme: storyScheme(lookKey(input.scope, input.ownerId, recapKey(input.period))),
      scene: cardScene(lookKey(input.scope, input.ownerId, recapKey(input.period))),
    },
    arts: songs.map((e) => e.thumbnail ?? null),
    extraArts: extraArtsOf(
      input.recap,
      summary,
      songs.map((e) => e.thumbnail ?? null),
    ),
  };
}

export { recapCardValues };
export type { RecapCardInput };
