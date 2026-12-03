// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 운영자 패널 백업 탭의 사용자 데이터 삭제 카드(운영자가 사용자 대신 계정을 삭제한다).
// 카드는 해요체, 요청한 사람에게 보내는 답장과 통지서는 운영자의 법적 대응이라 격식체다. 삭제되는 데이터와 주의 문장은 계정 삭제와 같은 문장(bot.privacy.account)을 쓴다

import type { UserEraseRetention } from "../../../src/dashboard/contract/user-erase.ts";

const title = "사용자 데이터 삭제";
/** 카드 설명. strong: 화면이 굵게 그리는 함수 */
const intro = (strong: (text: string) => string) => `이 봇에 저장된 다른 사람의 데이터를 디스코드 사용자 ID(Snowflake ID)로 운영자가 대신 지우는 기능이에요. 한번 삭제하면 ${strong("되돌릴 수 없어요")}. 아래에서 ID는 모두 디스코드 사용자 ID를 말해요.`;
/** 주의. 본인 확인 없이 지우면 남의 개인정보를 침해할 수 있어 확인된 요청만 지운다 */
const caution = (strong: (text: string) => string) => `요청한 사람이 그 데이터의 본인이거나 정당한 대리인인지 확인하지 않고 지우면, 다른 사람의 개인정보를 침해할 수 있어요. 확인이 안 되는 요청은 ${strong("거절")}하세요. 거절할 때는 그 ID의 데이터가 있는지 없는지(조회 결과)를 알려 주지 마세요.`;
const useWhen = {
  title: "이럴 때 삭제해요(둘 중 하나)",
  items: ["본인 요청: 삭제할 ID의 계정에서 운영자에게 디스코드 DM을 보냈고(보낸 계정의 ID와 삭제할 ID가 같아요), 데이터를 삭제해 달라는 뜻이 분명해요.", "공식 요청: 디스코드, 법원, 감독기관에서 온 요청이에요. 정말 그곳에서 온 것인지, 이 봇의 운영자에게 해당하는 요청인지, 어디까지 지우라는 것인지 확인하세요."],
};
const verifyFirst = {
  title: "이런 요청은 바로 지우지도, 바로 거절하지도 말고 먼저 확인 절차를 안내해요",
  items: ["메일, 다른 메신저, 다른 디스코드 계정으로 온 요청: 삭제할 ID의 계정에서 DM을 보내 달라고 안내하세요.", "무엇을 지워 달라는 것인지 분명하지 않은 요청: 어떤 데이터를 지우길 원하는지 다시 물어보세요. 확인되기 전에는 지우지 마세요.", "대리인의 요청: 위임받은 사람은 위임장 등으로, 법정대리인(미성년자의 보호자 등)은 법정대리 관계로 대리권을 확인해요. 그와 별도로, 삭제할 디스코드 계정이 그 정보주체의 것인지도 확인해야 해요(그 계정에서 보낸 DM 등)."],
  then: "안내했는데도 끝내 확인할 수 없으면 거절 답장과 통지서를 보내세요.",
};
const deadline = "한국 법이 적용되면 요청을 받은 날부터 10일 안에 결과를 알려야 해요. 확인 절차를 안내하는 동안에도 기한은 처음 요청을 받은 날부터 계산해요. GDPR, 영국, 퀘벡 법이 적용되면 그 법의 기한(지체 없이, 늦어도 1개월이나 30일)도 지켜야 해요.";

const copy = "복사";
const copied = "복사했어요";
/** 봇 이름을 모를 때 템플릿에 넣는 이름 */
const botFallback = "봇";
/** 요청을 받은 날(답장과 통지서에 적는다) */
const receivedOn = "요청을 받은 날";
const subject = "제목";

/** 거절 답장과 통지서. 운영자가 적는 칸 셋(받은 날, 경로, 확인되지 않은 것)은 기본값을 채워 두고 고칠 수 있다 */
const refuse = {
  title: "거절 답장 템플릿",
  channel: "요청 경로",
  channelPlaceholder: "예: 이메일",
  unverified: "이번 요청에서 확인되지 않은 것",
  unverifiedDefault: "이번 요청은 삭제 대상 디스코드 계정에서 보낸 메시지로 접수되지 않아, 요청하신 분과 해당 계정의 관계를 확인할 수 없었습니다. 해당 계정에서 메시지를 보내 주시도록 안내해 드렸으나 확인되지 않았습니다.",
  message: "DM 본문",
  download: "통지서 내려받기",
  fileName: "개인정보 삭제 요청 처리 결과 통지서.txt",
  subject: "개인정보 삭제 요청 처리 결과 안내",
  /** DM 본문 */
  body: ({ bot, received, date }: { bot: string; received: string; date: string }) =>
    [`안녕하십니까, ${bot} 운영자입니다.`, "", `${received}에 접수된 개인정보 삭제 요청을 검토하였으나, 요청하신 분이 삭제 대상 정보의 본인이거나 정당한 대리인인지 확인할 수 없어 요청을 처리하지 못했습니다.`, "", "구체적인 사유, 법적 근거, 직접 삭제하는 방법, 이의제기 및 외부 구제 절차는 첨부한 통지서를 확인해 주시기 바랍니다.", "", "본 결정에 이의가 있으시거나 사유에 대한 설명이 필요하시면 이 메시지에 회신해 주시기 바랍니다.", "", `${bot} 운영자`, date].join("\n"),
  /** 첨부 통지서(txt). channel 이 비면 요청 경로 줄을 뺀다 */
  notice: ({ bot, received, channel, unverified, date, dashboard }: { bot: string; received: string; channel: string; unverified: string; date: string; dashboard: string }) =>
    [
      "개인정보 삭제 요청 처리 결과 통지서",
      "",
      `${bot} 운영자가 귀하의 개인정보 삭제 요청에 대한 처리 결과를 다음과 같이 알려 드립니다.`,
      "",
      "1. 요청과 처리 결과",
      "",
      `- 요청 접수일: ${received}`,
      ...(channel ? [`- 요청 경로: ${channel}`] : []),
      `- 요청 내용: ${bot}에 저장된 개인정보의 삭제`,
      `- 결정일: ${date}`,
      "- 처리 결과: 요청을 처리하지 못함(본인 또는 정당한 대리인임을 확인할 수 없음)",
      "",
      "2. 처리하지 못한 사유",
      "",
      "본 서비스는 디스코드 사용자 ID(Snowflake ID)를 기준으로 개인정보를 관리하며, 실명, 연락처, 이메일처럼 본인 확인에 사용할 수 있는 정보는 수집하지 않습니다. 따라서 삭제 대상 디스코드 계정에서 보낸 메시지로 본인 여부를 확인합니다.",
      "",
      unverified,
      "",
      "디스코드 사용자 ID는 제3자도 알 수 있는 식별자이므로, ID를 알고 있다는 사실만으로는 해당 계정에 대한 권한을 확인할 수 없습니다. 신분증이나 가족관계증명서 같은 서류도 그것만으로는 특정 디스코드 계정과의 관계를 증명할 수 없습니다. 다른 이용자의 개인정보가 잘못 삭제되는 것을 막기 위해 요청을 처리하지 못했습니다.",
      "",
      "본 통지는 삭제 대상 개인정보의 보유 여부를 인정하거나 부인하는 것이 아닙니다.",
      "",
      "3. 법적 근거",
      "",
      "- 본인 또는 대리인 확인: 대한민국 개인정보 보호법 시행령 제45조, 제46조, GDPR 및 UK GDPR 제11조, 제12조 제2항과 제6항, 퀘벡 민간 부문 개인정보 보호법(CQLR c. P-39.1) 제30조",
      "- 결과 통지와 이의제기 안내: 대한민국 개인정보 보호법 제38조 제5항, 같은 법 시행령 제43조 제3항, GDPR 및 UK GDPR 제12조 제4항, 퀘벡 민간 부문 개인정보 보호법 제34조",
      "",
      "각 규정은 해당 법률이 적용되는 경우에만 해당하며, 이 목록에 없는 법률에 따른 권리를 제한하지 않습니다.",
      "",
      "4. 직접 삭제하는 방법",
      "",
      `아래 방법으로는 ${bot}에 저장된 데이터만 삭제되며, 디스코드 계정이나 다른 봇의 데이터는 삭제되지 않습니다. 해당 디스코드 계정에 접근하실 수 있다면 다음 방법으로 직접 삭제하실 수 있습니다.`,
      "",
      "- 디스코드: 해당 계정으로 /privacy 명령어를 실행한 뒤 계정 삭제 버튼을 누릅니다(봇과의 DM에서도 사용할 수 있습니다).",
      `- 웹 대시보드(${dashboard}): 해당 계정으로 로그인한 뒤 설정의 내 데이터에서 계정 삭제 버튼을 누릅니다.`,
      "",
      "계정에 접근하실 수 없다면 디스코드 고객지원(https://support.discord.com/)이나 privacy@discord.com으로 문의하시기 바랍니다. 디스코드의 협조나 계정 복구가 반드시 이루어지는 것은 아닙니다.",
      "",
      "5. 권한을 확인하는 방법",
      "",
      "- 삭제 대상 디스코드 계정에서 운영자에게 메시지를 보내 주시면 본인 요청으로 확인할 수 있습니다.",
      "- 대리인의 경우 대리권을 증명하는 자료(위임장 또는 법정대리 관계를 증명하는 자료)와 함께, 삭제 대상 디스코드 계정이 정보주체의 것임을 확인할 수 있는 수단(해당 계정에서 보낸 메시지 등)이 필요합니다.",
      "- 디스코드, 법원, 감독기관을 통해 권한이 확인되거나 적법한 결정이 있으면 그에 따라 처리합니다. 다만 법원이나 감독기관의 결정을 받는 것이 권리 행사의 필수 조건은 아닙니다.",
      "- 본인 확인에 도움이 되지 않는 신분증 사본이나 주민등록번호 같은 추가 개인정보는 보내지 마시기 바랍니다. 비밀번호, 인증 코드, 복구 코드, 세션 쿠키, 인증 토큰은 어떤 경우에도 보내지 마십시오.",
      "",
      "6. 이의제기",
      "",
      "본 결정에 이의가 있으시거나 사유에 대한 설명이 필요하시면 이 통지서를 받으신 이메일이나 메시지에 회신해 주시기 바랍니다. 새로운 증빙이 없어도 이의를 제기하실 수 있습니다. 접수 사실은 30일 안에 알려 드리고, 지체 없이 검토하여 결과와 그 사유를 알려 드리겠습니다.",
      "",
      "7. 외부 구제 절차",
      "",
      "적용되는 법률에 따라 관할 개인정보 보호 감독기관에 민원을 제기하거나 사법적 구제 절차를 이용하실 수 있습니다.",
      "",
      "- 대한민국 개인정보침해 신고센터: https://privacy.kisa.or.kr/",
      "- 대한민국 개인정보 분쟁조정위원회: https://www.kopico.go.kr/",
      "- 유럽연합 및 유럽경제지역 감독기관 목록: https://www.edpb.europa.eu/contact/contact-dpas_en",
      "- 영국 정보위원회(ICO): https://ico.org.uk/make-a-complaint/",
      "- 캐나다 퀘벡 정보접근위원회(CAI): https://www.cai.gouv.qc.ca/",
      "- 캐나다 개인정보 보호위원회(OPC): https://www.priv.gc.ca/",
      "- 그 밖의 지역의 감독기관 목록: https://globalprivacyassembly.com/participation-in-the-assembly/members-online/",
      "",
      "퀘벡 민간 부문 개인정보 보호법 제42조, 제43조에 따른 심사 대상이면, 거절일 또는 법정 답변 기한이 끝난 날부터 30일 안에 CAI에 심사를 신청하실 수 있습니다. 운영자에게 이의를 제기해도 외부 구제 절차의 법정 기한이 연장되거나 중단되지는 않습니다.",
      "",
      "8. 결정의 범위",
      "",
      "본 결정은 이번 요청에서 권한을 확인하지 못한 데 따른 것일 뿐이며, 앞으로의 권리 행사나 구제 절차 이용을 제한하지 않습니다. 법령상 보존 의무가 있는 경우를 제외하고, 보유 기간 만료 등 다른 사유에 따른 파기는 그대로 이루어집니다.",
      "",
      `${bot} 운영자`,
      date,
      "",
    ].join("\n"),
};

/** 펼쳐야 ID 입력란이 나온다 */
const confirmed = "요청한 사람의 권한과 삭제 범위를 확인했어요";
const confirmedDesc = "본인 요청이거나 확인된 공식 요청일 때만 펼쳐요";
const idLabel = "사용자 ID(Snowflake ID)";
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
 * 삭제 통보 답장. removed: 삭제한 것(비면 지금 DB에 남은 데이터가 없었다), retention: 남는 기록의 보관.
 * 남는 기록은 이유와 기간을 지금 동작 그대로 적는다
 */
const notice = {
  title: "삭제 통보 답장 템플릿",
  subject: "개인정보 삭제 요청 처리 결과 안내",
  body: ({ bot, received, date, id, removed, retention: r }: { bot: string; received: string; date: string; id: string; removed: string[]; retention: UserEraseRetention }) =>
    [
      `안녕하십니까, ${bot} 운영자입니다.`,
      `${received}에 접수된 개인정보 삭제 요청의 처리 결과를 알려 드립니다.`,
      "",
      "1. 처리 결과",
      "",
      `- 처리일: ${date}`,
      `- 처리 대상: 디스코드 사용자 ID ${id}에 대해 ${bot}에 저장된 데이터`,
      removed.length ? `- 삭제한 데이터: ${removed.join(", ")}` : "- 이번 요청으로 바로 삭제할 데이터는 없었습니다. 아래 기록은 별도로 보관되거나 정해진 기간 뒤 삭제됩니다.",
      "",
      "2. 바로 삭제되지 않는 기록",
      "",
      `- 백업 사본: 삭제한 데이터가 남은 백업 사본은 ${r.copyDays}일 안에 해당 데이터를 지우거나 사본째 삭제합니다. 백업 사본이 남아 있는 동안 봇의 스냅샷 복원 기능으로 복원하더라도 삭제한 데이터는 다시 들어오지 않습니다.`,
      `- 복원 방지 값: 이전 백업에서 데이터가 되살아나지 않도록, 사용자 ID로 계산한 값(HMAC)을 ${r.tombstoneDays}일간 보관한 뒤 삭제합니다.`,
      ...(r.logFile ? [`- 진단 로그: 봇의 장애 진단을 위한 로그에는 서버 설정이나 대시보드를 조작한 기록과 일부 오류 기록이 포함될 수 있으며, 해당 기록이 있는 경우 디스코드 이름이나 ID가 남아 있을 수 있습니다. 각 기록은 ${r.logDays ? `기록된 날부터 약 ${r.logDays}일 뒤 삭제됩니다.` : "저장 용량이 가득 차면 오래된 것부터 삭제됩니다."}`] : []),
      `- 운영자 감사 기록: 이번 삭제 처리를 포함한 운영자의 처리 내역(대상 사용자 ID 포함)은 처리 증빙과 부정 조작 방지를 위해 기록된 날부터 ${r.auditDays}일간 보관합니다.`,
      `- 파기 기록: 사용자 ID를 포함하지 않는 삭제 처리 기록(요청일, 처리일, 삭제 건수)을 ${r.erasureMonths}개월간 보관합니다.`,
      "",
      "이용자의 요청이 있더라도 삭제한 데이터를 복원하지는 않습니다.",
      "",
      "3. 문의와 이의제기",
      "",
      "처리 결과나 보관되는 기록에 이의가 있으시면 이 메시지에 회신해 주시기 바랍니다. 적용되는 법률에 따라 관할 개인정보 보호 감독기관에 민원을 제기하거나 사법적 구제 절차를 이용하실 수도 있습니다.",
      "",
      `${bot} 운영자`,
      date,
    ].join("\n"),
  /** 삭제한 것의 이름(격식체 문장 안에 들어간다) */
  removed: {
    settings: "사용자 설정",
    personalPlays: (n: number) => `개인 청취 기록 ${n}개`,
    savedRecaps: (n: number) => `저장된 리캡 ${n}개`,
    sessions: (n: number) => `대시보드 로그인 세션 ${n}개`,
    queueRows: (n: number) => `대기열에 남은 신청곡 ${n}곡의 신청자 이름`,
  },
};
/** 답장과 통지서의 날짜 */
const dateOf = (at: Date) => `${at.getFullYear()}년 ${at.getMonth() + 1}월 ${at.getDate()}일`;

export { title, intro, caution, useWhen, verifyFirst, deadline, copy, copied, botFallback, receivedOn, subject, refuse, confirmed, confirmedDesc, idLabel, idPlaceholder, lookup, looking, lookupFailed, missing, failed, retry, items, has, count, empty, pending, erase, confirmTitle, target, done, doneBody, eraseFailed, notice, dateOf };
