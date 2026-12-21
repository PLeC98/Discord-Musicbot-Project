// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 운영자 패널의 "고급 설정 보기". 켜면 고급 항목이 제자리에 보이고, 끄면 빠진다.
// 어느 기기로 열어도 같게 서버(settings.db의 panel 문서)에 둔다. 읽기 전과 못 읽었을 때 고급 항목은 빠진다(스위치는 그리지 않는다)

import { ref } from "vue";
import axios from "axios";
import { notifyProblem } from "./toasts.ts";
import type { PanelPrefs } from "../../../src/dashboard/contract/admin.ts";
import { text } from "../text/index.ts";

export const showAdvanced = ref(false);
/** 서버에서 읽었는가. 읽기 전, 못 읽었을 때는 스위치를 그리지 않는다 */
export const panelPrefsState = ref<"loading" | "ready" | "failed">("loading");

/** 운영자 패널을 열 때 한 번 읽는다. 못 읽으면 꺼진 채로 두고 알린다 */
export async function loadPanelPrefs() {
  try {
    showAdvanced.value = (await axios.get<PanelPrefs>("/api/admin/panel")).data.advanced;
    panelPrefsState.value = "ready";
  } catch (e) {
    if (panelPrefsState.value === "loading") panelPrefsState.value = "failed";
    // 고급 항목이 빠진 까닭을 알린다. 다음에 열 때 다시 읽는다
    notifyProblem(e, text.tunables.visibility.loadFailed);
  }
}

/** 곧바로 바꾸고 서버에 쓴다. 못 쓰면 되돌리고 알린다 */
export async function setShowAdvanced(on: boolean) {
  const before = showAdvanced.value;
  showAdvanced.value = on;
  try {
    showAdvanced.value = (await axios.put<PanelPrefs>("/api/admin/panel", { advanced: on })).data.advanced;
  } catch (e) {
    showAdvanced.value = before;
    notifyProblem(e, text.tunables.visibility.saveFailed);
  }
}
