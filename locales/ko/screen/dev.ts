// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 운영자 패널: 개발자 옵션 탭(켜고 끄기, 권한 적용해서 보기)

/** 켜고 끄기. 봇 정보 탭의 Version을 7번 눌러 켜고(그동안의 알림), 이 탭 맨 위 스위치로 끈다 */
const toggle = {
  title: "개발자 옵션 사용",
  desc: "끄면 이 탭이 사라지고 권한 적용해서 보기도 해제돼요. 봇 정보 탭의 Version을 7번 누르면 다시 켜져요.",
  left: (n: number) => `개발자 옵션까지 ${n}번 남았어요.`,
  unlocked: "개발자 옵션을 켰어요.",
  already: "개발자 옵션이 이미 켜져 있어요.",
  open: "열기",
};

/** 권한 적용해서 보기 */
const viewAs = {
  title: "권한 적용해서 보기",
  desc: "설정한 권한으로 대시보드를 표시해요.",
  tip: "화면뿐 아니라 백엔드가 허용하는 동작도 선택한 권한을 따라요.\n각 서버에서 실제로 가진 권한보다 높게 적용되지는 않아요.\n이 패널은 어느 권한으로 보든 계속 열 수 있어요.",
  label: "권한 수준",
  none: { label: "오버라이드 안 함 (운영자)", desc: "일반 사용 시의 권한과 같아요." },
  failed: "권한 수준을 바꾸지 못했어요.",
};

export { toggle, viewAs };
