// /privacy 패널의 문구(내 청취 기록 켜기, 비공개 세션, 사용 중지, 삭제)와 /incognito의 답

import type { PersonalState } from "../../../src/rules/listening.ts";

// 디스코드 시각 표시: 보는 사람의 시간대로 남은 시간과 시각(5시간 후인 21:30)
const until = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `<t:${s}:R>인 <t:${s}:t>`;
};

const panel = () => ({
  title: "내 청취 기록",
  about: "켜면 내가 들은 곡과 청취 시간을 기록해 내 통계에 써요. 다른 멤버에게는 보이지 않아요.",
  state: (state: PersonalState) => {
    if (state.kind === "on") return "현재 설정: **켜짐**";
    if (state.kind === "incognito") return `현재 설정: **비공개 세션** (${until(state.until)}까지 기록하지 않아요)`;
    return state.kind === "paused" ? "현재 설정: **사용 중지** (지난 기록은 남아 있어요)" : "현재 설정: **꺼짐**";
  },
  incognitoOn: "비공개 세션",
  incognitoOff: "비공개 세션 끄기",
  incognitoNote: "비공개 세션은 기본 6시간 동안 내 기록을 남기지 않아요. 시간은 `/incognito`에서 정할 수 있어요.",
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

/** /incognito의 답. on: 켠 뒤(until은 끝나는 때), off: 끈 뒤 */
const incognito = () => ({
  title: "비공개 세션",
  on: (ms: number) => `${until(ms)}까지 내 청취 기록을 남기지 않아요. 지금 듣는 곡부터 적용돼요.`,
  serverNote: "서버 통계에는 그대로 들어가지만, 누가 들었는지는 남지 않아요.",
  off: "비공개 세션을 껐어요. 지금부터 다시 기록해요.",
  /** 자동완성 선택지의 길이(분) */
  length: (minutes: number) => [Math.floor(minutes / 60) ? `${Math.floor(minutes / 60)}시간` : "", minutes % 60 ? `${minutes % 60}분` : ""].filter(Boolean).join(" "),
  turnOff: "비공개 세션 끄기",
});

export { panel, incognito };
