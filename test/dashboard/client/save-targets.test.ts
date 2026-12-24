// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// dashboard/src/composables/save-targets.ts: 운영자 패널의 저장 바 하나가 고친 편집기를 탭 순서로 저장, 되돌린다

import { test } from "node:test";
import assert from "node:assert/strict";
import { addSaveTarget, revertAll, saveAll, saveTargets, tabAfterFailure } from "../../../dashboard/src/composables/save-targets.ts";

// 편집기의 ref 흉내(목록은 .value만 읽는다). vue는 화면 쪽 패키지라 테스트에서 import하지 않는다
const flag = (value: boolean) => ({ value }) as never;

/** 가짜 편집기. 저장, 되돌리기를 log에 적는다 */
function editor(tab: string, log: string[], { dirty = true, ok = true } = {}) {
  return addSaveTarget({
    tab,
    dirty: flag(dirty),
    saving: flag(false),
    save: async (restarting) => {
      log.push(`save ${tab}${restarting ? " restarting" : ""}`);
      return ok;
    },
    revert: () => log.push(`revert ${tab}`),
  });
}

const ORDER = ["settings", "playback", "presence", "autoplay", "ai"];

test("고친 편집기만 탭 순서로 저장한다(올린 순서와 무관). 다시 시작이면 그렇게 알린다", async () => {
  const log: string[] = [];
  const off = [editor("ai", log), editor("settings", log), editor("presence", log, { dirty: false }), editor("playback", log)];
  assert.equal(await saveAll(ORDER, true), null);
  assert.deepEqual(log, ["save settings restarting", "save playback restarting", "save ai restarting"]);
  for (const one of off) one();
});

test("하나가 실패하면 거기서 멈추고 그 편집기를 반환한다", async () => {
  const log: string[] = [];
  const off = [editor("settings", log), editor("autoplay", log, { ok: false }), editor("ai", log)];
  const failed = await saveAll(ORDER);
  assert.equal(failed?.tab, "autoplay");
  assert.deepEqual(log, ["save settings", "save autoplay"]);
  for (const one of off) one();
});

test("되돌리기는 고친 편집기 모두. 내리면 목록에서 빠진다", () => {
  const log: string[] = [];
  const off = [editor("settings", log), editor("ai", log, { dirty: false }), editor("playback", log)];
  revertAll();
  assert.deepEqual(log.sort(), ["revert playback", "revert settings"]);
  for (const one of off) one();
  assert.equal(saveTargets.size, 0);
});

test("저장이 실패하면 그 편집기의 탭으로. 문제가 지금 탭에도 있으면, 또는 옮길 곳이 없으면 그대로", () => {
  const target = (tab: string, failedTabs?: string[]) => ({ tab, dirty: flag(true), saving: flag(false), save: async () => false, revert: () => {}, ...(failedTabs ? { failedTabs: () => failedTabs } : {}) });
  assert.equal(tabAfterFailure(target("autoplay"), "settings"), "autoplay");
  assert.equal(tabAfterFailure(target("autoplay"), "autoplay"), null, "지금 탭이면 setTab을 호출하지 않는다(상세가 닫힌다)");
  // 여러 탭에 걸친 편집기(운영 설정값)는 문제가 든 탭으로 옮긴다
  assert.equal(tabAfterFailure(target("settings", ["playback", "age"]), "settings"), "playback");
  assert.equal(tabAfterFailure(target("settings", ["settings", "playback"]), "playback"), null);
  assert.equal(tabAfterFailure(target("settings", []), "playback"), null, "항목을 모르는 실패(충돌, 연결)는 옮기지 않는다");
});
