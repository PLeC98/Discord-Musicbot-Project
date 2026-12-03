// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/sources/youtube/text-search.ts: 유튜브 글자 검색. 응답을 곡으로 읽기, 연령 인증 안내, 기억과 함께 기다리기, 실패, 세션 다시 만들기.
// 유튜브 응답은 test/helpers/youtube-search의 가짜와, 실제 응답에서 꺼낸 새 형식 항목(test/fixtures/youtube/search-lockup.json)이다

import fs from "node:fs";
import path from "node:path";
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import sink from "../../src/infra/log/sink.ts";
import { codeOf } from "../../src/rules/error-kind.ts";
import { youtubeArt } from "../../src/rules/track-art.ts";
import { rememberedPrefix, rememberedSearch, rememberedVideo, resetTextSearch, searchText } from "../../src/sources/youtube/text-search.ts";
import { GATE, UNKNOWN, searchPage, sessionData, video } from "../helpers/youtube-search.ts";

let clock = 1_000_000;
const asked: string[] = [];
let sessions = 0;
let answer: (query: string) => Response = () => new Response(searchPage([]));
let sessionAnswer: () => Response = () => new Response(sessionData());

async function fakeFetch(input: string | URL | Request, init?: RequestInit) {
  const url = String(input instanceof Request ? input.url : input);
  if (url.includes("/sw.js_data")) {
    sessions++;
    return sessionAnswer();
  }
  if (url.includes("/youtubei/v1/search")) {
    const query = (JSON.parse(String(init?.body)) as { query: string }).query;
    asked.push(query);
    return answer(query);
  }
  return new Response("", { status: 404 });
}

beforeEach(() => {
  clock = 1_000_000;
  asked.length = 0;
  sessions = 0;
  sessionAnswer = () => new Response(sessionData());
  answer = () => new Response(searchPage([]));
  resetTextSearch({ fetch: fakeFetch as typeof fetch, clock: () => clock });
});
after(() => resetTextSearch());

test("영상 항목을 곡으로 읽는다: 제목, 채널, 길이, 다듬은 주소, 썸네일. 같은 영상은 한 번, 라이브는 길이 0", async () => {
  answer = () => new Response(searchPage([video({ id: "aaaaaaaaaaa", title: " 좋은 날 ", channel: "가수", length: "3:56" }), video({ id: "aaaaaaaaaaa", title: "좋은 날", length: "3:56" }), video({ id: "bbbbbbbbbbb", title: "라디오", live: true })]));
  const found = await searchText("좋은 날");
  assert.equal(found.gated, false);
  assert.deepEqual(
    found.tracks.map((t) => [t.id, t.title, t.artist, t.duration, t.isLive, t.liveStatus, t.pageUrl, t.platform]),
    [
      ["aaaaaaaaaaa", "좋은 날", "가수", 236, false, null, "https://www.youtube.com/watch?v=aaaaaaaaaaa", "youtube"],
      ["bbbbbbbbbbb", "라디오", "채널", 0, true, "is_live", "https://www.youtube.com/watch?v=bbbbbbbbbbb", "youtube"],
    ],
  );
  assert.equal(found.tracks[0].thumbnail, youtubeArt("aaaaaaaaaaa"), "영상 ID로 만든 썸네일");
});

test("연령 인증 안내만 오면 결과 없음과 구분한다", async () => {
  answer = () => new Response(searchPage([GATE]));
  assert.deepEqual(await searchText("閃光"), { tracks: [], gated: true });
  answer = () => new Response(searchPage([]));
  assert.deepEqual(await searchText("아무것도"), { tracks: [], gated: false });
});

test("같은 검색어(대소문자, 앞뒤 공백 무시)는 기억에서 꺼내고, 시간이 지나면 다시 묻는다", async () => {
  answer = () => new Response(searchPage([video({ id: "aaaaaaaaaaa", title: "곡", length: "1:00" })]));
  await searchText("Lofi");
  await searchText("  lofi ");
  assert.deepEqual(asked, ["Lofi"]);
  assert.equal(rememberedSearch("LOFI")?.tracks.length, 1);
  assert.equal(rememberedVideo("aaaaaaaaaaa")?.title, "곡");
  clock += 10 * 60_000 + 1;
  assert.equal(rememberedSearch("lofi"), null);
  await searchText("lofi");
  assert.deepEqual(asked, ["Lofi", "lofi"]);
});

test("같은 검색어로 동시에 오면 한 번만 묻는다. 세션도 하나만 만든다", async () => {
  answer = () => new Response(searchPage([video({ id: "aaaaaaaaaaa", title: "곡", length: "1:00" })]));
  const [a, b] = await Promise.all([searchText("노래"), searchText("노래")]);
  assert.equal(a, b);
  assert.deepEqual(asked, ["노래"]);
  await Promise.all([searchText("하나"), searchText("둘")]);
  assert.equal(sessions, 1);
});

test("앞부분이 같은 이전 검색 중 가장 긴 것의 기억을 꺼낸다", async () => {
  answer = (query) => new Response(searchPage([video({ id: query === "아이" ? "aaaaaaaaaaa" : "bbbbbbbbbbb", title: query, length: "1:00" })]));
  await searchText("아이");
  await searchText("아이유");
  assert.equal(rememberedPrefix("아이유 좋은")?.tracks[0].title, "아이유");
  assert.equal(rememberedPrefix("아이폰")?.tracks[0].title, "아이");
  assert.equal(rememberedPrefix("다른"), null);
});

test("429는 rate-limited, 그 밖의 실패 상태는 network-error 예외를 던지고 기억하지 않는다. 실패는 한 번 warn, 풀리면 info", async () => {
  const from = sink.buffer.length;
  answer = () => new Response("", { status: 429 });
  await assert.rejects(searchText("노래"), (error) => codeOf(error) === "rate-limited");
  await assert.rejects(searchText("노래"), (error) => codeOf(error) === "rate-limited");
  answer = () => new Response("", { status: 500 });
  await assert.rejects(searchText("다른"), (error) => codeOf(error) === "network-error");
  answer = () => new Response(searchPage([video({ id: "aaaaaaaaaaa", title: "곡", length: "1:00" })]));
  assert.equal((await searchText("노래")).tracks.length, 1, "실패는 기억하지 않아 다시 묻는다");
  const lines = sink.buffer.slice(from).filter((e) => e.text.startsWith("유튜브 검색"));
  assert.deepEqual(
    lines.map((e) => e.level),
    ["warn", "warn", "info"],
    "같은 원인은 한 번, 원인이 바뀌면 다시, 풀리면 한 줄",
  );
});

// 실제 응답에서 꺼낸 새 모양 항목 셋: 보통 곡, 방송 중, 24시간이 넘는 영상. 재생 미리 받기 주소(IP가 서명돼 있다), 메뉴, 추적 값은 없다
const LOCKUPS = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "..", "fixtures", "youtube", "search-lockup.json"), "utf8")) as unknown[];

test("새 모양(LockupView)의 영상도 곡으로 읽는다: 제목, 채널, 썸네일 배지의 길이, LIVE 배지는 방송 중. 옛 모양과 섞여도 같은 영상은 한 번", async () => {
  answer = () => new Response(searchPage([...LOCKUPS, video({ id: "ZZvJY7_gyfw", title: "같은 영상", length: "4:01" }), video({ id: "bbbbbbbbbbb", title: "옛 모양", length: "1:00" })]));
  const found = await searchText("空想メソロギヰ");
  assert.deepEqual(
    found.tracks.map((t) => [t.id, t.title, t.artist, t.duration, t.isLive, t.liveStatus, t.pageUrl]),
    [
      ["ZZvJY7_gyfw", "[Official Video] Yousei Teikoku - Kuusou Mesorogiwi - 空想メソロギヰ 妖精帝國", "Lantis Global Channel", 241, false, null, "https://www.youtube.com/watch?v=ZZvJY7_gyfw"],
      ["rFZHOHl-L8A", "lofi hip hop radio 📚 beats to relax/study to", "Lofi Girl", 0, true, "is_live", "https://www.youtube.com/watch?v=rFZHOHl-L8A"],
      ["l_7e2ZamUpI", "Chillhop Drive 90's - Lofi hip hop ~ Deep Focus, Relaxing Music | Chill Music", "chilli music", 86660, false, null, "https://www.youtube.com/watch?v=l_7e2ZamUpI"],
      ["bbbbbbbbbbb", "옛 모양", "채널", 60, false, null, "https://www.youtube.com/watch?v=bbbbbbbbbbb"],
    ],
  );
  assert.equal(found.tracks[0].thumbnail, youtubeArt("ZZvJY7_gyfw"));
});

test("새 모양의 영상이 아닌 것(재생목록 등)은 읽지 않는다", async () => {
  const playlist = { lockupViewModel: { ...(LOCKUPS[0] as { lockupViewModel: object }).lockupViewModel, contentId: "PLxxxxxxxxxxxxxxxx", contentType: "LOCKUP_CONTENT_TYPE_PLAYLIST" } };
  answer = () => new Response(searchPage([playlist, LOCKUPS[1]]));
  assert.deepEqual(
    (await searchText("재생목록")).tracks.map((t) => t.id),
    ["rFZHOHl-L8A"],
  );
});

test("항목은 왔는데 읽은 영상이 없으면(응답 모양이 바뀜) 빈 결과와 warn", async () => {
  const from = sink.buffer.length;
  answer = () => new Response(searchPage([UNKNOWN]));
  assert.deepEqual(await searchText("노래"), { tracks: [], gated: false });
  assert.ok(sink.buffer.slice(from).some((e) => e.level === "warn" && e.text.startsWith("유튜브 검색 실패: 결과 1개를 읽지 못함")));
});

test("세션을 만들지 못하면 30초 동안 다시 만들지 않는다", async () => {
  sessionAnswer = () => new Response("", { status: 503 });
  await assert.rejects(searchText("하나"));
  await assert.rejects(searchText("둘"));
  assert.equal(sessions, 1, "장애 때 요청마다 만들지 않는다");
  clock += 30_001;
  sessionAnswer = () => new Response(sessionData());
  answer = () => new Response(searchPage([]));
  await searchText("셋");
  assert.equal(sessions, 2);
});

test("검색이 4xx(429 빼고)로 실패하면 새 세션으로 한 번 더 묻는다. 429는 세션 탓이 아니라 그대로 던진다", async () => {
  let failures = 1;
  answer = () => (failures-- > 0 ? new Response("", { status: 403 }) : new Response(searchPage([video({ id: "aaaaaaaaaaa", title: "곡", length: "1:00" })])));
  assert.equal((await searchText("하나")).tracks.length, 1);
  assert.equal(sessions, 2);
  assert.deepEqual(asked, ["하나", "하나"]);
  answer = () => new Response("", { status: 429 });
  await assert.rejects(searchText("둘"), (error) => codeOf(error) === "rate-limited");
  assert.equal(sessions, 2, "429는 세션을 버리지 않는다");
  answer = () => new Response("", { status: 400 });
  await assert.rejects(searchText("셋"));
  assert.equal(sessions, 3, "다시 물어도 실패하면 그 실패를 던진다");
});
