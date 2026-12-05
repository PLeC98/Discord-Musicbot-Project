// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/sources/youtube/clients.ts: 순서 유지와 "자주 헛발질하는 클라이언트" 제외 판정.
// 연속 실패가 아니라 슬라이딩 윈도우인 이유: 같은 클라이언트, 같은 영상도 실행마다 결과가
// 달라서 성공이 섞이면 연속 카운터가 계속 리셋된다.

import { test } from "node:test";
import assert from "node:assert/strict";
import { PlayerClients, KNOWN, NEEDS_POT } from "../../src/sources/youtube/clients.ts";
import { parseClients } from "../../src/config/index.ts";

test("빈 설정이면 idle. 폴백 루프를 아예 돌지 않는다 (기존 동작 보존)", () => {
  const pc = new PlayerClients([]);
  assert.equal(pc.idle, true);
  assert.deepEqual(pc.list(), []);
});

test("지정한 순서를 그대로 지킨다", () => {
  const pc = new PlayerClients(["visionos", "web_embedded", "tv_embedded"]);
  assert.equal(pc.idle, false);
  assert.deepEqual(pc.list(), ["visionos", "web_embedded", "tv_embedded"]);
});

test("최근 N회 중 M회 실패하면 제외한다", () => {
  const pc = new PlayerClients(["a", "b"], { window: 5, fails: 3 });
  pc.order = ["visionos", "web_embedded"]; // 화이트리스트 밖 이름이라 직접 넣는다
  for (const ok of [false, true, false, true, false]) pc.record("visionos", ok);
  assert.deepEqual(pc.list(), ["web_embedded"], "5회 중 3회 실패 → 제외");
});

test("성공이 섞여도 창 안에서 기준을 넘으면 제외된다 (연속이 아니다)", () => {
  const pc = new PlayerClients(["visionos"], { window: 4, fails: 2 });
  pc.record("visionos", false);
  pc.record("visionos", true);
  pc.record("visionos", true);
  assert.deepEqual(pc.list(), ["visionos"], "아직 창이 안 찼다");
  pc.record("visionos", false);
  assert.deepEqual(pc.list(), [], "4회 중 2회 실패 → 제외");
});

test("창이 밀리면 오래된 실패는 잊는다", () => {
  const pc = new PlayerClients(["visionos"], { window: 3, fails: 3 });
  pc.record("visionos", false);
  pc.record("visionos", false);
  pc.record("visionos", true); // 창: ng,ng,ok
  pc.record("visionos", true); // 창: ng,ok,ok(첫 실패가 밀려났다)
  pc.record("visionos", true); // 창: ok,ok,ok
  assert.deepEqual(pc.list(), ["visionos"]);
});

test("전부 제외되면 빈 배열. 호출부가 yt-dlp 기본값으로 떨어진다", () => {
  const pc = new PlayerClients(["visionos", "web_embedded"], { window: 2, fails: 2 });
  for (const c of ["visionos", "web_embedded"]) {
    pc.record(c, false);
    pc.record(c, false);
  }
  assert.deepEqual(pc.list(), []);
  assert.equal(pc.idle, false, "지정은 했으므로 idle이 아니다(전멸과 미설정은 다르다)");
});

test("제외된 클라이언트는 더 기록하지 않는다", () => {
  const pc = new PlayerClients(["visionos"], { window: 2, fails: 2 });
  pc.record("visionos", false);
  pc.record("visionos", false);
  const before = JSON.stringify(pc.snapshot().history);
  pc.record("visionos", true);
  assert.equal(JSON.stringify(pc.snapshot().history), before);
});

// ── 이름 파싱 ────────────────────────────────────────────────────────────────

test("쉼표 목록을 파싱하고 공백, 대소문자를 정리한다", () => {
  assert.deepEqual(parseClients(" VisionOS , web_embedded "), ["visionos", "web_embedded"]);
});

test("모르는 이름도 그대로 넘긴다. 유효성은 yt-dlp가 판단한다", () => {
  // 아는 이름 목록을 우리가 들고 필터링하면 yt-dlp가 새로 추가한 클라이언트를 우리가 막게 된다.
  // 대신 기동 로그(youtubeSource.logAuthMode)와 yt-dlp 자신의 경고로 알린다.
  assert.deepEqual(parseClients("visionos,vision_os"), ["visionos", "vision_os"]);
});

test("중복은 한 번만", () => {
  assert.deepEqual(parseClients("visionos,visionos"), ["visionos"]);
});

test("빈 값은 빈 배열. 미설정과 같다", () => {
  assert.deepEqual(parseClients(""), []);
  assert.deepEqual(parseClients(null), []);
});

test("안내용 목록끼리 어긋나지 않는다", () => {
  for (const c of NEEDS_POT) assert.ok(KNOWN.includes(c), `${c}가 KNOWN에 없다`);
  // KNOWN은 yt-dlp가 실제로 알아듣는 것만 담는다. 아래 넷은 없는 이름이라 넘기면 yt-dlp가 조용히 기본값으로 떨어진다.
  for (const gone of ["android_music", "android_creator", "ios_music", "tv_embedded"]) {
    assert.ok(!KNOWN.includes(gone), `${gone}은 이 yt-dlp가 모르는 이름이다`);
  }
});

// 한 번 제외한 클라이언트도 때가 지나면 되살린다. 안 그러면 오래 켜 둘 때 운 나쁜 실패로 주력이 영구히 빠진다
test("제외한 지 retryMs가 지나면 기록을 비우고 다시 순서에 넣는다. 0이면 실행 내내 제외", () => {
  let now = 0;
  const pc = new PlayerClients(["visionos", "web_embedded"], { window: 2, fails: 2, retryMs: 60_000, now: () => now });
  pc.record("visionos", false);
  pc.record("visionos", false);
  assert.deepEqual(pc.list(), ["web_embedded"]);
  now = 59_999;
  assert.deepEqual(pc.list(), ["web_embedded"], "아직 이르다");
  now = 60_000;
  assert.deepEqual(pc.list(), ["visionos", "web_embedded"], "다시 테스트한다");
  pc.record("visionos", false);
  assert.deepEqual(pc.list(), ["visionos", "web_embedded"], "옛 실패는 잊었다. 창이 다시 차야 판정한다");

  const forever = new PlayerClients(["visionos"], { window: 1, fails: 1, retryMs: 0, now: () => now });
  forever.record("visionos", false);
  now = 10 ** 9;
  assert.deepEqual(forever.list(), []);
});
