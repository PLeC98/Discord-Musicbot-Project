// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 테스트용 HTTP 서버를 임의 포트에 연다. fetch는 명세의 "막힌 포트"(6000, 6665 등)로는 요청을 보내지 않아
// (TypeError: fetch failed, cause: bad port) 임의 포트가 거기 걸리면 테스트가 드물게 깨진다. 걸리면 다시 연다.

import { once } from "node:events";
import type { Server } from "node:http";

// https://fetch.spec.whatwg.org/#port-blocking
const BLOCKED = new Set([1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080]);

async function listenForFetch(app: { listen(port: number, host?: string): Server }, host?: string): Promise<Server> {
  for (;;) {
    const server = host ? app.listen(0, host) : app.listen(0);
    if (!server.listening) await once(server, "listening");
    const address = server.address();
    if (address && typeof address === "object" && !BLOCKED.has(address.port)) return server;
    await new Promise((resolve) => server.close(resolve));
  }
}

/** 연 서버의 주소 */
function baseUrl(server: Server) {
  const address = server.address();
  if (!address || typeof address !== "object") throw new Error("포트로 연 서버가 아니다");
  return `http://127.0.0.1:${address.port}`;
}

export { listenForFetch, baseUrl };
