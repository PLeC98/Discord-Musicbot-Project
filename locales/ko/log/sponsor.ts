// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 로그 문구: SponsorBlock(sponsor 분류)

const sponsor = {
  segmentSkipCheck: ({ guildId }: { guildId: string }) => `SponsorBlock 구간 건너뛰기 확인(서버=${guildId})`,
  endSegmentReached: ({ title }: { title: string }) => `${title}: 종료 구간 도달, 트랙 종료`,
  segmentSkipped: ({ title, toSeconds }: { title: string; toSeconds: number }) => `${title}: 구간 건너뜀 → ${toSeconds}s`,
  segmentSkipFailed: ({ title, toSeconds, error }: { title: string; toSeconds: number; error: string }) => `SponsorBlock 구간 건너뛰기 실패: ${title} | 이동 지점=${toSeconds}초 | ${error}`,
  segmentLookup: () => `SponsorBlock 구간 조회`,
  apiRequest: () => `SponsorBlock API 요청`,
  segmentRefreshWrite: () => `SponsorBlock 구간 갱신 중 캐시 DB 쓰기`,
  segmentLookupStore: () => `SponsorBlock 구간 조회 중 캐시 DB 읽기와 쓰기`,
  segmentFetchFailed: ({ videoId, reason }: { videoId: string; reason: string }) => `SponsorBlock 조회 실패: ${videoId} | ${reason}`,
  segmentRefetchFailed: ({ videoId, error }: { videoId: string; error: string }) => `SponsorBlock 구간 다시 받기 실패: ${videoId} | ${error}`,
  segmentLookupFailed: ({ videoId, error }: { videoId: string; error: string }) => `SponsorBlock 구간 조회 실패: ${videoId} | ${error}`,
  notSegmentApi: ({ apiBase, failed }: { apiBase: string; failed: string }) => `${apiBase}의 응답이 SponsorBlock 구간 API 응답이 아님(${failed}). SponsorBlock API 주소와 해시 접두어 길이 설정을 확인하세요`,
};

export { sponsor };
