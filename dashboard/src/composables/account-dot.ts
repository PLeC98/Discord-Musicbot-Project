// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 계정 메뉴에 볼 것이 있다는 점. 프로필 이미지와 휴대폰의 메뉴 버튼(프로필 이미지가 그 안에 있다)에 함께 띄운다.
// 내 청취 기록 상태는 여기서 읽지 않는다(계정 메뉴가 읽는다)

import { computed } from "vue";
import { useMyListening } from "./my-listening.ts";
import { useRecapAnnounce } from "./recap-announce.ts";
import { text } from "../text/index.ts";

/** recapDot: 아직 안 본 내 새 리캡이 있다, offered: 청취 기록을 켜라는 안내가 떠 있다, dotLabels: 점의 까닭을 읽어 주는 말(비었으면 점이 없다). 로그인한 화면에서만 호출한다 */
export function useAccountDot() {
  const { dot: recapDot } = useRecapAnnounce("me", null);
  const { mine } = useMyListening();
  const offered = computed(() => mine.value?.offer === true);
  const dotLabels = computed(() => [...(recapDot.value ? [text.listeningRecap.announce.dot] : []), ...(offered.value ? [text.shell.listeningOffer.dot] : [])]);
  return { recapDot, offered, dotLabels };
}
