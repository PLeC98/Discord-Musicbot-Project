// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 저장된 자동재생 스위치("genres" 문서의 enabled). 꺼져 있으면 운영자 패널이 AI 보조 탭을 숨긴다(AI 보조는 자동재생에서만 쓴다)

import { ref } from "vue";
import axios from "axios";
import type { ConfigFile } from "../../../src/dashboard/contract/admin.ts";

/** 읽기 전, 못 읽었을 때는 켜진 것으로 본다(탭을 숨기지 않는다) */
export const autoplayOn = ref(true);

/** 운영자 패널을 열 때 한 번 읽는다. 그 뒤로는 자동재생 편집기가 읽고 저장할 때 맞춘다 */
export async function loadAutoplaySwitch() {
  try {
    autoplayOn.value = (await axios.get<ConfigFile>("/api/admin/config/genres")).data.data.enabled !== false;
  } catch {
    // 같은 문서를 읽는 자동재생 탭이 실패를 알린다
  }
}
