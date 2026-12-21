// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 리캡 이야기의 아트 틀: 유튜브 섬네일은 고해상도로 받고, 위아래 레터박스나 좌우를 채운 단색 띠를 잘라 낸 안쪽 그림의 비율을 잰다.
// 자동 생성(Topic) 곡은 정사각 앨범 아트 좌우를 단색으로 채운 16:9 라서 띠를 자르면 정사각이 나온다

/** 잘라 낼 몫(0 ~ 1, 변마다)과 남은 그림의 가로세로 비 */
export type Art = { src: string; crop: { top: number; right: number; bottom: number; left: number }; aspect: number; square: boolean };

// 없는 크기는 유튜브가 404를 주거나 120×90 회색 그림(200)을 준다.
// hq720이 있으면 그것만 받고, 없을 때만 나머지를 해상도가 높은 차례로 고른다(maxres는 hq720과 같은 1280×720이라 함께 받으면 하나는 버려진다)
const FIRST = "hq720";
const REST = ["maxresdefault", "sddefault", "mqdefault"];
const YOUTUBE = /^https:\/\/i\.ytimg\.com\/vi(?:_webp)?\/([\w-]{6,})\//;
const NO_CROP = { top: 0, right: 0, bottom: 0, left: 0 };
const thumb = (id: string, size: string) => `https://i.ytimg.com/vi/${id}/${size}.jpg`;

async function load(url: string, cors: boolean): Promise<HTMLImageElement | null> {
  const img = new Image();
  if (cors) img.crossOrigin = "anonymous";
  img.src = url;
  try {
    await img.decode();
    return img.naturalWidth > 120 ? img : null;
  } catch {
    return null;
  }
}

const made = new Map<string, Promise<Art | null>>();
const ready = new Map<string, Art | null>();

/** 섬네일 주소의 그림과 잘라 낼 띠. 색을 읽을 수 없는 서버의 그림은 자르지 않고 그대로, 받지 못하면 null */
export function artOf(url: string): Promise<Art | null> {
  let art = made.get(url);
  if (!art) {
    art = find(url).then((got) => {
      ready.set(url, got);
      return got;
    });
    made.set(url, art);
  }
  return art;
}

/** 이미 받아 둔 그림(받지 못했으면 null). 아직 받는 중이거나 요청하지 않았으면 undefined */
export function artNow(url: string): Art | null | undefined {
  return ready.get(url);
}

async function find(url: string): Promise<Art | null> {
  const id = YOUTUBE.exec(url)?.[1];
  if (id) {
    const first = await load(thumb(id, FIRST), true);
    if (first) return { src: thumb(id, FIRST), ...trim(first) };
  }
  // 나머지 크기는 차례로 물으면 없는 크기마다 왕복이 늘어나니 한꺼번에 묻는다
  const srcs = id ? REST.map((size) => thumb(id, size)) : [url];
  const imgs = await Promise.all(srcs.map((src) => load(src, true)));
  const at = imgs.findIndex(Boolean);
  if (at >= 0) return { src: srcs[at] as string, ...trim(imgs[at] as HTMLImageElement) };
  const plain = await load(url, false);
  return plain ? { src: url, crop: NO_CROP, aspect: plain.naturalWidth / plain.naturalHeight, square: Math.abs(plain.naturalWidth / plain.naturalHeight - 1) < 0.08 } : null;
}

// 줄 하나가 띠인가: 화소 대부분(SHARE)이 줄의 가운데 값 근처(NEAR)에 있다. 채널 로고처럼 띠에 걸친 작은 그림은 무시한다.
// 검은 레터박스는 모퉁이의 배급사 로고(vevo 는 폭의 20% 가까이)가 걸려도 띠로 본다
const SHARE = 0.85;
const DARK_SHARE = 0.75;
const NEAR = 12;
/** 레터박스로 보는 밝기 상한(0 ~ 255) */
const DARK = 30;
function trim(img: HTMLImageElement): Omit<Art, "src"> {
  const W = 96;
  const H = Math.round((W * img.naturalHeight) / img.naturalWidth);
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d", { willReadFrequently: true });
  const whole = { crop: NO_CROP, aspect: img.naturalWidth / img.naturalHeight, square: false };
  if (!g) return whole;
  g.drawImage(img, 0, 0, W, H);
  let px: Uint8ClampedArray;
  try {
    px = g.getImageData(0, 0, W, H).data;
  } catch {
    return whole;
  }
  const lum = (x: number, y: number) => {
    const i = (y * W + x) * 4;
    return 0.299 * (px[i] as number) + 0.587 * (px[i + 1] as number) + 0.114 * (px[i + 2] as number);
  };
  const flat = (cells: number[], dark: boolean) => {
    const mid = [...cells].sort((a, b) => a - b)[cells.length >> 1] as number;
    return (!dark || mid < DARK) && cells.filter((v) => Math.abs(v - mid) <= NEAR).length >= cells.length * (dark ? DARK_SHARE : SHARE);
  };
  // 위아래는 검은 레터박스만(맑은 하늘처럼 고른 그림을 자르지 않게), 좌우는 어떤 색이든 양쪽이 같은 폭일 때만
  const row = (y: number) =>
    flat(
      Array.from({ length: W }, (_, x) => lum(x, y)),
      true,
    );
  const col = (x: number) =>
    flat(
      Array.from({ length: H }, (_, y) => lum(x, y)),
      false,
    );
  let top = 0;
  while (top < H / 3 && row(top)) top++;
  let bottom = 0;
  while (bottom < H / 3 && row(H - 1 - bottom)) bottom++;
  let left = 0;
  while (left < W / 3 && col(left)) left++;
  let right = 0;
  while (right < W / 3 && col(W - 1 - right)) right++;
  if (Math.abs(left - right) > 2) left = right = 0;
  // 레터박스는 위아래가 같은 두께다. 한쪽만 두꺼우면 그림의 검은 바탕이라 얇은 쪽만큼만 덜어 낸다
  if (Math.abs(top - bottom) > 2) top = bottom = Math.min(top, bottom);
  // 띠 경계의 흐린 한 줄까지 덜어 낸다
  const pad = (n: number) => (n ? n + 1 : 0);
  const crop = { top: pad(top) / H, bottom: pad(bottom) / H, left: pad(left) / W, right: pad(right) / W };
  const aspect = (img.naturalWidth * (1 - crop.left - crop.right)) / (img.naturalHeight * (1 - crop.top - crop.bottom));
  return { crop, aspect, square: Math.abs(aspect - 1) < 0.08 };
}

/** 띠를 잘라 낸 그림이 틀을 채우게 늘이고 미는 스타일. fit: 그 그림의 가운데에서 잘라 낼 가로세로 비(true는 정사각, false는 자르지 않는다) */
export function cropStyle(a: Art, fit: boolean | number): Record<string, string> {
  let { top, right, bottom, left } = a.crop;
  const want = fit === true ? 1 : fit === false ? a.aspect : fit;
  if (a.aspect > want) {
    const extra = ((1 - left - right) * (1 - want / a.aspect)) / 2;
    left += extra;
    right += extra;
  } else if (a.aspect < want) {
    const extra = ((1 - top - bottom) * (1 - a.aspect / want)) / 2;
    top += extra;
    bottom += extra;
  }
  const w = 1 - left - right;
  const h = 1 - top - bottom;
  return { width: `${100 / w}%`, height: `${100 / h}%`, left: `${(-left / w) * 100}%`, top: `${(-top / h) * 100}%` };
}

/**
 * 상자(px) 가운데에 놓을 아트 판의 크기와 모서리 반지름(px). 판은 띠를 잘라 낸 그림의 비율 그대로다(상자 비율에 맞춰 자르면 화면마다 보이는 부분이 달라진다).
 * 정사각 그림은 둥근 정사각형, 그림이 없으면 정사각형 레코드판. 판의 그림은 cropStyle(pic, w / h)로 자른다
 */
export function plateOf(box: { w: number; h: number }, pic: Art | null): { w: number; h: number; r: number } {
  if (!pic) {
    const s = Math.min(box.w, box.h) * 0.86;
    return { w: s, h: s, r: 28 };
  }
  const aspect = pic.square ? 1 : pic.aspect;
  const square = Math.abs(aspect - 1) < 0.08;
  const w = Math.min(box.w, box.h * aspect) * (square ? 0.92 : 1);
  return { w, h: w / aspect, r: square ? w * 0.18 : 28 };
}
