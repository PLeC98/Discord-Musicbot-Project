// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 운영자 패널 백업 탭의 사용자 데이터 삭제 카드(운영자가 사용자 대신 계정을 삭제한다).
// 삭제되는 데이터와 주의 문장은 계정 삭제와 같은 문장(bot.privacy.account)을 쓴다

const title = "사용자 데이터 삭제";
/** 카드 설명과 쓰는 기준. 본인 확인 없이 지우면 남의 데이터를 지울 수 있어 기준을 지킨 요청만 지운다 */
const desc = "다른 사람의 데이터를 운영자가 대신 지우는 기능이에요. 본인인지 확인하지 않고 지우면 다른 사람의 데이터를 잘못 지울 수 있고, 되돌릴 수 없어요. 대부분의 요청은 거절하고 직접 삭제하는 방법을 안내하면 돼요.";
const useWhen = {
  title: "이럴 때만 지워요(모두 맞아야 해요)",
  items: ["삭제할 계정의 주인이 직접 그 계정으로 운영자에게 DM을 보냈어요. 보낸 계정의 ID가 지울 ID와 같아요.", "DM에 데이터를 삭제해 달라는 뜻이 분명하게 적혀 있어요.", "/privacy나 대시보드로 직접 삭제하는 방법을 먼저 안내했는데도 직접 할 수 없다고 해요."],
  /** 위 셋과 따로 지우는 경우 */
  discord: "디스코드가 공식 경로로 특정 사용자의 데이터 삭제를 요청했을 때도 지워요. 디스코드가 보낸 요청인지 먼저 확인해 주세요.",
};
const refuseWhen = {
  title: "이럴 때는 지우지 말고 거절해요",
  items: ["메일, 다른 디스코드 계정, 다른 메신저로 온 요청(그 계정의 주인인지 알 수 없어요)", "다른 사람의 데이터를 지워 달라는 요청(DM에 적힌 ID가 보낸 계정의 ID와 달라요)", "계정을 잃어버려서 그 계정으로 연락할 수 없다는 요청", "데이터를 삭제해 달라는 뜻이 분명하지 않은 요청"],
};
const copy = "복사";
/** 봇 이름을 모를 때 템플릿에 넣는 이름 */
const botFallback = "봇";
const copied = "복사했어요";
/** 거절 답장(요청자에게 보내는 글이라 격식체). bot: 봇 이름, dashboard: 대시보드 주소 */
const refuseTemplate = {
  title: "거절 답장 템플릿",
  body: ({ bot, dashboard }: { bot: string; dashboard: string }) =>
    [
      `안녕하세요. ${bot} 운영자입니다.`,
      "보내 주신 데이터 삭제 요청은 처리하지 않았습니다. 요청하신 분이 해당 계정의 소유자인지 확인할 수 없기 때문입니다.",
      "",
      "봇에 저장된 데이터는 해당 계정으로 직접 삭제하실 수 있습니다.",
      "- 디스코드: /privacy 명령어를 실행한 뒤 '계정 삭제' 버튼을 누르시면 됩니다(봇과의 DM에서도 사용할 수 있습니다).",
      // 디스코드 마크다운의 <주소>: 링크의 끝이 분명하고 미리보기를 붙이지 않는다
      `- 대시보드: <${dashboard}>에 로그인한 뒤 '설정'의 '내 데이터'에서 '계정 삭제' 버튼을 누르시면 됩니다.`,
      "",
      "직접 삭제하실 수 없다면 삭제할 계정으로 저에게 DM을 보내 주시기 바랍니다. 계정을 잃어버리셨다면 디스코드에서 계정을 먼저 복구해 주시기 바랍니다.",
      "본인 확인 전에는 해당 계정의 데이터가 있는지도 알려 드릴 수 없습니다.",
    ].join("\n"),
};
/** 펼쳐야 ID 입력란이 나온다 */
const confirmed = "확인했어요";
const confirmedDesc = "위 조건에 모두 맞거나 디스코드의 공식 요청이에요";
const idLabel = "사용자 ID";
const idPlaceholder = "17~20자리 숫자";
const lookup = "조회";
const looking = "조회 중…";
const lookupFailed = "사용자를 조회하지 못했어요";

/** 대상의 디스코드 계정. missing: 디스코드에 없다(삭제된 계정이거나 잘못된 ID), failed: 디스코드에 묻지 못했다 */
const missing = "디스코드에서 찾을 수 없는 계정이에요";
const failed = "디스코드에서 계정 정보를 불러오지 못했어요";
const retry = "다시 조회";

/** 지금 DB에 남은 데이터 */
const items = {
  settings: "사용자 설정",
  personalPlays: "개인 청취 기록",
  savedRecaps: "저장된 리캡",
  queueRows: "대기열에 넣은 곡",
  sessions: "대시보드 로그인 세션",
};
const has = (yes: boolean) => (yes ? "있음" : "없음");
const count = (n: number) => `${n}개`;
const empty = "지금 DB에는 남은 데이터가 없어요. 스냅샷 사본에는 남아 있을 수 있어요.";
const pending = "삭제를 처리하는 중이에요. 스냅샷 사본을 정리하고 있어요.";

const erase = "삭제";
const confirmTitle = "이 사용자의 데이터를 삭제할까요?";
/** 확인 창 첫 줄: 대상(이름을 모르면 ID만) */
const target = (id: string, name: string | null) => (name ? `대상: ${name} (${id})` : `대상: ${id}`);
const done = "사용자 데이터를 삭제했어요";
const doneBody = (n: { personalPlays: number; savedRecaps: number; queueRows: number; sessions: number }) => `개인 청취 기록 ${n.personalPlays}개, 저장된 리캡 ${n.savedRecaps}개, 대시보드 로그인 세션 ${n.sessions}개를 삭제하고, 대기열에 넣은 곡 ${n.queueRows}개에서 넣은 사람 이름을 지웠어요.`;
const eraseFailed = "사용자 데이터를 삭제하지 못했어요";
/**
 * 삭제 통보 답장(요청자에게 보내는 글이라 격식체). date: 삭제한 날, removed: 삭제한 것(비면 지금 DB에 남은 데이터가 없었다), retention: 남는 기록의 보관(봇 설정값).
 * 사본 정리 기한(7일)은 지금 동작 그대로 적는다
 */
const noticeTemplate = {
  title: "삭제 통보 답장 템플릿",
  body: ({ bot, date, id, removed, retention }: { bot: string; date: string; id: string; removed: string[]; retention: { logFile: boolean; logDays: number | null; auditDays: number } }) =>
    [
      `안녕하세요. ${bot} 운영자입니다.`,
      removed.length ? `요청하신 대로 ${date}에 계정(ID ${id})의 데이터를 삭제했습니다.` : `요청하신 대로 ${date}에 계정(ID ${id})의 데이터 삭제 요청을 처리했습니다.`,
      "",
      removed.length ? `삭제한 데이터: ${removed.join(", ")}` : "확인 결과 봇에 저장된 데이터는 없었습니다.",
      "백업본에 남은 데이터도 7일 안에 삭제됩니다.",
      ...(retention.logFile ? [retention.logDays ? `봇 진단 로그에 남은 기록은 약 ${retention.logDays}일 후 삭제됩니다.` : "봇 진단 로그에 남은 기록은 저장 용량이 가득 차면 오래된 것부터 삭제됩니다."] : []),
      `접속기록은 관련 법령 및 개인정보 처리방침에 따라 ${retention.auditDays % 365 ? `${retention.auditDays}일` : `${retention.auditDays / 365}년`}간 보존합니다.`,
      ...(removed.length ? ["", "삭제한 데이터는 복구할 수 없습니다."] : []),
    ].join("\n"),
  /** 삭제한 것의 이름 */
  removed: {
    settings: "사용자 설정",
    personalPlays: (n: number) => `개인 청취 기록 ${n}개`,
    savedRecaps: (n: number) => `저장된 리캡 ${n}개`,
    sessions: (n: number) => `대시보드 로그인 세션 ${n}개`,
    queueRows: (n: number) => `대기열에 남은 신청곡 ${n}곡의 신청자 이름`,
  },
  date: (at: Date) => `${at.getFullYear()}년 ${at.getMonth() + 1}월 ${at.getDate()}일`,
};

export { title, desc, useWhen, refuseWhen, copy, botFallback, copied, refuseTemplate, confirmed, confirmedDesc, noticeTemplate, idLabel, idPlaceholder, lookup, looking, lookupFailed, missing, failed, retry, items, has, count, empty, pending, erase, confirmTitle, target, done, doneBody, eraseFailed };
