// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 곡 추가 안내의 본문 문장. 디스코드 추가 안내(queue.added)와 대시보드 곡 추가 입력란이 같이 쓴다.
// Node, discord.js에 기대지 않는다(브라우저에서도 호출한다). 꾸밈은 호출부가 씌운다

import * as labels from "./labels.ts";
import { josa } from "../../../src/infra/josa.ts";

/**
 * 추가한 곡. collection은 여러 곡을 추가한 출처의 이름(labels.collection, 없으면 한 곡), total은 출처 전체 곡 수(일부만 추가했을 때),
 * first는 대기열 맨 앞에 넣었는지, position은 넣은 첫 곡의 대기열 순번(1부터)
 */
type AddedTracks = { tracks: Array<{ title?: string | null }>; collection: string | null; total: number | null; first: boolean; position?: number | null };

/** 추가 안내 본문을 곡 이름(한 곡일 때, 아니면 null)과 나머지 문장으로 나눈 것. 디스코드는 이름을 굵게, 대시보드는 이름만 줄여 표시한다 */
function addedParts({ tracks, collection, total, first, position = null }: AddedTracks): { name: string | null; rest: string } {
  // 여러 곡은 첫 곡의 순번부터. 목록에서 한 곡만 넣었으면 그 자리
  const where = first ? "대기열 맨 앞에" : position ? `대기열 ${position}번째${tracks.length > 1 ? "부터" : "에"}` : "대기열에";
  // 목록의 일부만 넣었으면 전체 중 몇 곡인지. "N개 (전체 M곡)" 형식은 넣은 수인지 대기열 수인지 헷갈린다
  if (collection && total) return { name: null, rest: `${collection} ${total.toLocaleString("ko-KR")}곡 중 ${tracks.length}곡을 ${where} 넣었어요.` };
  if (collection) return { name: null, rest: `${collection}의 ${tracks.length}곡을 ${where} 넣었어요.` };
  const name = labels.songTitle(tracks[0]?.title);
  return { name, rest: `${josa(name, "을")} ${where} 넣었어요.` };
}

/** 다 넣지 못한 이유. dropped 대기열이 차서 못 넣은 곡 수, queueLimited 자리가 모자라 목록을 덜 불러옴, skipped 출처가 받을 수 없어 뺀 곡 수 */
type Shortfall = { dropped: number; queueLimited: boolean; skipped: number; max: number };

/** 대기열이 찼을 때 대시보드 알림의 제목. 디스코드는 그 줄 앞에 붙인다 */
const FULL_TITLE = "대기열이 가득 찼어요!";
/** 대기열이 차서 다 못 넣은 줄과 받을 수 없어 뺀 줄(없으면 null) */
function shortfallParts({ dropped, queueLimited, skipped, max }: Shortfall) {
  const full = dropped > 0 ? `${dropped}개의 곡을 넣지 못했어요. (최대 ${max}곡)` : queueLimited ? `목록의 일부만 넣었어요. (최대 ${max}곡)` : null;
  const left = skipped > 0 ? `재생할 수 없는 ${skipped}곡은 제외됐어요. (삭제, 비공개, 미리듣기 전용, 지역 제한 등)` : null;
  return { full, left };
}

/** 대시보드 경고 알림의 제목과 줄들. 다 넣었으면 null */
function shortfallNotice(shortfall: Shortfall): { title: string; lines: string[] } | null {
  const { full, left } = shortfallParts(shortfall);
  if (!full && !left) return null;
  return { title: full ? FULL_TITLE : "일부 곡을 추가했어요!", lines: [full, left].filter((line): line is string => line !== null) };
}

export { addedParts, FULL_TITLE, shortfallParts, shortfallNotice };
export type { AddedTracks, Shortfall };
