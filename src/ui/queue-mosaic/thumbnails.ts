// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// /queue 모자이크의 칸 이미지와 리캡 카드 버전의 정사각형 이미지. 곡의 썸네일이나 파일 태그 이미지를 그 크기의 JPEG으로 다시 인코딩해 기억해 둔다.
// 외부 이미지는 ART_HOSTS에서 https로만 다운로드하고(리다이렉트 포함), 첫 바이트가 JPEG, PNG, WebP일 때만 픽셀 상한을 걸고 디코딩한다. 워커의 캔버스는 이렇게 만든 JPEG만 디코딩한다.

import sharp from "sharp";
import * as safeUrl from "../../infra/safe-url.ts";
import { messageOf } from "../../rules/error-kind.ts";
import { artOf, type ArtSize } from "../../rules/track-art.ts";
import * as embeddedArt from "../../sources/embedded-art.ts";
import logger from "../../infra/log/logger.ts";
import { repeatingFailure } from "../../infra/repeating-failure.ts";
import { CELL } from "./layout.ts";
import { L } from "../../infra/log/text.ts";
import { logTextError } from "../../infra/log/log-text.ts";
const log = logger.child({ category: "commands" });
const failing = repeatingFailure({ error: (line) => log.warn(line), info: (line) => log.info(line) }, L.commands.thumbnailLabel());

/** 받는 썸네일 서버: 유튜브, 스포티파이, 사운드클라우드 */
const ART_HOSTS = [/^i\d?\.ytimg\.com$/, /^img\.youtube\.com$/, /^i\.scdn\.co$/, /^mosaic\.scdn\.co$/, /^image-cdn-[a-z0-9-]+\.spotifycdn\.com$/, /^i\d*\.sndcdn\.com$/];
const isArtUrl = (url: URL) => url.protocol === "https:" && ART_HOSTS.some((pattern) => pattern.test(url.hostname));
/** 받을 것: 래스터 이미지만, 크기 상한, 시간 한도, 주소(리다이렉트 홉마다). 이 서버들의 썸네일은 640px 안팎이다 */
const ACCEPT: safeUrl.Accept = { contentType: /^\s*image\/(jpeg|png|webp)\s*(;|$)/i, maxBytes: 2 * 1024 * 1024, timeoutMs: 5000, allowUrl: isArtUrl };
/** 디코딩 전에 거는 선언된 픽셀 수 상한(2000×2000) */
const MAX_PIXELS = 4_000_000;
/** 칸 이미지 크기(px), JPEG 품질 */
const SIZE = { width: Math.ceil(CELL.width), height: CELL.height } as const;
const QUALITY = 82;
/** 리캡 카드 버전의 정사각형 이미지 한 변(px). 카드의 칸(ui/recap-card의 TILE)과 같다 */
const SQUARE = 272;
/** 리캡 카드의 큰 칸(1위 이미지, 카드에서 500 ~ 700px) 이미지의 한 변 */
const HERO_SQUARE = 720;
/** 정사각형 이미지에서 걷어 낼 띠의 색(영상 썸네일의 검은 띠)과 그 색에서 벗어나도 띠로 보는 차이의 상한(sharp trim) */
const BAR_COLOR = { r: 0, g: 0, b: 0 };
const BAR_THRESHOLD = 40;
/** 기억할 이미지 수(하나에 10KB 안팎). 넘으면 오래 안 쓴 것부터 잊는다 */
const KEEP = 300;
/** 다운로드하거나 디코딩하지 못한 이미지를 다시 다운로드하지 않는 시간. 페이지를 넘길 때마다 같은 실패를 되풀이하지 않는다 */
const RETRY_MS = 10 * 60_000;

type Track = { thumbnail?: string | null; audioUrl?: string; isLive?: boolean };
type Kept = { jpeg: Buffer | null; at: number };
type Fetch = (url: string) => Promise<Buffer>;

/** 봇 아바타: 디스코드 CDN의 /avatars/ 주소만 받는다(discord.js가 만든 주소, 움직이는 프로필은 forceStatic으로 정지 이미지 주소를 받는다). 곡 앨범 아트는 이 서버에서 받지 않는다(sourceOf는 ART_HOSTS만) */
const isAvatarUrl = (url: URL) => url.protocol === "https:" && url.hostname === "cdn.discordapp.com" && url.pathname.startsWith("/avatars/");
const AVATAR_ACCEPT: safeUrl.Accept = { ...ACCEPT, allowUrl: isAvatarUrl };
const isAvatarHost = (url: string) => {
  try {
    return isAvatarUrl(new URL(url));
  } catch {
    return false;
  }
};

let fetchImage: Fetch = (url) => safeUrl.getBuffer(url, isAvatarHost(url) ? AVATAR_ACCEPT : ACCEPT);
const kept = new Map<string, Kept>();
const making = new Map<string, Promise<Buffer | null>>();

function isArtHost(url: string) {
  try {
    return isArtUrl(new URL(url));
  } catch {
    return false;
  }
}

/** 첫 바이트로 본 형식이 JPEG, PNG, WebP인지. Content-Type이 없는 응답도 isRaster를 지나야 디코딩한다 */
const isRaster = (data: Buffer) => (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) || data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) || (data.subarray(0, 4).toString("latin1") === "RIFF" && data.subarray(8, 12).toString("latin1") === "WEBP");

/** 칸 크기 JPEG. 비율이 거의 같으면 그대로 맞추고, 다르면 자르지 않고 블러 처리한 배경 위 가운데에 놓는다. JPEG, PNG, WebP가 아니면 예외를 던진다 */
async function bake(data: Buffer): Promise<Buffer> {
  if (!isRaster(data)) throw logTextError(L.commands.notRasterImage());
  const { data: raw, info } = await sharp(data, { limitInputPixels: MAX_PIXELS, pages: 1 }).rotate().flatten().resize(SIZE.width, SIZE.height, { fit: "inside" }).raw().toBuffer({ resolveWithObject: true });
  const fitted = { raw: { width: info.width, height: info.height, channels: info.channels } };
  if (SIZE.width - info.width <= 2 && SIZE.height - info.height <= 2) {
    return sharp(raw, fitted).resize(SIZE.width, SIZE.height, { fit: "fill" }).jpeg({ quality: QUALITY, mozjpeg: true }).toBuffer();
  }
  const back = await sharp(raw, fitted).resize(SIZE.width, SIZE.height, { fit: "cover" }).blur(12).modulate({ brightness: 0.6 }).raw().toBuffer();
  return sharp(back, { raw: { width: SIZE.width, height: SIZE.height, channels: info.channels } })
    .composite([{ input: raw, raw: fitted.raw, gravity: "center" }])
    .jpeg({ quality: QUALITY, mozjpeg: true })
    .toBuffer();
}

// 리캡 카드 버전의 정사각형 이미지(한 변 side). 검은 띠(4:3 썸네일의 위아래 등)를 걷어 내고 가운데를 정사각형으로 자른다. 걷어 낼 것이 없거나 다 걷히면 그대로 자른다
const squareOf = (side: number) => async (data: Buffer) =>
  sharp(await trimmedOf(data))
    .resize(side, side, { fit: "cover" })
    .jpeg({ quality: QUALITY, mozjpeg: true })
    .toBuffer();
async function trimmedOf(data: Buffer): Promise<Buffer> {
  if (!isRaster(data)) throw logTextError(L.commands.notRasterImage());
  const flat = await sharp(data, { limitInputPixels: MAX_PIXELS, pages: 1 }).rotate().flatten().png().toBuffer();
  return sharp(flat)
    .trim({ background: BAR_COLOR, threshold: BAR_THRESHOLD })
    .toBuffer()
    .catch(() => flat);
}
const bakeSquare = squareOf(SQUARE);
const bakeHero = squareOf(HERO_SQUARE);

type Source = { key: string; read: () => Promise<Buffer | null> };

/** 이 곡의 앨범 아트를 어디서 가져올지: 기억하는 이름과 원본 바이트를 얻는 함수. 가져올 곳이 없으면 null. size: 썸네일 크기, prefix: 쓰임마다 따로 기억하는 이름 앞부분 */
function sourceOf(track: Track, size: ArtSize = "small", prefix = ""): Source | null {
  const url = artOf(track.thumbnail, size);
  if (url) return isArtHost(url) ? { key: `${prefix}${url}`, read: () => fetchImage(url) } : null;
  const art = embeddedArt.artFor(track);
  return art ? { key: `${prefix}embedded:${art.fingerprint}`, read: () => embeddedArt.imageOf(art.fingerprint) } : null;
}

/** 4xx 응답(safe-url이 status를 단다): 그 주소에 이미지가 없다 */
const isClientError = (error: unknown) => {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" && status >= 400 && status < 500;
};

function remember(key: string, jpeg: Buffer | null) {
  kept.delete(key);
  kept.set(key, { jpeg, at: Date.now() });
  if (kept.size > KEEP) kept.delete(kept.keys().next().value as string);
}

async function make(key: string, read: () => Promise<Buffer | null>, baker: (data: Buffer) => Promise<Buffer>): Promise<Buffer | null> {
  try {
    const data = await read();
    const jpeg = data ? await baker(data) : null;
    if (jpeg) failing.ok();
    remember(key, jpeg);
    return jpeg;
  } catch (error) {
    log.debug(L.commands.thumbnailFailed({ key, error: messageOf(error) }));
    // 4xx(출처에 썸네일이 없음)가 아닌 실패는 통신, 서버 문제일 수 있어 원인마다 처음 한 번 warn으로 남긴다
    if (!isClientError(error)) failing.fail(messageOf(error));
    remember(key, null);
    return null;
  }
}

/** 곡 하나의 앨범 아트(없거나 실패하면 null). 기억한 것은 바로, 아니면 받아서 만든다. 같은 이미지를 동시에 두 번 받지 않는다 */
function imageOf(source: Source | null, baker: (data: Buffer) => Promise<Buffer>): Promise<Buffer | null> {
  if (!source) return Promise.resolve(null);
  const known = kept.get(source.key);
  if (known && (known.jpeg || Date.now() - known.at < RETRY_MS)) {
    remember(source.key, known.jpeg);
    return Promise.resolve(known.jpeg);
  }
  let pending = making.get(source.key);
  if (!pending) {
    pending = make(source.key, source.read, baker).finally(() => making.delete(source.key));
    making.set(source.key, pending);
  }
  return pending;
}

/** 곡들의 칸 이미지(곡 순서대로) */
const cellImagesOf = (tracks: readonly Track[]) => Promise.all(tracks.map((track) => imageOf(sourceOf(track), bake)));

/** 곡들의 리캡 카드 버전 이미지(SQUARE 정사각형, 곡 순서대로). 유튜브는 어느 영상에나 있는 4:3 썸네일(standard)을 받아 띠를 걷어 낸다 */
const squareImagesOf = (tracks: readonly Track[]) => Promise.all(tracks.map((track) => imageOf(sourceOf(track, "standard", "square:"), bakeSquare)));

/**
 * 리캡 카드 큰 칸의 이미지(HERO_SQUARE 정사각형). 유튜브는 큰 썸네일(maxresdefault)을 받고, 그 영상에 없으면(옛 영상) null이라
 * 호출하는 쪽은 squareImagesOf의 이미지를 그대로 쓴다
 */
const heroImageOf = (thumbnail: string | null) => imageOf(sourceOf({ thumbnail } as Track, "large", "hero:"), bakeHero);

/** 리캡 카드 서명의 봇 아바타(정사각형). 디스코드 CDN의 아바타 주소가 아니면 null */
const avatarImageOf = (url: string | null) => (url && isAvatarHost(url) ? imageOf({ key: `avatar:${url}`, read: () => fetchImage(url) }, bakeSquare) : Promise.resolve(null));

export { cellImagesOf, squareImagesOf, heroImageOf, avatarImageOf, isArtHost, SIZE, SQUARE, HERO_SQUARE };
export const _internals = {
  useFetch(fake: Fetch) {
    fetchImage = fake;
    kept.clear();
    making.clear();
  },
  bake,
  bakeSquare,
};
