// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 서버 배치의 화면 쪽 동기화 규칙(stores/guilds 가 부른다). 서버가 마지막으로 준 배치(확정) 위에 아직 저장되지 않은 조작을 줄 세워 보이고,
// 저장은 한 번에 하나씩 보낸다. 저장되면 남은 조작을 새 확정 위에 다시 적용한다(서버가 정리로 뺀 서버를 되살리지 않는다).
// 다른 탭과 부딪치면(409) 서버 것을 받고 조작을 버리고, 실패하면 조작을 버리고 다시 읽는다(응답만 잃고 서버에는 저장됐을 수 있다)

import type { GuildLayout, LayoutItem } from "../../../src/rules/guild-layout.ts";

/** 조작 하나: 배치를 받아 새 배치를 낸다(규칙의 조작 함수를 감싼 것) */
type LayoutOp = (items: LayoutItem[]) => LayoutItem[];

type LayoutSync = {
  /** 서버가 마지막으로 준 배치. 정한 적 없으면 null */
  confirmed: GuildLayout | null;
  /** 아직 저장되지 않은 조작(앞의 sending 개는 지금 보내는 중) */
  pending: LayoutOp[];
  sending: number;
  /** 끄는 중이라 받은 배치로 바꾸지 않는다(놓은 뒤 다시 읽는다) */
  held: boolean;
  /** 저장이 줄 서 있거나 끄는 동안 바뀌었다는 알림을 받았거나 저장이 실패했다. 줄이 비면 한 번 다시 읽는다 */
  refreshWanted: boolean;
  /** 보낸 목록 읽기의 순번, 받아들인 응답 중 가장 최근 순번 */
  asked: number;
  accepted: number;
};

const createSync = (): LayoutSync => ({ confirmed: null, pending: [], sending: 0, held: false, refreshWanted: false, asked: 0, accepted: 0 });

/** 화면에 보일 배치: 확정 배치 위에 줄 선 조작을 차례로 적용한 것. 정한 적 없고 조작도 없으면 null(서버 ID 순) */
function viewOf(sync: LayoutSync): LayoutItem[] | null {
  if (!sync.confirmed && !sync.pending.length) return null;
  return sync.pending.reduce((items, op) => op(items), sync.confirmed?.items ?? []);
}

/** 조작을 줄에 세운다 */
function enqueue(sync: LayoutSync, op: LayoutOp) {
  sync.pending.push(op);
}

/** 지금 보낼 저장 요청(보내는 중이거나 줄이 비었으면 null). 줄 선 조작 모두를 한 번에 보낸다 */
function nextSave(sync: LayoutSync): { rev: number; items: LayoutItem[] } | null {
  if (sync.sending || !sync.pending.length) return null;
  sync.sending = sync.pending.length;
  return { rev: sync.confirmed?.rev ?? 0, items: viewOf(sync) ?? [] };
}

/** 저장됐다. 보낸 조작을 빼고 확정 배치를 서버가 준 것으로 바꾼다 */
function saved(sync: LayoutSync, layout: GuildLayout) {
  sync.confirmed = layout;
  sync.pending.splice(0, sync.sending);
  sync.sending = 0;
}

/** 다른 탭이 먼저 저장했다. 서버 것을 받고 줄 선 조작을 모두 버린다 */
function conflicted(sync: LayoutSync, layout: GuildLayout) {
  sync.confirmed = layout;
  sync.pending = [];
  sync.sending = 0;
}

/** 저장이 실패했다. 줄 선 조작을 모두 버려 확정 배치로 되돌리고 다시 읽기를 걸어 둔다 */
function failed(sync: LayoutSync) {
  sync.pending = [];
  sync.sending = 0;
  sync.refreshWanted = true;
}

// 받은 배치로 바꾸면 안 되는 때: 저장이 줄 서 있거나 끄는 중
const busy = (sync: LayoutSync) => sync.held || sync.sending > 0 || sync.pending.length > 0;

/** 목록 읽기를 보낸다. 그 순번 */
function asking(sync: LayoutSync): number {
  return ++sync.asked;
}

/**
 * 목록 읽기의 응답. 뒤늦게 온 이전 요청의 응답이면 false(목록까지 버린다). 저장이 줄 서 있거나 끄는 중이면 배치는 받지 않고 뒤에 다시 읽는다.
 * rev 가 낮아진 배치도 받는다(사용자 데이터 초기화로 0 부터 다시 간다)
 */
function received(sync: LayoutSync, seq: number, layout: GuildLayout | null): boolean {
  if (seq <= sync.accepted) return false;
  sync.accepted = seq;
  if (busy(sync)) sync.refreshWanted = true;
  else sync.confirmed = layout;
  return true;
}

/** 줄이 비었고 끄는 중이 아니며 다시 읽을 것이 남았으면 true 를 내고 표시를 지운다 */
function takeRefresh(sync: LayoutSync): boolean {
  if (busy(sync) || !sync.refreshWanted) return false;
  sync.refreshWanted = false;
  return true;
}

export { createSync, viewOf, enqueue, nextSave, saved, conflicted, failed, asking, received, takeRefresh };
export type { LayoutSync, LayoutOp };
