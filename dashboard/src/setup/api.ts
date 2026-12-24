// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 첫 설정 서버에 보내는 요청. 주소의 # 뒤에 있는 일회용 코드를 읽고 주소에서 지운 뒤 요청 헤더로만 보낸다

import type { Refusal, SetupView } from "../../../src/dashboard/contract/setup.ts";

const CODE_KEY = "setup:code";

/** 새로고침해도 이어지게 이 탭에만 둔다 */
function takeCode(): string {
  const code = location.hash.slice(1);
  if (code) {
    sessionStorage.setItem(CODE_KEY, code);
    history.replaceState(null, "", location.pathname + location.search);
  }
  return code || (sessionStorage.getItem(CODE_KEY) ?? "");
}
const code = takeCode();
// 이 탭에 새 링크를 붙여 넣으면 # 뒤만 달라 브라우저가 다시 읽지 않는다
addEventListener("hashchange", () => location.hash && location.reload());

/** 답을 기다리는 시간(ms). 터널이 끊기면 답도 오류도 오지 않는다 */
const ANSWER_MS = 30_000;

type Answer = { view: SetupView } | { refusal: Refusal };

async function call(method: "GET" | "POST", path: string, body?: unknown): Promise<Answer> {
  try {
    const res = await fetch(`/api/setup${path}`, { method, headers: { "X-Setup-Code": code, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(ANSWER_MS) });
    const data: unknown = await res.json();
    return res.ok ? { view: data as SetupView } : { refusal: data as Refusal };
  } catch {
    return { refusal: { reason: "network" } };
  }
}

export { call };
export type { Answer };
