// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 운영자 패널 DB 브라우저의 청취 기록 문구. 격자가 함께 쓰는 문구는 db-grid에 있다.
// 곡 정보는 봇이 영상 제목, 음악 카드, 채널로 판정한 것이고, 여기서 고친 것은 판정보다 앞서 모든 서버의 통계에 반영된다

import type { ListeningTable } from "../../../src/rules/listening-grid.ts";

const tables: Record<ListeningTable, string> = { tracks: "곡 정보", links: "이름 짝", edits: "수정 내역" };

const columns: Record<string, string> = {
  target: "재생 항목",
  videoTitle: "영상 제목",
  channel: "채널",
  kind: "종류",
  artists: "가수",
  title: "곡 제목",
  work: "작품",
  evidence: "확인",
  source: "근거",
  version: "버전",
  plays: "재생 수",
  lastPlayedAt: "마지막 재생",
  length: "길이",
  edited: "수정 번호",
  aName: "이름 A",
  bName: "이름 B",
  state: "상태",
  items: "항목 수",
  aKey: "키 A",
  bKey: "키 B",
  id: "번호",
  op: "수정",
  change: "내용",
  by: "고친 사람",
  at: "고친 시각",
  undoneAt: "되돌린 시각",
  undoneBy: "되돌린 사람",
};
/** 열 헤더 툴팁: 이름만으로 뜻이 덜 읽히는 열 */
const columnTips: Record<string, string> = {
  artists: "쉼표로 여러 가수를 적어요. 고치면 이 영상을 그 가수의 곡으로 세요",
  evidence: "확인됨은 근거가 있는 가수, 후보는 제목에서 읽기만 한 가수예요. 후보는 통계의 가수 목록에 들어가지 않아요",
  source: "가수를 확인한 근거. 사람이 고쳤으면 수정이에요",
  edited: "지금 걸린 수정의 번호(수정 내역 테이블)",
  items: "이 짝을 남긴 재생 항목 수",
  state: "자동은 봇이 이은 짝, 끊음은 사람이 끊은 짝, 수동은 사람이 이은 짝이에요",
};

const values = {
  kinds: { song: "곡", cover: "커버", derivative: "파생", soundtrack: "사운드트랙", broadcast: "방송", mix: "믹스", "not-music": "음악 아님", unknown: "모름", artist: "가수" } as Record<string, string>,
  evidence: { confirmed: "확인됨", candidate: "후보", none: "없음" } as Record<string, string>,
  sources: {
    edit: "수정",
    card: "음악 카드",
    "title-channel": "제목과 채널",
    "cover-mark": "커버 표시",
    "derived-mark": "파생 표시",
    "vocal-synth": "보컬 합성",
    credits: "설명란 크레딧",
    "label-channel": "레이블 채널",
    "person-card": "인물 카드",
    "composer-card": "작곡가 카드",
    "channel-artist": "가수 채널",
    "original-song": "원곡",
    "known-song": "확인된 곡과 같음",
    "known-artist": "확인된 가수와 같음",
    acoustid: "AcoustID",
    "radio-title": "라디오 제목",
    album: "앨범 영상",
    "file-tags": "파일 태그",
    "youtube-music": "자동 생성 음원",
    "soundcloud-label": "사운드클라우드",
    spotify: "Spotify",
    autoplay: "자동재생",
    title: "제목의 괄호",
    channel: "채널 이름",
    uploader: "같은 채널",
    musicbrainz: "MusicBrainz",
    vocadb: "VocaDB",
  } as Record<string, string>,
  states: { auto: "자동", cut: "끊음", manual: "수동" } as Record<string, string>,
  ops: { set: "칸 고치기", confirm: "후보 확인", link: "잇기", cut: "끊기" } as Record<string, string>,
};

const tools = {
  newLink: "새 짝: 같은 가수(또는 같은 가수의 같은 곡)인 두 이름을 이어요",
  newLinkOff: "새 짝은 이름 짝 테이블에서만 추가할 수 있어요",
  confirm: "후보 확인",
  confirmTip: "선택한 후보 행의 가수와 곡 제목이 맞다고 확인해요",
};

const cellMenu = {
  confirm: "후보 확인",
  undoEdit: "이 항목의 마지막 수정 되돌리기",
  cut: "짝 끊기",
  uncut: "끊은 짝 되돌리기",
  unlink: "이은 짝 지우기",
  undo: "수정 되돌리기",
  openItem: "영상 열기",
};

/** 격자 아래 상태 줄에 잠깐 보이는 안내 */
const hints = {
  cantDelete: "곡 정보 행은 삭제할 수 없어요. 고친 칸은 수정 내역에서 되돌려요",
  notCandidate: "후보 행만 확인할 수 있어요",
  alreadyUndone: "이미 되돌린 수정이에요",
  badKind: (kinds: string) => `종류는 ${kinds} 중 하나로 적어 주세요`,
  tooMany: (max: number) => `한 번에 ${max}행까지 고를 수 있어요`,
};

const editPane = {
  readonly: "봇이 채우는 값이라 편집할 수 없어요.",
  editNote: "고친 값은 판정보다 앞서고, 모든 서버의 통계에 반영돼요. 되돌리려면 수정 내역에서 되돌려요.",
  kindNote: (kinds: string) => `종류: ${kinds}`,
  artistsNote: "여러 가수는 쉼표로 나눠 적어요.",
};

const newLink = { kind: "종류", a: "이름 A", b: "이름 B", artists: "가수(곡 짝일 때, 쉼표로)" };

const changes = {
  summary: (n: number, parts: string[]) => `변경 ${n}건: ${parts.join(", ")}. 저장해야 반영돼요.`,
  sets: (n: number) => `칸 고치기 ${n}`,
  confirms: (n: number) => `후보 확인 ${n}`,
  cuts: (n: number) => `짝 끊기 ${n}`,
  links: (n: number) => `짝 잇기 ${n}`,
  undos: (n: number) => `되돌리기 ${n}`,
};

const legend = { edited: "사람이 고친 행", candidate: "후보" };

/** 저장 결과(실패한 셀의 원인) */
const results = {
  changed: "그사이 이 항목이 다른 곳에서 먼저 수정됐어요. 새로고침한 뒤 다시 고쳐 주세요",
  gone: "그사이 지워진 항목이나 수정이에요",
  already: "이미 그렇게 되어 있어요",
  "not-candidate": "그사이 판정이 바뀌어 후보가 아니에요. 새로고침해 주세요",
  doneTitle: "청취 기록에 저장했어요",
};

const loadFailed = "청취 기록을 불러오지 못했어요.";

export { tables, columns, columnTips, values, tools, cellMenu, hints, editPane, newLink, changes, legend, results, loadFailed };
