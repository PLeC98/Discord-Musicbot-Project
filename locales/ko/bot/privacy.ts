// /privacy 패널의 문구(내 청취 기록 켜기, 사용 중지, 삭제)

import type { PersonalState } from "../../../src/rules/listening.ts";

const panel = () => ({
  title: "내 청취 기록",
  about: "켜면 내가 들은 곡과 청취 시간을 기록해 내 통계에 써요. 다른 멤버에게는 보이지 않아요.",
  state: (state: PersonalState) => (state.kind === "on" ? "현재 설정: **켜짐**" : state.kind === "paused" ? "현재 설정: **사용 중지** (지난 기록은 남아 있어요)" : "현재 설정: **꺼짐**"),
  turnOn: "켜기",
  resume: "다시 켜기",
  pause: "사용 중지",
  pauseAndDelete: "사용 중지 및 기록 삭제",
  delete: "기록 삭제",
  confirm: "지금까지의 내 청취 기록을 모두 삭제해요. 되돌릴 수 없어요.",
  confirmDelete: "삭제",
  cancel: "취소",
  retentionPlaceholder: "기록 보관 기간",
  /** 보관 기간 메뉴의 항목(개월, null이면 무기한) */
  retention: (months: number | null) => (months === null ? "기록 보관 기간: 무기한" : `기록 보관 기간: ${months}개월`),
  retentionConfirm: (months: number) => `보관 기간을 ${months}개월로 줄이면 다음 정리 때 그보다 오래된 기록이 지워져요. 지우기 전에 연간 리캡을 저장해 둬요. 지운 기록은 되돌릴 수 없어요.`,
  retentionConfirmOk: "줄이기",
  retentionNote: "줄이면 다음 정리 때 그보다 오래된 기록이 지워져요. 지우기 전에 연간 리캡을 저장해 둬요.",
});

export { panel };
