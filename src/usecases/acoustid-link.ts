// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// AcoustID 계정 연결. 연결 요청의 링크와 코드를 보여 주고, 운영자가 AcoustID에서 승인하면 그 키를 서비스 키로 저장한다.
// 한 번에 하나만 두고 메모리에만 둔다(봇이 다시 뜨면 운영자가 연결을 다시 시작한다)

import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "dashboard", sub: "admin" });
import { L } from "../infra/log/text.ts";
import { messageOf } from "../rules/error-kind.ts";
import type { AcoustidLinkView } from "../rules/service-keys.ts";
import * as acoustid from "../sources/track-info/acoustid.ts";
import * as serviceKeys from "../store/service-keys.ts";

/** 승인 상태를 조회하는 간격(ms) */
const POLL_MS = 5_000;

let pollMs = POLL_MS;
// 진행 중이거나 마지막으로 끝난 연결. by: 연결을 시작한 운영자(로그용)
let link: { request: acoustid.LinkRequest | null; state: AcoustidLinkView["state"]; by: string; timer: ReturnType<typeof setTimeout> | null } | null = null;

/** 화면에 보여 줄 진행(키는 담지 않는다) */
function linkView(): AcoustidLinkView {
  if (!link) return { state: "idle", url: null, code: null, expiresAt: null };
  const pending = link.state === "pending" ? link.request : null;
  return { state: link.state, url: pending?.url ?? null, code: pending?.code ?? null, expiresAt: pending?.expiresAt ?? null };
}

function finish(state: AcoustidLinkView["state"]) {
  if (!link) return;
  if (link.timer) clearTimeout(link.timer);
  link = { request: null, state, by: link.by, timer: null };
}

// 승인되면 저장한다(저장하면 AcoustID 조회가 켜진다). 아직 승인되지 않았거나 조회하지 못했으면 다음 간격에 다시 조회한다
async function poll() {
  const current = link;
  if (!current?.request || current.state !== "pending") return;
  current.timer = null;
  if (Date.now() > current.request.expiresAt) return finish("expired");
  const state = await acoustid.linkState(current.request.userKey);
  if (link !== current) return;
  if (state === "approved") return save(current.request.userKey, current.by);
  if (state === "declined" || state === "expired" || state === "revoked") return finish(state);
  if (state === "unknown") return finish("failed");
  current.timer = setTimeout(() => void poll(), pollMs).unref();
}

function save(userKey: string, by: string) {
  try {
    serviceKeys.save("acoustid", { userKey });
  } catch (error) {
    log.error(L.dashboard.serviceKeySaveFailed({ service: serviceKeys.LABELS.acoustid, error: messageOf(error) }));
    return finish("failed");
  }
  log.warn(L.dashboard.serviceKeySaved({ service: serviceKeys.LABELS.acoustid, fields: "userKey", by }));
  finish("approved");
}

/** 연결을 시작한다(진행 중인 것은 버린다). by: 시작한 운영자 */
async function startAcoustidLink(by: string): Promise<AcoustidLinkView> {
  cancelAcoustidLink();
  const mine = { request: null, state: "pending" as const, by, timer: null };
  link = mine;
  const request = await acoustid.requestLink();
  if (link !== mine) return linkView();
  if (!request) {
    finish("failed");
    return linkView();
  }
  link = { request, state: "pending", by, timer: setTimeout(() => void poll(), pollMs).unref() };
  return linkView();
}

/** 진행 중인 연결을 버린다 */
function cancelAcoustidLink() {
  if (link?.timer) clearTimeout(link.timer);
  link = null;
}

/** 테스트: 조회 간격을 바꾼다 */
const _pollMs = (ms: number | null) => (pollMs = ms ?? POLL_MS);

export { startAcoustidLink, cancelAcoustidLink, linkView, _pollMs };
