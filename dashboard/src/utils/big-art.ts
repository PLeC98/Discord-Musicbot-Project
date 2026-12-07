// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 큰 칸에 그릴 곡 앨범 아트. 곡의 앨범 아트 주소는 작은 칸용(유튜브 320×180, rules/track-art)이라 큰 칸에 그대로 쓰면 늘려 그린다.
// 출처가 더 큰 이미지를 주면 그것을 쓴다(large: 유튜브 1280×720, standard: 480×360). 유튜브는 큰 이미지가 없는 영상(옛 영상)에
// 120×90 대체 이미지를 주므로, 받아 보고 그렇거나 못 불러오면 그 주소를 기억해 두고 standard, 지금 주소 차례로 돌아간다.
// 기억은 화면 전체가 같이 쓴다(옆 카드에서 확인한 것을 가운데 카드가 다시 시도하지 않게).

import { reactive } from "vue";
import { artOf, type ArtSize } from "../../../src/rules/track-art.ts";

type BigSize = Exclude<ArtSize, "small">;

// 큰 이미지가 없다고 확인된 주소
const missing = reactive(new Set<string>());
// 이보다 좁으면 대체 이미지다
const PLACEHOLDER_MAX = 200;

/** 큰 칸에 그릴 주소. 없으면 null */
function bigArt(url: string | null | undefined, size: BigSize): string | null {
  if (!url) return null;
  const tries: BigSize[] = size === "large" ? ["large", "standard"] : ["standard"];
  for (const one of tries) {
    const big = artOf(url, one);
    if (big && big !== url && !missing.has(big)) return big;
  }
  return url;
}

/**
 * <img> 의 load, error에서 호출한다. url은 곡의 앨범 아트 주소(bigArt에 넘긴 것).
 * ok: 그렸다. retry: 큰 이미지가 대체 이미지이거나 못 불러와 기억했다(bigArt가 다음 주소를 준다). broken: 원래 주소도 못 불러왔다
 */
function noteArt(event: Event, url: string | null | undefined): "ok" | "retry" | "broken" {
  const img = event.target as HTMLImageElement;
  const shown = img.getAttribute("src");
  if (!shown || shown === url) return event.type === "error" ? "broken" : "ok";
  if (event.type === "load" && img.naturalWidth >= PLACEHOLDER_MAX) return "ok";
  missing.add(shown);
  return "retry";
}

export { bigArt, noteArt };
export type { BigSize };
