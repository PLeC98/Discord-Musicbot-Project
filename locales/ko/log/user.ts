// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 로그 문구: 사용자 설정(user 분류)

const user = {
  userSettingsJsonInvalid: ({ userId }: { userId: string }) => `사용자 ${userId} 설정 읽기 실패(정하지 않은 것으로 읽음): 올바른 JSON 형식이 아님`,
  userSettingsValueInvalid: ({ userId, fields }: { userId: string; fields: string }) => `사용자 ${userId} 설정의 ${fields} 값 검증 실패(정하지 않은 것으로 읽음)`,
  userSettingsNotifyFailed: () => `사용자 설정 변경 알림 처리 실패:`,
  userSettingsReadFailed: () => `사용자 설정 읽기 실패(정하지 않은 것으로 적용):`,
  /** 대시보드 서버 배치 저장. rev: 저장된 번호, pruned: 나간 것이 확인돼 뺀 서버 수 */
  guildLayoutSaved: ({ userId, rev, guilds, folders, pruned }: { userId: string; rev: number; guilds: number; folders: number; pruned: number }) => `사용자 ${userId} 서버 배치 저장: rev ${rev}, 서버 ${guilds}개, 폴더 ${folders}개, 나간 서버 ${pruned}개 정리`,
  /** sent: 화면이 보낸 rev, stored: 저장된 rev */
  guildLayoutConflict: ({ userId, sent, stored }: { userId: string; sent: number; stored: number }) => `사용자 ${userId} 서버 배치 저장 거절(다른 곳에서 먼저 저장): 보낸 rev ${sent}, 저장된 rev ${stored}`,
  guildLayoutSaveFailed: ({ userId }: { userId: string }) => `사용자 ${userId} 서버 배치 저장 실패:`,
  /** 계정 삭제. via: 진입점(discord, dashboard), 나머지: 지운 개수. 사용자 id 는 남기지 않는다 */
  accountErased: ({ via, personalPlays, queueRows, sessions }: { via: string; personalPlays: number; queueRows: number; sessions: number }) => `계정 삭제(${via}): 개인 청취 기록 ${personalPlays}개, 대기열에서 넣은 사람 ${queueRows}곡, 로그인 세션 ${sessions}개. 스냅샷에서도 지우는 중`,
  accountEraseFailed: ({ error }: { error: string }) => `계정 삭제 시작 실패(아무것도 지우지 않음): ${error}`,
  /** step: 단계 이름(count, settings, requester, sessions) */
  accountEraseStepFailed: ({ step, error }: { step: string; error: string }) => `계정 삭제 단계 ${step} 실패(한 시간 뒤 다시 함): ${error}`,
  accountEraseResumeFailed: ({ error }: { error: string }) => `남은 계정 삭제 이어 가기 실패(한 시간 뒤 다시 함): ${error}`,
  accountExportAborted: ({ error }: { error: string }) => `개인 데이터 ZIP 전송 중단: ${error}`,
  accountExportFailed: ({ error }: { error: string }) => `개인 데이터 받기 실패(이번 받기는 간격에 세지 않음): ${error}`,
};

export { user };
