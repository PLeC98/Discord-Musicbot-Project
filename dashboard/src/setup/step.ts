// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 단계마다 같은 일: 보내는 동안의 표시, 거절되면 입력란 아래에 보일 글, 카드 아래 버튼 줄에 띄울 것

import { computed, inject, ref, useId, watchEffect, type InjectionKey, type Ref } from "vue";
import { call } from "./api.ts";
import type { Refusal, SetupView } from "../../../src/dashboard/contract/setup.ts";
import { T } from "./text.ts";

/** 거절된 까닭의 글. 디스코드의 상태 코드와 DNS 결과는 그대로 붙인다 */
function refusalText({ reason, status, detail }: Refusal): string {
  const more = reason === "discord" && status ? ` (HTTP ${status})` : detail ? ` (${detail})` : "";
  return `${T.problems[reason]}${more}`;
}

function useStep(apply: (view: SetupView) => void) {
  const busy = ref(false);
  const refused = ref<Refusal | null>(null);
  const reason = computed(() => refused.value?.reason ?? null);
  // 진행 언어를 바꾸면 떠 있던 글도 바뀐다
  const problem = computed(() => (refused.value ? refusalText(refused.value) : ""));
  const refuse = (refusal: Refusal | null) => void (refused.value = refusal);
  /** 됐으면 새 상태를 넘기고 true */
  async function send(path: string, body: unknown = {}): Promise<boolean> {
    if (busy.value) return false;
    busy.value = true;
    refuse(null);
    const answer = await call("POST", path, body);
    busy.value = false;
    if ("refusal" in answer) {
      refuse(answer.refusal);
      return false;
    }
    apply(answer.view);
    return true;
  }
  return { busy, reason, problem, refuse, send };
}

/** 카드 아래 버튼 줄. id: 띄운 단계(바뀌면 버튼을 새로 만들어 앞 단계의 기다리는 표시가 따라오지 않는다). label, run: 주된 버튼. back: 앞 단계로(돌아갈 단계가 없으면 화면이 버튼을 빼므로 단계는 따지지 않는다), cancel: 이 단계 안에서 하던 것을 그만둔다(있으면 이전 대신 보인다) */
type Footer = { id: string; label: string; run: () => unknown; busy?: boolean; back?: () => void; cancel?: (() => unknown) | false; skip?: { label: string; run: () => void } | false };
/** 화면이 들고 있는 버튼 줄: 띄울 것과, 주된 버튼에 포커스 주기 */
type FooterSlot = { now: Ref<Footer | null>; focus: () => void };
const FOOTER: InjectionKey<FooterSlot> = Symbol("setup-footer");

/** 이 단계의 버튼을 버튼 줄에 띄운다. 돌려주는 함수는 주된 버튼에 포커스를 준다(입력란이 사라진 뒤 Enter 로 이어 가게) */
function useFooter(make: () => Omit<Footer, "id">): () => void {
  const slot = inject(FOOTER)!;
  const id = useId();
  watchEffect(() => (slot.now.value = { id, ...make() }));
  return slot.focus;
}

export { FOOTER, useFooter, useStep, refusalText };
export type { Footer };
