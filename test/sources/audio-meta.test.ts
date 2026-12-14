// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/sources/youtube/watch-page.ts, audio-meta.ts, soundcloud/audio-meta.ts: 시청 페이지의 음악 카드 읽기, 음원 메타데이터 쓰기(빈 필드만), 남긴 파일 지우기

import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { openTempStore } from "../helpers/temp-store.ts";
import run, { useExec, type Exec } from "../../src/sources/ytdlp-spawn.ts";
import { withWatchPage, factsOf } from "../../src/sources/youtube/watch-page.ts";
import { youtubeMetaOf, take } from "../../src/sources/youtube/audio-meta.ts";
import * as scMeta from "../../src/sources/soundcloud/audio-meta.ts";
import * as listening from "../../src/store/listening.ts";
import * as guilds from "../../src/store/listening-guilds.ts";

const store = openTempStore("youtube-raw-");
after(() => {
  useExec(null);
  store.close();
});

const DAY = 24 * 3_600_000;

// 시청 페이지 형식: ytInitialData 안의 카드 그룹 이름과 카드
const pageHtml = (cards: Array<{ title: string; artist: string; album?: string }>) =>
  `<html><script>var ytInitialData = ${JSON.stringify({
    contents: {
      a: { richListHeaderRenderer: { title: { simpleText: "Music" } } },
      b: cards.map((c) => ({ videoAttributeViewModel: { title: c.title, subtitle: { runs: [{ text: c.artist }] }, secondarySubtitle: { content: c.album ?? "" }, onTap: { innertubeCommand: { watchEndpoint: { videoId: "zzzzzzzzzzz" } } } } })),
    },
  })};</script></html>`;

const info = (over: Record<string, unknown> = {}) => ({
  id: "aaaaaaaaaaa",
  webpage_url: "https://www.youtube.com/watch?v=aaaaaaaaaaa",
  title: "가수 - 곡 (Official MV)",
  channel: "채널",
  channel_id: "UCxxxx",
  duration: 200,
  categories: ["Music"],
  tags: ["가수", "곡"],
  description: `${"앞부분 ".repeat(300)}\n作詞：누구\nVocal: 가수\nReleased on: 2026-01-02\n0:00 도입`,
  chapters: [{ start_time: 0, end_time: 60, title: "도입" }],
  live_status: "not_live",
  ...over,
});

test("시청 페이지의 음악 카드와 묶음 이름을 읽는다. ytInitialData가 없으면 null", () => {
  assert.deepEqual(factsOf(pageHtml([{ title: "곡", artist: "가수", album: "앨범" }])), { cards: [{ title: "곡", subtitle: "가수", secondary: "앨범", video: "zzzzzzzzzzz", kind: "song" }], headers: ["Music"] });
  assert.equal(factsOf("<html></html>"), null);
});

test("카드 종류: 앨범 필드(secondarySubtitle)가 있으면 비어 있어도 곡 카드, 없으면 가로로 놓여도 곡 카드가 아니다", () => {
  const card = (view: Record<string, unknown>) => `<html><script>var ytInitialData = ${JSON.stringify({ a: { videoAttributeViewModel: view } })};</script></html>`;
  const song = factsOf(card({ title: "곡", subtitle: "가수", secondarySubtitle: { content: "" }, orientation: "VIDEO_ATTRIBUTE_ORIENTATION_HORIZONTAL" }));
  const person = factsOf(card({ title: "Richard Wagner", subtitle: "German composer (1813–1883)", orientation: "VIDEO_ATTRIBUTE_ORIENTATION_VERTICAL", imageSize: "x" }));
  assert.equal(song?.cards[0]?.kind, "song");
  assert.equal(person?.cards[0]?.kind, "entity");
  assert.equal(person?.cards[0]?.secondary, null);
  const game = factsOf(card({ title: "별빛 모험", subtitle: "2020", orientation: "VIDEO_ATTRIBUTE_ORIENTATION_HORIZONTAL" }));
  assert.equal(game?.cards[0]?.kind, "entity");
});

test("음원 메타데이터: 설명란은 크레딧 줄과 앞 1,000자만 남기고, 챕터와 카드도 남긴다", () => {
  const raw = youtubeMetaOf(info(), { cards: [{ title: "곡", subtitle: "가수", secondary: null, video: null, kind: "song" }], headers: ["Music"] });
  assert.ok(raw);
  assert.equal(raw.descriptionHead?.length, 1000);
  assert.deepEqual(raw.credits, ["作詞：누구", "Vocal: 가수", "Released on: 2026-01-02"]);
  assert.deepEqual(raw.chapters, [{ start: 0, end: 60, title: "도입" }]);
  assert.equal(raw.channelId, "UCxxxx");
  assert.equal(raw.cards[0]?.subtitle, "가수");
  assert.equal(youtubeMetaOf({ _type: "playlist", id: "x" }, null), null);
});

test("크레딧 줄: 배경음악 라이브러리의 'Track: 곡', 'Song Name: 곡' 줄도 유지하고, 그 단어로 시작하는 문장은 제외한다", () => {
  const description = `${"앞부분 ".repeat(300)}\n► Track: My Travel\nSong Name: Rain\nTracking number: 12\nSong of the week`;
  assert.deepEqual(youtubeMetaOf(info({ description }), null)?.credits, ["► Track: My Travel", "Song Name: Rain"]);
});

test("크레딧 줄: 빈 줄이 아주 많은 설명도 지연 없이 읽고, Track: 줄 앞 표시는 그 줄에서만 찾는다", () => {
  const description = `★\nTrack: Rain${"\n".repeat(4000)}${" \n".repeat(400)}끝`;
  const started = performance.now();
  assert.deepEqual(youtubeMetaOf(info({ description }), null)?.credits, ["Track: Rain"]);
  assert.ok(performance.now() - started < 1000, "공백 패턴이 줄바꿈을 넘어 겹치면 수십 초 걸린다");
});

test("챕터: 모든 챕터의 시작이 설명란의 시각과 맞을 때만 남긴다(유튜브가 자동으로 만든 챕터는 설명란에 없다)", () => {
  const chapters = [
    { start_time: 0, end_time: 200, title: "첫 곡" },
    { start_time: 200, end_time: 3725, title: "둘째 곡" },
  ];
  const kept = youtubeMetaOf(info({ chapters, description: "트랙 목록\n0:00 첫 곡\n3:20 둘째 곡\n1:02:05 셋째 곡" }), null);
  assert.equal(kept?.chapters.length, 2);
  assert.deepEqual(youtubeMetaOf(info({ chapters, description: "0:00 첫 곡만 적었다" }), null)?.chapters, [], "설명란에 없는 시작이 하나라도 있으면 버린다");
  assert.deepEqual(youtubeMetaOf(info({ chapters, description: "" }), null)?.chapters, []);
  assert.equal(youtubeMetaOf(info({ chapters, description: "녹음 3:20\n0:00 첫 곡\n3:20 둘째 곡" }), null)?.chapters.length, 2, "앞에 같은 시각이 다른 뜻으로 있어도 차례대로 다시 적혀 있으면 남긴다");
  // 곡 길이 목록("곡 – 길이")을 yt-dlp가 시작 시각으로 읽으면 짧은 곡이 앞으로 간다
  const lengths = [
    { start_time: 165, end_time: 167, title: "셋째 곡" },
    { start_time: 167, end_time: 380, title: "둘째 곡" },
    { start_time: 380, end_time: 2700, title: "첫 곡" },
  ];
  assert.deepEqual(youtubeMetaOf(info({ chapters: lengths, description: "첫 곡 – 6:20\n둘째 곡 – 2:47\n셋째 곡 – 2:45" }), null)?.chapters, [], "곡 길이 목록은 챕터가 아니다");
  // 설명란이 1:00부터 적으면 yt-dlp가 0초에 제목 없는 챕터를 끼운다(실제 영상에서 본 모양)
  const filled = [
    { start_time: 0, end_time: 60, title: "<Untitled Chapter 1>" },
    { start_time: 60, end_time: 200, title: "Drop" },
  ];
  assert.deepEqual(youtubeMetaOf(info({ chapters: filled, description: "1:00 Drop" }), null)?.chapters, [{ start: 60, end: 200, title: "Drop" }], "yt-dlp가 채운 챕터는 빼고 업로더의 것은 남긴다");
});

test("시청 페이지를 남기라는 문맥에서만 정보 추출이 --write-pages로 그 폴더에서 돌고, 끝나면 폴더를 지운다", async () => {
  const seen: Array<{ writePages: unknown; cwd: unknown }> = [];
  let dir = "";
  useExec(((url: string, flags: Record<string, unknown> = {}, options: { cwd?: string } = {}) => {
    seen.push({ writePages: flags.writePages, cwd: options.cwd });
    if (options.cwd) {
      dir = options.cwd;
      fs.writeFileSync(path.join(options.cwd, "aaaaaaaaaaa_https_-_www.youtube.com_watch.dump"), pageHtml([{ title: "곡", artist: "가수" }]));
    }
    return Object.assign(Promise.resolve({ stdout: JSON.stringify(info()), stderr: "" }), { pid: 1, spawnfile: "yt-dlp", exitCode: 0, signalCode: null, kill: () => true });
  }) as unknown as Exec);

  const { page } = await withWatchPage(() => run("https://www.youtube.com/watch?v=aaaaaaaaaaa", { dumpSingleJson: true }));
  assert.equal(page?.cards[0]?.title, "곡");
  assert.equal(seen[0]?.writePages, true);
  assert.ok(dir && !fs.existsSync(dir), "남긴 페이지는 지운다");

  await run("https://www.youtube.com/watch?v=aaaaaaaaaaa", { dumpSingleJson: true });
  assert.deepEqual(seen[1], { writePages: undefined, cwd: undefined }, "문맥 밖에서는 남기지 않는다");
});

test("음원 메타데이터를 재생 항목에 쓰고, 다시 받으면 빈 필드만 채운다(카드가 빠진 요청이 앞의 카드를 지우지 않는다)", () => {
  take(info(), { cards: [], headers: [] }, 1000);
  assert.deepEqual(listening.audioMetaOf("yt:aaaaaaaaaaa")?.cards, []);
  take(info(), { cards: [{ title: "곡", subtitle: "가수", secondary: null, video: null, kind: "song" }], headers: ["Music"] }, 2000);
  take(info({ channel_id: null }), { cards: [], headers: [] }, 3000);
  const raw = listening.audioMetaOf("yt:aaaaaaaaaaa");
  assert.equal((raw?.cards as Array<{ title: string }>)[0]?.title, "곡");
  assert.equal(raw?.channelId, "UCxxxx");
});

test("재생에 쓰이지 않는 항목은 캐시 파일이 있는 동안 남기고(다시 틀어도 추출하지 않는다), 캐시에서 빠지면 정리한다", () => {
  take(info({ id: "bbbbbbbbbbb", webpage_url: "https://www.youtube.com/watch?v=bbbbbbbbbbb" }), null, 10 * DAY);
  let cached = true;
  while (!guilds.purgeStep(500, () => cached).done);
  assert.ok(listening.audioMetaOf("yt:bbbbbbbbbbb"), "캐시에 있으면 남긴다");
  cached = false;
  while (!guilds.purgeStep(500, () => cached).done);
  assert.equal(listening.audioMetaOf("yt:bbbbbbbbbbb"), null);
});

test("사운드클라우드: 가수, 곡, 장르, 태그, 발매일을 재생 항목에 쓴다", () => {
  scMeta.take({ id: 293, webpage_url: "https://soundcloud.com/forss/flickermood", title: "Flickermood", uploader: "Forss", uploader_id: 183, artists: ["Forss"], track: "Flickermood", genres: ["Electronic"], tags: ["downtempo"], release_date: "20030602", duration: 213.9 }, 1000);
  const raw = listening.audioMetaOf("sc:forss/flickermood");
  assert.deepEqual([raw?.artists, raw?.genres, raw?.releaseDate, raw?.uploaderId], [["Forss"], ["Electronic"], "20030602", "183"]);
});
