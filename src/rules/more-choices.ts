// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 재생목록 "더 넣기"의 위치와 선택지. 디스코드 메뉴(usecases/playlist-more)와 대시보드가 같이 쓴다

/** 이어 받을 수 있는 출처: 유튜브 재생목록, 스포티파이 재생목록, 스포티파이 앨범, 사운드클라우드 세트, 사운드클라우드 믹스 */
type Kind = "ytp" | "spp" | "spa" | "scs" | "scd";
/** 이어 받을 위치. 메뉴의 custom_id에 담는다 */
type MoreState = { kind: Kind; listId: string; offset: number; anchorId: string; insertFirst: boolean; requesterId: string | null };
/** 표시할 메뉴. 위치에 전체, 남은 곡 수와 한 번에 넣는 배치(batch)를 더한다 */
type More = MoreState & { total: number; remaining: number; batch?: number };

/** 한 번에 입력할 수 있는 곡 수 상한 */
const MAX_COUNT = 10_000;

// 선택지. 한 번에 넣는 배치 단위로 만들고, 남은 곡, 대기열 여유, 출처의 1회 상한(perClick) 중 가장 작은 쪽(cap)을 넘지 않는다
function moreChoices({ remaining, room, batch, perClick = Infinity }: { remaining: number; room: number; batch: number; perClick?: number }) {
  const cap = Math.max(0, Math.min(remaining, room, perClick));
  return { cap, steps: cap > 0 ? [batch, batch * 2].filter((n) => n < cap) : [] };
}

/** 입력한 곡 수. 1 ~ MAX_COUNT의 정수가 아니면 null */
function parseCount(raw: unknown) {
  const text = String(raw ?? "").trim();
  if (!/^\d{1,5}$/.test(text)) return null;
  const n = Number(text);
  return n >= 1 && n <= MAX_COUNT ? n : null;
}

export { MAX_COUNT, moreChoices, parseCount };
/**
 * 이어 넣은 결과(디스코드 메뉴와 대시보드가 각자 독자의 언어로 그린다). collection은 출처의 종류(sources/lookup의 collection 값),
 * nextOffset은 더 넣을 것이 남았을 때 넣은 데까지의 위치(끝까지 넣었거나 이어 넣을 수 없으면 null)
 */
type MoreOutcome = { collection: string; added: number; skipped?: number; dropped?: number; total: number | null; remaining: number; nextOffset: number | null };

export type { Kind, MoreState, More, MoreOutcome };
