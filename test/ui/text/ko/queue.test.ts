// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// locales/ko/bot/queue.ts, added-parts.ts: 추가 안내와 대기열 화면의 글자를 모두 적어 둔다. 문장을 고치면 여기도 같이 고친다

import { test } from "node:test";
import assert from "node:assert/strict";
import * as queue from "../../../../locales/ko/bot/queue.ts";
import { addedParts, shortfallNotice } from "../../../../locales/ko/bot/added-parts.ts";

test("모든 문장", () => {
  assert.deepEqual(
    [
      queue.added({ tracks: [{ title: "곡*" }], collection: null, total: null, first: false }),
      queue.added({ tracks: [{ title: "Love" }], collection: null, total: null, first: false }),
      queue.added({ tracks: [{}], collection: null, total: null, first: true }),
      queue.added({ tracks: [{}, {}], collection: "앨범", total: null, first: false }),
      queue.added({ tracks: [{}, {}], collection: "재생목록", total: 1200, first: true }),
      queue.added({ tracks: [{ title: "좋은 날" }], collection: null, total: null, first: false, position: 13 }),
      queue.added({ tracks: [{}, {}], collection: "재생목록", total: 87, first: false, position: 13 }),
      queue.added({ tracks: [{}], collection: null, total: null, first: true, position: 1 }),
      addedParts({ tracks: [{ title: "곡*" }], collection: null, total: null, first: false, position: 2 }),
      addedParts({ tracks: [{}, {}], collection: "앨범", total: null, first: false, position: 2 }),
      queue.partlyAdded(),
      queue.addedWarnings({ dropped: 0, skipped: 0, queueLimited: false, max: 100 }),
      queue.addedWarnings({ dropped: 2, skipped: 3, queueLimited: true, max: 100 }),
      queue.addedWarnings({ dropped: 0, skipped: 0, queueLimited: true, max: 100 }),
      shortfallNotice({ dropped: 0, skipped: 0, queueLimited: false, max: 100 }),
      shortfallNotice({ dropped: 2, skipped: 3, queueLimited: true, max: 100 }),
      shortfallNotice({ dropped: 0, skipped: 3, queueLimited: false, max: 100 }),
      queue.title(),
      queue.editTitle(),
      queue.summary({ count: 4, totalSec: 0, endsAt: null }),
      queue.summary({ count: 23, totalSec: 5520, endsAt: 1_800_000_000 }),
      [30, 59, 60, 89, 90, 3600, 3930].map(queue.startsIn),
      queue.autoplayBy,
      queue.mosaicAlt,
      queue.pageOf(2, 3),
      [queue.edit, queue.done, queue.pickPlaceholder],
      queue.actions,
      queue.pageModal(12),
    ],
    [
      { icon: "done", title: "곡을 추가했어요!", body: "**곡\\***을 대기열에 넣었어요." },
      { icon: "done", title: "곡을 추가했어요!", body: "**Love**를 대기열에 넣었어요." },
      { icon: "first_added", title: "곡을 추가했어요!", body: "**알 수 없는 곡**을 대기열 맨 앞에 넣었어요." },
      { icon: "done", title: "곡을 추가했어요!", body: "앨범의 2곡을 대기열에 넣었어요." },
      { icon: "first_added", title: "곡을 추가했어요!", body: "재생목록 1,200곡 중 2곡을 대기열 맨 앞에 넣었어요." },
      { icon: "done", title: "곡을 추가했어요!", body: "**좋은 날**을 대기열 13번째에 넣었어요." },
      { icon: "done", title: "곡을 추가했어요!", body: "재생목록 87곡 중 2곡을 대기열 13번째부터 넣었어요." },
      { icon: "first_added", title: "곡을 추가했어요!", body: "**알 수 없는 곡**을 대기열 맨 앞에 넣었어요." },
      { name: "곡*", rest: "을 대기열 2번째에 넣었어요." },
      { name: null, rest: "앨범의 2곡을 대기열 2번째부터 넣었어요." },
      { icon: "state", title: "일부 곡을 추가했어요!" },
      [],
      ["재생할 수 없는 3곡은 제외됐어요. (삭제, 비공개, 미리듣기 전용, 지역 제한 등)", "**대기열이 가득 찼어요!** 2개의 곡을 넣지 못했어요. (최대 100곡)"],
      ["**대기열이 가득 찼어요!** 목록의 일부만 넣었어요. (최대 100곡)"],
      null,
      { title: "대기열이 가득 찼어요!", lines: ["2개의 곡을 넣지 못했어요. (최대 100곡)", "재생할 수 없는 3곡은 제외됐어요. (삭제, 비공개, 미리듣기 전용, 지역 제한 등)"] },
      { title: "일부 곡을 추가했어요!", lines: ["재생할 수 없는 3곡은 제외됐어요. (삭제, 비공개, 미리듣기 전용, 지역 제한 등)"] },
      "📋 재생 대기열",
      "✏️ 대기열 편집",
      "총 4곡",
      "총 23곡 · 1시간 32분 · <t:1800000000:t>쯤 재생 종료",
      ["곧 재생", "곧 재생", "약 1분 뒤", "약 1분 뒤", "약 2분 뒤", "약 1시간 뒤", "약 1시간 6분 뒤"],
      "자동재생",
      "대기열 곡들의 썸네일",
      "2/3",
      ["편집", "완료", "편집할 곡을 선택해 주세요"],
      { play: "지금 재생", next: "다음에 재생", up: "위로", down: "아래로", remove: "삭제" },
      { title: "페이지 이동", label: "페이지 번호", placeholder: "1~12" },
    ],
  );
});
