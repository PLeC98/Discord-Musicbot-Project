// /privacy 패널의 문구(내 청취 기록 켜기, 사용 중지, 삭제)

import type { PersonalState } from "../../../src/rules/listening.ts";

/** 패널의 제목, 설명, 지금 상태, 버튼, 삭제 확인 */
const panel = () => ({
  title: "내 청취 기록",
  about: "켜면 내가 들은 곡과 들은 시간을 기록해 내 통계에 써요. 다른 사람에게는 보이지 않아요.",
  state: (state: PersonalState) => (state.kind === "on" ? `현재 설정: **켜짐**${state.since === null ? "" : ` (<t:${Math.floor(state.since / 1000)}:D>부터)`}` : state.kind === "paused" ? "현재 설정: **사용 중지** (지난 기록은 남아 있어요)" : "현재 설정: **꺼짐**"),
  turnOn: "켜기",
  resume: "다시 켜기",
  pause: "사용 중지",
  pauseAndDelete: "사용 중지 및 기록 삭제",
  delete: "기록 삭제",
  confirm: "지금까지의 내 청취 기록을 모두 삭제해요. 되돌릴 수 없어요.",
  confirmDelete: "삭제",
  cancel: "취소",
});

export { panel };
