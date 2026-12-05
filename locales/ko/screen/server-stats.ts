// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 서버 통계 화면(그 서버의 멤버면 본다. 볼 수 없는 음성 채널의 재생은 빠진다)

const back = "돌아가기";

/** 끝난 원인(rules/listening의 EndKind와 기동이 닫은 unknown) */
const endReasons = {
  finished: "끝까지 재생",
  skipped: "건너뜀",
  jumped: "다른 곡으로 이동",
  previous: "이전 곡으로",
  stopped: "정지",
  left: "봇이 나감",
  shutdown: "봇 종료",
  overflow: "길이 초과",
  stalled: "멈춰서 넘김",
  error: "오류",
  switched: "다른 곡으로 바뀜",
  other: "기타",
  unknown: "봇이 꺼져 끝을 모름",
};

export { back, endReasons };
