// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 리캡 카드 이미지(봇이 그린 JPEG) 받기. 이야기 끝 페이지(이미지를 그대로 보여 준다)와 공유 창이 같은 것을 나눠 쓴다(같은 주소는 한 번만 받는다).
// 받자마자 클립보드용 PNG도 만들어 둔다(클립보드는 누른 그 순간에 써야 하고 JPEG를 받지 않는다). 실패한 것은 다시 호출하면 새로 받는다

import { ref, watch, type Ref } from "vue";
import type { CardStyle } from "../../../src/rules/recap-look.ts";

/** 받은 카드: 원본(blob), 화면에 쓸 주소(url), 클립보드용 PNG */
type CardImage = { blob: Blob; url: string; png: Promise<Blob | null> };

const got = new Map<string, Promise<CardImage | null>>();
// 받기는 한 번에 하나씩(서버는 한 사람이 한 장씩만 그리며 기다리게 해 겹쳐 호출하면 거절한다)
let queue: Promise<unknown> = Promise.resolve();

// JPEG → PNG
async function pngOf(blob: Blob): Promise<Blob | null> {
  try {
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
    return await new Promise((done) => canvas.toBlob(done, "image/png"));
  } catch {
    return null;
  }
}

/** 카드 주소의 이미지. 못 받으면 null */
function cardImage(url: string): Promise<CardImage | null> {
  let job = got.get(url);
  if (!job) {
    job = queue
      .then(() => fetch(url, { credentials: "same-origin" }))
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => (blob ? { blob, url: URL.createObjectURL(blob), png: pngOf(blob) } : null))
      .catch(() => null);
    got.set(url, job);
    queue = job.catch(() => null);
    void job.then((one) => one || got.delete(url));
  }
  return job;
}

/** 바탕을 붙인 카드 주소 */
const cardUrlWith = (base: string, style: string) => `${base}${base.includes("?") ? "&" : "?"}style=${style}`;

export { cardImage, cardUrlWith };
export type { CardImage };

/**
 * 카드 공유 조작(공유 창과 이야기 끝 페이지가 같이 쓴다). active가 참인 동안 고른 바탕(style)의 카드를 받아 ready에 둔다.
 * save는 내려받기, copy는 PNG를 클립보드로(누른 그 순간에 쓰기를 시작한다), shareOut은 기기의 공유(파일 공유가 되는 기기만, canShareFiles).
 * pick은 바탕 고르기, status는 마지막 조작의 결과 문장(texts의 값. 표시 언어가 바뀌어도 맞게 호출할 때마다 읽는다).
 * style을 넘기면 그 바탕을 같이 쓴다(이야기의 끝 페이지 카드와 공유 창이 같은 바탕을 보이게)
 */
export function useCardShare(base: () => string, fileName: () => string, active: () => boolean, texts: () => { saved: string; copied: string; copyFailed: string; failed: string }, style: Ref<CardStyle> = ref<CardStyle>("art")) {
  const ready = ref<CardImage | null>(null);
  const loading = ref(false);
  const status = ref("");
  watch(
    () => [active(), style.value, base()] as const,
    async ([on, one, url]) => {
      if (!on) return;
      status.value = "";
      loading.value = true;
      const result = await cardImage(cardUrlWith(url, one));
      if (style.value !== one) return;
      loading.value = false;
      ready.value = result;
      if (!result) status.value = texts().failed;
    },
    { immediate: true },
  );
  const canShareFiles = typeof navigator.canShare === "function" && navigator.canShare({ files: [new File([""], "x.jpg", { type: "image/jpeg" })] });

  function save() {
    const blob = ready.value?.blob;
    if (!blob) return;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = fileName();
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    status.value = texts().saved;
  }
  // 클립보드에는 PNG Promise를 바로 넘긴다(누른 순간의 사용자 동작 안에서 쓰기를 시작해야 한다)
  function copy() {
    const png = ready.value?.png;
    if (!png || typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
      status.value = texts().copyFailed;
      return;
    }
    const item = new ClipboardItem({ "image/png": png.then((b) => b ?? Promise.reject(new Error("png"))) });
    navigator.clipboard.write([item]).then(
      () => (status.value = texts().copied),
      () => (status.value = texts().copyFailed),
    );
  }
  function shareOut() {
    const blob = ready.value?.blob;
    if (!blob) return;
    // 사용자가 닫은 것(AbortError)은 알릴 것이 없다
    navigator.share({ files: [new File([blob], fileName(), { type: blob.type || "image/jpeg" })] }).catch(() => undefined);
  }
  const pick = (one: CardStyle) => (style.value = one);
  return { style, ready, loading, status, canShareFiles, pick, save, copy, shareOut };
}
