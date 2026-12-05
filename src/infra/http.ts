// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 외부 서비스로 나가는 HTTP 요청은 모두 이 클라이언트를 지난다. 서비스마다 호출한 결과를 infra/link-status에 남긴다.
// fetch는 응답을 받으면 성공(4xx는 요청의 문제라 성공으로 친다). 5xx, 429, 401, 403(키, 권한이 막혀 쓸 수 없다), 연결 실패, 시간 초과는 실패.
// 상태 코드만으로 판정할 수 없는 서비스는 read로 호출하고 응답을 읽어 판정한다.
// 호출한 쪽이 직접 끊은 것(AbortError)은 서비스 쪽 문제가 아니라 남기지 않는다

import type { RuleProblem } from "../rules/rule-problem.ts";
import { record, type Service } from "./link-status.ts";

type Fetch = typeof fetch;

/** 응답을 읽어 판정한 결과. 실패면 error에 원인(봇 상태 탭에 보이는 link- 규칙 문제) */
type Judged<T> = { value: T; error: RuleProblem | null };

/** 4xx 중 실패로 치는 것: 너무 많이 호출함, 키가 틀림, 권한 없음 */
const FAILED_STATUS = new Set([429, 401, 403]);

/** 실패의 짧은 원인(로그용): 시간 초과, 연결 오류 코드(undici는 cause에 둔다), 이름 */
function reasonOf(error: unknown) {
  if (!(error instanceof Error)) return String(error);
  if (error.name === "TimeoutError") return "timeout";
  const code = (error.cause as { code?: unknown } | undefined)?.code ?? (error as { code?: unknown }).code;
  return typeof code === "string" ? code : error.name;
}

// 기반 층이라 rules의 rule()을 호출하지 않고 같은 형태로 직접 만든다
/** 응답 상태로 실패한 원인 */
const httpProblem = (status: number): RuleProblem => ({ code: "link-http", params: { status } });
/** 예외로 실패한 원인: 시간 초과, 본문을 읽지 못함(read의 판정이 던진 SyntaxError), 연결 오류(코드나 이름) */
function thrownProblem(error: unknown): RuleProblem {
  const reason = reasonOf(error);
  if (reason === "timeout") return { code: "link-timeout" };
  return reason === "SyntaxError" ? { code: "link-bad-body" } : { code: "link-net", params: { code: reason } };
}

/** service로 호출하는 클라이언트. useFetch는 테스트가 가짜 전송을 넣는 곳(null이면 진짜 fetch) */
function httpFor(service: Service) {
  let transport: Fetch | null = null;

  function since(started: number) {
    return Math.round(performance.now() - started);
  }

  function noteThrown(error: unknown, started: number) {
    if (!(error instanceof Error && error.name === "AbortError")) record(service, { ok: false, ms: since(started), error: thrownProblem(error) });
  }

  async function send(input: string | URL | Request, init?: RequestInit): Promise<Response> {
    const started = performance.now();
    let res: Response;
    try {
      res = await (transport ?? fetch)(input, init);
    } catch (error) {
      noteThrown(error, started);
      throw error;
    }
    const failed = res.status >= 500 || FAILED_STATUS.has(res.status);
    record(service, { ok: !failed, ms: since(started), error: failed ? httpProblem(res.status) : null });
    return res;
  }

  /** 응답을 judge로 읽어 판정한다. 보낼 때는 남기지 않고, 판정, 본문 읽기 실패, 예외를 던짐 어느 경우에도 한 번 남긴다 */
  async function read<T>(input: string | URL | Request, init: RequestInit | undefined, judge: (res: Response) => Promise<Judged<T>>): Promise<T> {
    const started = performance.now();
    let judged: Judged<T>;
    try {
      judged = await judge(await (transport ?? fetch)(input, init));
    } catch (error) {
      noteThrown(error, started);
      throw error;
    }
    record(service, { ok: !judged.error, ms: since(started), error: judged.error });
    return judged.value;
  }

  return {
    fetch: send,
    read,
    useFetch(fake: Fetch | null) {
      transport = fake;
    },
  };
}

type HttpClient = ReturnType<typeof httpFor>;

export { httpFor, reasonOf, httpProblem };
export type { HttpClient, Judged };
