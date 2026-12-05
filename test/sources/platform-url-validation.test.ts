// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/rules/links.ts, canonical-url.ts, input-kind.ts, src/sources/lookup.ts: 플랫폼 URL 판정. 알려진 호스트, 유튜브 형태별 인식, 캐시 키 정규화, 모르는 유튜브 링크는 검색으로 넘기지 않는다

process.env.DISCORD_TOKEN ||= "test-token";
process.env.CLIENT_ID ||= "test-client";

import test from "node:test";
const links = await import("../../src/rules/links.ts");
import assert from "node:assert/strict";
import { addFailureMessage } from "../../src/ui/error-messages.ts";
import { plainText } from "../helpers/notice.ts";
import { codedError } from "../../src/rules/error-kind.ts";
import { textFor } from "../../src/ui/text/index.ts";
import { testText } from "../helpers/log-text.ts";
const KO = textFor("ko");
const lookup = await import("../../src/sources/lookup.ts");
const { canonicalUrl } = await import("../../src/rules/canonical-url.ts");
const { inputKind } = await import("../../src/rules/input-kind.ts");

test("지원하는 미디어 사이트는 파싱한 호스트 이름으로 인식한다", () => {
  assert.equal(inputKind("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), "youtube");
  assert.equal(inputKind("https://open.spotify.com/track/123abc"), "spotify");
  assert.equal(inputKind("spotify:track:123abc"), "spotify");
  assert.equal(inputKind("https://soundcloud.com/artist/track"), "soundcloud");
});

test("주소에 도메인 글자가 섞여 있다고 그 사이트 주소로 보지 않는다", () => {
  const internalPlaylist = "http://127.0.0.1:33333/youtube.com/playlist?list=PL123";
  assert.equal(links.isYouTubeURL(internalPlaylist), false);
  assert.equal(links.isYouTubePlaylist(internalPlaylist), false);
  assert.equal(links.isYouTubeURL("https://youtube.com@127.0.0.1/watch?v=dQw4w9WgXcQ"), false);
  assert.equal(links.isSpotifyURL("https://evil.example/open.spotify.com/track/123abc"), false);
  assert.equal(links.isSoundCloudURL("https://evil.example/soundcloud.com/artist/track"), false);
});

test("유튜브 재생목록과 영상 ID를 인식한다", () => {
  assert.equal(links.isYouTubePlaylist("https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL123"), true);
  assert.equal(links.isYouTubePlaylist("https://youtu.be/dQw4w9WgXcQ?list=PL123"), true);
  assert.equal(links.extractVideoId("https://m.youtube.com/shorts/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(links.extractVideoId("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), "dQw4w9WgXcQ");
});

// 형태를 하나라도 놓치면 URL 문자열이 그대로 검색어가 되어 무관한 영상이 재생된다. 형태별로 못박는다.
test("YouTube URL 형태별 인식: /live/ 포함", () => {
  const shapes = [
    ["https://www.youtube.com/watch?v=dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    ["https://youtu.be/dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    ["https://www.youtube.com/shorts/dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    ["https://www.youtube.com/embed/dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    ["https://www.youtube.com/v/dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    ["https://www.youtube.com/live/rmn4m0Ieajk", "rmn4m0Ieajk"],
    ["https://m.youtube.com/live/rmn4m0Ieajk", "rmn4m0Ieajk"],
  ];
  for (const [url, id] of shapes) {
    assert.equal(links.isYouTubeURL(url), true, url);
    assert.equal(links.extractVideoId(url), id, url);
  }

  // 같은 영상이면 어느 형태로 입력해도 같은 캐시 키로 접힌다. /live/도 예외가 아니다
  assert.equal(canonicalUrl("https://www.youtube.com/live/rmn4m0Ieajk"), "https://www.youtube.com/watch?v=rmn4m0Ieajk");
});

test("모르는 형태의 유튜브 링크는 검색으로 넘기지 않고 거절한다", async () => {
  // 클립은 유튜브가 없앤 기능이다. 채널, 검색 결과 페이지도 재생 대상이 아니다.
  const unsupported = ["https://www.youtube.com/clip/UgkxDwCneHNsPn-e8AtJkR6rRVpNlHqHOZDE", "https://www.youtube.com/@someChannel", "https://www.youtube.com/results?search_query=test"];

  for (const url of unsupported) {
    assert.equal(links.isYouTubeURL(url), false, url);
    assert.equal(lookup.isUnsupportedLink(url), true, url);

    const result = await lookup.findTracks(url);
    assert.equal(result.success, false, `${url}: 조용히 다른 영상을 틀면 안 된다`);
    assert.equal(result.code, "yt-unplayable", url);
    assert.match(result.success ? "" : plainText(addFailureMessage(KO, result)), /지원하지 않는 유튜브 링크/);
  }

  // 검색어는 그대로 검색으로 간다
  assert.equal(lookup.isUnsupportedLink("아이유 밤편지"), false);
  assert.equal(lookup.isUnsupportedLink("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), false);
});

test("캐시 키 정규화는 실제 유튜브 주소만 표준 형태로 바꾼다", () => {
  const disguised = "https://evil.example/youtube.com/watch?v=dQw4w9WgXcQ";
  assert.equal(canonicalUrl(disguised), disguised);
  assert.equal(canonicalUrl("https://youtu.be/dQw4w9WgXcQ"), "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
});

// 알려진 사이트 밖의 링크는 직접 링크 후보다. 열어 보니 웹 페이지면 거절한다(검색으로 넘기지 않는다)
test("모르는 사이트의 웹 페이지는 열어 보고 거절한다", async () => {
  const opened: string[] = [];
  const direct = {
    getInfo: async (url: string) => {
      opened.push(url);
      throw codedError("unsupported-link", testText("음원이 아닌 링크입니다(page)"));
    },
  };
  for (const url of ["https://anilist.co/anime/21827", "https://chzzk.naver.com/live/abc", "http://example.com/page"]) {
    assert.equal(lookup.isUnsupportedLink(url), false, url);
    const result = await lookup.findTracks(url, "test", {}, { direct });
    assert.equal(result.success, false, url);
    assert.equal(result.code, "unsupported-link", url);
    assert.equal(result.success ? "" : plainText(addFailureMessage(KO, result)), "알 수 없는 링크예요!\n재생을 지원하지 않는 플랫폼이에요.", url);
  }
  assert.equal(opened.length, 3);
  assert.equal(lookup.isUnsupportedLink("https://open.spotify.com/episode/abc"), true, "알려진 사이트의 다른 주소는 열지 않고 거절");
  assert.equal(lookup.isUnsupportedLink("spotify:track:abc"), false, "스포티파이 URI는 링크 모양이 달라도 다룬다");
  assert.equal(lookup.isUnsupportedLink("https://cdn.example.com/a.mp3"), false, "직접 링크");
});

test("스포티파이 공유 링크의 지역 경로(intl-xx/)는 같은 곡으로 알아본다", () => {
  assert.equal(inputKind("https://open.spotify.com/intl-ko/track/2joT0CjcGqc1fr8Fvk7itj?si=0a1b2c"), "spotify");
  assert.deepEqual(links.parseSpotify("https://open.spotify.com/intl-pt-br/album/abc"), { type: "album", id: "abc" });
  assert.equal(links.isSpotifyURL("https://open.spotify.com/intl-ko/"), false);
});
