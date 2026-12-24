// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/rules/track-info.ts: 곡 정보 판정. 출처가 준 이름만 확인된 것으로 쓰고, 음원이 직접 준 이름을 요청 측의 이름보다 먼저 본다

import { test } from "node:test";
import assert from "node:assert/strict";
import { EMPTY_CONTEXT, chapterTexts, judgeTrack, nameKey, type JudgeContext, type TrackInput } from "../../src/rules/track-info.ts";

const input = (over: Partial<TrackInput> = {}): TrackInput => ({ key: "yt:aaa", kind: "track", raw: null, rawSource: null, requests: [], ...over });
const music = (artist: string, track: string, credits: string[]) => ({ v: 1, title: "영상", music: { artist, track, album: "앨범", releaseYear: 2020 }, credits });

test("근거가 없으면 모르는 곡이고 이름을 추출하지 않는다. 라이브와 라디오는 방송이다", () => {
  assert.deepEqual([judgeTrack(input()).kind, judgeTrack(input()).evidence, judgeTrack(input()).title], ["unknown", "none", null]);
  assert.equal(judgeTrack(input({ kind: "live", requests: [{ spotify: { id: "s", releaseDate: null, title: "곡", artists: ["가수"], album: null } }] })).kind, "broadcast");
  assert.equal(judgeTrack(input({ kind: "radio" })).kind, "broadcast");
});

test("유튜브 자동 생성 음원: Associated Performer 줄이 있으면 그 이름들, 없으면 첫 이름만. 발매 연도는 Released on 줄에서", () => {
  const withPerformer = judgeTrack(input({ raw: music("Aimer, 作曲家", "残響散歌", ["Provided to YouTube by Sony", "Associated Performer: Aimer", "Composer: 作曲家", "Released on: 2022-01-12"]), rawSource: "yt-dlp" }));
  assert.deepEqual([withPerformer.artists, withPerformer.title, withPerformer.album, withPerformer.releaseYear, withPerformer.evidenceSource], [["Aimer"], "残響散歌", "앨범", 2022, "youtube-music"]);
  const firstOnly = judgeTrack(input({ raw: music("YOASOBI, Ayase", "アイドル", ["Provided to YouTube by Sony"]), rawSource: "yt-dlp" }));
  assert.deepEqual([firstOnly.artists, firstOnly.releaseYear], [["YOASOBI"], null]);
  const notGenerated = judgeTrack(input({ raw: music("가수", "곡", []), rawSource: "yt-dlp" }));
  assert.notEqual(notGenerated.evidenceSource, "youtube-music", "Provided to YouTube 줄이 없으면 yt-dlp의 가수 칸을 쓰지 않는다");
});

test("파일 태그, 사운드클라우드의 레이블 정보", () => {
  const file = judgeTrack(input({ key: "dl:1", kind: "file", raw: { v: 1, title: "곡", artist: "가수 A, 가수 B feat. 가수 C", album: null, year: "2003", genre: "Rock" }, rawSource: "file-tags" }));
  assert.deepEqual([file.artists, file.featured, file.releaseYear, file.genres, file.evidenceSource], [["가수 A", "가수 B"], ["가수 C"], 2003, [{ name: "Rock", count: null, source: "file-tags" }], "file-tags"]);
  const sc = judgeTrack(input({ key: "sc:a/b", raw: { v: 1, title: "올린 제목", artists: ["Forss"], track: "Flickermood", releaseDate: "20030602" }, rawSource: "yt-dlp" }));
  assert.deepEqual([sc.artists, sc.title, sc.releaseYear, sc.evidenceSource], [["Forss"], "Flickermood", 2003, "soundcloud-label"]);
  assert.equal(judgeTrack(input({ key: "sc:a/c", raw: { v: 1, title: "제목", artists: [], track: null }, rawSource: "yt-dlp" })).evidence, "none");
});

test("요청 측의 이름: Spotify 링크, 확신도 high이고 가수 이름이 실제 가수인 자동재생 후보. 음원이 직접 준 이름이 있으면 그것이 먼저다", () => {
  const spotify = { spotify: { id: "s", releaseDate: "2018-01-10", title: "Lemon", artists: ["米津玄師"], album: "Lemon" } };
  const viaSpotify = judgeTrack(input({ requests: [{ autoplay: { confidence: "high", artistIs: "artist", artist: "다른 가수", title: "다른 곡" } }, spotify] }));
  assert.deepEqual([viaSpotify.artists, viaSpotify.title, viaSpotify.releaseYear, viaSpotify.evidenceSource], [["米津玄師"], "Lemon", 2018, "spotify"], "Spotify가 자동재생 후보보다 먼저");
  const autoplay = judgeTrack(input({ requests: [{ autoplay: { confidence: "high", artistIs: "artist", artist: "가수", title: "곡" } }] }));
  assert.deepEqual([autoplay.artists, autoplay.evidenceSource], [["가수"], "autoplay"]);
  // 확인하지 않는 후보: 확신도 medium은 후보의 이름, 가수 자리가 작품이면 가수 없는 작품의 곡, 채널 이름이면 이름을 쓰지 않는다
  const weak = (over: Record<string, unknown>) => judgeTrack(input({ requests: [{ autoplay: { artist: "가수", title: "곡", ...over } }] }));
  const medium = weak({ confidence: "medium", artistIs: "artist" });
  assert.deepEqual([medium.evidence, medium.artists, medium.title], ["candidate", ["가수"], "곡"]);
  const work = weak({ confidence: "high", artistIs: "work" });
  assert.deepEqual([work.kind, work.evidence, work.artists, work.work], ["song", "none", [], "가수"]);
  assert.equal(weak({ confidence: "high", artistIs: "channel" }).evidence, "none");
  const own = judgeTrack(input({ raw: music("Aimer", "残響散歌", ["Provided to YouTube by Sony"]), rawSource: "yt-dlp", requests: [spotify] }));
  assert.equal(own.evidenceSource, "youtube-music");
});

test("같은 곡의 정규화 키는 표기 차이(대소문자, 띄어쓰기, 기호, 전각)를 무시한다", () => {
  assert.equal(nameKey("Ｚａｎｋｙｏ Sanka!"), nameKey("zankyosanka"));
  const a = judgeTrack(input({ requests: [{ spotify: { id: "1", releaseDate: null, title: "Lemon", artists: ["Kenshi Yonezu"], album: null } }] }));
  const b = judgeTrack(input({ key: "yt:bbb", requests: [{ spotify: { id: "2", releaseDate: null, title: "lemon ", artists: ["kenshi yonezu"], album: null } }] }));
  assert.equal(a.songKey, b.songKey);
});

test("정규화 키: Live, Remaster 같은 버전은 원곡과 합치고, Remix, Instrumental은 따로 둔다. 커버와 파생은 원곡과 키가 다르다", () => {
  const yt = (title: string, channel: string, cards: unknown[] = []) => judgeTrack(input({ raw: { v: 1, title, channel, tags: [], descriptionHead: "", credits: [], cards, category: "Music" }, rawSource: "yt-dlp", lengthMs: 200_000 }));
  const original = yt("가수 - 곡 (Official MV)", "가수");
  const live = yt("가수 - 곡 (Live)", "가수");
  const remix = yt("가수 - 곡 (Remix)", "가수");
  assert.equal(original.evidence, "confirmed");
  assert.equal(live.songKey, original.songKey);
  assert.notEqual(remix.songKey, original.songKey);
  assert.equal(remix.version, "Remix");
  const cover = yt("곡 - 가수 / 부른 사람 (Cover)", "부른 사람");
  assert.equal(cover.kind, "cover");
  assert.notEqual(cover.songKey, original.songKey);
});

test("카드: 사람 카드는 곡 카드로 해석하지 않고, 작곡가 카드가 있으면(재즈가 아니면) 작곡가의 곡이다", () => {
  const raw = (title: string, cards: unknown[]) => ({ v: 1, title, channel: "채널", tags: [], descriptionHead: "", credits: [], cards, category: "Music" });
  const person = judgeTrack(input({ raw: raw("어떤 영상", [{ title: "Arden Cho", subtitle: "American entertainer (born 1985)", secondary: null, kind: "entity" }]), rawSource: "yt-dlp", lengthMs: 150_000 }));
  assert.notEqual(person.evidence, "confirmed");
  const classical = judgeTrack(input({ raw: raw("Beethoven - Für Elise", [{ title: "Ludwig van Beethoven", subtitle: "German composer (1770–1827)", secondary: null, kind: "entity" }]), rawSource: "yt-dlp", lengthMs: 200_000 }));
  assert.deepEqual([classical.artists, classical.evidenceSource], [["Ludwig van Beethoven"], "composer-card"]);
  const jazz = judgeTrack(input({ raw: raw("Autumn Leaves (jazz trio)", [{ title: "Joseph Kosma", subtitle: "Hungarian-French composer (1905–1969)", secondary: null, kind: "entity" }]), rawSource: "yt-dlp", lengthMs: 200_000 }));
  assert.notEqual(jazz.evidenceSource, "composer-card");
});

test('작곡가 카드의 작품 제목: 덧붙인 문구 세그먼트("the original and best version", "Ver.")는 빼고, "ver."이 이어진 세그먼트도 곧바로 판정한다', () => {
  const composer = [{ title: "Ludwig van Beethoven", subtitle: "German composer (1770–1827)", secondary: null, kind: "entity" }];
  const judge = (title: string) => judgeTrack(input({ raw: { v: 1, title, channel: "채널", tags: [], descriptionHead: "", credits: [], cards: composer, category: "Music" }, rawSource: "yt-dlp", lengthMs: 200_000 }));
  assert.equal(judge("Beethoven - Für Elise - the original and best version").title, "Für Elise");
  assert.equal(judge("Beethoven - Für Elise - Ver.").title, "Für Elise");
  const started = performance.now();
  const piled = judge(`Beethoven - Für Elise - ${"ver.".repeat(28)}x`);
  assert.ok(performance.now() - started < 500, "덧붙인 문구 검사가 길이에 따라 지수로 느려지지 않는다");
  assert.equal(piled.evidenceSource, "composer-card");
});

test("모음과 곡이 아닌 영상: 순위, 작업용, 긴 영상은 곡 카드가 있어도 곡으로 세지 않는다", () => {
  const card = [{ title: "Dream Girls", subtitle: "I.O.I", secondary: "", kind: "song" }];
  const top = judgeTrack(input({ raw: { v: 1, title: "[TOP 10] Best Debut Songs", channel: "채널", tags: [], descriptionHead: "", credits: [], cards: card, category: "Music" }, rawSource: "yt-dlp", lengthMs: 300_000 }));
  assert.deepEqual([top.kind, top.evidence], ["unknown", "none"]);
  const long = judgeTrack(input({ raw: { v: 1, title: "어떤 영상", channel: "채널", tags: [], descriptionHead: "", credits: [], cards: card, category: "Music" }, rawSource: "yt-dlp", lengthMs: 45 * 60_000 }));
  assert.equal(long.kind, "unknown");
  const beat = judgeTrack(input({ raw: { v: 1, title: "[FREE] Indie Type Beat", channel: "채널", tags: [], descriptionHead: "", credits: [], cards: [], category: "Music" }, rawSource: "yt-dlp", lengthMs: 160_000 }));
  assert.equal(beat.kind, "not-music");
});

test("곡 카드의 곡이 영상 제목에 있으면 제목의 단어(Learn, Best) 때문에 모음이나 강의로 보지 않는다", () => {
  const card = [{ title: "Learn to Fly", subtitle: "Foo Fighters", secondary: "", kind: "song" }];
  const mv = judgeTrack(input({ raw: { v: 2, title: "Foo Fighters - Learn To Fly (Official HD Video)", channel: "foofightersVEVO", tags: [], descriptionHead: "", credits: [], cards: card, category: "Music" }, rawSource: "yt-dlp", lengthMs: 240_000 }));
  assert.deepEqual([mv.kind, mv.evidence, mv.artists], ["song", "confirmed", ["Foo Fighters"]]);
});

test("이름 합치기: 라틴 글자의 악센트는 떼고, 가나의 탁점과 한글은 그대로 둔다", () => {
  assert.equal(nameKey("Für Elise"), nameKey("Fur Elise"));
  assert.equal(nameKey("Beyoncé"), "beyonce");
  assert.notEqual(nameKey("がっこう"), nameKey("かっこう"));
  assert.equal(nameKey("나연"), "나연");
});

// 소리로 찾은 녹음(AcoustID): 카드보다 뒤, 제목 파싱보다 앞
const heardInput = (title: string, channel: string, heard: TrackInput["heard"], cards: unknown[] = [], category = "Music") => input({ raw: { v: 1, title, channel, tags: [], descriptionHead: "", credits: [], cards, category }, rawSource: "yt-dlp", lengthMs: 200_000, heard });
const HEARD = { artists: ["米津玄師"], title: "Lemon", lengthMs: 205_000 };

test("소리로 찾은 녹음은 이름을 추출하지 못한 영상과 후보에 이름을 주고(근거 acoustid), 제목 파싱으로 정한 것보다 앞선다", () => {
  const none = judgeTrack(heardInput("재업로드 영상", "아무 채널", HEARD));
  assert.deepEqual([none.kind, none.artists, none.title, none.evidence, none.evidenceSource], ["song", ["米津玄師"], "Lemon", "confirmed", "acoustid"]);
  const titled = judgeTrack(heardInput("Kenshi Yonezu - Lemon", "Kenshi Yonezu", HEARD));
  assert.deepEqual([titled.artists, titled.evidenceSource], [["米津玄師"], "acoustid"]);
});

test("제목에 업로더 이름이 있는 쇼츠도 커버 표시가 없으면 곡 카드의 곡이다", () => {
  const card = [{ title: "밤하늘", subtitle: "원곡 가수", secondary: "", kind: "song" }];
  const shorts = judgeTrack(heardInput("Hana Dance 밤하늘 #shorts", "Hana Dance Studio", null, card));
  assert.deepEqual([shorts.kind, shorts.evidence, shorts.artists, shorts.original], ["song", "confirmed", ["원곡 가수"], null]);
});

test("가수와 곡으로 나뉘지 않은 영상 제목에 카드의 곡 제목이 들어 있으면 카드의 곡 제목을 곡 이름으로 쓴다", () => {
  const card = [{ title: "밤하늘", subtitle: "원곡 가수", secondary: "", kind: "song" }];
  const live = judgeTrack(heardInput("새벽 연습실 라이브 밤하늘 풀버전", "연습실 채널", null, card));
  assert.deepEqual([live.artists, live.title], [["원곡 가수"], "밤하늘"]);
});

test("춤 영상은 제목에 업로더 이름이 있어도 그 이름을 가수로 쓰지 않는다", () => {
  const card = [{ title: "밤하늘", subtitle: "원곡 가수", secondary: "", kind: "song" }];
  for (const title of ["Hana - 밤하늘 커버댄스", "Hana - 밤하늘 #dance"]) {
    const dance = judgeTrack(heardInput(title, "Hana", null, card));
    assert.deepEqual([dance.kind, dance.artists, dance.evidenceSource], ["song", ["원곡 가수"], "card"], title);
  }
  const own = judgeTrack(heardInput("Hana - 밤하늘", "Hana", null, card));
  assert.deepEqual([own.artists, own.evidenceSource], [["Hana"], "title-channel"]);
});

test("소리로 찾은 녹음보다 카드가 앞서고, 커버는 원곡 필드에만 쓰고, 길이가 15초 넘게 다르거나 음악 아님, 모음이면 쓰지 않는다", () => {
  const card = judgeTrack(heardInput("영상", "아무 채널", HEARD, [{ title: "다른 곡", subtitle: "다른 가수", secondary: "앨범", kind: "song" }]));
  assert.deepEqual([card.artists, card.title, card.evidenceSource], [["다른 가수"], "다른 곡", "card"]);
  const cover = judgeTrack(heardInput("Lemon (cover) - 부른 사람", "부른 사람", HEARD));
  assert.deepEqual([cover.kind, cover.original], ["cover", "米津玄師"]);
  const longer = judgeTrack(heardInput("재업로드 영상", "아무 채널", { ...HEARD, lengthMs: 230_000 }));
  assert.notEqual(longer.evidenceSource, "acoustid");
  const lecture = judgeTrack(heardInput("강의 영상", "아무 채널", HEARD, [], "Education"));
  assert.deepEqual([lecture.kind, lecture.evidenceSource], ["not-music", null]);
  const mix = judgeTrack(heardInput("米津玄師 BEST 모음", "아무 채널", HEARD));
  assert.deepEqual([mix.kind, mix.evidenceSource], ["unknown", null]);
});

test("소리로 찾은 녹음의 곡 제목은 맞는데 가수가 제목의 가수와도 채널과도 다르고 영상 제목에 없으면, 다른 가수의 녹음이 잘못 이어진 것으로 보고 쓰지 않는다", () => {
  const other = { artists: ["Someone Else"], title: "Thunder Road", lengthMs: 200_000 };
  const kept = judgeTrack(heardInput("Star Band - Thunder Road", "Game Studio", other));
  assert.deepEqual([kept.evidence, kept.artists], ["candidate", ["Star Band"]]);
  const named = judgeTrack(heardInput("Star Band - Thunder Road (sung by Someone Else)", "Game Studio", other));
  assert.equal(named.evidenceSource, "acoustid", "녹음의 가수가 영상 제목에 있다");
  const script = judgeTrack(heardInput("Star Band - Thunder Road", "Game Studio", { ...other, artists: ["星野凛"] }));
  assert.equal(script.evidenceSource, "acoustid", "글자 체계가 달라 비교할 수 없으면 녹음을 쓴다");
  const korean = judgeTrack(heardInput("호시노 린 - Thunder Road", "번역 채널", { ...other, artists: ["星野凛"] }));
  assert.deepEqual([korean.evidenceSource, korean.artists], ["acoustid", ["星野凛"]], "한국어 음역과 원문도 비교할 수 없다(번역 가사 영상은 원곡 가수의 곡)");
  const misread = judgeTrack(heardInput("Star Band - Thunder Road", "Game Studio", { ...other, title: "Night Drive" }));
  assert.equal(misread.evidenceSource, "acoustid", "곡 제목이 다르면 제목을 잘못 파싱했을 수 있다");
});

test("AI 곡 표시: 업로더의 파생 곡으로 보고, 제목의 원곡 가수는 작품이 아니라 원곡 칸에 둔다", () => {
  const ai = judgeTrack(input({ raw: { v: 1, title: "하늘빛 - 새벽 노래 (Suno)", channel: "목소리 공방", category: "Music" } }));
  assert.deepEqual([ai.kind, ai.evidenceSource, ai.artists, ai.work, ai.original, ai.workKey], ["derivative", "derived-mark", ["목소리 공방"], null, "하늘빛", null]);
});

test("제목이 없는 항목: 출처가 준 음원 파일은 후보의 이름을 확인된 것으로, 찾은 영상은 소리로 찾은 녹음이 후보와 어긋나지 않을 때만 녹음으로 확인한다", () => {
  const ask = (autoplay: Record<string, unknown>, over: Partial<TrackInput> = {}) => judgeTrack(input({ requests: [{ autoplay }], ...over }));
  const file = ask({ source: "anisongdb", artistIs: "artist", artist: "Hoshino Rin", title: "Kimi no Uta" }, { key: "dl:1", kind: "file" });
  assert.deepEqual([file.evidence, file.evidenceSource, file.artists, file.title], ["confirmed", "autoplay", ["Hoshino Rin"], "Kimi no Uta"], "찾지 않은 음원 파일이라 확신도가 없어도 후보의 곡으로 확인한다");
  const work = ask({ artistIs: "work", artist: "작품", title: "곡" }, { key: "dl:2", kind: "file" });
  assert.deepEqual([work.kind, work.evidence, work.work, work.artists], ["song", "none", "작품", []]);
  assert.equal(work.workKey, null, "후보에서 얻은 작품은 확인하지 않은 이름이라 작품 키로 곡에 세지 않는다");
  const medium = { artistIs: "artist", artist: "Hoshino Rin", title: "Kimi no Uta", confidence: "medium" };
  const heard = ask(medium, { heard: { artists: ["星野りん"], title: "君の歌", lengthMs: null } });
  assert.deepEqual([heard.evidenceSource, heard.artists, heard.title], ["acoustid", ["星野りん"], "君の歌"], "글자 체계가 달라 비교할 수 없으면 녹음(원문 표기)");
  const other = ask(medium, { heard: { artists: ["Someone Else"], title: "Kimi no Uta", lengthMs: null } });
  assert.deepEqual([other.evidence, other.artists, other.title], ["candidate", ["Hoshino Rin"], "Kimi no Uta"], "같은 글자 체계의 다른 가수면 커버일 수 있다");
  const longer = ask(medium, { lengthMs: 200_000, heard: { artists: ["星野りん"], title: "君の歌", lengthMs: 240_000 } });
  assert.equal(longer.evidence, "candidate", "길이가 15초 넘게 다르면 녹음을 쓰지 않는다");
  assert.deepEqual(judgeTrack(input({ heard: { artists: ["星野りん"], title: "君の歌", lengthMs: null } })).artists, ["星野りん"], "후보가 없으면 녹음만으로");
});

test("자동재생 후보의 이름은 소리로 찾은 녹음이 어긋나지 않으면 녹음의 이름으로 쓰고, 녹음 제목의 영상 종류와 보컬 합성 표시는 뗀다(버전은 남긴다)", () => {
  const high = { artistIs: "artist", artist: "Hoshino Rin", title: "Kimi no Uta", confidence: "high" };
  const named = judgeTrack(input({ requests: [{ autoplay: high }], heard: { artists: ["星野りん"], title: "君の歌 (Official Music Video)", lengthMs: null } }));
  assert.deepEqual([named.evidenceSource, named.artists, named.title], ["acoustid", ["星野りん"], "君の歌"]);
  const cover = judgeTrack(input({ requests: [{ autoplay: high }], heard: { artists: ["Someone Else"], title: "Kimi no Uta", lengthMs: null } }));
  assert.deepEqual([cover.evidenceSource, cover.artists], ["autoplay", ["Hoshino Rin"]]);
  const version = judgeTrack(input({ requests: [{ autoplay: high }], heard: { artists: ["星野りん"], title: "【初音ミク】君の歌 (TV size)", lengthMs: null } }));
  assert.equal(version.title, "君の歌 (TV size)");
});

test("라디오 제목: 앞의 ' - '로 나눠 확인된 곡으로 해석한다(따옴표, 버전, 객원, 여러 가수). 나뉘지 않으면 곡이 아니다", () => {
  const radio = (title: string) => judgeTrack(input({ key: `seg:${title}`, title, segment: "radio" }));
  const vivaldi = radio(`Antonio Vivaldi - L'estate da "Le quattro stagioni"`);
  assert.deepEqual([vivaldi.kind, vivaldi.evidence, vivaldi.evidenceSource, vivaldi.artists, vivaldi.title], ["song", "confirmed", "radio-title", ["Antonio Vivaldi"], `L'estate da "Le quattro stagioni"`]);
  const feat = radio("Kid Abstrakt, The Deli - O Sonhador (feat. Someone) (Remastered)");
  assert.deepEqual([feat.artists, feat.featured, feat.title], [["Kid Abstrakt", "The Deli"], ["Someone"], "O Sonhador (Remastered)"]);
  for (const title of ["Dance Wave!", " - 곡만", "가수만 - ", ""]) {
    const none = radio(title);
    assert.deepEqual([none.kind, none.evidence], ["unknown", "none"], JSON.stringify(title));
  }
});

test("믹스: 20분 넘고 챕터 다섯 이상에 챕터 제목의 과반이 가수와 곡이면 mix. 과반이 아니면 영상 하나로 판정한다", () => {
  const video = (titles: string[], minutes = 30) => judgeTrack(input({ raw: { v: 1, title: "작업용 BGM 모음", channel: "채널", chapters: titles.map((title, i) => ({ start: i, end: i + 1, title })) }, lengthMs: minutes * 60_000 }));
  const songs = ["Aimer - 残響散歌", "YOASOBI - アイドル", "Ado - 唱", "LiSA - 紅蓮華", "Eve - 廻廻奇譚"];
  assert.equal(video([...songs, "Outro"]).kind, "mix");
  assert.notEqual(video(["Intro", "Part 1", "Part 2", "Part 3", "Ado - 唱", "Eve - 廻廻奇譚"]).kind, "mix");
  assert.notEqual(video(songs, 10).kind, "mix", "20분이 안 되면 믹스가 아니다");
});

test("앨범 통째 영상: 조건을 모두 넘으면 가수가 있는 믹스(챕터마다 그 가수의 곡), 하나라도 못 넘으면 영상 하나", () => {
  const songs = ["01. 새벽", "02. 바람", "03. 편지", "04. 골목", "05. 여름밤", "06. 끝"];
  const video = (over: Record<string, unknown> = {}, minutes = 40, titles = songs) => judgeTrack(input({ raw: { v: 3, title: "하늘빛 - 새벽 (Full Album)", channel: "하늘빛", category: "Music", chapters: titles.map((title, i) => ({ start: i * 300, end: (i + 1) * 300, title })), ...over }, lengthMs: minutes * 60_000 }));
  const album = video();
  assert.deepEqual([album.kind, album.artists, album.album, album.songKey], ["mix", ["하늘빛"], "새벽", null], "타이틀곡 새벽과 합쳐지지 않는다");
  const unknown = (info: ReturnType<typeof judgeTrack>, why: string) => assert.deepEqual([info.kind, info.songKey], ["unknown", null], why);
  unknown(video({ channel: "음악 저장소" }), "가수 본인 채널이 아니다");
  unknown(video({ channel: "하늘빛 - Topic" }), "Topic 채널");
  unknown(video({ title: "SMTOWN - 새벽 (Full Album)", channel: "SMTOWN" }), "레이블 채널");
  unknown(video({ title: "하늘빛 - 새벽 OST (Full Album)" }), "여러 가수 모음");
  unknown(video({ v: 2 }), "v2의 챕터는 유튜브 자동 챕터가 섞였을 수 있다");
  unknown(video({}, 40, songs.slice(0, 4)), "챕터가 넷");
  unknown(video({}, 15), "20분이 안 되는 EP");
  assert.equal(video({}, 40, ["별빛 - 새벽", "구름 - 바람", "달빛 - 편지", "노을 - 골목", "해님 - 여름밤"]).kind, "mix", "챕터에 저마다 가수가 있으면 보통 믹스");
  const photo = judgeTrack(input({ raw: { v: 3, title: "하늘빛 - Photo Album", channel: "하늘빛", category: "Music" }, lengthMs: 200_000 }));
  assert.deepEqual([photo.kind, photo.title], ["song", "Photo Album"], "곡 이름의 album 단어는 앨범 표시가 아니다");
  const edited = judgeTrack(input({ raw: { v: 3, title: "여름 노래 믹스", channel: "모음 채널", category: "Music", chapters: ["별빛 - 새벽", "구름 - 바람", "달빛 - 편지", "노을 - 골목", "해님 - 여름밤"].map((title, i) => ({ start: i * 300, end: (i + 1) * 300, title })) }, lengthMs: 40 * 60_000, edit: { set: { artists: ["하늘빛"] } } }));
  assert.deepEqual([edited.kind, edited.album], ["mix", null], "보통 믹스의 가수를 고쳐도 앨범 이름이 없어 앨범 챕터로 쓰지 않는다");
  assert.equal(album.album, "새벽", "앨범 이름이 앨범 통째 영상의 표시");
  assert.equal(video({ title: "하늘빛 - 새벽 (FULL ALBUM STREAM) Official" }).album, "새벽", "앨범 표시가 든 괄호는 통째로 뗀다");
  assert.equal(video({ title: "하늘빛 - 새벽 [Full Album 2026]" }).album, "새벽");
  assert.equal(video({ title: "하늘빛 - 새벽 (Full Album Instrumental)" }).album, "새벽 (Instrumental)", "괄호 안의 분리 버전은 남긴다");
  assert.deepEqual([video({ title: "하늘빛 - Full Album" }).album], ["하늘빛"], "제목 쪽이 앨범 표시뿐이면 영상 제목 전체에서 앨범 이름을 추출한다");
  const subtitled = video({ title: "하늘빛 - 새벽: 두 번째 이야기 (Full Album)" });
  assert.deepEqual([subtitled.artists, subtitled.album], [["하늘빛"], "새벽: 두 번째 이야기"], "콜론 앞에 대시가 있으면 대시로 나눈다");
});

test("앨범 표시 없는 긴 챕터 영상(클래식의 악장)은 앨범 판정이 가로채지 않고 작곡가 카드로 판정한다", () => {
  const movements = ["I. Allegro", "II. Adagio", "III. Scherzo", "IV. Presto", "V. Finale"].map((title, i) => ({ start: i * 600, end: (i + 1) * 600, title }));
  const symphony = judgeTrack(input({ raw: { v: 3, title: "Beethoven - Symphony No. 7", channel: "오케스트라", category: "Music", chapters: movements, cards: [{ title: "Ludwig van Beethoven", subtitle: "German composer (1770–1827)", secondary: null, kind: "entity" }] }, lengthMs: 50 * 60_000 }));
  assert.deepEqual([symphony.evidenceSource, symphony.artists], ["composer-card", ["Ludwig van Beethoven"]]);
});

test('앨범 통째 영상의 챕터: "영상 가수 - 곡" 글을 그 가수의 곡으로 확인한다', () => {
  const chapter = judgeTrack(input({ key: "seg:album:yt:aaa:새벽", title: "하늘빛 - 새벽", raw: null, segment: "album" }));
  assert.deepEqual([chapter.kind, chapter.evidence, chapter.evidenceSource, chapter.artists, chapter.title], ["song", "confirmed", "album", ["하늘빛"], "새벽"]);
});

test("챕터 제목: 믹스 영상의 곡 카드 중 그 챕터에 든 것 하나만 근거로 쓴다(카드가 여럿이어도 모음으로 해석하지 않는다)", () => {
  const cards = [
    { title: "アイドル", subtitle: "YOASOBI", secondary: "アイドル", kind: "song" },
    { title: "唱", subtitle: "Ado", secondary: "唱", kind: "song" },
    { title: "紅蓮華", subtitle: "LiSA", secondary: "紅蓮華", kind: "song" },
  ];
  const chapter = (title: string) => judgeTrack(input({ key: `seg:${title}`, title, raw: { cards }, segment: "chapter" }));
  const ado = chapter("Ado - 唱");
  assert.deepEqual([ado.evidence, ado.evidenceSource, ado.artists], ["confirmed", "card", ["Ado"]]);
  assert.equal(chapter("Eve - 廻廻奇譚").evidence, "candidate");
});

test("믹스: 음악 아님 표시가 있거나 음악과 먼 카테고리의 긴 영상은 챕터 제목이 가수와 곡 꼴이어도 믹스가 아니다", () => {
  const chapters = ["Aimer - 残響散歌", "YOASOBI - アイドル", "Ado - 唱", "LiSA - 紅蓮華", "Eve - 廻廻奇譚"].map((title, i) => ({ start: i, end: i + 1, title }));
  const video = (over: Record<string, unknown>) => judgeTrack(input({ raw: { v: 1, title: "음악사 강의", channel: "채널", chapters, ...over }, lengthMs: 60 * 60_000 }));
  assert.notEqual(video({ category: "Education" }).kind, "mix");
  assert.notEqual(video({ category: "Music", title: "歌枠 アーカイブ" }).kind, "mix", "노래 방송 다시보기의 챕터는 부른 사람의 커버라 원곡 가수의 곡으로 세지 않는다");
  assert.equal(video({ category: "Music" }).kind, "mix");
});

test("쇼츠: 근거 없이 끝까지 온 쇼츠는 모르는 영상이다. 작사 작곡 표시는 본인 곡, 음악 분류여도 상관없는 곡 카드는 배경음악", () => {
  const short = (title: string, cards: unknown[] = [], lengthMs = 30_000) => judgeTrack(input({ raw: { v: 3, title, channel: "하늘빛", tags: [], descriptionHead: "", credits: [], cards, category: "Music" }, rawSource: "yt-dlp", lengthMs }));
  assert.deepEqual([short("오늘 아침 루틴 #shorts").kind, short("오늘 아침 루틴 #shorts").artists], ["unknown", []]);
  assert.equal(short("오늘 아침 루틴", [], 200_000).kind, "song", "쇼츠가 아니면 업로더의 곡 후보로 둔다");
  const own = short("직접 작사작곡한 노래 들어 볼래요 #shorts");
  assert.deepEqual([own.kind, own.evidence, own.artists], ["song", "confirmed", ["하늘빛"]]);
  const bgm = short("【5일째】 자기소개 #shorts", [{ title: "무료 배경음악", subtitle: "BGM 공방", secondary: null, kind: "song" }]);
  assert.equal(bgm.kind, "not-music");
});

test("방송 클립(切り抜き)은 곡이 아니다. 노래가 든 클립은 이 규칙에서 제외한다", () => {
  const clip = (title: string) => judgeTrack(input({ raw: { v: 3, title, channel: "클립 채널", tags: [], descriptionHead: "", credits: [], cards: [], category: "Entertainment" }, rawSource: "yt-dlp", lengthMs: 200_000 }));
  assert.equal(clip("플릭 입력 도전〖하늘빛〗 #切り抜き").kind, "not-music");
  assert.notEqual(clip("새벽 노래 歌ってみた #切り抜き").kind, "not-music");
});

test("설명란 크레딧의 곡 이름: 영상 제목 안에 있으면 곡으로 쓰고, 가수 쪽으로 파싱됐으면 곡 - 만든 사람 순서로 뒤집는다", () => {
  const yt = (title: string, credits: string[], channel = "음원 공방") => judgeTrack(input({ raw: { v: 3, title, channel, tags: [], descriptionHead: "", credits, cards: [], category: "Music" }, rawSource: "yt-dlp", lengthMs: 200_000 }));
  const library = yt("Calm Background Music For Videos // 푸른 하늘", ["Track: 푸른 하늘.", "Artist: Sunlab."]);
  assert.deepEqual([library.artists, library.title], [["Sunlab"], "푸른 하늘"], "문장 끝 마침표는 이름이 아니다");
  assert.deepEqual(yt("[Official] 푸른 하늘 - sunlab | 리듬게임 신곡", ["* Title : 푸른 하늘", "* Composed by sunlab"]).artists, ["sunlab"]);
  const plain = yt("하늘빛 - 푸른 하늘 (Official Video)", ["Song: 하늘빛 - 푸른 하늘"], "하늘빛");
  assert.deepEqual([plain.artists, plain.title], [["하늘빛"], "푸른 하늘"], "크레딧이 가수 - 곡 전체면 뒤집지 않는다");
});

test("제목의 \"이름 Performs '곡'\"은 동사를 떼고, 재업로드 채널 이름의 Reupload는 뗀다", () => {
  const yt = (title: string, channel: string, cards: unknown[] = []) => judgeTrack(input({ raw: { v: 3, title, channel, tags: [], descriptionHead: "", credits: [], cards, category: "Music" }, rawSource: "yt-dlp", lengthMs: 200_000 }));
  const trio = yt('Haneul Trio Performs "가을 달" at 재즈 클럽', "재즈 클럽 라이브", [{ title: "Haneul Trio", subtitle: "jazz band", secondary: null, kind: "entity" }]);
  assert.deepEqual([trio.artists, trio.title], [["Haneul Trio"], "가을 달"]);
  assert.deepEqual(yt("ORIGINAL SONG / KASANE TETO (Reupload)", "하늘빛 Reuploaded").artists, ["하늘빛"]);
});

test("작곡가 카드의 곡 제목: 작곡가 이름의 소유격을 함께 떼고, 문자 체계가 다른 / 뒤쪽은 번역이라 뗀다", () => {
  const composer = (name: string) => [{ title: name, subtitle: "composer", secondary: null, kind: "entity" }];
  const judge = (title: string, cards: unknown[]) => judgeTrack(input({ raw: { v: 3, title, channel: "현악 합주단", tags: [], descriptionHead: "", credits: [], cards, category: "Music" }, rawSource: "yt-dlp", lengthMs: 200_000 }));
  assert.equal(judge("Vivaldi's Spring, Movement 3 (with piano)", composer("Antonio Vivaldi")).title, "Spring, Movement 3");
  assert.equal(judge("하늘빛 Beethoven 'Moonlight' / 베토벤 월광", [...composer("Ludwig van Beethoven"), { title: "하늘빛", subtitle: "pianist", secondary: null, kind: "entity" }]).title, "Moonlight");
  assert.equal(judge("새벽 노래 Lyric Video | 영화 이름 | 배우", composer("하늘빛")).title, "새벽 노래", "세그먼트 끝의 Lyric Video");
});

test("챕터마다 판정할 텍스트: 믹스는 이어지는 곡 번호만 떼고, 앨범 통째 영상은 앨범 이름의 분리 버전을 곡에도 붙인다", () => {
  const raw = (titles: string[]) => ({ chapters: titles.map((title, i) => ({ start: i, end: i + 1, title })) });
  const mix = { artists: [], album: null };
  assert.deepEqual(
    chapterTexts(mix, raw(["1 - 새벽", "2 - 바람", "3 - 편지", "4 - 골목", "5 - 여름밤"])).map((c) => c.text),
    ["새벽", "바람", "편지", "골목", "여름밤"],
  );
  assert.deepEqual(
    chapterTexts(mix, raw(["7 - 하늘빛", "3 - 별빛", "9 - 달빛"])).map((c) => c.text),
    ["7 - 하늘빛", "3 - 별빛", "9 - 달빛"],
    "이어지지 않는 숫자는 곡 이름의 일부일 수 있다",
  );
  const album = chapterTexts({ artists: ["하늘빛"], album: "새벽 (Instrumental)" }, raw(["01. 새벽", "02. 바람 (Instrumental)"]));
  assert.deepEqual(
    album.map((c) => [c.text, c.album]),
    [
      ["하늘빛 - 새벽 (Instrumental)", true],
      ["하늘빛 - 바람 (Instrumental)", true],
    ],
  );
  const album2 = { artists: ["하늘빛"], album: "새벽" };
  assert.deepEqual(
    chapterTexts(album2, raw(["01 새벽", "02 바람", "03 편지", "04 골목", "05 여름밤"])).map((c) => c.text),
    ["하늘빛 - 새벽", "하늘빛 - 바람", "하늘빛 - 편지", "하늘빛 - 골목", "하늘빛 - 여름밤"],
    "구두점 없는 번호도 이어지면 곡 번호다",
  );
  assert.deepEqual(
    chapterTexts(album2, raw(["7 Rings", "새벽", "바람", "편지", "골목"])).map((c) => c.text),
    ["하늘빛 - 7 Rings", "하늘빛 - 새벽", "하늘빛 - 바람", "하늘빛 - 편지", "하늘빛 - 골목"],
  );
  assert.deepEqual(
    chapterTexts(album2, raw(['"여는 노래', '"바람" Feat. 별빛', "편지 (밤의 테마", "새벽 (Live)", "골목 【「노을"])).map((c) => c.text),
    ["하늘빛 - 여는 노래", "하늘빛 - 바람 Feat. 별빛", "하늘빛 - 편지 (밤의 테마)", "하늘빛 - 새벽 (Live)", "하늘빛 - 골목 【「노을」】"],
    "yt-dlp가 떼어 낸 닫는 괄호와 따옴표",
  );
});

test("20분이 넘고 챕터가 5개 이상인 영상은 한 곡이 아니다. 단, 챕터가 악장이면 한 작품이다", () => {
  const judge = (title: string, chapters: string[], cards: unknown[] = []) => judgeTrack(input({ raw: { v: 3, title, channel: "하늘빛", tags: [], descriptionHead: "", credits: [], cards, category: "Music", chapters: chapters.map((t, i) => ({ start: i * 300, end: (i + 1) * 300, title: t })) }, rawSource: "yt-dlp", lengthMs: 71 * 60_000 }));
  assert.equal(judge("하늘빛 Acoustic Cover 러브송 모음", ["새벽", "바람", "편지", "골목", "여름밤", "달빛"]).kind, "unknown");
  const symphony = judge("Symphony No. 9 | 현악 합주단", ["I. Allegro", "II. Adagio", "III. Scherzo", "IV. Presto", "V. Finale"], [{ title: "Ludwig van Beethoven", subtitle: "composer", secondary: null, kind: "entity" }]);
  assert.deepEqual([symphony.kind, symphony.artists], ["song", ["Ludwig van Beethoven"]]);
});

test("커버의 부른 사람: 세그먼트에서 추출한 이름은 채널이나 설명란이 뒷받침할 때만 쓰고, ft.로 연결된 이름은 그중 하나가 채널 이름이면 나눈다", () => {
  const judge = (title: string, channel: string, descriptionHead = "") => judgeTrack(input({ raw: { v: 3, title, channel, tags: [], descriptionHead, credits: [], cards: [], category: "Music" }, rawSource: "yt-dlp", lengthMs: 200_000 }));
  assert.deepEqual(judge("새벽 노래 - 원곡자 | Smooth Romantic R&B Cover | Love Song", "커피와 베개").artists, ["커피와 베개"]);
  assert.deepEqual(judge("새벽 노래 - 원곡자 | RUI Acoustic Cover", "Pallete Studio", "Vocal: RUI").artists, ["RUI"]);
  assert.deepEqual(judge("새벽 노래 - 원곡자 (하늘빛 ft. 별빛 acoustic cover)", "하늘빛").artists, ["하늘빛", "별빛"]);
});

const yt = (title: string, channel: string, o: { head?: string; cards?: unknown[]; category?: string; tags?: string[]; ms?: number } = {}) => judgeTrack(input({ raw: { v: 3, title, channel, tags: o.tags ?? [], descriptionHead: o.head ?? "", credits: [], cards: o.cards ?? [], category: o.category ?? "Music" }, rawSource: "yt-dlp", lengthMs: o.ms ?? 200_000 }));
const songCard = (title: string, artist: string) => ({ title, subtitle: artist, secondary: "", kind: "song" });
const personCard = (name: string, about: string) => ({ title: name, subtitle: about, secondary: null, kind: "entity" });
const got = (j: ReturnType<typeof judgeTrack>) => [j.kind, j.evidence, j.artists, j.title];

test("커버의 부른 사람 추출: 잘린 악단 이름, 수식어만 이은 말, 이름의 군더더기, 채널 이름 그대로인 이름, feat와 x로 이은 이름", () => {
  assert.deepEqual(yt("새벽 노래 | Theme | Aurora String Quartet Cover", "Aurora String Quartet").artists, ["Aurora String Quartet"]);
  assert.deepEqual(yt("새벽 노래 - 원곡자 (CELLO & PIANO COVER) - Skyline Duo", "Skyline Duo", { head: "Our cello & piano cover of 새벽 노래" }).artists, ["Skyline Duo"]);
  assert.deepEqual(yt("새벽 노래 (원곡자) - Acoustic Cover by 하늘빛 - 4K Full Music Video", "하늘빛").artists, ["하늘빛"]);
  assert.deepEqual(yt("새벽 노래 - 원곡자 (Cover by Tom & Lily)", "Tom & Lily").artists, ["Tom & Lily"]);
  assert.deepEqual(yt("새벽 노래 - 원곡자 (cover by 하늘빛 x 별빛)", "하늘빛").artists, ["하늘빛", "별빛"]);
  assert.deepEqual(yt("새벽 노래 - 원곡자 (cover by 하늘&바다 feat. 별빛)", "노래 모음").artists, ["하늘&바다", "별빛"]);
  assert.deepEqual(got(yt("Night Sky x Morning Rain (Dark Cinematic Piano Cover)", "하늘빛")), ["cover", "confirmed", ["하늘빛"], "Night Sky x Morning Rain"], "cinematic 은 영상 표시가 아니다");
  assert.deepEqual(yt("새벽 노래 [8-Bit Remix] (어느 게임)", "하늘빛").artists, ["하늘빛"], "수식어는 리믹스한 사람이 아니다");
  assert.deepEqual(yt("새벽 노래 (80's City Pop Style Remix)", "하늘빛").artists, ["하늘빛"], "장르 이름만 있으면 리믹스한 사람이 아니다");
});

test("커버에 붙은 장르, 분위기, 언어, 시대, 연주 방식 수식어와 영상 종류는 부른 사람으로 보지 않고 그 세그먼트는 곡 제목에서 뺀다", () => {
  assert.deepEqual(yt("새벽 노래 (Soul Cover)", "하늘빛").artists, ["하늘빛"]);
  assert.deepEqual(yt("새벽 노래 (Romantic RNB Cover)", "하늘빛").artists, ["하늘빛"]);
  assert.deepEqual(yt('새벽 노래 - 원곡자 (\'60s "Night Train" Style Cover) ft. 별빛', "Retro Jukebox").artists, ["Retro Jukebox"]);
  assert.deepEqual(yt("새벽 노래 | Spanish Cover by 하늘빛", "하늘빛").artists, ["하늘빛"]);
  assert.deepEqual(got(yt("새벽 노래 | Acoustic Duet Cover", "하늘빛")), ["cover", "confirmed", ["하늘빛"], "새벽 노래"]);
  assert.deepEqual(got(yt("새벽 노래 | Smooth & Soulful R&B Soul Cover", "하늘빛")), ["cover", "confirmed", ["하늘빛"], "새벽 노래"]);
  assert.deepEqual(yt("새벽 노래 (Female Cover)", "하늘빛", { head: "Female cover of 새벽 노래" }).artists, ["하늘빛"], "단어 중간에서 수식어를 떼지 않는다");
  assert.deepEqual(yt("새벽 노래 | K-Pop Cover", "하늘빛", { head: "K-pop cover" }).artists, ["하늘빛"]);
  assert.deepEqual(yt("새벽 노래 (Irish Choir Cover)", "하늘빛", { head: "Irish choir cover" }).artists, ["하늘빛"]);
  assert.deepEqual(yt("새벽 노래 (Official Mashup Cover)", "하늘빛", { head: "official mashup cover" }).artists, ["하늘빛"]);
  assert.deepEqual(got(yt("새벽 노래 | Gospel Cover", "하늘빛", { head: "gospel cover" })), ["cover", "confirmed", ["하늘빛"], "새벽 노래"]);
  assert.deepEqual(yt("새벽 노래 | 🇻🇳 Vietnamese Cover", "하늘빛", { head: "vietnamese cover" }).artists, ["하늘빛"], "앞의 국기는 이름으로 보지 않는다");
  assert.deepEqual(yt("새벽 노래 (but it's Epic Dark Gothic Cover)", "하늘빛", { head: "but it's epic dark gothic cover" }).artists, ["하늘빛"]);
});

test("부른 사람 후보가 커버 세그먼트의 이름뿐이고 곡 카드의 가수가 채널이나 by 뒤의 이름과 같으면, 카드의 가수가 부른 사람이고 세그먼트의 이름은 원곡자", () => {
  const card = { cards: [songCard("새벽 노래", "하늘빛")] };
  const own = yt("새벽 노래 | 별빛 Cover", "하늘빛", { head: "별빛", ...card });
  assert.deepEqual([own.artists, own.original], [["하늘빛"], "별빛"]);
  assert.equal(yt("새벽 노래 | 별빛 Cover", "하늘빛", card).original, "별빛");
  const by = yt("새벽 노래 by 하늘빛 (별빛 Cover)", "노래 모음", card);
  assert.deepEqual([by.artists, by.original], [["하늘빛"], "별빛"]);
  const band = yt("새벽 노래 | 별빛 Cover", "하늘빛 Orchestra", { cards: [songCard("새벽 노래", "하늘빛 Orchestra's Band")] });
  assert.deepEqual([band.artists, band.original], [["하늘빛"], "별빛"], "카드의 표기로 바꾸지 않는다");
});

test("멤버 커버와 문장 제목, 악단 채널, 춤 커버", () => {
  assert.deepEqual(yt("[Cover] SKY9 NOVA - 새벽 노래 (원곡 : 원곡자)", "SKY9").artists, ["NOVA"]);
  assert.deepEqual(yt("LUNA of SKY9 - '새벽 노래' (원곡: 원곡자)", "SKY9").artists, ["LUNA"]);
  assert.deepEqual(yt("새벽 노래 (cover by SKY9 Choir)", "SKY9").artists, ["SKY9 Choir"], "악단 낱말은 멤버가 아니다");
  assert.deepEqual(yt("Cradle Of Stars - 새벽 노래", "Cradle Of Stars").artists, ["Cradle Of Stars"], "of가 든 채널 이름");
  assert.deepEqual(got(yt("하늘빛 covers 새벽 노래 by 원곡자 in the Live Room", "라디오 하나")), ["cover", "candidate", ["하늘빛"], "새벽 노래"]);
  assert.deepEqual(got(yt("하늘빛 covers 원곡자's '새벽 노래' (Live)", "하늘빛")), ["cover", "confirmed", ["하늘빛"], "새벽 노래"]);
  assert.deepEqual(yt("하늘빛 performs '새벽 노래' (원곡자 Cover) | Session", "방송국").artists, ["하늘빛"]);
  assert.deepEqual(yt('하늘 Quartet performs "새벽 노래"', "하늘 Quartet", { cards: [personCard("Mykola Doe", "Ukrainian composer (1877–1921)")] }).artists, ["Mykola Doe"], "옛 작곡가의 곡은 작곡가");
  assert.deepEqual(got(yt("원곡자 - 새벽 노래 | Aurora Orchestra (2020)", "Aurora Orchestra")), ["song", "candidate", ["Aurora Orchestra"], "새벽 노래"]);
  const dance = yt("[KPOP IN PUBLIC | ONE TAKE] SKY9 - '새벽 노래' Dance Cover by 별빛 Crew", "별빛 Crew", { cards: [songCard("새벽 노래", "SKY9")] });
  assert.deepEqual([dance.kind, dance.artists], ["song", ["SKY9"]]);
});

test("보컬 합성 곡: 남의 곡이라고 밝혔거나 남이 만든 영상이면 가수를 비운 후보, 재업로드 표시나 빈 설명란은 업로더가 후보", () => {
  assert.deepEqual(got(yt("【初音ミク】새벽 노래【Original】", "보컬 보관소", { head: "Credits to the owner" })), ["song", "none", [], "새벽 노래"]);
  assert.deepEqual(yt("【初音ミク】새벽 노래 MMD", "하늘빛", { head: "모델: 누구" }).artists, []);
  assert.deepEqual(got(yt("【KAITO】새벽 노래(オリジナル曲)", "하늘빛")), ["song", "candidate", ["하늘빛"], "새벽 노래"]);
  assert.deepEqual(got(yt("【KAITO】새벽 노래(オリジナル曲)", "하늘빛", { head: "作詞作曲：하늘빛" })), ["song", "confirmed", ["하늘빛"], "새벽 노래"]);
  assert.deepEqual(got(yt("【初音ミク】새벽 노래 (Re-upload)", "하늘빛", { head: "作曲：하늘빛" })), ["song", "candidate", ["하늘빛"], "새벽 노래"]);
});

test('"곡 - 작곡가 feat. 채널"은 설명란의 작곡가 크레딧이 뒷받침할 때만 뒤집는다', () => {
  assert.deepEqual(got(yt("새벽 노래 - 하늘빛 feat. 별빛", "별빛", { head: "◆Lyrics & Music:하늘빛\n◆Vocal:별빛" })), ["song", "candidate", ["하늘빛"], "새벽 노래"]);
  assert.deepEqual(got(yt("하늘빛 - 새벽 노래 (feat. 별빛)", "별빛")), ["song", "candidate", ["하늘빛"], "새벽 노래"], "피처링한 사람의 채널");
  assert.deepEqual(got(yt("하늘빛 - 새벽 노래 feat. 별빛", "별빛", { head: "Music: 하늘빛" })), ["song", "candidate", ["하늘빛"], "새벽 노래"]);
});

test("곡 카드와 설명란: 업로더의 음악 크레딧, 설명란의 커버 표시, by 뒤의 부른 사람, 유닛 이름, 쉼표가 든 사람 카드", () => {
  assert.deepEqual(got(yt("새벽 노래", "하늘빛", { head: "音楽　하늘빛\nイラスト　누구", cards: [songCard("새벽 노래", "별빛")] })), ["song", "confirmed", ["하늘빛"], "새벽 노래"]);
  assert.deepEqual(yt("새벽 노래", "하늘빛", { head: "Music: 별빛", cards: [songCard("새벽 노래", "별빛")] }).artists, ["별빛"], "크레딧이 남이면 카드");
  assert.deepEqual(got(yt("별빛「새벽 노래」", "애니 공식", { head: "별빛がカバーした「새벽 노래」", cards: [songCard("새벽 노래", "하늘빛")] })), ["cover", "confirmed", ["별빛"], "새벽 노래"]);
  assert.deepEqual(got(yt("별빛「새벽 노래」", "애니 공식", { cards: [songCard("새벽 노래", "하늘빛")] })), ["song", "confirmed", ["하늘빛"], "새벽 노래"], "커버 표시가 없으면 카드");
  assert.deepEqual(got(yt("하늘빛 - 새벽 노래 by 별빛", "별빛", { cards: [songCard("새벽 노래", "하늘빛")] })), ["cover", "confirmed", ["별빛"], "새벽 노래"]);
  assert.equal(yt("하늘빛 - 새벽 노래 by 별빛", "노래 모음", { cards: [songCard("새벽 노래", "하늘빛")] }).evidence, "candidate");
  const unit = (name: string) => yt(`SKY9 ${name} 'NOVA' Official Video`, "SKY9 WORLD", { category: "Entertainment", head: `SKY9 ${name} Debut Single 'NOVA'\n#SKY9 ${name}`, cards: [songCard("NOVA", "SKY9")] });
  assert.deepEqual([unit("LITE").artists, unit("Lofi").artists], [["SKY9 LITE"], ["SKY9"]]);
  assert.deepEqual(yt("Moon, The Rider - 새벽 노래", "음원 공방", { cards: [personCard("Moon, The Rider", "rapper")] }).artists, ["Moon, The Rider"]);
  assert.deepEqual(yt("Moon, The Rider - 새벽 노래 (Official Video)", "Moon, The Rider", { cards: [songCard("새벽 노래", "Moon, The Rider")] }).artists, ["Moon, The Rider"]);
});

test('"(이름 cover)"의 이름은 채널과 이어지지 않으면 원곡자다. 가사 채널, 그 이름의 채널 링크, 제목의 다른 가수가 있으면 부른 사람으로 본다', () => {
  const cover = (title: string, channel: string, head = "Night Drive, first sung by Mira Sol", cards: unknown[] = []) => {
    const j = yt(title, channel, { head, cards });
    return [j.kind, j.artists, j.original];
  };
  assert.deepEqual(cover("Night Drive (Mira Sol Cover)", "Theo Lane"), ["cover", ["Theo Lane"], "Mira Sol"]);
  assert.deepEqual(cover("Theo Lane - Night Drive (Mira Sol Cover)", "Theo Lane Music"), ["cover", ["Theo Lane"], "Mira Sol"], "채널과 이어진 제목의 가수가 부른 사람");
  assert.deepEqual(cover("Theo Lane & Rowan Hale - Night Drive (Mira Sol Cover)", "Theo Lane"), ["cover", ["Theo Lane", "Rowan Hale"], "Mira Sol"]);
  assert.deepEqual(cover("Night Drive (Mira Sol Cover) Lyrics", "Lyric Nest")[1], ["Mira Sol"], "가사 채널은 부른 사람을 괄호에 적는다");
  assert.deepEqual(cover("Night Drive (Mira Sol Cover)", "nightowl77", "Subscribe: https://www.youtube.com/mirasol")[1], ["Mira Sol"], "이름이 다른 본인 채널");
  assert.deepEqual(cover("Night Drive (Mira Sol Cover)", "nightowl77", "Subscribe: https://www.youtube.com/@MiraSolMusic")[1], ["Mira Sol"]);
  assert.deepEqual(cover("June Ray - Night Drive (Mira Sol Cover)", "Song Archive")[1], ["Mira Sol"], "제목의 가수가 원곡자일 수 있다");
  assert.deepEqual(cover("Night Drive (Mira Sol Cover)", "Song Archive", undefined, [songCard("Night Drive", "Mira Sol")])[1], ["Mira Sol"], "곡 카드가 커버 녹음에 붙음");
  assert.deepEqual(cover("Theo Lane - Night Drive (Mira Sol Cover)", "Theo Lane", undefined, [songCard("Night Drive", "Mira Sol")]), ["cover", ["Theo Lane"], "Mira Sol"], "제목의 가수가 채널이면 곡 카드는 원곡에 붙은 것이다");
});

test('"가수 - 곡 / 채널 이름"은 곡 카드의 가수가 채널과 다를 때만 앞쪽을 다시 나눈다', () => {
  assert.deepEqual(got(yt("하늘빛 - 새벽 노래 / 첫 무대", "첫 무대", { cards: [songCard("새벽 노래", "하늘빛")] })), ["song", "confirmed", ["하늘빛"], "새벽 노래"]);
  assert.deepEqual(got(yt("새벽 노래 - 두 번째 이야기 / 하늘빛", "하늘빛")), ["song", "confirmed", ["하늘빛"], "새벽 노래 - 두 번째 이야기"], "본인 채널의 곡 - 부제 / 가수");
  assert.deepEqual(yt("새벽 노래 - 두 번째 이야기 / 하늘빛", "하늘빛", { cards: [songCard("새벽 노래", "하늘빛")] }).artists, ["하늘빛"]);
});

test("곡 하나가 아닌 영상: 패러디 모음, 음악과 무관한 사람 카드만 붙은 영상, 10분 넘는 단편 영화. 단편 영화 음악은 Score by가 후보", () => {
  assert.equal(yt("Movie Parodies: 여름 특집", "웃음 방송", { category: "Comedy" }).kind, "not-music");
  assert.deepEqual(got(yt("하늘빛 - Parodies", "하늘빛", { cards: [songCard("Parodies", "하늘빛")] })), ["song", "confirmed", ["하늘빛"], "Parodies"]);
  assert.equal(yt("놀라운 골 장면", "축구 소식", { category: "Sports", cards: [personCard("김선수", "Footballer")] }).kind, "not-music");
  assert.deepEqual(yt("하늘빛 - 새벽 노래 (Official MV)", "하늘빛", { category: "Entertainment", cards: [personCard("하늘빛", "Actress")] }).artists, ["하늘빛"], "본인 채널의 곡");
  assert.equal(yt("별의 바다 | Full Short Film", "영화 공방", { category: "Film & Animation", ms: 15 * 60_000 }).kind, "unknown");
  assert.equal(yt("별의 바다 | Full Short Film", "영화 공방", { category: "Film & Animation", ms: 3 * 60_000 }).kind, "song");
  const score = yt("Empty Night Theme - Short Film Soundtrack", "영화 공방", { category: "Film & Animation", head: "Score By: 하늘빛", ms: 69_000 });
  assert.deepEqual([score.evidence, score.artists, score.title, score.work], ["candidate", ["하늘빛"], "Empty Night Theme", null]);
});

test("작품의 곡: 설명란에 가수 자리가 작품으로 적혀 있으면 작품, 게임 오프닝 영상은 主題歌「곡」이 곡이다", () => {
  const work = yt("Mecha Land - 새벽 노래", "애니 모음", { head: "Anime: Mecha Land" });
  assert.deepEqual([work.artists, work.title, work.work], [[], "새벽 노래", "Mecha Land"]);
  assert.deepEqual(yt("Mecha Land - 새벽 노래", "애니 모음", { head: "Anime: 다른 작품" }).artists, ["Mecha Land"]);
  const op = yt("별의 바다 OPムービー", "별의 바다 공식", { category: "Gaming", head: "作曲：하늘빛\n主題歌「새벽 노래」" });
  assert.deepEqual([op.evidence, op.artists, op.title, op.work], ["confirmed", ["하늘빛"], "새벽 노래", "별의 바다"]);
});

test("파생: 태그의 남의 이름 parody, 설명란 앞 다섯 줄의 곡 이름과 Remix", () => {
  assert.equal(yt("별빛 - 새벽 노래", "웃음 공장", { tags: ["하늘빛 parody"], cards: [songCard("새벽 노래", "별빛")] }).kind, "derivative");
  assert.equal(yt("하늘빛 - 새벽 노래", "리믹스 공장", { head: "새벽 노래 | Trap Remix", cards: [songCard("새벽 노래", "하늘빛")] }).kind, "derivative");
  assert.equal(yt("하늘빛 - 새벽 노래", "하늘빛", { head: "새벽 노래 | Trap Remix", cards: [songCard("새벽 노래", "하늘빛")] }).kind, "song", "본인 채널의 리믹스");
});

test("파생: chopped and screwed는 원곡 카드가 있어도 원곡 가수의 곡이 아니고, 표시는 버전으로 남는다", () => {
  for (const title of ["하늘빛 - 새벽 노래 (Chopped & Screwed)", "하늘빛 - 새벽 노래 (Screwed and Chopped)", "하늘빛 - 새벽 노래 (Chopped Not Slopped)", "하늘빛 - 새벽 노래 CHOPPED-N-SCREWED"]) {
    const j = yt(title, "느린 테이프", { cards: [songCard("새벽 노래", "하늘빛")] });
    assert.deepEqual([j.kind, j.evidence, j.artists], ["derivative", "candidate", ["느린 테이프"]], title);
  }
  assert.equal(yt("하늘빛 - 새벽 노래 (Chopped & Screwed)", "느린 테이프", { cards: [songCard("새벽 노래", "하늘빛")] }).title, "새벽 노래 (Chopped & Screwed)");
});

test("제목은 500자까지만 읽는다: 더 긴 파일 태그 제목도 잘린 제목과 같게 바로 판정한다", () => {
  const long = `Craft Lantern - 새벽 ${"【a】".repeat(1300)}${"cover ".repeat(700)} - official mv`;
  const file = (title: string) => judgeTrack(input({ key: "d:x", kind: "file", raw: { title, artist: null }, rawSource: "file-tags" }));
  const started = performance.now();
  assert.deepEqual(file(long), file(long.slice(0, 500)));
  assert.ok(performance.now() - started < 1000, "괄호를 지운 긴 공백에서 정규식이 백트래킹을 반복하면 몇 초 걸린다");
});

test("곡 카드 가수 이름 끝의 ft는 피처링 표시가 아니다", () => {
  const card = [{ title: "새벽", subtitle: "Craft Lantern", secondary: "", kind: "song" }];
  const info = judgeTrack(input({ raw: { v: 3, title: "Craft Lantern - 새벽 (Official Video)", channel: "Craft Lantern", tags: [], descriptionHead: "", credits: [], cards: card, category: "Music" }, rawSource: "yt-dlp", lengthMs: 200_000 }));
  assert.deepEqual([info.kind, info.evidence, info.artists], ["song", "confirmed", ["Craft Lantern"]]);
});

test('곡 이름에서 해시태그, @채널, " @ 장소" 꼬리를 지우고 괄호 안의 장소는 남긴다', () => {
  assert.equal(yt("새벽 노래 (Cover) #하늘빛 #노래추천 @별빛", "하늘빛").title, "새벽 노래");
  assert.equal(yt("@별빛 새벽 노래 cover", "하늘빛").title, "새벽 노래");
  assert.equal(yt("새벽 노래 (Cover) #하늘빛#노래추천", "하늘빛").title, "새벽 노래", "붙여 쓴 해시태그");
  assert.equal(yt("새벽 노래 | #하늘빛 | 라이브 (Cover)", "하늘빛").title, "새벽 노래 | 라이브", "지운 자리에 겹쳐 남은 구분자");
  assert.equal(yt("새벽 노래 _ Cover #shorts", "하늘빛").title, "새벽 노래");
  assert.equal(yt("#새벽_노래", "하늘빛", { cards: [songCard("새벽 노래", "하늘빛")] }).title, "새벽 노래", "밑줄이 들어간 해시태그 하나뿐이면 밑줄을 띄어 곡 이름으로 쓴다");
  assert.equal(yt("하늘빛 - 새벽 노래 (Live @ 서울숲)", "하늘빛", { cards: [songCard("새벽 노래", "하늘빛")] }).title, "새벽 노래 (Live @ 서울숲)");
});

test('" | "로 이은 곡 이름은 곡 카드와 겹치는 세그먼트나, 나머지가 모두 이 영상에 나온 이름일 때 첫 세그먼트를 쓰고 근거가 없으면 그대로 둔다', () => {
  assert.equal(yt("하늘빛 - 새벽 노래 | Acoustic Session", "하늘빛", { cards: [songCard("새벽 노래", "하늘빛")] }).title, "새벽 노래", "곡 카드와 겹치는 세그먼트");
  assert.equal(yt("하늘빛 - 새벽 노래 | 별빛 스튜디오", "별빛 스튜디오").title, "새벽 노래", "나머지 세그먼트가 채널 이름");
  assert.equal(yt("하늘빛 - 오늘의 무대 | 새벽 노래", "아무 채널").title, "오늘의 무대 | 새벽 노래", "첫 세그먼트가 곡인지 모르면 그대로");
});

test('"X가 부른 가수 - 곡"은 부른 사람을 확인할 수 없는 커버 후보다. 성우의 캐릭터송, 그 사람의 곡, 직접 부른 노래, 대명사 주어는 커버가 아니다', () => {
  const sung = yt("고등학생이 부른 하늘빛 - 새벽 노래", "학교 채널", { cards: [songCard("새벽 노래", "하늘빛")] });
  assert.deepEqual([sung.kind, sung.evidence, sung.title], ["cover", "candidate", "새벽 노래"]);
  assert.notEqual(yt("별빛이 부른 하늘빛 - 새벽 노래", "애니 채널", { cards: [songCard("새벽 노래", "하루 (CV: 별빛)")] }).kind, "cover", "곡 카드 가수가 캐릭터(CV:성우)");
  assert.notEqual(yt("별빛이 부른 하늘빛 - 새벽 노래", "아무 채널", { cards: [songCard("새벽 노래", "별빛"), personCard("별빛", "가수")] }).kind, "cover", "곡 카드의 가수가 사람 카드와 같음");
  assert.notEqual(yt("별빛이 부른 하늘빛 - 새벽 노래", "아무 채널", { cards: [personCard("별빛", "성우")] }).kind, "cover", "곡 카드 없이 성우 사람 카드만 있음");
  assert.equal(yt("10만 구독 기념 직접 부른 노래", "별빛").kind, "song");
  const pronoun = yt("하늘빛 - 니가 부르는 나의 이름", "하늘빛");
  assert.deepEqual([pronoun.kind, pronoun.title], ["song", "니가 부르는 나의 이름"]);
});

// 지어낸 녹음 목록으로 판정 문맥의 recorded 를 흉내 낸다: [가수, 곡, 발매일] 이 있으면 물은 문자열 중 그 가수와 곡으로 시작하는 앞부분을 반환한다
const recordedFrom =
  (...recs: Array<[string, string, string?]>): JudgeContext["recorded"] =>
  (name, title) => {
    const hit = recs.find(([a, t]) => name.startsWith(a) && title.startsWith(t));
    return hit ? { artist: name.startsWith(`${hit[0]} (`) ? name : hit[0], title: hit[1], since: hit[2] ?? null } : false;
  };

test("채널 이름에 가사 표시가 있으면 채널은 부른 사람이 아니다: 괄호의 이름을 설명란 등의 근거 없이도 부른 사람으로 받고, 부른 사람 이름이 없으면 제목의 가수가 부른 사람이다", () => {
  const judge = (title: string, channel: string, recorded: JudgeContext["recorded"] = recordedFrom()) => {
    const j = judgeTrack(input({ raw: { v: 3, title, channel, tags: [], descriptionHead: "", credits: [], cards: [], category: "Music" }, rawSource: "yt-dlp", lengthMs: 200_000 }), { ...EMPTY_CONTEXT, recorded });
    return [j.artists, j.title, j.original];
  };
  assert.deepEqual(judge("하늘빛 - 새벽 노래 (별빛 Cover)", "Night Lyrics", recordedFrom(["하늘빛", "새벽 노래"])), [["별빛"], "새벽 노래", "하늘빛"]);
  assert.deepEqual(judge("하늘빛 - 새벽 노래 (별빛 Cover)", "노래 모음")[0], ["노래 모음"], "가사 채널이 아니면 설명란 등의 근거가 있어야 한다");
  assert.deepEqual(judge("하늘빛 - 새벽 노래 (별빛 Cover)", "AI Lyrics Lab")[0], ["AI Lyrics Lab"], "이름에 AI가 있는 채널은 직접 음원을 만든다");
  assert.deepEqual(judge("하늘빛 - 새벽 노래 (Cover) | Lyrics", "Night Lyrics"), [["하늘빛"], "새벽 노래", null]);
  assert.deepEqual(judge("하늘빛 - 새벽 노래 (Cover) | Lyrics", "Night Lyrics", recordedFrom(["새벽 노래", "하늘빛"]))[0], ["Night Lyrics"], "곡 이름 쪽이 가수 쪽 곡을 녹음했으면 자리가 뒤집힌 꼴이다");
  assert.deepEqual(judge("하늘빛 - 새벽 노래 (Cover by 별빛) | Lyrics", "Night Lyrics")[0], ["별빛"]);
});

test('커버의 "A - B" 중 곡인 쪽을 영상 안에서 못 가르면 두 쪽을 조회에 맡기고, 저장된 조회가 가르면 그쪽이 곡이고 다른 쪽이 원곡자다', () => {
  const raw = { v: 3, title: "하늘빛 - 새벽 노래 (Acoustic Cover)", channel: "별빛", tags: [], descriptionHead: "", credits: [], cards: [] as unknown[], category: "Music" };
  const judge = (recorded?: JudgeContext["recorded"], cards: unknown[] = [], title = raw.title) => judgeTrack(input({ raw: { ...raw, title, cards }, rawSource: "yt-dlp", lengthMs: 200_000 }), { ...EMPTY_CONTEXT, recorded });
  const asks = [
    ["하늘빛", "새벽 노래"],
    ["새벽 노래", "하늘빛"],
  ];
  const unknown = judge();
  assert.deepEqual([unknown.kind, unknown.title, unknown.original, unknown.asks], ["cover", "하늘빛 - 새벽 노래", null, asks]);
  const second = judge(recordedFrom(["하늘빛", "새벽 노래"]));
  assert.deepEqual([second.title, second.original, second.asks], ["새벽 노래", "하늘빛", asks], "조회가 가른 뒤에도 묻는 것은 같다");
  const first = judge(recordedFrom(["새벽 노래", "하늘빛"]));
  assert.deepEqual([first.title, first.original], ["하늘빛", "새벽 노래"]);
  const both = judge(recordedFrom(["새벽 노래", "하늘빛"], ["하늘빛", "새벽 노래"]));
  assert.equal(both.title, "하늘빛 - 새벽 노래", "두 쪽 모두 맞으면 가르지 않는다");
  const carded = judge(recordedFrom(["새벽 노래", "하늘빛"]), [songCard("새벽 노래", "하늘빛")]);
  assert.deepEqual([carded.title, carded.asks], ["새벽 노래", [["하늘빛", "새벽 노래"]]], "영상 안의 근거(곡 카드)가 있으면 두 쪽을 조회에 맡기지 않는다");
  const versioned = judge(recordedFrom(["하늘빛", "새벽 노래"]), [], "새벽 노래 – 하늘빛 (Female Version) | Acoustic Cover");
  assert.deepEqual([versioned.title, versioned.original], ["새벽 노래", "하늘빛"], "가수 쪽의 버전 표기는 원곡자에서 뗀다");
  const tailed = judge(recordedFrom(["하늘빛", "새벽 노래"]), [], "하늘빛 - 새벽 노래 | 8D Audio (Acoustic Cover)");
  assert.deepEqual([tailed.title, tailed.original], ["새벽 노래", "하늘빛"], "조회가 맞은 앞부분이 곡이라 꼬리가 떨어진다");
  const onItunes = recordedFrom(["하늘빛", "새벽 노래"]);
  const wideOnly: JudgeContext["recorded"] = (name, title, how) => (how === "itunes" ? onItunes?.(name, title) : false);
  const wide = judge(wideOnly);
  assert.deepEqual([wide.title, wide.original, wide.asks], ["새벽 노래", "하늘빛", [...asks, ["하늘빛", "새벽 노래", "itunes"], ["새벽 노래", "하늘빛", "itunes"]]], "MusicBrainz에서 두 쪽 모두 찾지 못하면 iTunes 검색에서 한 번 더 찾는다");
  assert.deepEqual(second.asks, asks, "MusicBrainz로 한쪽이 가려지면 iTunes는 조회하지 않는다");
});

test('커버 "P - S (O cover)"에서 P와 O가 모두 채널과 이어지지 않으면 조회로 O가 원곡자인지 가른다', () => {
  const raw = { v: 3, title: "새벽빛 - 바람의 노래 (하늘빛 cover)", channel: "라디오 라이브", tags: ["새벽빛", "하늘빛"], descriptionHead: "", credits: [], cards: [] as unknown[], category: "Music" };
  const judge = (recorded?: JudgeContext["recorded"], cards: unknown[] = []) => judgeTrack(input({ raw: { ...raw, cards }, rawSource: "yt-dlp", lengthMs: 200_000 }), { ...EMPTY_CONTEXT, recorded });
  const unknown = judge();
  assert.deepEqual([unknown.kind, unknown.artists], ["cover", ["하늘빛"]], "모르면 괄호의 이름이 부른 사람이다");
  assert.deepEqual(unknown.asks?.slice(0, 4), [
    ["하늘빛", "바람의 노래"],
    ["하늘빛", "새벽빛"],
    ["새벽빛", "바람의 노래"],
    ["바람의 노래", "새벽빛"],
  ]);
  const looked = judge(recordedFrom(["하늘빛", "바람의 노래"]));
  assert.deepEqual([looked.evidence, looked.artists, looked.title, looked.original], ["confirmed", ["새벽빛"], "바람의 노래", "하늘빛"], "괄호의 이름만 곡을 녹음했으면 원곡자다");
  const both = judge(recordedFrom(["하늘빛", "바람의 노래"], ["새벽빛", "바람의 노래"]));
  assert.deepEqual(both.artists, ["하늘빛"], "두 이름 모두 곡을 녹음했고 발매일을 모르면 가르지 않는다");
  const earlier = judge(recordedFrom(["하늘빛", "바람의 노래", "1993-09-21"], ["새벽빛", "바람의 노래", "2016-05-02"]));
  assert.deepEqual([earlier.artists, earlier.original], [["새벽빛"], "하늘빛"], "괄호 안 이름의 녹음이 먼저 나왔으면 원곡자다");
  const later = judge(recordedFrom(["하늘빛", "바람의 노래", "2016-05-02"], ["새벽빛", "바람의 노래", "1993-09-21"]));
  assert.deepEqual(later.artists, ["하늘빛"], "앞쪽 이름의 녹음이 먼저 나왔으면 괄호 안 이름이 부른 사람이다");
  const theirs = judge(recordedFrom(["하늘빛", "바람의 노래"]), [songCard("바람의 노래", "하늘빛")]);
  assert.deepEqual(theirs.artists, ["하늘빛"], "곡 카드의 가수가 괄호의 이름이면 그 사람이 부른 커버다");
  const sameYear = judge(recordedFrom(["하늘빛", "바람의 노래", "2016"], ["새벽빛", "바람의 노래", "2016-05-02"]));
  assert.deepEqual(sameYear.artists, ["하늘빛"], "발매일은 둘 다 적힌 자릿수까지만 비교한다");
  const undated = judge(recordedFrom(["하늘빛", "바람의 노래", "1993-09-21"], ["새벽빛", "바람의 노래"]));
  assert.deepEqual([undated.artists, undated.original], [["새벽빛"], "하늘빛"], "발매일이 없는 녹음은 발매일이 있는 녹음보다 늦은 것으로 본다");
  const titled = (title: string, channel = "라디오 라이브", cards: unknown[] = []) => judgeTrack(input({ raw: { ...raw, title, channel, cards }, rawSource: "yt-dlp", lengthMs: 200_000 }), { ...EMPTY_CONTEXT, recorded: recordedFrom(["하늘빛", "바람의 노래"]) });
  assert.deepEqual(titled("새벽빛 - 바람의 노래 (하늘빛 cover) | LIVE | 라디오 라이브").artists, ["새벽빛"], "제목의 세그먼트가 방송 채널 이름이어도 조회로 가른다");
  assert.notDeepEqual(titled("새벽빛 - 바람의 노래 (하늘빛 cover) | 별빛 합창단", "별빛 합창단").artists, ["새벽빛"], "세그먼트가 악단이나 합창단 채널 이름이면 채널이 불렀을 수 있어 가르지 않는다");
  assert.deepEqual(titled("231013 새벽빛 - 바람의 노래 (하늘빛 cover)").artists, ["새벽빛"], "부른 사람 이름의 꼬리는 뗀다");
  const carded = titled("새벽빛 & 은하수별빛 - 바람의 노래 (하늘빛 cover)", "라디오 라이브", [songCard("바람의 노래", "새벽, 은하수별빛")]);
  assert.deepEqual(carded.artists, ["새벽", "은하수별빛"], "곡 카드의 가수 이름이 앞의 이름 안에 있으면 카드 표기로 적는다");
  const quoted = titled("새벽빛 - '바람의 노래' (하늘빛 cover) [Live]");
  assert.deepEqual([quoted.artists, quoted.original], [["새벽빛"], "하늘빛"], "곡을 따옴표로 묶은 제목도 가른다");
  const named = judgeTrack(input({ raw: { ...raw, title: "새벽빛 - 바람의 노래 (하늘빛 cover) - Live at 별빛홀 2017", tags: ["새벽빛"] }, rawSource: "yt-dlp", lengthMs: 200_000 }), { ...EMPTY_CONTEXT, recorded: recordedFrom(["하늘빛", "바람의 노래"]) });
  assert.deepEqual([named.artists, named.title, named.original], [["새벽빛"], "바람의 노래", "하늘빛"], "세그먼트가 셋 이상이어도 태그가 가수 자리를 가리키면 가른다");
  const untagged = (title: string) => judgeTrack(input({ raw: { ...raw, title, tags: [] }, rawSource: "yt-dlp", lengthMs: 200_000 }), { ...EMPTY_CONTEXT, recorded: recordedFrom(["하늘빛", "바람의 노래"]) });
  const pieced = untagged("새벽빛 - 바람의 노래 (하늘빛 cover) - Live at 별빛홀 2017");
  assert.deepEqual([pieced.artists, pieced.title, pieced.original], [["새벽빛"], "바람의 노래", "하늘빛"], "가수 자리 없이 세그먼트가 이어진 제목은 첫 세그먼트를 앞쪽 이름으로 본다");
  assert.notDeepEqual(untagged("바람의 노래 - 새벽빛 (하늘빛 cover) - Live at 별빛홀 2017").artists, ["새벽빛"], "세그먼트가 이어진 제목에서 첫 세그먼트가 곡이면 가르지 않는다");
  const swapped = titled("바람의 노래 (하늘빛 cover) - 새벽빛 & 은하수", "새벽빛");
  assert.deepEqual([swapped.artists, swapped.title], [["새벽빛", "은하수"], "바람의 노래"], "뒤쪽이 부른 사람이면 이어 쓴 이름을 나눈다");
  const version = judgeTrack(input({ raw: { ...raw, title: "바람의 노래 - 자장가 Version (하늘빛 cover)" }, rawSource: "yt-dlp", lengthMs: 200_000 }), { ...EMPTY_CONTEXT, recorded: recordedFrom(["하늘빛", "바람의 노래"]) });
  assert.notDeepEqual(version.artists, ["자장가 Version"], "부른 사람 자리의 버전 표기는 사람이 아니다");
});

test('커버 "P - S (O cover) 꼬리": 괄호 뒤의 글은 곡 이름이 아니라서 괄호 앞까지만 조회한다', () => {
  // 꼬리가 붙은 곡 이름으로는 조회에서 녹음을 못 찾는다
  const recorded: JudgeContext["recorded"] = (name, title) => (name === "하늘빛" && title === "바람의 노래" ? { artist: "하늘빛", title: "바람의 노래", since: null } : false);
  const judge = (title: string) => {
    const j = judgeTrack(input({ raw: { v: 3, title, channel: "라디오 라이브", tags: [], descriptionHead: "", credits: [], cards: [], category: "Music" }, rawSource: "yt-dlp", lengthMs: 200_000 }), { ...EMPTY_CONTEXT, recorded });
    return [j.artists, j.title, j.original, j.asks?.[0]];
  };
  assert.deepEqual(judge("새벽빛 - 바람의 노래 (하늘빛 cover) 아침 방송 2024"), [["새벽빛"], "바람의 노래", "하늘빛", ["하늘빛", "바람의 노래"]]);
  assert.deepEqual(judge("새벽빛 - 바람의 노래 (하늘빛 cover) #라디오"), [["새벽빛"], "바람의 노래", "하늘빛", ["하늘빛", "바람의 노래"]]);
  assert.deepEqual(judge("새벽빛 - 바람의 노래 (하늘빛 cover)"), [["새벽빛"], "바람의 노래", "하늘빛", ["하늘빛", "바람의 노래"]]);
  assert.deepEqual(judge("새벽빛 - 노래 노래 (하늘빛 cover)")[3], ["하늘빛", "노래 노래"], "곡 이름 전체가 괄호 앞에 있으면 곡 이름을 자르지 않는다");
});

test("커버의 크레딧이 가수 자리 글을 곡 이름으로 적었으면 그 글이 곡이고, 반대쪽은 그 곡을 녹음한 가수일 때만 원곡자다", () => {
  const raw = { v: 3, title: "바람의 노래 – 하늘빛 (Acoustic Cover)", channel: "옛노래 다방", tags: [], descriptionHead: "Song: 바람의 노래", credits: [], cards: [] as unknown[], category: "Music" };
  const judge = (recorded?: JudgeContext["recorded"]) => judgeTrack(input({ raw, rawSource: "yt-dlp", lengthMs: 200_000 }), { ...EMPTY_CONTEXT, recorded });
  const unknown = judge();
  assert.deepEqual([unknown.title, unknown.original, unknown.asks], ["바람의 노래", null, [["하늘빛", "바람의 노래"]]]);
  assert.deepEqual([judge(recordedFrom(["하늘빛", "바람의 노래"])).title, judge(recordedFrom(["하늘빛", "바람의 노래"])).original], ["바람의 노래", "하늘빛"]);
});

test("커버의 원곡자를 영상 안에서 추출했으면 그 원곡자가 녹음한 곡 이름의 앞부분이나 그 곡인 세그먼트만 남긴다", () => {
  const raw = { v: 3, title: "새벽빛 - 바람의 노래 (하늘빛 cover) in the Live Lounge", channel: "새벽빛", tags: [], descriptionHead: "", credits: [], cards: [] as unknown[], category: "Music" };
  const judge = (recorded?: JudgeContext["recorded"]) => judgeTrack(input({ raw, rawSource: "yt-dlp", lengthMs: 200_000 }), { ...EMPTY_CONTEXT, recorded });
  const unknown = judge();
  assert.deepEqual([unknown.artists, unknown.title, unknown.original], [["새벽빛"], "바람의 노래 in the Live Lounge", "하늘빛"]);
  const cut = judge(recordedFrom(["하늘빛", "바람의 노래"]));
  assert.equal(cut.title, "바람의 노래");
  assert.equal(judge(recordedFrom(["별빛", "바람의 노래"])).title, "바람의 노래 in the Live Lounge", "원곡자의 녹음이 아니면 자르지 않는다");
  const pieces = judgeTrack(input({ raw: { ...raw, title: "새벽빛 - 바람의 노래 - Rock In 별빛 2004 (하늘빛 Cover) Improved Audio", channel: "옛 영상 창고" }, rawSource: "yt-dlp", lengthMs: 200_000 }), { ...EMPTY_CONTEXT, recorded: recordedFrom(["하늘빛", "바람의 노래"]) });
  assert.deepEqual([pieces.title, pieces.original], ["바람의 노래", "하늘빛"], "앞부분이 아니면 나눈 세그먼트 중 원곡자가 녹음한 곡을 쓴다");
  const tailed = judgeTrack(input({ raw: { ...raw, title: "새벽빛 - 바람의 노래 (하늘빛 on Spotify cover)" }, rawSource: "yt-dlp", lengthMs: 200_000 }), { ...EMPTY_CONTEXT, recorded: recordedFrom(["하늘빛", "바람의 노래"]) });
  assert.equal(tailed.original, "하늘빛", "원곡자도 조회에서 맞은 이름의 앞부분만 남긴다");
});

test("커버의 원곡자를 영상 안에서 추출하지 못했으면 곡 이름의 뒤 세그먼트 중 첫 세그먼트의 곡을 녹음한 가수를 원곡자로 본다", () => {
  const raw = { v: 3, title: "새벽빛 – 바람의 노래 (Cover) | 하늘빛 | Official Audio Music", channel: "새벽빛", tags: [], descriptionHead: "", credits: [], cards: [] as unknown[], category: "Music" };
  const judge = (recorded?: JudgeContext["recorded"], title = raw.title) => judgeTrack(input({ raw: { ...raw, title }, rawSource: "yt-dlp", lengthMs: 200_000 }), { ...EMPTY_CONTEXT, recorded });
  const unknown = judge();
  assert.deepEqual(
    [unknown.title, unknown.original, unknown.asks],
    [
      "바람의 노래 | 하늘빛 | Official Audio Music",
      null,
      [
        ["하늘빛", "바람의 노래"],
        ["Official Audio Music", "바람의 노래"],
        ["바람의 노래", "하늘빛"],
      ],
    ],
  );
  const looked = judge(recordedFrom(["하늘빛", "바람의 노래"]));
  assert.deepEqual([looked.title, looked.original], ["바람의 노래", "하늘빛"]);
  assert.equal(judge(recordedFrom(["새벽빛", "바람의 노래"]), "바람의 노래 | 새벽빛 Cover | 하늘빛").original, null, "부른 사람인 세그먼트는 원곡자 후보로 조회하지 않는다");
  const flipped = judge(recordedFrom(["하늘빛", "바람의 노래"]), "하늘빛 • 바람의 노래 (Cover) • Lyrics");
  assert.deepEqual([flipped.title, flipped.original], ["바람의 노래", "하늘빛"], "첫 세그먼트가 둘째 세그먼트의 곡을 녹음한 가수면 원곡자다");
});

test('부른 사람 이름 뒤의 "Lyrics"는 뗀다', () => {
  const tailed = judgeTrack(input({ raw: { v: 3, title: "바람의 노래 - 새벽빛 Lyrics (하늘빛 Cover) (별빛 영화 Music)", channel: "노래 가사 모음", tags: [], descriptionHead: "", credits: [], cards: [], category: "Music" }, rawSource: "yt-dlp", lengthMs: 200_000 }), { ...EMPTY_CONTEXT, recorded: recordedFrom(["하늘빛", "바람의 노래"]) });
  assert.deepEqual([tailed.artists, tailed.original], [["새벽빛"], "하늘빛"]);
});

test('문장 제목 "이름 covers 원곡자\' \'곡\'", "이름 covers 곡 in the Live Lounge"', () => {
  const judge = (title: string) => judgeTrack(input({ raw: { v: 3, title, channel: "라디오 하나", tags: [], descriptionHead: "", credits: [], cards: [], category: "Music" }, rawSource: "yt-dlp", lengthMs: 200_000 }), EMPTY_CONTEXT);
  const owned = judge("새벽빛 covers Sky Wolves' '바람의 노래' for Like A Version");
  assert.deepEqual([owned.kind, owned.artists, owned.title, owned.original], ["cover", ["새벽빛"], "바람의 노래", "Sky Wolves"], "s로 끝나는 이름 뒤의 따옴표도 소유격이다");
  const open = judge("새벽빛 cover Sky Wolves’ 바람의 노래 in the Live Lounge");
  assert.deepEqual([open.title, open.original], ["바람의 노래", "Sky Wolves"]);
  const series = judge("새벽빛 covers 바람의 노래 in the Radio 1 Live Lounge");
  assert.deepEqual([series.kind, series.artists, series.title, series.original], ["cover", ["새벽빛"], "바람의 노래", null], "원곡자가 없으면 방송 시리즈 꼬리를 뗀다");
});

test('문장 제목 "이름 cover 원곡자\'s 곡", "이름 cover 원곡자 \'곡\'"', () => {
  const judge = (title: string, channel: string, recorded?: JudgeContext["recorded"]) => judgeTrack(input({ raw: { v: 3, title, channel, tags: [], descriptionHead: "", credits: [], cards: [], category: "Music" }, rawSource: "yt-dlp", lengthMs: 200_000 }), { ...EMPTY_CONTEXT, recorded });
  const owned = judge("새벽빛 cover 하늘빛's 바람의 노래 in the Live Lounge", "라디오 하나", recordedFrom(["하늘빛", "바람의 노래"]));
  assert.deepEqual([owned.kind, owned.artists, owned.title, owned.original], ["cover", ["새벽빛"], "바람의 노래", "하늘빛"], "따옴표 없는 곡 이름의 꼬리는 원곡자의 녹음 조회로 뗀다");
  const quoted = judge("새벽빛 cover 하늘빛 '바람의 노래' for Like A Version", "라디오 하나");
  assert.deepEqual([quoted.artists, quoted.title, quoted.original], [["새벽빛"], "바람의 노래", "하늘빛"]);
  assert.notEqual(judge("바람의 노래 Dance Cover – 새벽 영상 by 별빛 스튜디오", "별빛 스튜디오").original, "별빛 스튜디오", '수식어 뒤의 "Cover"는 문장의 동사가 아니다');
});

test("원곡자를 추출하지 못한 커버: 괄호 속 이름이 곡을 녹음했으면 원곡자, 아니면 설명란의 원곡자 줄에서 추출한다. 둘째 세그먼트가 그 원곡자면 첫 세그먼트가 곡이다", () => {
  const judge = (title: string, { desc = "", credits = [] as string[], channel = "별빛", recorded = recordedFrom() } = {}) => {
    const j = judgeTrack(input({ raw: { v: 3, title, channel, tags: [], descriptionHead: desc, credits, cards: [], category: "Music" }, rawSource: "yt-dlp", lengthMs: 200_000 }), { ...EMPTY_CONTEXT, recorded });
    return [j.artists, j.title, j.original];
  };
  assert.deepEqual(judge("새벽 노래 (하늘빛) Jazz Cover", { recorded: recordedFrom(["하늘빛", "새벽 노래"]) }), [["별빛"], "새벽 노래", "하늘빛"]);
  assert.equal(judge("새벽 노래 (하늘빛) Jazz Cover")[2], null, "녹음 조회에서 못 찾으면 괄호 속 이름은 원곡자가 아니다");
  assert.equal(judge("새벽 노래 Acoustic Cover", { desc: "오늘 부른 곡\nOriginal Artist: 하늘빛" })[2], "하늘빛");
  assert.equal(judge("새벽 노래 Acoustic Cover", { desc: "Original Artist: 별빛" })[2], null, "채널, 부른 사람과 같은 이름은 원곡자가 아니다");
  assert.equal(judge("새벽 노래 Acoustic Cover", { desc: "Original Song by 달빛\nOriginal Singer: 하늘빛" })[2], "하늘빛", "라벨에 song이 든 줄은 작곡가를 적을 때가 많아 나중에 본다");
  assert.equal(judge("새벽 노래 Acoustic Cover", { desc: "원곡: 하늘빛 - 새벽 노래" })[2], "하늘빛", "가수 - 곡 꼴의 값은 곡 이름에 없는 쪽이 원곡자다");
  assert.equal(judge("새벽 노래 Acoustic Cover", { desc: "Original Artist: https://example.com/a" })[2], null);
  assert.equal(judge("새벽 노래 Acoustic Cover", { desc: "x".repeat(1000), credits: ["Original Artist: 하늘빛"] })[2], "하늘빛", "설명란 앞부분에서 잘린 줄은 크레딧에서 추출한다");
  assert.deepEqual(judge("별빛 - 새벽 노래 (Cover) | 하늘빛 | Official Audio Music", { channel: "별빛 Official", desc: "Penyanyi asli: 하늘빛" }), [["별빛"], "새벽 노래", "하늘빛"]);
  assert.deepEqual(judge("하늘빛 - 새벽 노래 (Cover) | Lyrics", { channel: "Night Lyrics", desc: "Original Artist: 달빛" }), [["하늘빛"], "새벽 노래", "달빛"], "가사 채널도 설명란에서 원곡자를 추출한다");
});

test("원곡자를 제목과 조회에서 추출하지 못한 커버: 제목의 원곡자 라벨을 설명란보다 먼저 파싱한다", () => {
  const judge = (title: string, desc = "") => {
    const j = judgeTrack(input({ raw: { v: 3, title, channel: "별빛", tags: [], descriptionHead: desc, credits: [], cards: [], category: "Music" }, rawSource: "yt-dlp", lengthMs: 200_000 }), { ...EMPTY_CONTEXT, recorded: () => false });
    return j.original;
  };
  assert.equal(judge("새벽 노래 Cover (Original song by 하늘빛)"), "하늘빛");
  assert.equal(judge("새벽 노래 Cover (Original by: 하늘빛)", "Original Artist: 달빛"), "하늘빛", "제목의 라벨을 설명란보다 먼저 파싱한다");
  assert.equal(judge("새벽 노래 Cover | Org.Artist_하늘빛"), "하늘빛");
  assert.equal(judge("BETTER THAN THE ORIGINAL? 새벽 노래 Cover"), null, "라벨 뒤에 by나 구분 기호가 없으면 라벨이 아니다");
  assert.equal(judge("새벽 노래 Piano Cover | Original Key"), null);
  assert.equal(judge("새벽 노래 Cover (Original song by 별빛)", "Original Artist: 달빛"), "달빛", "라벨 값이 채널 이름이면 버리고 설명란에서 추출한다");
});

test("원곡자를 어디서도 추출하지 못한 커버의 이어 쓴 첫 세그먼트: 글 그대로 조회해 가수와 곡을 가른다", () => {
  const found =
    (artist: string): JudgeContext["recorded"] =>
    (name, title, how) =>
      how === "text" && name === "새벽 노래 하늘빛" && title === name ? { artist, title: "새벽 노래", since: null } : false;
  const judge = (title: string, recorded: JudgeContext["recorded"] = found("하늘빛"), channel = "별빛") => {
    const j = judgeTrack(input({ raw: { v: 3, title, channel, tags: [], descriptionHead: "", credits: [], cards: [], category: "Music" }, rawSource: "yt-dlp", lengthMs: 200_000 }), { ...EMPTY_CONTEXT, recorded });
    return [j.title, j.original, j.asks?.at(-1)];
  };
  assert.deepEqual(judge("새벽 노래 하늘빛 Piano Cover"), ["새벽 노래", "하늘빛", ["새벽 노래 하늘빛", "새벽 노래 하늘빛", "text"]]);
  assert.deepEqual(judge("새벽 노래 하늘빛 Piano Cover", () => false).slice(0, 2), ["새벽 노래 하늘빛", null], "조회에서 못 찾으면 그대로 둔다");
  assert.deepEqual(judge("새벽 노래 하늘빛 Piano Cover", found("하늘빛"), "하늘빛").slice(0, 2), ["새벽 노래 하늘빛", null], "찾은 가수가 채널이면 원곡자로 받지 않는다");
  assert.deepEqual(judge("새벽노래 Cover")[2]?.[2], undefined, "낱말이 하나면 조회하지 않는다");
  assert.deepEqual(judge("새벽 노래 하늘빛 • 달빛 Piano Cover")[2], ["새벽 노래 하늘빛", "새벽 노래 하늘빛", "text"], "어느 세그먼트 조회로도 못 찾았으면 첫 세그먼트를 조회한다");
  assert.deepEqual(judge("새벽 노래 하늘빛 • 달빛 Piano Cover", (name, title, how) => (how ? false : undefined))[2]?.[2], undefined, "세그먼트 조회의 결과를 기다리는 중이면 조회하지 않는다");
  assert.deepEqual(judge("새벽 노래 하늘빛 (달빛) Piano Cover")[2]?.[2], undefined, "괄호 속 이름이 따로 있으면 조회하지 않는다");
});

test("자동재생 후보 이름의 끝 괄호가 앞의 제목을 반복하면 떼고 그 밖의 괄호는 둔다(확신도가 medium인 후보도)", () => {
  const named = (title: string, confidence = "high") => judgeTrack(input({ requests: [{ autoplay: { confidence, artistIs: "artist", artist: "米良美一", title } }] })).title;
  assert.equal(named("もののけ姫(もののけ姫)"), "もののけ姫");
  assert.equal(named("もののけ姫（もののけ姫）", "medium"), "もののけ姫");
  assert.equal(named("Lemon (LEMON)"), "Lemon");
  assert.equal(named("紅蓮華 (TV Size)"), "紅蓮華 (TV Size)");
  assert.equal(named("(もののけ姫)"), "(もののけ姫)");
});
