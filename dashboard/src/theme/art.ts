// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 앨범 아트 읽기: 대표색과, 검은 띠(위아래, 양옆)를 빼고 정사각형으로 채우는 배율.
// 목록의 작은 아트는 픽셀을 읽지 않는다(대기열이 100곡이면 100번 읽게 된다)
// 썸네일 서버(유튜브, 스포티파이, 사운드클라우드)가 CORS를 열어 두어 브라우저가 픽셀을 읽을 수 있다.
// 못 읽으면(막힌 곳, 이미지 없음) 색은 null, 배율은 주소로 짐작한 값이다

import { ref, watch, type Ref } from "vue";
import { SEED_SIDE, seedOfPixels } from "../../../src/rules/art-seed.ts";
import { labToRgb, rgbToLab } from "./oklab.ts";

const MAX_ZOOM = 2;
/** 양 끝 모두 이 줄 수(측정 해상도 기준) 이상 어두워야 레터박스로 본다. 1줄은 그림 가장자리의 어두운 테두리일 때가 많다 */
const BAND_MIN = 2;
const SNAP = 0.08;
/** 띠가 있는 이미지를 띠 경계보다 조금 더 키우는 배율. 경계에 딱 맞추면 JPEG 번짐으로 모양 끝에 어두운 선이 남는다 */
const EDGE = 1.03;
const withEdge = (zoom: number) => (zoom > 1 ? Math.min(MAX_ZOOM, zoom * EDGE) : zoom);

/** 주소만 보고 짐작한 배율(픽셀을 읽기 전). 유튜브 4:3 썸네일은 16:9 영상이 가운데 3/4에 있다 */
const guessZoom = (url: string | null | undefined) => (url && /ytimg\.com\/vi(_webp)?\/[^/]+\/(hq|sd)?default\.(jpg|webp)/.test(url) ? 4 / 3 : 1);

// 이미지 읽기, 띠 재기, 색 추출을 따로 기억한다. 색 추출(양자화)은 무거워 정말 필요한 이미지만 한다.
// 기억에는 상한을 둔다(오래 켜 두면 곡이 수백 곡 넘어간다). 최근에 쓴 것부터 남기고 오래된 것을 놓는다.
// 원본 이미지는 디코딩된 채로 들고 있어 무겁고 색 추출, 배경을 만든 뒤에는 거의 다시 쓰지 않아 몇 장만 남긴다
const images = new Map<string, Promise<HTMLImageElement | null>>();
/** 띠를 뺀 내용의 폭, 높이 비율(0 ~ 1) */
type Content = { w: number; h: number };
const FULL: Content = { w: 1, h: 1 };
const contents = new Map<string, Promise<Content>>();
const seeds = new Map<string, Promise<number | null>>();
const KEEP = { images: 8, small: 64, backdrops: 24 };

function remember<T>(map: Map<string, Promise<T>>, key: string, make: () => Promise<T>, keep: number, drop?: (gone: Promise<T>) => void): Promise<T> {
  let found = map.get(key);
  if (found) {
    // 최근에 쓴 것을 뒤로 옮긴다(Map은 삽입 순서를 지킨다)
    map.delete(key);
    map.set(key, found);
    return found;
  }
  found = make();
  map.set(key, found);
  while (map.size > keep) {
    const [oldest, gone] = map.entries().next().value!;
    map.delete(oldest);
    drop?.(gone);
  }
  return found;
}

const imageOf = (url: string) =>
  remember(
    images,
    url,
    () =>
      new Promise<HTMLImageElement | null>((resolve) => {
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.decoding = "async";
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
        img.src = url;
      }),
    KEEP.images,
  );

/**
 * 검은 띠를 뺀 내용의 폭, 높이 비율. 위아래(16:9에 든 4:3, 시네마 비율)와 양옆(16:9 썸네일에 든 4:3 옛 영상, 세로 영상, 정사각형 앨범 아트)을
 * 행, 열마다 밝기를 보고 어두운 줄이 이어지는 데까지 띠로 본다
 */
function measure(img: HTMLImageElement): Content {
  // 한 줄이 높이의 1.4%(4:3 기준)인 해상도. 48이면 한 줄이 3%라 경계 줄이 내용으로 남아 띠가 비친다
  const side = 96;
  const wide = img.naturalWidth >= img.naturalHeight;
  const w = wide ? side : Math.max(8, Math.round((side * img.naturalWidth) / img.naturalHeight));
  const h = wide ? Math.max(8, Math.round((side * img.naturalHeight) / img.naturalWidth)) : side;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return FULL;
  ctx.drawImage(img, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  const bright = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    return Math.max(data[i], data[i + 1], data[i + 2]);
  };
  const darkRow = (y: number) => Array.from({ length: w }, (_, x) => bright(x, y)).every((v) => v < 28);
  const darkColumn = (x: number) => Array.from({ length: h }, (_, y) => bright(x, y)).every((v) => v < 28);
  /**
   * 양 끝의 어두운 줄을 빼고 남는 비율(절반 넘게 어두우면 띠가 아니라 어두운 그림이다).
   * 양 끝에 다 띠가 있으면(레터박스) 더 긴 쪽 값을 양쪽에 똑같이 쓴다. 한쪽 띠에 밝은 로고가 있으면 그 띠가 짧게 잡히고, 자르기는 가운데 기준이다.
   * 한쪽만 어두우면 띠가 아니라 어두운 그림일 수 있어 잰 그대로 둔다
   */
  const span = (count: number, dark: (i: number) => boolean) => {
    let start = 0;
    while (start < count / 2 && dark(start)) start++;
    let end = count - 1;
    while (end > count / 2 && dark(end)) end--;
    const tail = count - 1 - end;
    if (Math.min(start, tail) >= BAND_MIN) return Math.max(0.3, (count - 2 * Math.max(start, tail)) / count);
    return Math.max(0.3, (end - start + 1) / count);
  };
  return { w: span(w, darkColumn), h: span(h, darkRow) };
}

const contentOf = (url: string) =>
  remember(
    contents,
    url,
    async () => {
      const img = await imageOf(url);
      return img ? measure(img) : FULL;
    },
    KEEP.small,
  );

/** 이미지 주소의 대표색(ARGB). 띠를 뺀 가운데 정사각형에서 추출한다. 못 읽으면 null, 쓸 만한 색이 없는 이미지(흑백, 거의 무채색)이면 COLORLESS(회색 테마) */
const seedOf = (url: string) =>
  remember(
    seeds,
    url,
    async () => {
      const img = await imageOf(url);
      if (!img) return null;
      const content = await contentOf(url);
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = SEED_SIDE;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return null;
      const crop = Math.min(img.naturalWidth * content.w, img.naturalHeight * content.h);
      ctx.drawImage(img, (img.naturalWidth - crop) / 2, (img.naturalHeight - crop) / 2, crop, crop, 0, 0, SEED_SIDE, SEED_SIDE);
      // 색을 정하는 계산은 봇(로그인 배경의 장면 색)과 같다(rules/art-seed)
      return seedOfPixels(ctx.getImageData(0, 0, SEED_SIDE, SEED_SIDE).data);
    },
    KEEP.small,
  );

// 배경화면용으로 미리 블러 처리한 이미지. 큰 레이어를 CSS로 블러 처리하면 겹쳐 넘어가는 동안 매 프레임 두 레이어를 다시 블러 처리해 무겁다.
// 정한 폭으로 줄인 뒤 블러 처리해, 원본 해상도, 화면 크기와 무관하게 같은 정도로 번진다.
// 밝기는 모드에 맞는 띠로 옮긴다(OKLab L, 색조는 그대로): 하얀 이미지가 어두운 모드에서 글자와 부딪히거나, 까만 이미지가 밝은 모드에서 그러지 않게.
// 이미지의 쓰임마다 값이 다르다(BACKDROP_LOOKS)
type Band = { lo: number; hi: number; chroma: number };
type BakeLook = {
  /** 줄일 폭(px). upTo면 상한: 그보다 작은 이미지는 받은 그대로 */
  width: number;
  upTo: boolean;
  /** 블러. 폭 대비 비율 */
  blur: number;
  saturate: number;
  /** 밝기 띠 세기(원래 색과 섞는 비율, 0이면 띠 없음), 모드마다 범위 */
  band: number;
  range: { dark: Band; light: Band };
  /** webp 품질 */
  quality: number;
  /** 검은 띠(레터박스, 필러박스)를 잘라 내는가 */
  crop: boolean;
};
/** 띠의 채도 상한을 끈다(OKLab 채도는 0.4를 넘지 않는다) */
const NO_CAP = 1;
/** 모드마다 앨범 아트 배경 밝기 띠(OKLab L 0~1)와 채도 상한. 어두운 모드 면은 L 0.13 쯤, 밝은 모드 면은 0.98 쯤이다 */
const BAND = { dark: { lo: 0.16, hi: 0.36, chroma: 0.1 }, light: { lo: 0.86, hi: 0.95, chroma: 0.07 } };
const BACKDROP_LOOKS = {
  // 지금 곡의 앨범 아트(배경은 들러리). 아주 작게(64px 폭) 만들어 브라우저가 늘리며 부드럽게 번지게 하고, 블러는 살짝(1px) 준다
  // (크게 만들면 늘렸을 때 압축 자국이 네모나게 보인다)
  song: { width: 64, upTo: false, blur: 1 / 64, saturate: 1.6, band: 1, range: BAND, quality: 0.92, crop: true },
  // 로그인 화면의 봇 프로필 이미지(배경이 주인공). 받은 해상도로 이미지를 살리고(더 크면 만드는 시간이 확 늘어 768px 폭이 상한이다),
  // 블러는 옅게, 채도는 그대로 두고 압축은 거의 하지 않는다
  // 리캡 카드 위쪽의 블러 이미지(카드 이미지의 72px 블러와 비슷하게). 밝기 띠 없이 채도만 올리고, 위에 덮는 배경색이 밝기를 맞춘다
  card: { width: 32, upTo: false, blur: 2 / 32, saturate: 1.3, band: 0, range: BAND, quality: 0.92, crop: true },
  avatar: { width: 768, upTo: true, blur: 0.005, saturate: 1, band: 0.5, range: { dark: { lo: 0.2, hi: 0.45, chroma: NO_CAP }, light: { lo: 0.8, hi: 0.95, chroma: NO_CAP } }, quality: 0.99, crop: false },
} satisfies Record<string, BakeLook>;
type BackdropKind = keyof typeof BACKDROP_LOOKS;
const backdrops = new Map<string, Promise<string | null>>();

const clamp255 = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));

/** 픽셀마다 밝기를 띠 안으로 옮기고(어두운 것은 띠 아래쪽, 밝은 것은 위쪽: 무늬는 남는다) 채도를 묶는다. mix는 원래 색과 섞는 비율(1이면 띠 그대로) */
function intoBand(data: Uint8ClampedArray, band: Band, mix = 1) {
  for (let i = 0; i < data.length; i += 4) {
    const [L, a, b] = rgbToLab(data[i] / 255, data[i + 1] / 255, data[i + 2] / 255);
    const C = Math.hypot(a, b);
    const keep = C > band.chroma ? band.chroma / C : 1;
    const [r2, g2, b2] = labToRgb(band.lo + (band.hi - band.lo) * L, a * keep, b * keep);
    data[i] += (clamp255(r2) - data[i]) * mix;
    data[i + 1] += (clamp255(g2) - data[i + 1]) * mix;
    data[i + 2] += (clamp255(b2) - data[i + 2]) * mix;
  }
}

/** 배경화면 이미지를 만든다(기억하지 않는다). 만드는 값을 바꿔 보는 개발 도구도 호출한다 */
async function bakeBackdrop(url: string, dark: boolean, look: BakeLook): Promise<string | null> {
  const img = await imageOf(url);
  if (!img) return null;
  const content = look.crop ? await contentOf(url) : FULL;
  const srcW = img.naturalWidth * content.w;
  const srcH = img.naturalHeight * content.h;
  const w = look.upTo ? Math.min(look.width, Math.round(srcW)) : look.width;
  const blur = look.blur * w;
  const h = Math.max(1, Math.round((w * srcH) / srcW));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.filter = `blur(${blur}px) saturate(${look.saturate})`;
  // 가장자리가 투명하게 번지지 않게 블러 폭만큼 넘치게 그린다
  const pad = blur * 2;
  ctx.drawImage(img, (img.naturalWidth - srcW) / 2, (img.naturalHeight - srcH) / 2, srcW, srcH, -pad, -pad, w + pad * 2, h + pad * 2);
  try {
    const pixels = ctx.getImageData(0, 0, w, h);
    if (look.band > 0) intoBand(pixels.data, dark ? look.range.dark : look.range.light, look.band);
    ctx.putImageData(pixels, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", look.quality));
    return blob ? URL.createObjectURL(blob) : null;
  } catch {
    // 픽셀을 못 읽는 이미지(막힌 곳)
    return null;
  }
}

/** 쓰임(kind)의 값으로 블러 처리하고 모드의 밝기 띠로 옮긴 배경화면 이미지의 주소(blob). 못 읽으면 null(CSS로 블러 처리한다). 밀려나면 blob을 놓는다 */
const backdropOf = (url: string, dark: boolean, kind: BackdropKind = "song") =>
  remember(
    backdrops,
    `${kind} ${dark ? "dark" : "light"} ${url}`,
    () => bakeBackdrop(url, dark, BACKDROP_LOOKS[kind]),
    KEEP.backdrops,
    (gone) => void gone.then((blob) => blob && URL.revokeObjectURL(blob)),
  );

/** 띠를 뺀 내용의 비율을 픽셀로 잰다(재기 전에는 FULL). 크게 보기가 원래 비율로 띠만 빼고 보일 때 */
function useArtContent(url: () => string | null | undefined): Ref<Content> {
  const content = ref<Content>(FULL);
  watch(
    url,
    async (now) => {
      content.value = FULL;
      if (!now) return;
      const measured = await contentOf(now);
      if (url() === now) content.value = measured;
    },
    { immediate: true },
  );
  return content;
}

/**
 * 아트를 정사각형으로 채우는 배율(띠를 뺀다). measured가 아니면 주소로 짐작만 한다(작은 아트, 목록은 픽셀을 읽지 않는다).
 * measured면 픽셀로 네 방향 띠를 재서, 가운데 정사각형이 내용 안에 들게 키운다(최대 2배)
 */
function useArtZoom(url: () => string | null | undefined, measured = false): Ref<number> {
  const zoom = ref(withEdge(guessZoom(url())));
  watch(
    url,
    async (now) => {
      zoom.value = withEdge(guessZoom(now));
      if (!now || !measured) return;
      const img = await imageOf(now);
      if (!img || url() !== now) return;
      const content = await contentOf(now);
      if (url() !== now) return;
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      const inner = Math.min(img.naturalWidth * content.w, img.naturalHeight * content.h);
      const measuredZoom = Math.min(MAX_ZOOM, Math.max(1, side / inner));
      // 잰 값은 행 단위라 조금 모자라 검은 띠가 한 행 남는다. 주소로 아는 값(4:3 썸네일의 16:9 = 4/3)에 가까우면 그 값을 쓴다
      const guessed = guessZoom(now);
      zoom.value = withEdge(Math.abs(measuredZoom - guessed) < SNAP ? guessed : measuredZoom);
    },
    { immediate: true },
  );
  return zoom;
}

export { BACKDROP_LOOKS, backdropOf, bakeBackdrop, seedOf, useArtContent, useArtZoom };
export type { BackdropKind, BakeLook, Content };
