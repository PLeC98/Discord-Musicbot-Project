// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 서버 설정 화면(카드마다 볼 수 있는 계층은 서버의 dashboard/settings-cards)

const backToPlayer = "재생 화면으로";
const back = "돌아가기";
const loadFailed = "설정을 불러오지 못했어요.";
const saveFailed = "설정을 저장하지 못했어요.";

/**
 * 상주 모드(디스코드 /247). enabledIn은 켜져 있을 때의 스위치 글: 채널 이름이 길면 이름만 줄이게 앞뒤를 나눈다(볼 수 없는 채널이면 enabled).
 * locked: 바꿀 수 없을 때 잠근 스위치의 툴팁(지금 상태). 바꿀 수 없는 이유는 봇 문장표의 거절 문장
 */
const stay = {
  title: "상주 모드",
  desc: "켜면 사람이 없어도 음성 채널에서 나가지 않고 계속 머물러요.",
  enable: "상주 모드 켜기",
  /** 켜져 있지만 머무는 채널을 볼 수 없을 때 */
  enabled: "상주 모드 켜짐",
  enabledIn: { before: "상주 모드 켜짐 (", after: ")" },
  locked: (on: boolean) => (on ? "상주 모드가 켜진 채로 잠겨 있어요!" : "잠겨 있어서 상주 모드를 켤 수 없어요!"),
  failed: "상주 모드를 켜거나 끄지 못했어요.",
};

/** 볼륨 정규화(디스코드 /normalize). locked, failed는 상주 모드와 같은 자리 */
const normalize = {
  title: "볼륨 정규화",
  desc: "곡과 영상마다 제각각인 볼륨을 비슷하게 맞춰요.",
  enable: "볼륨 정규화 켜기",
  enabled: "볼륨 정규화 켜짐",
  locked: stay.locked,
  failed: "볼륨 정규화를 바꾸지 못했어요.",
};

/** 서버 청취 기록(디스코드 /setting과 같다). 끄면 기록을 삭제해 확인을 받는다 */
const listening = {
  title: "청취 기록",
  desc: "이 서버에서 재생한 곡과 청취 시간을 기록해 서버 통계에 써요. 누가 들었는지는 남기지 않아요.",
  enable: "청취 기록 켜기",
  enabled: "청취 기록 켜짐",
  confirmTitle: "청취 기록을 끌까요?",
  confirmBody: "이 서버의 청취 기록을 모두 삭제해요. 되돌릴 수 없어요.",
  confirmButton: "끄고 삭제",
  failed: "청취 기록 설정을 바꾸지 못했어요.",
};

/** 리캡 공지 주기(디스코드 /setting과 같은 값). needsListening은 청취 기록이 꺼져 있을 때 버튼 그룹 자리의 막힘 */
const recapAnnounce = {
  title: "리캡 공지",
  desc: "리캡이 준비되면 채널에 알려요. 재생 패널 맨 아래의 알림도 이 주기를 따라요.",
  label: "공지 주기",
  cadence: { month: "매달", quarter: "분기마다", year: "매년", off: "끄기" } as Record<string, string>,
  cadenceDesc: { month: "월간, 분기, 연간 리캡을 알려요.", quarter: "분기, 연간 리캡을 알려요.", year: "연간 리캡만 알려요.", off: "알리지 않아요." } as Record<string, string>,
  needsListening: "청취 기록이 꺼져 있어요",
  failed: "리캡 공지 주기를 바꾸지 못했어요.",
};

/** 봇 전용 채널 */
// descUnread: 봇이 메시지 내용을 읽지 못할 때(Message Content Intent 꺼짐)
const channel = { title: "봇 전용 채널", desc: "명령어 없이 링크나 검색어만 입력해도 재생돼요. 컨트롤 패널과 공지도 이 채널을 우선 사용해요.", descUnread: "봇이 채팅 내용을 읽을 수 없게 설정돼 있어 `/play`로 곡을 넣어야 해요. 컨트롤 패널과 공지는 이 채널을 우선 사용해요.", none: "지정 안 함" };

/** DJ 역할. 선택할 수 있는 수는 max */
const dj = {
  title: "DJ 역할",
  desc: "재생 제어를 역할 보유자와 서버 관리자로 제한해요. 설정하지 않으면 모든 유저가 제어할 수 있어요.",
  noRoles: "이 서버에 지정할 수 있는 역할이 없어요",
  noMatch: "일치하는 역할이 없어요",
  picked: (count: number, max: number) => `선택됨: ${count} / ${max}`,
};

/** SponsorBlock 자동 스킵 */
const sponsor = {
  title: "SponsorBlock 자동 스킵",
  desc: "뮤직비디오의 인트로, 최종 화면, 음악이 아닌 구간 등을 SponsorBlock 데이터를 사용해 건너뛰어요.",
  masterOff: "봇 전역 설정에서 SponsorBlock이 꺼져 있어 이 서버 설정은 적용되지 않아요.",
  enable: "이 서버에서 자동 스킵 사용",
  categories: "건너뛸 구간 종류",
  help: "각 구간 설명 보기",
  helpLabel: "각 구간 설명",
};

/** 한 번에 넣을 재생목록 곡 수 */
const playlistAdd = {
  title: "한 번에 넣을 재생목록 곡 수",
  desc: "많은 곡이 포함된 재생목록을 한 번에 다 넣지 않고 설정한 곡만큼만 넣어요. 남은 곡은 이어서 넣을 수 있어요.",
  choose: "곡 수 선택",
  /** 기본값 버튼의 곡 수 뒤에 붙는 표시. 좁은 카드에서는 뺀다 */
  defaultMark: "(기본값)",
  songs: (count: number) => `${count}곡`,
  custom: "직접 입력",
  unit: "곡",
  invalid: (min: number, max: number) => `${min}~${max}곡 사이의 정수로 입력해 주세요.`,
  /** 현재 값 안내: 앞, 값, 뒤로 나눠 값만 굵게 그린다 */
  effectiveBefore: "한 번에 ",
  effectiveAfter: (min: number, max: number) => `씩 들어가요(${min}~${max}곡, 디스코드에서는 `,
  effectiveEnd: ")",
};

/** 연령 제한 콘텐츠를 틀 곳(봇 운영자가 연령 제한 콘텐츠를 켰을 때만 보인다) */
const agePlace = {
  title: "연령 제한 콘텐츠",
  desc: "연령 제한이 걸린 곡을 어떤 음성 채널에서 재생 가능하게 할지 정해요.",
  choose: "틀 곳 선택",
  channel: "연령 제한 채널에서만",
  all: "모든 채널에서",
  allWarning: "이 서버의 모든 음성 채널에서 연령 제한이 걸린 곡을 재생할 수 있어요. 봇은 청취자의 연령을 확인하지 않아요.",
};

/** 서버 언어(언어가 둘 이상일 때만 보인다. 디스코드 /language의 서버 언어와 같은 값) */
const language = {
  title: "서버 언어",
  desc: "이 서버의 공개 메시지(재생 패널, 알림)에 사용해요.",
  /** 봇 기본 언어를 따름. name은 지금 봇 기본 언어의 이름(디스코드 /language와 같은 모양) */
  followBot: (name: string) => `봇 기본 언어를 따름 (${name})`,
};

/** 봇 내보내기(디스코드에서 봇을 추방할 수 있는 사람). 확인 대화상자는 운영자 패널의 나가기와 같은 결 */
const leave = {
  title: "봇 내보내기",
  desc: "이 서버에서 봇을 내보내요.",
  button: "봇 내보내기",
  confirmTitle: (name: string) => `'${name}'에서 봇을 내보낼까요?`,
  confirmBody: "재생 중인 곡과 대기열은 사라지고 상주 모드도 꺼져요. 서버 설정은 남아서 다시 초대하면 그대로 쓸 수 있어요.",
  done: (name: string) => `'${name}'에서 봇을 내보냈어요.`,
  failed: "봇을 내보내지 못했어요.",
};

export { backToPlayer, back, loadFailed, saveFailed, stay, normalize, listening, recapAnnounce, channel, dj, sponsor, playlistAdd, agePlace, language, leave };
