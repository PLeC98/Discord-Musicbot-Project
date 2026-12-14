// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 리캡 이미지의 값: 리캡에서 고른 값(values)에 많이 들은 곡의 앨범 아트를 받아 붙여 그리기 워커에 맡긴다. 세로 카드는 대시보드 공유, 가로 이미지는 디스코드 /recap(채널에 올리기 포함)이 쓴다.
// 같은 값의 카드는 한 번만 그리고(동시에 호출하면 하나로 묶는다) 잠시 기억한다. 잇달아 열거나 같은 배경을 다시 골라도 워커가 같은 이미지를 다시 그리지 않는다(배경을 바꾸면 새로 그리지만 곡 앨범 아트는 다시 받지 않는다).
// 그리기는 워커 하나가 차례로 하므로 새로 그리는 것은 모두 합쳐 PENDING_MAX 개, 한 사람은 하나씩만 기다린다(대시보드와 디스코드가 같이 센다)

import { avatarImageOf, heroImageOf, squareImagesOf } from "../queue-mosaic/thumbnails.ts";
import { renderRecapCard, renderRecapWide } from "../card-render/render.ts";
import { recapCardValues, type RecapCardInput } from "./values.ts";
import type { RecapCardData } from "./draw.ts";

/** 그린 이미지를 기억하는 수(한 벌 100 ~ 300KB)와 시간(ms) */
const KEEP = 30;
const KEEP_MS = 10 * 60_000;
/** 모든 사람을 합쳐 동시에 기다릴 수 있는 새 그리기 수 */
const PENDING_MAX = 4;

/** card: 세로 카드 한 장(대시보드 공유), wide: 디스코드 /recap의 가로 이미지 두 장(목록이 없으면 하나) */
type Shape = "card" | "wide";
const RENDER: Record<Shape, (data: RecapCardData) => Promise<Buffer[]>> = { card: (data) => renderRecapCard(data).then((image) => [image]), wide: (data) => renderRecapWide(data) };

const made = new Map<string, { images: Buffer[]; at: number }>();
const making = new Map<string, Promise<Buffer[]>>();
// 새 그리기를 기다리는 사람(id)
const drawingFor = new Set<string>();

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

// 그 모양의 이미지. 같은 값이면 한 번만 그리고(동시에 호출하면 하나로 묶는다) 잠시 기억한다. 열리지 않은 리캡이면 null, 새로 그려야 하는데 대기열이 차 있거나 by가 이미 기다리는 중이면 "busy", 그리지 못하면 예외
async function imagesOf(shape: Shape, input: RecapCardInput, by: string): Promise<Buffer[] | null | "busy"> {
  const picked = recapCardValues(input);
  if (!picked) return null;
  const { values, arts, extraArts, artistArts, brandArt } = picked;
  const key = keyOf(shape, picked);
  const kept = made.get(key);
  if (kept && Date.now() - kept.at < KEEP_MS) return kept.images;
  let job = making.get(key);
  if (!job) {
    if (drawingFor.has(by) || drawingFor.size >= PENDING_MAX) return "busy";
    drawingFor.add(by);
    // 큰 칸(1위 곡, 곡이 없으면 1위 방송)은 큰 썸네일로 바꿔 끼운다(작은 정사각형을 500px 넘게 늘리면 흐려진다)
    const heroAt = values.songs.length ? 0 : arts.length;
    const heroUrl = [...arts, ...extraArts][heroAt] ?? null;
    // 이미지 받기가 바로 던져도 아래 finally가 자리를 반환하게 Promise 안에서 시작한다
    job = Promise.resolve()
      .then(() => Promise.all([squareImagesOf([...arts, ...extraArts, ...artistArts].map((thumbnail) => ({ thumbnail }))), heroUrl ? heroImageOf(heroUrl) : null, avatarImageOf(brandArt)]))
      .then(([images, hero, avatar]) => {
        if (hero) images[heroAt] = hero;
        return RENDER[shape]({ ...values, arts: images.slice(0, arts.length), extraArts: images.slice(arts.length, arts.length + extraArts.length), artistArts: images.slice(arts.length + extraArts.length), brandArt: avatar });
      })
      .finally(() => {
        making.delete(key);
        drawingFor.delete(by);
      });
    making.set(key, job);
  }
  const images = await job;
  remember(key, images);
  return images;
}

/** 세로 리캡 카드(JPEG, 대시보드 공유). by: 요청한 사람 id. 열리지 않은 리캡이면 null, 대기열이 차 있으면 "busy". 그리지 못하면 예외 */
const recapCardImage = (input: RecapCardInput, by: string): Promise<Buffer | null | "busy"> => imagesOf("card", input, by).then((images) => (images === "busy" ? images : (images?.[0] ?? null)));

/** 디스코드 /recap의 가로 리캡 이미지(JPEG, 위와 아래 목록. 목록이 없으면 하나). by: 요청한 사람 id. 열리지 않은 리캡이면 null, 대기열이 차 있으면 "busy". 그리지 못하면 예외 */
const recapWideImages = (input: RecapCardInput, by: string): Promise<Buffer[] | null | "busy"> => imagesOf("wide", input, by);

export { keptRecapCard, recapCardImage, recapWideImages };
export type { RecapCardInput };
