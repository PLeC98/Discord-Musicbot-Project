// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 첫 설정에서 정하고 있는 값. 화면(app/setup/server)과 터미널(app/setup/terminal)이 같은 것을 쓴다.
// 디스코드에 확인한 값만 들고 있다가 한 번만 넘긴다. 앞의 값이 바뀌면 그 값에 의존하는 확인 결과도 버린다. 토큰과 시크릿은 view에 담지 않는다

import { refused, redirectState, type FoundApp } from "../../dashboard/connection-checks.ts";
import type { AddressView, Basics, Permissions, Phase, Progress, RedirectState, Refusal, SetupView } from "../../dashboard/contract/setup.ts";
import type { Language } from "../../rules/languages.ts";

/** 값의 확인(dashboard/connection-checks). 테스트와 데모는 가짜를 넘긴다 */
type Checks = {
  /** appId: 이 앱의 토큰만 받는다(null이면 아무 앱이나) */
  token(value: string, appId: string | null): Promise<FoundApp | Refusal>;
  /** want에 적은 것만 바꾼다 */
  permissions(token: string, want: Partial<Permissions>): Promise<FoundApp | Refusal>;
  address(raw: string, port: number | null): Promise<AddressView | Refusal>;
  /** 맞으면 null */
  secret(value: string, appId: string): Promise<Refusal | null>;
};

/**
 * 이미 정해져 있어 묻지 않는 값. appId: 이 앱의 토큰만 받는다. port: 환경 변수로 정한 포트(다른 포트를 넣어도 이것을 쓴다),
 * secret.fixed: 환경 변수로 정한 시크릿이라 새로 받아도 소용없다
 */
type Known = {
  token: { value: string; found: FoundApp } | null;
  appId: string | null;
  secret: { value: string; fixed: boolean } | null;
  address: AddressView | null;
  port: number | null;
  basics: boolean;
};

/** 정한 값. basics: 묻지 않았으면 null, language: 직접 고른 진행 언어(고르지 않았으면 null) */
type Settled = { token: string; secret: string; address: AddressView; found: FoundApp; basics: Basics | null; language: Language | null };

type DraftView = Pick<SetupView, "app" | "intents" | "userInstall" | "address" | "redirect" | "secret" | "basics" | "progress"> & { settled: Omit<SetupView["settled"], "logLanguage"> };

/** defaults: 기본 설정을 고르지 않고 끝냈을 때의 값 */
function createDraft({ known, checks, defaults }: { known: Known; checks: Checks; defaults: Basics }) {
  let token = known.token?.value ?? null;
  let found = known.token?.found ?? null;
  let secret = known.secret?.value ?? null;
  let secretSettled = secret !== null;
  let address = known.address;
  let basics: Basics | null = null;
  let progress: Progress | null = null;
  const redirectNow = (): RedirectState | null => (found && address && secret !== null ? redirectState(found.redirects, address.url) : null);
  let redirect = redirectNow();

  let finish!: (settled: Settled) => void;
  const finished = new Promise<Settled>((resolve) => (finish = resolve));
  let tellSeen!: () => void;
  const seen = new Promise<void>((resolve) => (tellSeen = resolve));

  // 요청을 들어온 차례대로 하나씩 처리한다. 두 탭이 함께 보내도 한 앱의 값만 남는다. 저장한 뒤에는 아무것도 바꾸지 않는다
  let tail: Promise<unknown> = Promise.resolve();
  function inTurn(run: () => Promise<Refusal | null> | Refusal | null): Promise<Refusal | null> {
    const out = tail.then(() => (progress ? null : run()));
    tail = out.catch(() => undefined);
    return out;
  }

  /** 들고 있는 시크릿이 새로 확인한 앱의 것인지. 환경 변수의 시크릿이 맞지 않으면 토큰을 거절하고, 저장해 둔 것이면 다시 받는다 */
  async function keepSecret(appId: string): Promise<Refusal | null> {
    if (!known.secret || !secretSettled) {
      // 시크릿은 앱마다 다르다
      if (found?.app.id !== appId) secret = null;
      return null;
    }
    const problem = await checks.secret(known.secret.value, appId);
    if (!problem) return null;
    if (problem.reason !== "secret-wrong") return problem;
    if (known.secret.fixed) return { reason: "other-app" };
    secret = null;
    secretSettled = false;
    return null;
  }

  return {
    /** 정한 값을 기다린다. 시작을 누르면 한 번 넘긴다 */
    finished,
    /** 켜졌거나 켜지 못했다는 상태를 화면이 받아 갔다 */
    seen,
    token: (value: string) =>
      inTurn(async () => {
        if (known.token) return null;
        const out = await checks.token(value.trim(), known.appId);
        if (refused(out)) return out;
        const refusal = await keepSecret(out.app.id);
        if (refusal) return refusal;
        token = value.trim();
        found = out;
        redirect = redirectNow();
        return null;
      }),
    /** 특권 인텐트와 사용자 설치를 바꾼다. want에 적은 것만 */
    permissions: (want: Partial<Permissions>) =>
      inTurn(async () => {
        if (token === null) return { reason: "incomplete" };
        const out = await checks.permissions(token, want);
        if (refused(out)) return out;
        found = out;
        return null;
      }),
    address: (raw: string, port: number | null) =>
      inTurn(async () => {
        if (known.address) return null;
        const out = await checks.address(raw.trim(), known.port ?? port);
        if (refused(out)) return out;
        if (address?.url !== out.url) redirect = null;
        address = out;
        return null;
      }),
    /** value가 null이면 들고 있는 시크릿으로 돌아올 주소의 등록만 다시 확인한다 */
    secret: (value: string | null) =>
      inTurn(async () => {
        if (token === null || !found || !address) return { reason: "incomplete" };
        const next = value === null || secretSettled ? null : value.trim();
        if (next === null && secret === null) return { reason: "empty" };
        if (next !== null) {
          const problem = await checks.secret(next, found.app.id);
          if (problem) return problem;
        }
        const now = await checks.token(token, found.app.id);
        if (refused(now)) return now;
        if (next !== null) secret = next;
        found = now;
        redirect = redirectNow();
        return null;
      }),
    basics: (value: Basics) =>
      inTurn(() => {
        if (!known.basics) basics = value;
        return null;
      }),
    /** 정한 값을 넘긴다. 정하지 않은 것이 있으면 거절한다. language: 직접 고른 진행 언어 */
    start: (language: Language | null) =>
      inTurn(() => {
        if (token === null || !found || !address || secret === null) return { reason: "incomplete" };
        progress = { phase: "save", done: false, failed: null };
        finish({ token, secret, address, found, basics: known.basics ? null : (basics ?? defaults), language });
        return null;
      }),
    view(): DraftView {
      if (progress && (progress.done || progress.failed !== null)) tellSeen();
      return {
        settled: { token: known.token !== null, address: known.address !== null, secret: secretSettled, basics: known.basics },
        app: found?.app ?? null,
        intents: found?.intents ?? null,
        userInstall: found?.userInstall ?? null,
        address,
        redirect,
        secret: secret !== null,
        basics,
        progress,
      };
    },
    /** 켜는 과정을 알린다(저장한 뒤). 끝났거나 실패한 뒤에는 바꾸지 않는다 */
    report: {
      phase(phase: Phase) {
        if (progress && !progress.done && progress.failed === null) progress = { ...progress, phase };
      },
      done() {
        if (progress && progress.failed === null) progress = { ...progress, done: true };
      },
      /** why: 켜지 못한 까닭 한 줄 */
      failed(why: string) {
        if (progress && !progress.done) progress = { ...progress, failed: progress.failed ?? why };
      },
    },
  };
}
type Draft = ReturnType<typeof createDraft>;

export { createDraft };
export type { Checks, Draft, DraftView, Known, Settled };
