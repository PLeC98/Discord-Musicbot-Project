// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 공유 이미지 만들기: 공유 메뉴의 장(미리보기)을 줄이지 않은 크기로 복제해 화면 밖 자리(stash)에 두고 snapdom으로 1080px 폭 PNG를 뜬다.
// 화면이 그린 것을 그대로 뜨므로 장의 짜임을 따로 두지 않는다. 뜨기는 메인 스레드를 잡아 부르는 쪽이 한 번에 하나씩만 부른다.

/** 나갈 이미지의 폭(px). 높이는 장의 비율을 따른다(9:16이면 1920) */
const OUT_W = 1080;
/** 요약 카드(cqw로 그리는 슬롯)를 다시 그릴 칸 너비(px) */
const SLOT_W = 405;
/** 장이 다 놓이기를 기다리는 상한(ms)과 두 번 잴 사이(ms) */
const SETTLE_MS = 5000;
const SETTLE_GAP_MS = 120;

import { reactive } from "vue";
import type { PngDone, PngJob } from "./png-worker";

const lib = () => import("@zumer/snapdom");

const frame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));
const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

// PNG 굽기는 Worker에서 한다. canvas.toBlob은 메인 스레드가 한가한 틈에 구워, 공유 메뉴가 열려 바쁜 동안은 몇 초씩 밀린다.
// Worker나 OffscreenCanvas가 없거나 Worker로 한 번 실패하면 이 페이지에서는 toBlob으로 굽는다
let encoder: Worker | null = null;
let encoderFailed = typeof Worker !== "function" || typeof OffscreenCanvas !== "function";
let encodeJobs = 0;
const encoding = new Map<number, (done: PngDone) => void>();
function encoderOf(): Worker {
  if (encoder) return encoder;
  const worker = new Worker(new URL("./png-worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = ({ data }: MessageEvent<PngDone>) => {
    encoding.get(data.id)?.(data);
    encoding.delete(data.id);
  };
  // 스크립트를 못 받았거나 못 띄웠다
  worker.onerror = (e) => {
    e.preventDefault();
    worker.terminate();
    encoder = null;
    for (const [id, done] of encoding) done({ id, error: `png worker did not start: ${e.message}` });
    encoding.clear();
  };
  return (encoder = worker);
}
async function inWorker(source: HTMLCanvasElement | HTMLImageElement): Promise<PngDone> {
  const bitmap = await createImageBitmap(source);
  const id = ++encodeJobs;
  return new Promise((done) => {
    encoding.set(id, done);
    encoderOf().postMessage({ id, bitmap } satisfies PngJob, [bitmap]);
  });
}
function onPage(source: HTMLCanvasElement | HTMLImageElement): Promise<Blob> {
  let canvas: HTMLCanvasElement;
  if (source instanceof HTMLCanvasElement) canvas = source;
  else {
    canvas = document.createElement("canvas");
    canvas.width = source.naturalWidth;
    canvas.height = source.naturalHeight;
    canvas.getContext("2d")!.drawImage(source, 0, 0);
  }
  return new Promise((ok, fail) => canvas.toBlob((blob) => (blob ? ok(blob) : fail(new Error("png did not encode"))), "image/png"));
}
async function pngOf(source: HTMLCanvasElement | HTMLImageElement): Promise<Blob> {
  if (!encoderFailed) {
    const done = await inWorker(source);
    if (done.blob) return done.blob;
    console.warn("share image: png worker failed, encoding on the page:", done.error);
    encoderFailed = true;
  }
  return onPage(source);
}

// 장에서 뜰 부분: 미리보기 틀(.share-card)은 줄이기 전의 안쪽 장, 요약 카드는 슬롯 칸. 만드는 중 덮개는 들지 않는다
function sourceOf(card: HTMLElement): HTMLElement | null {
  return (card.querySelector<HTMLElement>(".share-card")?.firstElementChild as HTMLElement | null | undefined) ?? card.querySelector<HTMLElement>(":scope > .\\@container");
}
/** 장의 지금 모습. 뜬 뒤에 이것이 바뀌면(늦게 온 그림 색 따위) 그 이미지는 화면과 다르다 */
export const lookOf = (card: HTMLElement): string => sourceOf(card)?.outerHTML ?? "";

// 다 놓였다: 글꼴을 다 받았고, 장 안의 그림이 다 풀렸고(못 받은 것 포함), 짜임(글 높이를 잰 판, 그림에서 뽑은 색)이 두 번 연달아 같다
async function settled(card: HTMLElement): Promise<void> {
  await document.fonts.ready;
  const end = performance.now() + SETTLE_MS;
  let last = "";
  while (performance.now() < end) {
    await Promise.all([...card.querySelectorAll("img")].map((img) => img.decode().catch(() => undefined)));
    await frame();
    const now = lookOf(card);
    if (now === last) return;
    last = now;
    await wait(SETTLE_GAP_MS);
  }
  throw new Error("share card did not settle");
}

// 바깥 그림: snapdom은 그림을 fetch로 다시 받는데 대시보드 CSP의 connect-src가 막는다. img-src로 받는 CORS 그림을 canvas에 그려 data URL로 넣는다.
// 화면이 CORS 없이 먼저 받은 그림을 Vary 없이 캐시해 CORS 요청이 실패하는 곳이 있어(s4.anilist.co), 실패하면 캐시를 피하는 쿼리를 붙여 한 번 더 받는다.
// 서명된 주소(디스코드 첨부)가 있어 처음부터 붙이지는 않는다. CORS를 주지 않는 그림 서버의 그림은 리캡 응답의 표로 봇이 대신 받는다(같은 출처)
const inlined = new Map<string, Promise<string | null>>();
let artTokens: Readonly<Record<string, string>> = {};
/** 리캡 응답의 그림 표(그림 주소 → 표). 리캡을 받을 때마다 바꾼다 */
export function setShareArtTokens(tokens: Readonly<Record<string, string>> | undefined): void {
  artTokens = tokens ?? {};
}
/** 끝내 못 받은 그림 주소. 메뉴의 장은 이 그림을 이미지 없음으로 다시 그리고(useShareArt), 바뀐 장을 다시 떠 미리보기와 이미지가 같아진다 */
export const lostShareArt = reactive(new Set<string>());
/** 직접 받는 그림이 실패하면 한 번 더 받기 전에 기다리는 시간(ms). 봇이 대신 받는 그림은 봇이 다시 받는다 */
const AGAIN_MS = 1500;
/** 다시 그리기 전에 뜬 장의 못 받은 그림 자리(투명 1px). 지우면 그림 자리가 비어 배치가 당겨진다 */
const BLANK = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
const bust = (url: string) => `${url}${url.includes("?") ? "&" : "?"}share=${Date.now()}`;
async function load(url: string): Promise<string> {
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.src = url;
  await img.decode();
  const blob = await pngOf(img);
  return new Promise((ok, fail) => {
    const reader = new FileReader();
    reader.onload = () => ok(reader.result as string);
    reader.onerror = () => fail(reader.error);
    reader.readAsDataURL(blob);
  });
}
// 실패도 메뉴를 닫을 때까지 담아 둔다(장을 다시 뜰 때마다 다시 받으면 미리보기와 이미지가 어긋날 수 있다)
function dataOf(url: string): Promise<string | null> {
  let got = inlined.get(url);
  if (!got) {
    // 표가 있는 그림은 CORS로 받을 수 없는 서버의 것이라 바로 대신 받는다
    const token = artTokens[url];
    const direct = () => load(url).catch(() => load(bust(url)));
    got = (token ? load(`/api/me/listening/art/${encodeURIComponent(token)}`) : direct().catch(() => wait(AGAIN_MS).then(direct))).catch(() => {
      lostShareArt.add(url);
      console.warn(`share image: art from ${new URL(url).origin} did not load, drawn as no image`);
      return null;
    });
    inlined.set(url, got);
  }
  return got;
}
const remote = (u: string | null): u is string => !!u && /^https?:/.test(u) && !u.startsWith(location.origin);
async function inline(host: HTMLElement): Promise<void> {
  const jobs: Promise<unknown>[] = [];
  for (const img of host.querySelectorAll("img")) {
    const u = img.getAttribute("src");
    img.removeAttribute("srcset");
    if (remote(u)) jobs.push(dataOf(u).then((d) => (img.src = d ?? BLANK)));
  }
  for (const im of host.querySelectorAll("image")) {
    const u = im.getAttribute("href");
    if (remote(u)) jobs.push(dataOf(u).then((d) => im.setAttribute("href", d ?? BLANK)));
  }
  await Promise.all(jobs);
  await Promise.all([...host.querySelectorAll("img")].map((img) => img.decode().catch(() => undefined)));
}

// 장의 복제: 미리보기 틀은 줄이기를 풀고, 요약 카드 슬롯은 칸 너비를 SLOT_W로 둔다.
// 나가는 이미지는 꽉 찬 사각형이라(봇이 그린 카드도 같다) 모서리와 그림자는 뺀다
function cloneOf(card: HTMLElement): HTMLElement | null {
  const source = sourceOf(card);
  if (!source) return null;
  const host = source.cloneNode(true) as HTMLElement;
  // 굴러가는 숫자는 자리마다 숫자 띠(span 수십 개)를 둔다. 뜨기는 노드마다 스타일을 읽어 띠가 요약 카드 노드의 절반이 되므로
  // 보이는 숫자 하나만 남긴다. 띠 너비는 가장 넓은 숫자로 정해지므로 원래 너비를 그대로 준다
  const strips = source.querySelectorAll<HTMLElement>(".roll-strip.roll-run");
  host.querySelectorAll<HTMLElement>(".roll-strip.roll-run").forEach((strip, i) => {
    const shown = strip.children[Number(strip.style.getPropertyValue("--to"))];
    if (!shown || !strips[i]) return;
    // 요약 카드는 칸 너비(cqw)로 그려 복제본에서 글자가 커지므로 글자 크기에 대한 비율로 준다
    const look = getComputedStyle(strips[i]);
    strip.style.width = `${parseFloat(look.width) / parseFloat(look.fontSize)}em`;
    strip.replaceChildren(shown);
    strip.classList.remove("roll-run");
  });
  if (!source.classList.contains("@container")) {
    host.style.transform = "none";
    return host;
  }
  host.style.width = `${SLOT_W}px`;
  const face = host.firstElementChild as HTMLElement | null;
  if (face) Object.assign(face.style, { borderRadius: "0", boxShadow: "none" });
  return host;
}

let warmed = false;
/** 버리는 첫 판의 배율 */
const WARM_SCALE = 0.25;

/** 받아 둔 바깥 그림(원래 크기의 data URL)과 못 받은 그림 목록을 비운다. 메뉴를 닫을 때 부른다 */
export function forgetShareArt(): void {
  inlined.clear();
  lostShareArt.clear();
}

/**
 * card(공유 메뉴 묶음의 장 하나)를 PNG로 뜬다. stash는 복제를 잠깐 둘 화면 밖 자리로, 장과 같은 색 체계(--md-*) 아래에 있어야 한다.
 * 장이 다 놓이기를 기다린 뒤 뜨고, 그 PNG와 뜬 때의 모습(lookOf)을 돌려준다. 못 뜨면 던진다. 못 받은 바깥 그림은 비워 두고 lostShareArt에 올린다(콘솔에 그 출처를 남긴다).
 * pause: 단계 사이에 기다릴 것(사용자가 만지는 동안 메인 스레드를 비워 두기)
 */
export async function makeShareImage(card: HTMLElement, stash: HTMLElement, pause: () => Promise<void> = () => Promise.resolve()): Promise<{ blob: Blob; look: string }> {
  const [{ snapdom }] = await Promise.all([lib(), settled(card)]);
  const look = lookOf(card);
  const host = cloneOf(card);
  if (!host) throw new Error("share card has no preview");
  stash.append(host);
  try {
    // 복제는 붙는 순간 등장 애니메이션을 처음부터 다시 돈다. 끝 상태로 보내고, 끝이 없는 것은 멈춘다
    for (const a of host.getAnimations({ subtree: true })) {
      if (Number.isFinite(a.effect?.getComputedTiming().endTime ?? Infinity)) a.finish();
      else a.cancel();
    }
    await inline(host);
    await pause();
    const scale = OUT_W / host.offsetWidth;
    // fast: false는 복제를 프레임마다 끊어 해서 뜨는 동안에도 화면이 움직인다
    // 페이지를 연 뒤 처음 뜨는 판은 글꼴을 다 싣기 전에 그려 글자가 빠질 수 있어 한 번 떠서 버린다(글꼴만 실으면 되어 작게 뜬다)
    if (!warmed) {
      await (await snapdom(host, { scale: WARM_SCALE, fast: false })).toCanvas();
      warmed = true;
      await pause();
    }
    const shot = await snapdom(host, { scale, fast: false });
    await pause();
    return { blob: await pngOf(await shot.toCanvas()), look };
  } finally {
    host.remove();
  }
}
