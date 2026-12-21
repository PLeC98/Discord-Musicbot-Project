// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 요약 카드 묶음의 카드마다 색을 뽑을 기준 색. 결산 카드는 봇이 그리는 이미지와 같게 1위 곡 그림에서 뽑고, 다른 카드는 앞 카드와 색조가 갈라지게 고른다.
// 1위 가수의 그림이 1위 곡 그림이면(내 리캡에 흔하다) 같은 그림에서 뽑아 묶음이 한 색이 된다.
// 그래서 카드에 실린 그림, 그다음 리캡에 실린 다른 곡 그림을 차례로 보며 앞 카드와 먼 색을 고르고, 먼 것이 없으면 앞 카드의 색조만 돌린다(채도를 올리면 원색처럼 튄다).
// 정체성 카드는 프로필 그림이 없으면 곡 그림을 빌리지 않고 계정(서버) ID로 정한 색을 쓴다(같은 사람은 늘 같은 색)

import { computed } from "vue";
import { Hct } from "@material/material-color-utilities";
import { useStoryPalette } from "../composables/story-palette.ts";
import { brandSeed } from "../theme/theme.ts";
import { seedOfText } from "../components/stage/stage-colors.ts";
import { recapCardContent, seedArtOf } from "../../../src/rules/recap-card-content.ts";
import type { Recap } from "../../../src/rules/listening-recap.ts";
import type { SummaryCard } from "./summary-cards.ts";

/** 이보다 채도가 낮은 색은 무채색으로 본다(카드 색 체계가 회색이 되는 경계) */
const GREY_CHROMA = 12;
/** 두 카드의 색조가 이만큼(도) 떨어져야 다른 색으로 보인다 */
const APART_DEG = 40;
/** 먼 그림이 없을 때 앞 카드에서 돌리는 색조(도) */
const TURN_DEG = 120;

function apart(a: number, b: number): boolean {
  const x = Hct.fromInt(a);
  const y = Hct.fromInt(b);
  const greyX = x.chroma < GREY_CHROMA;
  const greyY = y.chroma < GREY_CHROMA;
  if (greyX || greyY) return greyX !== greyY;
  const d = Math.abs(x.hue - y.hue) % 360;
  return Math.min(d, 360 - d) >= APART_DEG;
}

/**
 * cards와 같은 차례의 기준 색(결산 카드 칸은 결산 카드가 쓰는 색). 그림의 색을 뽑는 동안은 운영자 색으로 두었다가 뽑히면 다시 고른다.
 * faceKey: 정체성 카드의 주인(내 리캡은 계정 ID, 서버 리캡은 서버 ID). 프로필 그림이 없을 때 이것으로 색을 정한다
 */
export function useSummarySeeds(cards: () => SummaryCard[], recap: () => Recap | null, faceKey: () => string) {
  const palette = useStoryPalette(() => brandSeed.value);
  return computed(() => {
    const r = recap();
    const c = r ? recapCardContent(r) : null;
    const songArts = c ? c.songs.map((e) => e.thumbnail ?? null) : [];
    const extraArts = c ? c.extraArts : [];
    const used = [palette.seedFor(c ? seedArtOf(songArts, extraArts) : null)];
    const choose = (seeds: number[]) => {
      for (const seed of seeds) if (used.every((u) => apart(seed, u))) return seed;
      const last = Hct.fromInt(used.at(-1)!);
      return Hct.from((last.hue + TURN_DEG) % 360, last.chroma, last.tone).toInt();
    };
    return cards().map((card) => {
      if (card.kind === "recap") return used[0]!;
      const arts = card.kind === "tops" ? [...card.items.map((i) => i.art), ...songArts, ...extraArts] : [card.face];
      const seeds = arts.filter((a): a is string => Boolean(a)).map((a) => palette.seedFor(a));
      const seed = choose(card.kind === "identity" && !card.face ? [seedOfText(faceKey())] : seeds);
      used.push(seed);
      return seed;
    });
  });
}
