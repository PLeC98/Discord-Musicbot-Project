// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// custom_id의 형식: 접두사:동작[:나머지]. 접두사와 동작이 핸들러를 선택한다.
// 세션을 담는 것은 마지막 필드가 세션이다(지난 재생의 버튼, 메뉴를 구분한다).
// 재생목록 더 넣기(plm, plmm)는 이어 불러올 상태를 나머지 필드에 담는다. 한도(100자)가 빠듯해 접두사를 늘리지 않는다

const PANEL = "panel"; // 재생 패널의 버튼, 곡으로 건너뛰기 메뉴, 볼륨 모달
const AUTOPLAY = "autoplay"; // 자동재생 장르 메뉴
const QUEUE = "queue"; // 대기열 보기의 넘기기
const SYSTEM = "system";
const PING = "ping"; // /ping 의 다시 재기 버튼 ping:again
const SEARCH = "search"; // 검색 결과 화면의 선택 메뉴 search:pick:검색한 사람
const HELP = "help"; // /help의 분류 메뉴 help:section, 첫 화면으로 돌아가는 버튼 help:home
const LANGUAGE = "language"; // /language의 내 언어 메뉴 language:me, 서버 언어 메뉴 language:guild
const PRIVACY = "privacy"; // /privacy의 버튼 privacy:on(꺼진 내 리캡의 켜기는 privacy:on:recap:보기:기간), privacy:pause, privacy:delete(확인 화면), privacy:delete-ok, privacy:cancel
const RECAP = "recap"; // /recap의 기간 종류 버튼 recap:kind:범위:보기:종류:기간, 기간 메뉴 recap:period:범위:보기, 장 메뉴 recap:chapter:범위:기간, 장 넘기기 recap:prev|next:범위:장:기간, 페이지 번호(비활성) recap:page:범위:기간, 보기 바꾸기 recap:mode:범위:보기:기간, 범위 바꾸기 recap:scope:범위:보기:기간, 채널에 공유 recap:share:범위:기간, 공지에서 열기 recap:open:범위:기간

/** 끝난 패널의 세션 필드 마커. 세션이 없다는 뜻이라 어느 플레이어에도 통한다 */
const IDLE_SESSION = "idle";

const customId = (...parts: Array<string | number>) => parts.join(":");

/** custom_id의 필드. 모자란 필드는 빈 문자열 */
function partsOf(id: string) {
  const [prefix = "", action = "", ...rest] = id.split(":");
  return { prefix, action, rest };
}

const panelId = (action: string, sessionId: string) => customId(PANEL, action, sessionId);

/** 곡으로 건너뛰기 메뉴의 값: 대기열 ID. 번호는 메뉴를 그린 뒤 대기열이 바뀌면 다른 곡을 가리켜 쓰지 않는다 */
const jumpValue = (entry: number) => `entry:${entry}`;

/** 메뉴 값의 대기열 ID. 그 형식이 아니면 null */
function entryOfJump(value: string | undefined) {
  const found = /^entry:(\d+)$/.exec(value ?? "");
  return found ? Number(found[1]) : null;
}

export { PANEL, AUTOPLAY, QUEUE, SYSTEM, PING, SEARCH, HELP, LANGUAGE, PRIVACY, RECAP, IDLE_SESSION, customId, partsOf, panelId, jumpValue, entryOfJump };
