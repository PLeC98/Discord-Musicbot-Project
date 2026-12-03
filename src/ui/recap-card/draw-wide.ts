// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 디스코드 /recap의 가로 리캡 이미지 두 장(위 2:1, 아래 3:1)을 그린다. 값, 색, 그리는 조각은 세로 카드(draw.ts)와 같고 배치만 rules/recap-wide-layout이다.
// @napi-rs/canvas의 그리기는 동기라 워커에서만 호출한다

import { createCanvas, type Image } from "@napi-rs/canvas";
import { STRIP, STRIP_DECOR, WIDE, WIDE_DECOR, wideLayout } from "../../rules/recap-wide-layout.ts";
import { QUALITY, background, badge, caption, footer, head, hero, lists, orbitArt, prepare, stat, type RecapCardData, type StatValue } from "./draw.ts";

/** 가로 리캡 이미지(JPEG): 위 이미지와 아래 목록 이미지(목록이 없으면 위 이미지 하나) */
async function drawRecapWide(d: RecapCardData): Promise<Buffer[]> {
  const { T, arts, artistArts, avatar, image, around, top, stats, p, when } = await prepare(d);
  const layout = wideLayout({ songs: d.songs.length, artists: d.artists.length, hero: top !== null, orbit: around.length, stats: stats.length, badge: d.personality !== null, brand: d.brand !== null });

  const upper = createCanvas(WIDE.width, WIDE.height);
  const g = upper.getContext("2d");
  background(g, p, WIDE, WIDE_DECOR);
  head(g, layout.top, p, { title: T.title(d.scope, d.name, d.owner), when, ongoing: d.ongoing ? T.ongoing : null });
  if (layout.top.hero) hero(g, image, layout.top.hero, p);
  layout.top.orbit.forEach((one, i) => orbitArt(g, around[i] as Image, one, p));
  if (layout.top.badge && d.personality) badge(g, T.personalities[d.personality] ?? d.personality, layout.top.badge, p);
  if (layout.top.caption && top) caption(g, top, layout.top.caption, p);
  layout.top.stats.forEach((at, i) => stat(g, stats[i] as StatValue, at, p));
  if (layout.top.footer && d.brand) footer(g, avatar, T.signature(d.brand), layout.top.footer, p);
  const images = [await upper.encode("jpeg", QUALITY)];

  if (layout.strip) {
    const lower = createCanvas(STRIP.width, STRIP.height);
    const h = lower.getContext("2d");
    background(h, p, STRIP, STRIP_DECOR);
    lists(h, d, T, layout.strip, { songArts: arts, artistArts, p });
    layout.strip.stats.forEach((at, i) => stat(h, stats[i] as StatValue, at, p));
    images.push(await lower.encode("jpeg", QUALITY));
  }
  return images;
}

export { drawRecapWide };
