// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 운영자 패널: API 키 탭의 바깥 서비스 키(Spotify, Last.fm, ListenBrainz, AcoustID)

/** 서비스마다: 제목, 용도, 툴팁, 입력란 이름(키 발급 주소는 components/ConfigServiceKeys) */
const services = {
  spotify: {
    title: "Spotify",
    purpose: "스포티파이 링크를 공식 API로 열 때 써요. 넣지 않아도 링크는 열려요.",
    tip: "넣으면 트랙, 앨범, 아티스트를 공식 API로 먼저 열고, 실패하면 키 없이 쓰는 웹 플레이어 경로로 열어요. 재생목록은 늘 웹 플레이어 경로예요.\nSpotify for Developers의 Dashboard에서 앱을 만들면 발급돼요.",
    fields: { clientId: "Client ID", clientSecret: "Client Secret" },
  },
  lastfm: {
    title: "Last.fm",
    purpose: "자동재생 장르의 Last.fm 출처에서 써요.",
    tip: "API 계정을 만들면 키와 시크릿이 발급되는데, 키만 입력하면 돼요.",
    fields: { apiKey: "API 키" },
  },
  listenbrainz: {
    title: "ListenBrainz",
    purpose: "자동재생 장르의 ListenBrainz 출처에서 써요.",
    tip: "ListenBrainz 설정 페이지에 있는 사용자 토큰이에요.",
    fields: { token: "사용자 토큰" },
  },
  acoustid: {
    title: "AcoustID",
    purpose: "청취 기록의 곡을 소리로 찾을 때 써요. 넣으면 재생한 곡의 소리 지문을 AcoustID로 보내요.",
    tip: "AcoustID 사이트에 로그인하면 API Key 화면에 있어요. 넣지 않아도 곡 이름으로 찾아요.",
    fields: { userKey: "사용자 API 키" },
  },
};

const groupTitle = "서비스 키";
const linkLabel = "키 발급";
/** 입력란의 상태 */
const state = {
  none: "없음",
  ok: (last4: string | null) => (last4 ? `저장됨 · 끝 ${last4}` : "저장됨"),
  again: "다시 입력해 주세요",
};
const againTip = "암호화 키(SECRETS_KEY)가 바뀌었거나 저장된 값이 손상되어 복호화할 수 없어요.";
/** 바꾼 때 */
const updated = (when: string) => `${when}에 변경`;
const placeholderNew = "붙여넣기";
const placeholderReplace = "변경하려면 새 값을 입력해요";
const save = "저장";
const saving = "저장 중…";
const test = "연결 테스트";
const testing = "테스트 중…";
const clear = "이 서비스의 키 모두 삭제";
const savedDone = (title: string) => `${title} 키를 저장했어요`;
const clearedDone = (title: string) => `${title} 키를 삭제했어요`;
const saveFailed = (title: string) => `${title} 키를 저장하지 못했어요.`;
const clearFailed = (title: string) => `${title} 키를 삭제하지 못했어요.`;
const testFailed = (title: string) => `${title} 연결 테스트를 하지 못했어요.`;
const loadFailed = "서비스 키 상태를 불러오지 못했어요.";
/** AcoustID 계정 연결(키를 붙여 넣는 대신 AcoustID에서 승인) */
const link = {
  start: "AcoustID로 연결",
  starting: "연결 요청 중…",
  pending: "AcoustID 페이지에서 이 봇을 승인해 주세요. 승인하면 키가 자동으로 저장돼요.",
  code: "승인 코드",
  open: "승인 페이지 열기",
  cancel: "취소",
  done: "AcoustID 계정을 연결했어요",
  startFailed: "AcoustID 연결을 시작하지 못했어요.",
  pollFailed: "AcoustID 연결 상태를 불러오지 못했어요.",
  cancelFailed: "AcoustID 연결을 취소하지 못했어요.",
  ended: {
    declined: "AcoustID에서 연결을 거절했어요.",
    expired: "승인 기한이 지났어요. 다시 연결해 주세요.",
    revoked: "AcoustID에서 연결이 끊겼어요. 다시 연결해 주세요.",
    failed: "AcoustID에 연결을 요청하지 못했어요. 잠시 뒤 다시 시도해 주세요.",
  },
};
/** 연결 테스트 결과 */
const check = {
  ok: "연결됐어요. 키가 맞아요.",
  missing: "저장된 키가 없어요.",
  rejected: "서비스가 키를 거절했어요. 값을 확인해 주세요.",
  unreachable: "서비스에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.",
};

export { services, groupTitle, linkLabel, state, againTip, updated, placeholderNew, placeholderReplace, save, saving, test, testing, clear, savedDone, clearedDone, saveFailed, clearFailed, testFailed, loadFailed, link, check };
