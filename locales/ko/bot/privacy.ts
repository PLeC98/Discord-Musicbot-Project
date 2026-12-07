// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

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
    if (state.kind === "on") return "현재 설정: **사용 중**";
    if (state.kind === "incognito") return `현재 설정: **비공개 세션** (${until(state.until)}까지 기록하지 않아요)`;
    return state.kind === "paused" ? "현재 설정: **사용 중지됨** (지난 기록은 남아 있어요)" : "현재 설정: **꺼짐**";
  },
  /** 비공개 세션 안내. command는 /incognito의 명령 멘션(누르면 입력창에 채워진다) */
  incognitoNote: (command: string) => `비공개 세션은 기본 6시간 동안 내 기록을 남기지 않아요. 시간은 ${command}에서 정할 수 있어요.`,
  turnOn: "사용 설정",
  menuPlaceholder: "설정 바꾸기",
  /** 설정 바꾸기 메뉴의 항목(label)과 고르면 무엇이 되는지(description, 100자까지) */
  actions: {
    incognito: { label: "비공개 세션 시작", description: "기본 6시간 동안 내 기록을 남기지 않아요" },
    incognitoOff: { label: "비공개 세션 끄기", description: "지금부터 다시 기록해요" },
    pause: { label: "사용 중지", description: "지난 기록은 남기고 새로 기록하지 않아요" },
    pauseAndDelete: { label: "사용 중지 및 기록 삭제", description: "새로 기록하지 않고 지금까지의 기록을 모두 삭제해요" },
    resume: { label: "다시 사용", description: "지금부터 다시 기록해요" },
    delete: { label: "기록 삭제", description: "남아 있는 기록을 모두 삭제해요" },
  },
  confirmTitle: "개인 청취 기록을 삭제할까요?",
  confirm: "지금까지 기록된 개인 청취 기록을 모두 삭제해요. 되돌릴 수 없어요.",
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

/** 계정: 개인 데이터 받기(내보내기)와 계정 삭제, 켤 때의 만 14세 확인 */
const account = () => ({
  export: "개인 데이터 받기",
  erase: "계정 삭제",
  exportTitle: "개인 데이터",
  exportBody: "봇에 저장된 데이터 사본이 준비됐어요.",
  exportTooLarge: "파일이 커서 여기로 보낼 수 없어요. 대시보드 설정에서 받아 주세요.",
  eraseTitle: "계정을 삭제할까요?",
  /** 계정 삭제 확인 문구의 설명, 삭제되는 데이터(label: 머리말, list: 목록), 주의(strong: 진입점이 굵게 그리는 함수) */
  eraseBody: "봇에 저장된 개인 데이터를 전부 삭제해요.",
  eraseItems: { label: "삭제되는 데이터", list: "개인 청취 기록, 사용자 설정, 저장된 리캡, 대기열에 남은 사용자 이름, 대시보드 로그인 정보" },
  eraseWarningLabel: "주의",
  eraseWarning: (strong: (text: string) => string) => `이 동작은 파괴적인 동작이며 ${strong("되돌릴 수 없어요")}.`,
  erasedTitle: "계정을 삭제했어요",
  /** 삭제 결과. 7일은 스냅샷 사본에서 지운 계정을 빼는 기한(store/snapshots 의 ACCOUNT_COPY_LIMIT_MS), 30일은 복원 방지 값의 보관 기간(store/account-erasures 의 TOMBSTONE_MS) */
  erased: "봇에 저장된 개인 데이터를 삭제했어요. 백업 사본에 남은 데이터는 7일 안에 지워지고, 옛 백업에서 되살아나지 않도록 막아 두는 기록은 30일 뒤에 지워져요. 로그에 남은 일부 기록은 정해진 보관 기간이 지나면 지워져요.",
  onConfirm: "만 14세 이상만 켤 수 있어요. 만 14세 미만이면 법정대리인의 동의가 있어야 해요.",
  onTitle: "만 14세 이상인가요?",
  onAgree: "만 14세 이상이에요",
  /** 내보내기 묶음의 README.txt. generatedAt: 만든 때(ISO), dashboard: 대시보드에서 받았나(기기 기록이 들어 있다) */
  readme: ({ generatedAt, dashboard }: { generatedAt: string; dashboard: boolean }) =>
    [
      "개인 데이터",
      `만든 때: ${generatedAt}`,
      "",
      "파일",
      "- data.json: 봇에 저장된 개인 데이터 전부예요. 이 파일이 정본이에요.",
      "- personal-plays.csv: 내 청취 기록이에요. data.json의 personalPlays와 같은 내용을 표로 정리했어요.",
      "",
      "data.json 의 항목",
      "- account: 언어, 리캡 통계 시간대 설정, 기록 보관 기간(개월, 없으면 무기한), 개인 청취 기록 설정(사용 여부, 마지막 삭제 시각, 만 14세 이상 확인 시각)",
      "- personalPlays: 내 청취 기록. 서버 ID, 시작과 끝 시각, 재생 시간, 들은 시간, 함께 들은 시간(밀리초), 종료 사유, 곡을 넣은 방법, 곡(제목, 올린 사람, 플랫폼, 곡 식별 키, 요청 링크)",
      "- savedRecaps: 저장해 둔 연간 리캡(보관 기간이 지나 원본이 지워지기 전에 남긴 것)",
      "- queue: 서버 대기열에 저장돼 있는 곡 중 내가 넣은 곡",
      dashboard ? "- sessions: 대시보드 로그인 세션과 기기(브라우저, IP, 로그인 시각, 마지막 활동 시각)" : "- 대시보드 로그인 기기 기록은 디스코드로 받는 파일에 넣지 않아요. 대시보드 설정에서 받을 수 있어요.",
      "",
      "시각은 모두 UTC 기준(ISO 8601)이에요.",
      "청취 기록은 내 통계와 연간 리캡을 보여 주려고 보관해요. 보관 기간과 그 밖의 궁금한 점은 봇 운영자에게 문의해 주세요.",
      "",
    ].join("\n"),
});

export { panel, incognito, account };
