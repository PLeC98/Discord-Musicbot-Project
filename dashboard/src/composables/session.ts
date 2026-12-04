// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 로그인 세션과 서버 연결의 상태. 요청 모듈이 적고, 화면은 대화상자, 띠를 표시하며 SSE 연결, 주기 읽기를 멈춘다
// ended: 401을 받았다(세션이 끝났다). 다시 로그인할 때까지 SSE 연결을 닫는다. 편집 중인 화면은 그대로 둔다
// reauth: 민감한 조작이 로그인한 지 오래되어 거절됐다. 세션은 살아 있고, 로그인 창에서 다시 로그인하면 거절된 요청을 다시 보낸다
// offline: 마지막 요청이 서버에 닿지 못했다(봇이 꺼졌거나 네트워크). 로그아웃이 아니다
// unverified: 화면을 열 때 로그인 확인(/api/me)을 마치지 못했다. 로그인했는지 알 수 없어 화면 대신 안내를 표시한다
// meStatus: 그 확인이 401이 아닌 상태로 거절됐다(요청 한도, 서버 오류). 응답이 없었으면 null
// gateway: 앞단(프록시)이 봇에 연결하지 못해 반환한 상태(502, 503, 504). 응답이 아예 없었으면 null
// streamDown: 탭의 SSE 연결(stores/guilds)이 열려 있지 않다. 재연결하는 동안은 30초마다 전부 다시 읽는다
// streamRefused: 서버가 그 연결을 거절한 원인(오류 코드와 HTTP 상태 한 줄). 거절이 아니면 빈 글
// switched: 다른 탭에서 다른 계정으로 로그인했다. 새로고침할 때까지 요청과 SSE 연결을 막는다.
//   고치던 내용을 옮겨 적을 수 있게 자동으로 새로고침하지 않는다

import { reactive } from "vue";
import axios from "axios";
import { loginWait } from "../utils/login-wait.ts";
import { problemCodeOf, replyOf } from "../utils/request.ts";
import { notifyProblem } from "./toasts.ts";
import { text } from "../text/index.ts";

export const session = reactive({ ended: false, reauth: false, offline: false, unverified: false, meStatus: null as number | null, gateway: null as number | null, streamDown: false, streamRefused: "", switched: false });

/** SSE 연결과 주기적 조회를 멈춰야 하는지 반환한다(세션 만료, 계정 변경). 연결을 여닫는 쪽에서 이 상태를 감시한다 */
export const blocked = (): boolean => session.ended || session.switched;

// ── 다시 로그인 ──
// 로그인은 작은 창(로그인 창)에서 한다. 끝나면 그 창(/login-done)이 같은 주소의 탭들에 알리고 자동으로 닫는다.
// window.opener는 쓰지 않는다. 디스코드를 거쳐 오면 끊길 수 있다(브라우저의 창 격리)

const CHANNEL = "musicbot-session";

// 로그인 세션이 유효한지 조용히 확인하는 함수다. 계정 비교까지 수행하는 확인 함수를 앱이 넘긴다(stores/user의 resumeSession)
let loginCheck: () => Promise<boolean> = async () => false;
export function useLoginCheck(check: () => Promise<boolean>): void {
  loginCheck = check;
}

/** 요청에서 받은 401을 처리한다. 로그인 창을 기다리는 동안이면 모아 두었다가 로그인이 끝나면 확인한다(utils/login-wait) */
export const loginWindow = loginWait({ end: () => (session.ended = true), check: () => loginCheck() });

/** 로그인 창을 연다. 사용자가 누른 때에만 호출한다(아니면 브라우저가 막는다) */
export function openLoginWindow(): void {
  loginWindow.opened();
  const width = 520;
  const height = 760;
  const left = Math.max(0, window.screenX + (window.outerWidth - width) / 2);
  const top = Math.max(0, window.screenY + (window.outerHeight - height) / 2);
  window.open("/auth/login?popup=1", "musicbot-login", `popup,width=${width},height=${height},left=${left},top=${top}`);
}

/** 로그인 창이 호출한다: 로그인을 마쳤다 */
export function announceSignedIn(): void {
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage("signed-in");
  channel.close();
}

/** 다른 창에서 로그인을 마치면 호출한다. 떼는 함수를 돌려준다 */
export function onSignedIn(listener: () => void): () => void {
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = (event: MessageEvent) => {
    if (event.data === "signed-in") listener();
  };
  return () => channel.close();
}

// 다시 로그인을 기다리는 요청들. 마치면 다시 보내고(true), 그만두면 원래 거절대로 실패한다(false)
let reauthWaiters: Array<(signedIn: boolean) => void> = [];

/** 위험한 조작이 reauth-required로 거절됐다. 대화상자를 열고 다시 로그인을 마칠 때까지 기다린다 */
export function waitForReauth(): Promise<boolean> {
  session.reauth = true;
  return new Promise((resolve) => reauthWaiters.push(resolve));
}

/** 다시 로그인을 마쳤거나(true) 그만뒀다(false) */
export function endReauth(signedIn: boolean): void {
  session.reauth = false;
  const waiters = reauthWaiters;
  reauthWaiters = [];
  for (const resolve of waiters) resolve(signedIn);
}

/**
 * 최근 로그인이 필요한 조작의 확인 창을 열기 전에 호출한다. 로그인한 지 오래됐으면 로그인 창을 먼저 연다(공통 요청 모듈의 재로그인 흐름).
 * within: 그 조작이 허용하는 로그인 뒤 경과 시간. 계속해도 되면 true, 아니면 false다(다시 로그인 거절이 아닌 실패는 알린다)
 */
export async function ensureRecentLogin(within?: number): Promise<boolean> {
  try {
    await axios.get("/api/me/recent-login", within ? { params: { within } } : undefined);
    return true;
  } catch (error) {
    if (problemCodeOf(replyOf(error)) !== "reauth-required") notifyProblem(error, text.shell.checkFailed);
    return false;
  }
}

/** SSE 연결과 주기적 조회를 해도 되는지 반환한다. 탭이 보이고 세션이 살아 있으며 계정이 바뀌지 않았을 때만 참이다 */
export const live = (): boolean => !document.hidden && !blocked();
