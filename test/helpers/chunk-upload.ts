// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 테스트: routes/uploads로 파일을 청크로 올려 업로드 id를 받는다. 앱에 express.json과 /api/admin/uploads가 있어야 한다

import type { UploadPurpose } from "../../src/dashboard/contract/uploads.ts";

/** origin의 /api/admin/uploads로 file을 chunk 바이트씩 올린다. 다 올린 업로드 id */
async function uploadVia(origin: string, purpose: UploadPurpose, file: Buffer, chunk = Math.max(1, file.length)): Promise<string> {
  const start = await fetch(`${origin}/api/admin/uploads`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ purpose, size: file.length }) });
  if (start.status !== 200) throw new Error(`업로드 시작 ${start.status}: ${await start.text()}`);
  const { id } = (await start.json()) as { id: string };
  for (let at = 0; at < file.length; at += chunk) {
    const res = await fetch(`${origin}/api/admin/uploads/${id}?offset=${at}`, { method: "PUT", headers: { "content-type": "application/octet-stream" }, body: file.subarray(at, at + chunk) });
    if (res.status !== 200) throw new Error(`청크 ${at} ${res.status}: ${await res.text()}`);
  }
  return id;
}

export { uploadVia };
