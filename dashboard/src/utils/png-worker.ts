// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 받은 그림(ImageBitmap)을 PNG로 굽는 Worker. 부르는 쪽은 share-image.ts다

/** 굽기 요청: id는 요청과 응답을 짝짓는 번호 */
export interface PngJob {
  id: number;
  bitmap: ImageBitmap;
}
/** 굽기 응답: blob이나 error 중 하나 */
export interface PngDone {
  id: number;
  blob?: Blob;
  error?: string;
}

// 화면 타입 검사에는 DOM 타입만 있어 Worker 전역(DedicatedWorkerGlobalScope) 타입이 없다
const scope = self as unknown as { onmessage: ((e: MessageEvent<PngJob>) => void) | null; postMessage(done: PngDone): void };
async function encode({ id, bitmap }: PngJob): Promise<PngDone> {
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
    bitmap.close();
    return { id, blob: await canvas.convertToBlob({ type: "image/png" }) };
  } catch (e) {
    return { id, error: String(e) };
  }
}
scope.onmessage = ({ data }) => void encode(data).then((done) => scope.postMessage(done));
