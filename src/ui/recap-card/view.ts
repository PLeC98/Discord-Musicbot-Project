// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 리캡 이미지의 값: 리캡에서 고른 값(values)에 많이 들은 곡의 앨범아트를 받아 붙여 그리기 워커에 맡긴다. 세로 카드는 대시보드 공유, 가로 이미지는 디스코드 /recap(채널에 올리기 포함)이 쓴다.
// 같은 값의 카드는 한 번만 그리고(동시에 호출하면 하나로 묶는다) 잠시 기억한다. 잇달아 열거나 같은 바탕을 다시 골라도 워커가 같은 이미지를 다시 그리지 않는다(바탕을 바꾸면 새로 그리지만 곡 앨범아트는 다시 받지 않는다)

import { avatarImageOf, heroImageOf, squareImagesOf } from "../queue-mosaic/thumbnails.ts";
import { renderRecapCard, renderRecapWide } from "../card-render/render.ts";
import { recapCardValues, type RecapCardInput } from "./values.ts";
import type { RecapCardData } from "./draw.ts";

/** 그린 이미지를 기억하는 수(한 벌 100 ~ 300KB)와 시간(ms) */
const KEEP = 30;
const KEEP_MS = 10 * 60_000;

/** card: 세로 카드 한 장(대시보드 공유), wide: 디스코드 /recap의 가로 이미지 두 장(목록이 없으면 하나) */
type Shape = "card" | "wide";
const RENDER: Record<Shape, (data: RecapCardData) => Promise<Buffer[]>> = { card: (data) => renderRecapCard(data).then((image) => [image]), wide: (data) => renderRecapWide(data) };

const made = new Map<string, { images: Buffer[]; at: number }>();
const making = new Map<string, Promise<Buffer[]>>();

function remember(key: string, images: Buffer[]) {
  made.delete(key);
  made.set(key, { images, at: Date.now() });
  if (made.size > KEEP) made.delete(made.keys().next().value as string);
}

const keyOf = (shape: Shape, picked: NonNullable<ReturnType<typeof recapCardValues>>) => JSON.stringify([shape, picked.values, picked.arts, picked.extraArts, picked.artistArts, picked.brandArt]);

/** 기억해 둔 세로 카드(JPEG, 그리지 않는다). 없거나 오래됐으면 null */
function keptRecapCard(input: RecapCardInput): Buffer | null {
  const picked = recapCardValues(input);
  if (!picked) return null;
  const kept = made.get(keyOf("card", picked));
  return kept && Date.now() - kept.at < KEEP_MS ? (kept.images[0] ?? null) : null;
}

// 그 모양의 이미지. 같은 값이면 한 번만 그리고(동시에 호출하면 하나로 묶는다) 잠시 기억한다. 열리지 않은 리캡이면 null, 그리지 못하면 예외
async function imagesOf(shape: Shape, input: RecapCardInput): Promise<Buffer[] | null> {
  const picked = recapCardValues(input);
  if (!picked) return null;
  const { values, arts, extraArts, artistArts, brandArt } = picked;
  const key = keyOf(shape, picked);
  const kept = made.get(key);
  if (kept && Date.now() - kept.at < KEEP_MS) return kept.images;
  let job = making.get(key);
  if (!job) {
    // 큰 칸(1위 곡, 곡이 없으면 1위 방송)은 큰 썸네일로 바꿔 끼운다(작은 정사각형을 500px 넘게 늘리면 흐려진다)
    const heroAt = values.songs.length ? 0 : arts.length;
    const heroUrl = [...arts, ...extraArts][heroAt] ?? null;
    job = Promise.all([squareImagesOf([...arts, ...extraArts, ...artistArts].map((thumbnail) => ({ thumbnail }))), heroUrl ? heroImageOf(heroUrl) : null, avatarImageOf(brandArt)])
      .then(([images, hero, avatar]) => {
        if (hero) images[heroAt] = hero;
        return RENDER[shape]({ ...values, arts: images.slice(0, arts.length), extraArts: images.slice(arts.length, arts.length + extraArts.length), artistArts: images.slice(arts.length + extraArts.length), brandArt: avatar });
      })
      .finally(() => making.delete(key));
    making.set(key, job);
  }
  const images = await job;
  remember(key, images);
  return images;
}

/** 세로 리캡 카드(JPEG, 대시보드 공유). 열리지 않은 리캡이면 null. 그리지 못하면 예외 */
const recapCardImage = (input: RecapCardInput): Promise<Buffer | null> => imagesOf("card", input).then((images) => images?.[0] ?? null);

/** 디스코드 /recap의 가로 리캡 이미지(JPEG, 위와 아래 목록. 목록이 없으면 하나). 열리지 않은 리캡이면 null. 그리지 못하면 예외 */
const recapWideImages = (input: RecapCardInput): Promise<Buffer[] | null> => imagesOf("wide", input);

export { keptRecapCard, recapCardImage, recapWideImages };
export type { RecapCardInput };
