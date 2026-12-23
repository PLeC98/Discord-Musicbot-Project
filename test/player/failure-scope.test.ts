// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/player/failure-scope.ts: 곡을 못 틀었을 때 그 원인이 이 곡만인가(track), 다음 곡도인가(environment), 모르는가(unknown).
// 넘길지, 셀지, 그 곡에서 멈출지가 이것으로 정해지므로, 망이 끊긴 것을 곡 탓으로 보면 대기열을 태우고, 죽은 곡을 환경 탓으로 보면 곡마다 멈춘다.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { failureScope, liveFailure, servedDirectly, TRACK, ENVIRONMENT, UNKNOWN } from "../../src/player/failure-scope.ts";
import { codedError } from "../../src/rules/error-kind.ts";
import { SsrfError } from "../../src/infra/safe-url.ts";
import { testText } from "../helpers/log-text.ts";

const coded = (code: string, extra: object = {}) => Object.assign(codedError(code, testText(code)), extra);

test("이름: 곡의 성질, 그 곡에만 걸리는 설정은 곡 탓, 다음 곡도 막히는 것은 환경 탓, 근거 없는 것은 모름", () => {
  for (const code of ["unavailable-contents", "sc-preview-only", "geo-blocked", "age-content-off", "age-channel-only", "yt-age-no-cookies", "yt-age-cookies-invalid", "sp-no-youtube-match", "unsupported-link", "shoutcast-v1", "pinned-live"]) {
    assert.equal(failureScope(coded(code)), "track", code);
  }
  for (const code of ["network-error", "rate-limited", "yt-bot-check", "encoder-unavailable"]) assert.equal(failureScope(coded(code)), "environment", code);
  for (const code of ["stream-failed", "no-audio-only", "client-fault", "stale-media", "skipped-client", "no-formats", "새로운-이름"]) assert.equal(failureScope(coded(code)), "unknown", code);
  assert.equal(failureScope(new Error("이름 없음")), "unknown");
});

test("연결 이름(Node, undici), 시간 초과는 환경 탓. 원인 사슬에 있어도", () => {
  for (const code of ["ECONNRESET", "ENOTFOUND", "EAI_AGAIN", "UND_ERR_SOCKET"]) {
    assert.equal(failureScope(new Error("fetch failed", { cause: coded(code) })), "environment", code);
  }
  assert.equal(failureScope(Object.assign(new Error("시간 초과"), { name: "TimeoutError" })), "environment");
  // 단일 GET의 응답 헤더 대기를 끊는 사유다(media/playback-input)
  assert.equal(failureScope(new DOMException("응답이 10초 동안 없습니다", "TimeoutError")), "environment");
});

test("만든 곳이 붙인 범위가 이름보다 먼저다(같은 stream-failed라도)", () => {
  assert.equal(failureScope(coded("stream-failed", { scope: "environment" })), "environment", "ffmpeg 없음");
  assert.equal(failureScope(coded("stream-failed", { scope: "track" })), "track", "이 곡에 mp3 없음");
  assert.equal(failureScope(new Error("감쌈", { cause: coded("stream-failed", { scope: "environment" }) })), "environment");
});

test("스트림의 HTTP 상태: 없어졌으면(404, 410) 곡 탓, 막혔으면(401, 403, 429, 5xx) 환경 탓. '다시 받지 마라'(permanent) 표시는 보지 않는다", () => {
  const http = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status, permanent: status < 500 });
  assert.deepEqual(
    [404, 410].map((s) => failureScope(http(s))),
    ["track", "track"],
  );
  assert.deepEqual(
    [401, 403, 429, 500, 503].map((s) => failureScope(http(s))),
    Array(5).fill("environment"),
    "googlevideo 차단이나 요청 제한에 대기열을 태우지 않는다",
  );
  assert.equal(failureScope(http(416)), "unknown");
});

test("직접 링크: 없어졌으면 곡 탓, 그 밖의 상태, 연결 실패는 모름(링크마다 서버가 다르다). ffmpeg 같은 봇 쪽은 그대로 환경 탓", () => {
  const direct = { direct: true };
  assert.equal(failureScope(coded("direct-unavailable", { cause: Object.assign(new Error("요청 실패: HTTP 404"), { status: 404 }) }), direct), "track");
  assert.equal(failureScope(coded("direct-unavailable", { cause: Object.assign(new Error("요청 실패: HTTP 403"), { status: 403 }) }), direct), "unknown", "핫링크 차단, 만료된 서명 주소");
  assert.equal(failureScope(Object.assign(new Error("HTTP 403"), { status: 403 }), direct), "unknown");
  assert.equal(failureScope(coded("direct-unavailable", { cause: coded("ECONNREFUSED") }), direct), "unknown");
  assert.equal(failureScope(coded("network-error"), direct), "unknown");
  assert.equal(failureScope(coded("encoder-unavailable"), direct), "environment");
  assert.equal(failureScope(coded("stream-failed", { scope: "environment" }), direct), "environment");
  assert.equal(failureScope(coded("direct-unavailable", { cause: new SsrfError(testText("내부 주소")) }), direct), "track", "안전하지 않은 주소");
});

test("죽은 음원 판정(deadSourceCode)과 어긋나지 않는다: 그것이 사라졌다고 보면 곡 탓", () => {
  assert.equal(failureScope(new Error("ERROR: [youtube] abc: Video unavailable. This video has been removed by the uploader")), "track");
  assert.equal(failureScope(coded("direct-unavailable", { cause: Object.assign(new Error("요청 실패: HTTP 410"), { status: 410 }) })), "track");
});

// 재생 쪽에서 만드는 이름이 빠짐없이 어느 표에 있는가. 새 이름을 만들면 구분을 정하게 한다(표에 없으면 모름으로 떨어진다)
test("재생 쪽에서 만드는 이름은 모두 갈래가 정해져 있다", () => {
  const root = path.join(import.meta.dirname, "..", "..", "src");
  const files = ["media", "sources", "player"].flatMap((dir) =>
    fs
      .readdirSync(path.join(root, dir), { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith(".ts"))
      .map((e) => path.join(e.parentPath, e.name)),
  );
  const names = new Set<string>();
  for (const file of files) {
    const text = fs.readFileSync(file, "utf8");
    for (const m of text.matchAll(/codedError\(\s*"([a-z0-9-]+)"/g)) names.add(m[1]);
  }
  // 출처의 yt-dlp 문장 읽기가 붙이는 이름
  for (const file of ["sources/youtube/errors.ts", "sources/soundcloud/run.ts"]) {
    for (const m of fs.readFileSync(path.join(root, file), "utf8").matchAll(/return "([a-z][a-z0-9-]+)";/g)) names.add(m[1]);
  }
  // 곡을 넣을 때만 나오는 이름, 따로 다루는 이름(음성 연결 실패는 호출부가 정한다), 재생과 무관한 이름(yt-dlp 이전 버전 삭제의 폴더 잠금, 기록 읽기 실패)
  const elsewhere = new Set(["not-found", "spotify-failed", "unavailable-playlist", "voice-failed", "search-age-gated", "folder-busy", "state-broken"]);
  const missing = [...names].filter((n) => !elsewhere.has(n) && !TRACK.has(n) && !ENVIRONMENT.has(n) && !UNKNOWN.has(n));
  assert.deepEqual(missing, []);
});

test("직접 링크로 받는 곡인가는 곡의 라벨(platform)이 아니라 소리를 받을 주소(audioUrl)로 본다", () => {
  assert.equal(servedDirectly({ platform: "direct", audioUrl: "https://files.test/a.mp3" }), true);
  assert.equal(servedDirectly({ platform: "animethemes", audioUrl: "https://v.animethemes.test/a.webm" }), true, "자동재생이 선택한 직접 파일");
  assert.equal(servedDirectly({ platform: "youtube", audioUrl: "https://files.test/pinned.mp3" }), true, "유튜브 요청에 직접 지정한 직접 링크 음원");
  assert.equal(servedDirectly({ platform: "spotify", audioUrl: "https://www.youtube.com/watch?v=aaaaaaaaaaa" }), false);
  assert.equal(servedDirectly({ platform: "direct", audioUrl: null }), true, "주소를 아직 모르면 라벨로");
  assert.equal(servedDirectly(null), false);
});

test("끊긴 라이브를 다시 열지 못한 실패: 직접 링크는 410만 끝난 것이 확실하다. 404, 차단, DNS 실패는 알 수 없다", () => {
  const direct = { direct: true };
  const http = (status: number) => coded("direct-unavailable", { cause: Object.assign(new Error(`HTTP ${status}`), { status }) });
  assert.equal(liveFailure(coded("live-ended"), direct), "ended");
  assert.equal(liveFailure(http(410), direct), "ended");
  for (const error of [http(404), http(403), http(503), coded("direct-unavailable", { cause: new SsrfError(testText("DNS 실패")) }), coded("unsupported-link"), coded("ECONNREFUSED")]) assert.equal(liveFailure(error, direct), "unknown");
  assert.equal(liveFailure(coded("encoder-unavailable"), direct), "blocked");
});

test("끊긴 라이브를 다시 열지 못한 실패: 유튜브는 곡 탓이면 끝난 것으로 보고, 망이 끊겼으면 기다리고, 요청 제한이면 되풀이하지 않는다", () => {
  for (const code of ["live-ended", "unavailable-contents"]) assert.equal(liveFailure(coded(code)), "ended", code);
  for (const error of [coded("network-error"), coded("ENOTFOUND"), Object.assign(new Error("HTTP 503"), { status: 503 }), Object.assign(new Error("시간 초과"), { name: "TimeoutError" })]) assert.equal(liveFailure(error), "offline", error.message);
  for (const error of [coded("rate-limited"), coded("yt-bot-check"), Object.assign(new Error("HTTP 429"), { status: 429 })]) assert.equal(liveFailure(error), "blocked", error.message);
  assert.equal(liveFailure(new Error("technical difficulties")), "unknown");
});
