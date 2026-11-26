// src/rules/track-info.ts: 곡 정보 판정. 출처가 준 이름만 확인된 것으로 쓰고, 음원이 직접 준 이름을 요청한 쪽의 이름보다 먼저 본다

import { test } from "node:test";
import assert from "node:assert/strict";
import { judgeTrack, nameKey, type TrackInput } from "../../src/rules/track-info.ts";

const input = (over: Partial<TrackInput> = {}): TrackInput => ({ key: "yt:aaa", kind: "track", raw: null, rawSource: null, requests: [], ...over });
const music = (artist: string, track: string, credits: string[]) => ({ v: 1, title: "영상", music: { artist, track, album: "앨범", releaseYear: 2020 }, credits });

test("근거가 없으면 모르는 곡이고 이름을 읽지 않는다. 라이브와 라디오는 방송이다", () => {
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
  assert.equal(notGenerated.evidence, "none", "Provided to YouTube 줄이 없으면 yt-dlp의 가수 칸을 쓰지 않는다");
});

test("파일 태그, 사운드클라우드의 레이블 정보", () => {
  const file = judgeTrack(input({ key: "dl:1", kind: "file", raw: { v: 1, title: "곡", artist: "가수 A, 가수 B feat. 가수 C", album: null, year: "2003", genre: "Rock" }, rawSource: "file-tags" }));
  assert.deepEqual([file.artists, file.featured, file.releaseYear, file.genres, file.evidenceSource], [["가수 A", "가수 B"], ["가수 C"], 2003, ["Rock"], "file-tags"]);
  const sc = judgeTrack(input({ key: "sc:a/b", raw: { v: 1, title: "올린 제목", artists: ["Forss"], track: "Flickermood", releaseDate: "20030602" }, rawSource: "yt-dlp" }));
  assert.deepEqual([sc.artists, sc.title, sc.releaseYear, sc.evidenceSource], [["Forss"], "Flickermood", 2003, "soundcloud-label"]);
  assert.equal(judgeTrack(input({ key: "sc:a/c", raw: { v: 1, title: "제목", artists: [], track: null }, rawSource: "yt-dlp" })).evidence, "none");
});

test("요청한 쪽의 이름: Spotify 링크, 확신도 high이고 가수 이름이 실제 가수인 자동재생 후보. 음원이 직접 준 이름이 있으면 그것이 먼저다", () => {
  const spotify = { spotify: { id: "s", releaseDate: "2018-01-10", title: "Lemon", artists: ["米津玄師"], album: "Lemon" } };
  const viaSpotify = judgeTrack(input({ requests: [{ autoplay: { confidence: "high", artistIs: "artist", artist: "다른 가수", title: "다른 곡" } }, spotify] }));
  assert.deepEqual([viaSpotify.artists, viaSpotify.title, viaSpotify.releaseYear, viaSpotify.evidenceSource], [["米津玄師"], "Lemon", 2018, "spotify"], "Spotify가 자동재생 후보보다 먼저");
  const autoplay = judgeTrack(input({ requests: [{ autoplay: { confidence: "high", artistIs: "artist", artist: "가수", title: "곡" } }] }));
  assert.deepEqual([autoplay.artists, autoplay.evidenceSource], [["가수"], "autoplay"]);
  for (const weak of [
    { confidence: "medium", artistIs: "artist" },
    { confidence: "high", artistIs: "work" },
    { confidence: "high", artistIs: "channel" },
  ])
    assert.equal(judgeTrack(input({ requests: [{ autoplay: { ...weak, artist: "가수", title: "곡" } }] })).evidence, "none", JSON.stringify(weak));
  const own = judgeTrack(input({ raw: music("Aimer", "残響散歌", ["Provided to YouTube by Sony"]), rawSource: "yt-dlp", requests: [spotify] }));
  assert.equal(own.evidenceSource, "youtube-music");
});

test("같은 곡을 합치는 키는 표기 차이(대소문자, 띄어쓰기, 기호, 전각)를 무시한다", () => {
  assert.equal(nameKey("Ｚａｎｋｙｏ Sanka!"), nameKey("zankyosanka"));
  const a = judgeTrack(input({ requests: [{ spotify: { id: "1", releaseDate: null, title: "Lemon", artists: ["Kenshi Yonezu"], album: null } }] }));
  const b = judgeTrack(input({ key: "yt:bbb", requests: [{ spotify: { id: "2", releaseDate: null, title: "lemon ", artists: ["kenshi yonezu"], album: null } }] }));
  assert.equal(a.songKey, b.songKey);
});
