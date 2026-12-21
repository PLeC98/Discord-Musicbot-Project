// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 큰 칸에 그릴 곡 앨범 아트. 곡의 앨범 아트 주소는 작은 칸용(유튜브 320×180, rules/track-art)이라 큰 칸에 그대로 쓰면 늘려 그린다.
// 출처가 더 큰 이미지를 주면 그것을 쓴다(large: 유튜브 1280×720, standard: 480×360). 유튜브는 큰 이미지가 없는 영상(옛 영상)에
// 120×90 대체 이미지를 주므로, 받아 보고 그렇거나 못 불러오면 그 주소를 기억해 두고 standard, 지금 주소 차례로 돌아간다.
// 기억은 화면 전체가 같이 쓴다(옆 카드에서 확인한 것을 가운데 카드가 다시 시도하지 않게).
// 사라진 영상(비공개, 삭제)은 원래 주소도 404와 함께 같은 대체 이미지를 주고, 브라우저는 정상 로드로 처리해 @error가 발생하지 않는다.
// 불러와 확인한 뒤 대체 이미지면 이미지 없음으로 돌린다(liveArt, seeArt).

import { inject, reactive, type InjectionKey } from "vue";
import { artOf, type ArtSize } from "../../../src/rules/track-art.ts";

type BigSize = Exclude<ArtSize, "small">;

// 큰 이미지가 없다고 확인된 주소
const missing = reactive(new Set<string>());
// 이보다 좁으면 대체 이미지다
const PLACEHOLDER_MAX = 200;
// 사라진 영상인지 판별할 주소: 원래 크기가 PLACEHOLDER_MAX보다 큰 유튜브 썸네일(default.jpg 같은 120×90 크기는 뺀다)
const YOUTUBE_THUMB = /^https:\/\/i\.ytimg\.com\/vi(?:_webp)?\/[\w-]+\/(?:(?:mq|hq|sd|maxres)default|hq720)\./;
// 확인한 유튜브 썸네일 주소: true면 사라진 영상이거나 불러오지 못했다
const gone = reactive(new Map<string, boolean>());
// 확인 중이거나 이미 확인한 주소(같은 주소를 두 번 요청하지 않게)
const asked = new Set<string>();

/**
 * 화면에 표시할 곡 앨범 아트 주소. 사라진 영상의 대체 이미지이거나 불러오지 못했으면 null(이미지 없음으로 그린다). 판정 전에는 주소 그대로이고 판정이 나면 다시 그린다.
 * ask: 판정 전이면 바로 불러와 확인한다. 미리 불러오지 않는 긴 목록은 false로 두고 <img>의 load에서 seeArt를 호출한다
 */
function liveArt(url: string | null | undefined, ask = true): string | null {
  if (!url) return null;
  if (!YOUTUBE_THUMB.test(url)) return url;
  const known = gone.get(url);
  if (ask && known === undefined && !asked.has(url)) {
    asked.add(url);
    const img = new Image();
    img.onload = () => gone.set(url, img.naturalWidth < PLACEHOLDER_MAX);
    img.onerror = () => gone.set(url, true);
    img.src = url;
  }
  return known ? null : url;
}

/** <img>의 load에서 호출한다. 불러온 이미지로 liveArt의 판정을 남긴다(따로 요청하지 않는다). 사라진 영상이면 true */
function seeArt(event: Event): boolean {
  const img = event.target as HTMLImageElement;
  const src = img.getAttribute("src");
  if (!src || !YOUTUBE_THUMB.test(src)) return false;
  const lost = img.naturalWidth < PLACEHOLDER_MAX;
  gone.set(src, lost);
  return lost;
}

/** 큰 칸에 그릴 주소. 없거나 사라진 영상이면 null. 따로 불러오지 않고 noteArt가 남긴 판정을 읽는다 */
function bigArt(url: string | null | undefined, size: BigSize): string | null {
  const live = liveArt(url, false);
  if (!live) return null;
  const tries: BigSize[] = size === "large" ? ["large", "standard"] : ["standard"];
  for (const one of tries) {
    const big = artOf(live, one);
    if (big && big !== live && !missing.has(big)) return big;
  }
  return live;
}

/**
 * <img> 의 load, error에서 호출한다. url은 곡의 앨범 아트 주소(bigArt에 넘긴 것).
 * ok: 그렸다. retry: 큰 이미지가 대체 이미지이거나 못 불러와 기억했다(bigArt가 다음 주소를 준다). broken: 원래 주소도 못 불러왔거나 사라진 영상이다
 */
function noteArt(event: Event, url: string | null | undefined): "ok" | "retry" | "broken" {
  const img = event.target as HTMLImageElement;
  const shown = img.getAttribute("src");
  if (!shown || shown === url) return event.type === "error" || seeArt(event) ? "broken" : "ok";
  if (event.type === "load" && img.naturalWidth >= PLACEHOLDER_MAX) return "ok";
  missing.add(shown);
  return "retry";
}

/** 공유 메뉴의 장 안에서 내보낼 이미지에 넣지 못한 그림 주소(StoryShareDeck이 내린다). 장 밖에서는 내리지 않아 늘 그린다 */
const SHARE_LOST: InjectionKey<ReadonlySet<string>> = Symbol("share-lost-art");

/** setup에서 부른다. 공유 메뉴의 장 안이면 내보낼 이미지에 넣지 못한 그림을 null로(이미지 없음으로 그린다), 밖이면 주소 그대로 */
function useShareArt(): (url: string | null | undefined) => string | null {
  const lost = inject(SHARE_LOST, null);
  return (url) => (url && !lost?.has(url) ? url : null);
}

export { bigArt, liveArt, noteArt, seeArt, useShareArt, SHARE_LOST };
export type { BigSize };
