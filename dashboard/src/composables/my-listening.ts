// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 내 청취 기록(개인 기록)의 지금 상태. 계정 메뉴(비공개 세션, 켜라는 안내)와 설정 페이지(사용, 사용 중지, 삭제, 시간대, 보관 기간)가 같은 값을 보고 바꾼다

import { ref } from "vue";
import axios from "axios";
import { notifyProblem } from "./toasts.ts";
import { formatClock, formatDate } from "../utils/locale.ts";
import type { IncognitoBody, MyListening, MyListeningBody, OfferCloseBody } from "../../../src/dashboard/contract/identity.ts";
import { text } from "../text/index.ts";

const mine = ref<MyListening | null>(null);
const busy = ref(false);
let loading: Promise<void> | null = null;

/** 서버에서 다시 읽는다. 실패는 던진다(부르는 쪽이 보여 줄 곳을 정한다) */
function loadMine(): Promise<void> {
  loading ??= axios
    .get<MyListening>("/api/me/listening")
    .then((reply) => void (mine.value = reply.data))
    .finally(() => (loading = null));
  return loading;
}

// 바꾸는 요청 하나. 진행 중이면 무시한다. 실패하면 알리고 false
async function change(run: () => Promise<{ data: MyListening }>, failed: string): Promise<boolean> {
  if (busy.value) return false;
  busy.value = true;
  try {
    mine.value = (await run()).data;
    return true;
  } catch (error) {
    notifyProblem(error, failed);
    return false;
  } finally {
    busy.value = false;
  }
}

/** 켜기, 사용 중지, 삭제. agreed: 켜기 전 만 14세 이상 확인을 거쳤다(확인한 적이 없으면 서버가 이 값 없이는 켜지 않는다) */
const saveListening = (action: MyListeningBody["action"], agreed?: boolean) => change(() => axios.put<MyListening>("/api/me/listening", { action, ...(agreed ? { agreed } : {}) } satisfies MyListeningBody), text.settings.listening.saveFailed);

/** 비공개 세션을 minutes분 동안 켜거나(지금부터 다시 센다) 끈다(null) */
const saveIncognito = (minutes: number | null) => change(() => axios.put<MyListening>("/api/me/listening/incognito", { minutes } satisfies IncognitoBody), text.shell.incognito.failed);

/** 켜라는 안내를 닫는다. declined: 다시 안내하지 않는다 */
const closeOffer = (declined: boolean) => change(() => axios.put<MyListening>("/api/me/listening/offer", { declined } satisfies OfferCloseBody), text.shell.listeningOffer.failed);

/** 비공개 세션이 끝나는 때. 오늘이면 시각만, 아니면 날짜와 시각 */
function untilText(at: number): string {
  const sameDay = new Date(at).toDateString() === new Date().toDateString();
  return sameDay ? formatClock(at) : `${formatDate(at, { month: "long", day: "numeric" })} ${formatClock(at)}`;
}

/** 내 청취 기록 상태와 바꾸기. 모든 화면이 같은 값을 쓴다 */
export function useMyListening() {
  return { mine, busy, loadMine, saveListening, saveIncognito, closeOffer, untilText };
}
