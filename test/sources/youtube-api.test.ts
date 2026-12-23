// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/sources/youtube/index.ts: YouTube의 검색, 정보, 스트림, 재생목록이 yt-dlp 응답을 무엇으로 바꾸는지 고정한다.
// yt-dlp를 실행하는 exec 하나만 가짜로 넘겨(useExec) ytdlp-spawn.ts의 응답, 오류 형식 맞추기까지 진짜로 돈다. 클라이언트 목록(.env)은 테스트마다 비운다

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { cacheDb } from "../../src/store/cache-db.ts";
import * as stores from "../../src/store/stores.ts";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "youtube-api-"));
const audioCache = await import("../../src/store/audio-cache.ts");
const trackLookup = await import("../../src/store/track-lookup.ts");
audioCache._setCacheDir(path.join(TMP, "audio_cache"));
stores.open(TMP);
audioCache.initialize();

import { codeOf, messageOf } from "../../src/rules/error-kind.ts";
import runYtDlp, { useExec, type Exec, type RunYtDlp, type YtDlpFlags, type YtDlpError } from "../../src/sources/ytdlp-spawn.ts";
import { faultReason } from "../../src/sources/youtube/errors.ts";
import { asText } from "../../src/infra/log/log-text.ts";
import { useRecentInfo, recall } from "../../src/sources/youtube/recent-info.ts";
import { plainText } from "../helpers/notice.ts";
import { textFor } from "../../src/ui/text/index.ts";
const KO = textFor("ko");

// yt-dlp가 반환할 값. 객체, 문자열, 또는 실패(fail: stderr, exit: 출력 없이 끝난 종료 코드), 경고(warn)
type Reply = ({ fail?: string; exit?: number; warn?: string } & Record<string, unknown>) | string | null;
const youtubeSource = await import("../../src/sources/youtube/index.ts");
const lookup = await import("../../src/sources/lookup.ts");
const { recheck } = await import("../../src/media/source-recheck.ts");
const { playerClients } = youtubeSource._internals;

const calls: Array<{ url: string; flags: YtDlpFlags }> = [];
let respond: (url: string, flags: YtDlpFlags) => Reply;

let savedOrder: string[] = [];

before(() => {
  savedOrder = playerClients.order;
  playerClients.order = [];
  // 가짜는 실행 래퍼(ytdlp-exec)가 주는 약속의 stdout, stderr만 준다
  useExec(((url: string, flags: YtDlpFlags = {}) => {
    calls.push({ url, flags });
    const out = respond(url, flags);
    if (out && typeof out === "object" && out.exit) return Promise.reject(Object.assign(new Error("exit"), { stdout: "", stderr: "", exitCode: out.exit }));
    if (out && typeof out === "object" && out.fail) return Promise.reject(Object.assign(new Error("exit 1"), { stderr: out.fail, exitCode: 1 }));
    return Promise.resolve({ stdout: typeof out === "string" ? out : JSON.stringify(out), stderr: (typeof out === "object" && out?.warn) || "" });
  }) as unknown as Exec);
});

after(() => {
  useExec(null);
  playerClients.order = savedOrder;
  audioCache.close();
  stores.close();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5 });
});

beforeEach(() => {
  calls.length = 0;
  // 받아 둔 영상 정보는 봇 전체에 하나다. 가짜가 주는 주소는 만료 시각(expire=)이 없어 캐시하지 않지만, 아래 다시 쓰기 테스트가 캐시한 것을 비운다
  useRecentInfo(null);
  respond = () => ({});
  cacheDb.get().exec("DELETE FROM track_lookup; DELETE FROM audio_cache;");
});

const video = (id: string, extra: Record<string, unknown> = {}) => ({ id, title: `영상 ${id}`, uploader: "올린 사람", webpage_url: `https://www.youtube.com/watch?v=${id}`, duration: 200, thumbnail: `https://i.ytimg.com/${id}.jpg`, view_count: 5, upload_date: "20260101", ...extra });

// ── ytdlp-spawn.ts ───────────────────────────────────────────────────────

test("yt-dlp가 실패하면 stderr를 message로 담은 오류를 던진다", async () => {
  respond = () => ({ fail: "ERROR: [youtube] abc: Video unavailable" });
  await assert.rejects(runYtDlp("u", {}), (e) => messageOf(e) === "ERROR: [youtube] abc: Video unavailable" && (e as YtDlpError).exitCode === 1);
});

test("성공해도 stderr의 경고를 _stderr로 얹는다(열거되지 않게)", async () => {
  respond = () => ({ ok: 1, warn: "WARNING: something" });
  const out = await runYtDlp("u", {});
  assert.ok(out && typeof out === "object");
  assert.equal(Reflect.get(out, "_stderr"), "WARNING: something");
  assert.deepEqual(Object.keys(out), ["ok", "warn"]);
});

// ── 정보 ──────────────────────────────────────────────────────────────

test("정보: 필드를 옮겨 담는다(포맷 목록은 담지 않는다). 라이브는 조회 시각이 빠진 원제를 쓴다", async () => {
  respond = () => video("eeeeeeeeeee", { formats: [{ format_id: "251" }], live_status: "is_live", fulltitle: "원제", title: "원제 2026-09-23 12:00" });

  const t = await youtubeSource.getInfo("https://www.youtube.com/watch?v=eeeeeeeeeee");
  assert.ok(t);

  assert.equal(calls[0].flags.dumpSingleJson, true);
  // 재생 주소와 같은 옵션이라 받은 것을 재생 주소, 다운로드가 다시 쓴다
  assert.equal(calls[0].flags.format, "bestaudio/best");
  assert.equal((calls[0].flags as Record<string, unknown>).preferFreeFormats, undefined);
  assert.equal(t.title, "원제");
  assert.equal("formats" in t, false);
  assert.equal(t.isLive, true);
  assert.equal(t.liveStatus, "is_live");
});

test("포맷 목록: 정보와 같은 추출로 받고, 원본 다시 확인의 실제 의존이 이것으로 버전을 비교한다", async () => {
  const lmt = "1788794896364049";
  respond = () => video("fffffffffff", { formats: [{ format_id: "251", url: `https://rr1.googlevideo.com/videoplayback?itag=251&lmt=${lmt}&dur=200.0`, acodec: "opus", vcodec: "none" }] });
  const url = "https://www.youtube.com/watch?v=fffffffffff";

  assert.equal((await youtubeSource.getFormats(url)).length, 1);
  assert.equal(calls[0].flags.format, "bestaudio/best");
  assert.deepEqual(await recheck(url, { version: `lmt:${lmt}`, durationSec: 200 }), { kind: "same", version: `lmt:${lmt}` });
});

test("정보: 재생목록이 붙은 영상 주소는 영상 하나만 묻고, 재생목록 응답은 곡으로 삼지 않고 예외를 던진다", async () => {
  // yt-dlp는 noPlaylist가 없으면 watch?v=X&list=Y에 재생목록 응답(제목 "Mix - …", 길이와 주소 없음)을 준다
  const mix = { _type: "playlist", id: "RDggggggggggg", title: "Mix - 영상 ggggggggggg", entries: [video("ggggggggggg")] };
  respond = (_url, flags) => (flags.noPlaylist ? video("ggggggggggg") : mix);
  const t = await youtubeSource.getInfo("https://www.youtube.com/watch?v=ggggggggggg&list=RDggggggggggg");
  assert.deepEqual([calls[0].flags.noPlaylist, t.title, t.duration], [true, "영상 ggggggggggg", 200]);

  respond = () => mix;
  await assert.rejects(youtubeSource.getInfo("https://www.youtube.com/playlist?list=RDggggggggggg"), (e) => messageOf(e) === "유튜브 영상 정보: 단일 영상 요청에 yt-dlp가 재생목록을 반환함 | entries=1");
});

test("정보, 재생목록: 출력이 JSON 객체가 아니면 받은 것의 타입과 길이를 담고 예외를 던진다", async () => {
  // JSON 객체가 아닌 출력은 글자로 온다(yt-dlp를 실행하는 곳이 { 로 시작할 때만 읽는다)
  respond = () => "[1,2]";
  await assert.rejects(youtubeSource.getInfo("https://www.youtube.com/watch?v=jjjjjjjjjjj"), (e) => messageOf(e) === "유튜브 영상 정보: yt-dlp 출력이 JSON 객체가 아님 | 타입=string, 길이=5");
  respond = () => "";
  await assert.rejects(youtubeSource.getPlaylist("https://www.youtube.com/playlist?list=PLjjjjjjjjjj"), (e) => messageOf(e) === "유튜브 재생목록: yt-dlp 출력이 JSON 객체가 아님 | 타입=string, 길이=0");
});

test("정보: 원인을 모르는 실패도 던진다(찾는 쪽이 알 수 없는 오류로 알린다)", async () => {
  respond = () => ({ fail: "ERROR: [youtube] fffffffffff: Some other failure" });
  await assert.rejects(youtubeSource.getInfo("https://www.youtube.com/watch?v=fffffffffff"), /Some other failure/);
});

// 비공개, 연령 제한 영상 링크는 못 트는 이유를 알린다(오류를 무시하고 넘기면 "결과를 찾을 수 없습니다"로만 보인다)
test("정보: 못 트는 이유가 분명하면(비공개, 연령 제한) 예외를 던진다. 찾는 쪽이 그 이유를 알린다", async () => {
  respond = () => ({ fail: "ERROR: [youtube] ppppppppppp: Private video. Sign in if you've been granted access to this video" });
  await assert.rejects(youtubeSource.getInfo("https://www.youtube.com/watch?v=ppppppppppp"), (e) => codeOf(e) === "unavailable-contents");

  const result = await lookup.findTracks("https://www.youtube.com/watch?v=ppppppppppp", "test");
  assert.equal(result.code, "lookup-failed");
  const { errorMessage } = await import("../../src/ui/error-messages.ts");
  assert.equal(result.success ? "" : plainText(errorMessage(KO, result.error)), "접근할 수 없거나 존재하지 않는 영상이에요!\n비공개이거나 삭제된 콘텐츠는 틀 수 없어요.");
});

// 시작 전 라이브(예정된 방송, 최초 공개)는 yt-dlp가 정보도 주지 않고 실패한다. 넣을 수 있게 포맷 없이 정보만 한 번 더 받는다
test("정보: 시작 전 라이브는 포맷 없이 정보만 다시 받는다. 스트림은 live-upcoming 예외를 던지고 그 정보를 다시 쓰지 않는다", async () => {
  const id = "uuuuuuuuuuu";
  respond = (_url, flags) => (flags.ignoreNoFormatsError ? video(id, { live_status: "is_upcoming", is_live: false, duration: null }) : { fail: `ERROR: [youtube] ${id}: This live event will begin in 3 days.` });
  const track = await youtubeSource.getInfo(`https://www.youtube.com/watch?v=${id}`);
  assert.deepEqual([track.isLive, track.liveStatus, calls.map((c) => Boolean(c.flags.ignoreNoFormatsError))], [true, "is_upcoming", [false, true]]);

  calls.length = 0;
  await assert.rejects(youtubeSource.getStream(`https://www.youtube.com/watch?v=${id}`), (e) => codeOf(e) === "live-upcoming");
  assert.deepEqual(
    calls.map((c) => Boolean(c.flags.ignoreNoFormatsError)),
    [false],
    "재생은 포맷이 있어야 한다",
  );
});

test("정보: 최초 공개 예정 영상의 실패 문장도 시작 전 라이브로 보고 정보만 다시 받는다", async () => {
  const id = "ppppppppppq";
  respond = (_url, flags) => (flags.ignoreNoFormatsError ? video(id, { live_status: "is_upcoming", is_live: false, duration: null }) : { fail: `ERROR: [youtube] ${id}: Premieres in 6 hours` });
  const track = await youtubeSource.getInfo(`https://www.youtube.com/watch?v=${id}`);
  assert.deepEqual([track.liveStatus, calls.map((c) => Boolean(c.flags.ignoreNoFormatsError))], ["is_upcoming", [false, true]]);
});

// ── 스트림 ────────────────────────────────────────────────────────────

test("스트림: 서술자의 모양. 주소는 yt-dlp가 준 그대로다(위치는 ffmpeg의 -ss가 정한다)", async () => {
  respond = () => ({ ...video("ggggggggggg"), url: "https://rr1.googlevideo.com/videoplayback?x=1", acodec: "opus", abr: 130, format: "251 - audio only", http_headers: { "User-Agent": "UA" }, protocol: "https", available_at: 1790500000 });

  const s = await youtubeSource.getStream("https://www.youtube.com/watch?v=ggggggggggg");

  assert.equal(calls[0].flags.format, "bestaudio/best");
  assert.deepEqual(s, {
    url: "https://rr1.googlevideo.com/videoplayback?x=1",
    title: "영상 ggggggggggg",
    duration: 200,
    httpHeaders: { "User-Agent": "UA" },
    isLive: false,
    liveStatus: null,
    protocol: "https",
    availableAt: 1790500000,
    fragments: null,
    reused: false,
  });
});

// 방송이 끝나고 다시보기를 다 만들기 전(post_live)에는 소리가 세그먼트 목록뿐이다. 세그먼트 주소는 포맷 주소 뒤에 &sq=번호
test("스트림: 세그먼트 목록으로만 주면 세그먼트 주소의 모양(base, count)을 담는다. 모양이 다르면 예외를 던진다", async () => {
  const base = "https://rr1.googlevideo.com/videoplayback?live=1&x=1";
  const fragments = (n: number, at = (i: number) => `${base}&sq=${i}`) => Array.from({ length: n }, (_, i) => ({ url: at(i), fragment_count: n }));
  respond = () => ({ ...video("qqqqqqqqqqq"), url: base, protocol: "http_dash_segments", live_status: "post_live", fragments: fragments(3) });
  const s = await youtubeSource.getStream("https://www.youtube.com/watch?v=qqqqqqqqqqq");
  assert.deepEqual(s.fragments, { base, count: 3 });
  assert.equal(s.liveStatus, null, "끝난 방송은 라이브가 아니다");

  respond = () => ({ ...video("qqqqqqqqqqq"), url: base, protocol: "http_dash_segments", fragments: fragments(3, (i) => `https://other.test/seg/${i}`) });
  await assert.rejects(youtubeSource.getStream("https://www.youtube.com/watch?v=qqqqqqqqqqq"), /세그먼트 목록의 주소가 알던 형식/);
});

// 막 끝난 방송: 전체 JSON을 받는 실행은 --break-match-filters에 걸려 101로 끝나고, 필요한 필드만 --print로 받는다
const endedLive = (id: string, base: string, last = `${base}&sq=5328`) => {
  const format = { format_id: "140", url: base, acodec: "mp4a.40.2", vcodec: "none" };
  return (_url: string, flags: YtDlpFlags): Reply => (flags.print ? { info: { ...video(id), url: base, protocol: "http_dash_segments", format_id: "140", live_status: "post_live", is_live: false }, formats: [format], first: `${base}&sq=0`, last } : { exit: 101 });
};

test("막 끝난 방송: 전체 JSON을 받지 않고 필드만 받아, 곡 정보와 재생 주소가 한 번 받은 것을 나눠 쓴다", async () => {
  const base = `https://rr1.googlevideo.com/videoplayback?live=1&expire=${Math.floor(Date.now() / 1000) + 21600}`;
  const url = "https://www.youtube.com/watch?v=ppppppppppp";
  respond = endedLive("ppppppppppp", base);
  const info = await youtubeSource.getInfo(url);
  assert.equal(info?.title, "영상 ppppppppppp");
  const s = await youtubeSource.getStream(url);
  assert.deepEqual([s.fragments, s.liveStatus, s.reused], [{ base, count: 5329 }, null, true]);
  assert.deepEqual(
    calls.map(({ flags }) => [flags.dumpSingleJson, flags.breakMatchFilters, typeof flags.print, flags.format, flags.noPlaylist]),
    [
      [true, "live_status!=?post_live", "undefined", calls[0].flags.format, true],
      [undefined, undefined, "string", calls[0].flags.format, true],
    ],
  );

  const { ran, exec, build } = downloadRig();
  await youtubeSource.downloadAudio(url, build, exec);
  assert.deepEqual(
    ran.map((r) => r.url),
    [url],
    "세그먼트 목록이 없는 정보로는 다운로드하지 않는다",
  );
});

test("막 끝난 방송: 두 번 받는 사이 다시보기가 다 만들어졌으면 보통 주소로 받고, 끝 주소를 모르는 형식이면 예외를 던진다", async () => {
  const base = "https://rr1.googlevideo.com/videoplayback?x=1";
  const url = "https://www.youtube.com/watch?v=ooooooooooo";
  respond = (_url, flags) => (flags.print ? { info: { ...video("ooooooooooo"), url: base, protocol: "https", live_status: "was_live" }, formats: null, first: null, last: null } : { exit: 101 });
  const s = await youtubeSource.getStream(url);
  assert.deepEqual([s.url, s.fragments], [base, null]);

  for (const last of ["https://other.test/seg/9", `${base}&sq=`, `${base}&sq=1x`]) {
    respond = endedLive("ooooooooooo", base, last);
    await assert.rejects(youtubeSource.getStream(url), /세그먼트 목록의 주소가 알던 형식/, last);
  }
});

test("스트림: 헤더, 앞 광고 시각이 없으면 빈 값", async () => {
  respond = () => ({ ...video("hhhhhhhhhhh"), url: "https://manifest.googlevideo.com/x.m3u8", protocol: "m3u8_native", acodec: "mp4a" });

  const s = await youtubeSource.getStream("https://www.youtube.com/watch?v=hhhhhhhhhhh");

  assert.equal(s.url, "https://manifest.googlevideo.com/x.m3u8");
  assert.deepEqual(s.httpHeaders, {}, "헤더가 없으면 빈 객체");
  assert.equal(s.availableAt, null, "앞 광고 시각이 없으면 null");
});

test("스트림: 응답에 주소가 없으면 stream-failed(무엇이 왔는지 담는다), 빈 주소로 호출하면 내부 오류, yt-dlp가 실패하면 예외를 던진다", async () => {
  const url = "https://www.youtube.com/watch?v=iiiiiiiiiii";
  const thrown = (p: Promise<unknown>) =>
    p.then(
      () => assert.fail("예외를 던져야 한다"),
      (e: unknown) => [codeOf(e), messageOf(e)],
    );
  respond = () => video("iiiiiiiiiii");
  assert.deepEqual(await thrown(youtubeSource.getStream(url, { fresh: true })), ["stream-failed", "유튜브 재생용 스트림: yt-dlp 응답에 스트림 URL이 없음 | _type=없음"]);
  respond = () => "ERROR 아닌 글자";
  assert.deepEqual(await thrown(youtubeSource.getStream(url, { fresh: true })), ["stream-failed", `유튜브 재생용 스트림: yt-dlp 출력이 JSON 객체가 아님 | 타입=string, 길이=${"ERROR 아닌 글자".length}`]);
  await assert.rejects(youtubeSource.getStream(""), (e) => messageOf(e) === "유튜브 재생용 스트림: 빈 URL로 호출됨");
  respond = () => ({ fail: "ERROR: [youtube] iiiiiiiiiii: Video unavailable" });
  await assert.rejects(youtubeSource.getStream("https://www.youtube.com/watch?v=iiiiiiiiiii"), /Video unavailable/);
});

// ── 재생목록 ──────────────────────────────────────────────────────────

test("재생목록: 필요한 구간만 받고, 영상 자체에서 확인해 둔 제목이 있으면 그것을 쓴다", async () => {
  audioCache.recordDownloadStart("yt:jjjjjjjjjjj", { title: "t" });
  trackLookup.recordTrackLookup({ requestKey: "https://www.youtube.com/watch?v=jjjjjjjjjjj", pageUrl: "https://www.youtube.com/watch?v=jjjjjjjjjjj", audioUrl: "https://www.youtube.com/watch?v=jjjjjjjjjjj", platform: "youtube", title: "확인된 제목", artist: "가수" }, { verified: true });
  respond = () => ({ title: "목록", playlist_count: 57, entries: [video("jjjjjjjjjjj", { title: "재생목록이 준 낡은 제목" }), { id: "kkkkkkkkkkk", title: "주소만" }, null] });

  const list = await youtubeSource.getPlaylist("https://www.youtube.com/playlist?list=PL1", { offset: 20, limit: 10 });
  assert.ok(list);

  assert.equal(calls[0].flags.playlistItems, "21:30");
  assert.equal(calls[0].flags.flatPlaylist, true);
  assert.deepEqual(
    list.tracks.map((t) => [t.title, t.pageUrl]),
    [
      ["확인된 제목", "https://www.youtube.com/watch?v=jjjjjjjjjjj"],
      ["주소만", "https://www.youtube.com/watch?v=kkkkkkkkkkk"],
    ],
  );
  assert.deepEqual({ title: list.title, total: list.total, nextOffset: list.nextOffset, platform: list.platform }, { title: "목록", total: 57, nextOffset: 23, platform: "youtube" });
});

test("재생목록: 끝이 없는 믹스는 total이 null", async () => {
  respond = () => ({ title: "믹스", entries: [video("lllllllllll")] });
  const list = await youtubeSource.getPlaylist("https://www.youtube.com/watch?v=lllllllllll&list=RDlllllllllll");
  assert.equal(list?.total, null);
});

test("재생목록: 항목이 없으면 null, 목록을 받지 못하면 원인을 단 채로 예외를 던진다", async () => {
  respond = () => ({ title: "빈 목록", entries: [] });
  assert.equal(await youtubeSource.getPlaylist("https://www.youtube.com/playlist?list=PL2"), null);
  respond = () => ({ fail: "ERROR: [youtube:tab] PL3: This playlist is private" });
  await assert.rejects(youtubeSource.getPlaylist("https://www.youtube.com/playlist?list=PL3"), (e) => codeOf(e) === "unavailable-playlist");
});

// 목록 조회 실패를 null로 뭉개면 없는 목록도 "믹스라서 못 쓴다"로 알리게 된다
test("자동재생 재생목록 소스: 목록을 못 받으면 그 원인, 곡 수를 모르는 목록(믹스)만 믹스 안내", async () => {
  const playlists = await import("../../src/autoplay/sources/playlists.ts");
  const url = "https://www.youtube.com/playlist?list=PLzzz";
  respond = () => ({ fail: "ERROR: [youtube:tab] PLzzz: The playlist does not exist." });
  await assert.rejects(playlists.youtube({ type: "playlist", url }), (e) => codeOf(e) === "unavailable-playlist");
  respond = () => ({ title: "믹스", entries: [video("mmmmmmmmmmm")], playlist_count: null });
  await assert.rejects(playlists.youtube({ type: "playlist", url }), /유튜브 믹스는 소스로 쓸 수 없음/);
});

// ── 다시 받기 ─────────────────────────────────────────────────────────

// yt-dlp 실행(run)을 감싸 재요청으로 호출했는지 적는다
function retrySpy() {
  const retries: boolean[] = [];
  const exec: RunYtDlp = (url, flags, opts) => {
    retries.push(opts?.retry === true);
    return runYtDlp(url, flags, opts);
  };
  return { exec, retries };
}

test("미디어 주소가 어긋나면(403) 잠깐 뒤 한 번 더 받는다", async () => {
  let n = 0;
  respond = () => (++n === 1 ? { fail: "ERROR: unable to download video data: HTTP Error 403: Forbidden" } : { ...video("mmmmmmmmmmm"), url: "https://rr1.googlevideo.com/v" });

  const { exec, retries } = retrySpy();
  const s = await youtubeSource.getStream("https://www.youtube.com/watch?v=mmmmmmmmmmm", { exec });

  assert.equal(calls.length, 2);
  assert.equal(s.url, "https://rr1.googlevideo.com/v");
  assert.deepEqual(retries, [false, true], "다시 받기는 yt-dlp 줄의 맨 앞에 선다");
});

test("클라이언트를 바꾼 시도와 기본값 마지막 시도는 다시 묻기로 호출한다", async () => {
  playerClients.order = ["web_embedded", "mweb"];
  try {
    respond = () => ({ fail: "ERROR: [youtube] ccccccccccc: Requested format is not available" });
    const { exec, retries } = retrySpy();
    await assert.rejects(youtubeSource.getStream("https://www.youtube.com/watch?v=ccccccccccc", { exec }));
    assert.deepEqual(
      calls.map((c, i) => [c.flags.extractorArgs ?? null, retries[i]]),
      [
        ["youtube:player_client=web_embedded", false],
        ["youtube:player_client=mweb", true],
        [null, true],
      ],
    );
  } finally {
    playerClients.order = [];
  }
});

test("영상이 없는 것은 다시 받지 않는다", async () => {
  respond = () => ({ fail: "ERROR: [youtube] nnnnnnnnnnn: Video unavailable" });
  await assert.rejects(youtubeSource.getStream("https://www.youtube.com/watch?v=nnnnnnnnnnn"));
  assert.equal(calls.length, 1);
});

// ── 받아 둔 영상 정보를 다시 쓰기 ─────────────────────────────────────

// 만료가 넉넉한 주소를 준다(영상 정보에 선택한 포맷이 담긴 모양)
const lasting = (id: string, expireIn = 6 * 3600) => ({ ...video(id), url: `https://rr1.googlevideo.com/videoplayback?id=${id}&expire=${Math.floor(Date.now() / 1000) + expireIn}`, format_id: "251", protocol: "https", formats: [{ format_id: "251", acodec: "opus", vcodec: "none" }] });

test("곡 정보 뒤의 재생 주소는 yt-dlp를 실행하지 않는다. 서술자는 추출한 것과 같고 다시 쓴 표시만 다르다", async () => {
  // 두 번 추출해도 같은 답(호출할 때마다 계산하면 초 경계에서 만료 시각이 달라진다)
  const answer = lasting("rrrrrrrrrrr");
  respond = () => answer;
  await youtubeSource.getInfo("https://www.youtube.com/watch?v=rrrrrrrrrrr");
  const again = await youtubeSource.getStream("https://www.youtube.com/watch?v=rrrrrrrrrrr");
  assert.equal(calls.length, 1);
  assert.equal(again.reused, true);
  const fresh = await youtubeSource.getStream("https://www.youtube.com/watch?v=rrrrrrrrrrr", { fresh: true });
  assert.equal(calls.length, 2, "fresh는 받아 둔 것을 읽지 않는다");
  assert.deepEqual({ ...again, reused: false }, fresh);
});

test("곡을 다 받기 전에 만료될 주소, fresh로 받은 것은 다시 쓰지 않는다", async () => {
  respond = () => lasting("sssssssssss", 200 + 30);
  await youtubeSource.getStream("https://www.youtube.com/watch?v=sssssssssss");
  await youtubeSource.getStream("https://www.youtube.com/watch?v=sssssssssss");
  assert.equal(calls.length, 2, "200초 곡에 230초 남은 주소");
  respond = () => lasting("ttttttttttt");
  await youtubeSource.getStream("https://www.youtube.com/watch?v=ttttttttttt", { fresh: true });
  await youtubeSource.getStream("https://www.youtube.com/watch?v=ttttttttttt");
  assert.equal(calls.length, 4, "fresh는 캐시하지도 않는다");
});

test("fresh로 받으면 받아 둔 정보를 버린다. 남기면 다음 열기가 같은 막힌 정보를 다시 꺼낸다", async () => {
  respond = () => lasting("uuuuuuuuuuu");
  await youtubeSource.getInfo("https://www.youtube.com/watch?v=uuuuuuuuuuu");
  await youtubeSource.getStream("https://www.youtube.com/watch?v=uuuuuuuuuuu", { fresh: true });
  const after = await youtubeSource.getStream("https://www.youtube.com/watch?v=uuuuuuuuuuu");
  assert.equal(calls.length, 3, "버렸으니 다시 추출한다");
  assert.equal(after.reused, false);
});

// 다운로드: 받는 쪽이 주는 옵션과, 실행을 적는 가짜
function downloadRig(fail: ((url: string) => YtDlpError | null) | null = null) {
  const dir = fs.mkdtempSync(path.join(TMP, "dl-"));
  const output = path.join(dir, "k.tmp-1-ab.opus");
  const ran: Array<{ url: string; flags: YtDlpFlags; loaded: unknown }> = [];
  const exec: RunYtDlp = async (url, flags = {}) => {
    const loaded = flags.loadInfoJson ? JSON.parse(fs.readFileSync(flags.loadInfoJson, "utf8")) : null;
    ran.push({ url, flags, loaded });
    const error = fail?.(url);
    if (error) throw error;
    return {};
  };
  const build = () => ({ output, writeInfoJson: true, cookies: "jar", extractAudio: true });
  return { dir, output, ran, exec, build };
}

test("다운로드: 받아 둔 정보가 있으면 빈 주소, loadInfoJson으로 한 번(쿠키 없이), 끝나면 지운다", async () => {
  respond = () => lasting("uuuuuuuuuuu");
  await youtubeSource.getStream("https://www.youtube.com/watch?v=uuuuuuuuuuu");
  const { dir, ran, exec, build } = downloadRig();
  await youtubeSource.downloadAudio("https://www.youtube.com/watch?v=uuuuuuuuuuu", build, exec);
  assert.equal(ran.length, 1);
  assert.equal(ran[0].url, "");
  assert.equal(ran[0].flags.cookies, undefined);
  assert.equal(path.dirname(ran[0].flags.loadInfoJson!), dir, "출력 묶음 안");
  assert.match(path.basename(ran[0].flags.loadInfoJson!), /^k\.tmp-1-ab\.load\.json$/);
  assert.equal((ran[0].loaded as { id: string }).id, "uuuuuuuuuuu");
  assert.deepEqual(fs.readdirSync(dir), [], "불러올 파일이 남지 않는다");
  assert.equal(recall("uuuuuuuuuuu"), null, "받은 곡은 지운다");
});

test("다운로드: 받기가 실패하면 받다 만 파일을 지우고 추출부터 받는다. 그 밖의 실패는 그대로 던진다", async () => {
  respond = () => lasting("vvvvvvvvvvv");
  await youtubeSource.getStream("https://www.youtube.com/watch?v=vvvvvvvvvvv");
  const stale = downloadRig((url) => (url ? null : Object.assign(new Error("ERROR: unable to download video data: HTTP Error 403: Forbidden"), { code: "stale-media" })));
  fs.writeFileSync(path.join(stale.dir, "k.tmp-1-ab.webm.part"), "half");
  await youtubeSource.downloadAudio("https://www.youtube.com/watch?v=vvvvvvvvvvv", stale.build, stale.exec);
  assert.deepEqual(
    stale.ran.map((r) => r.url),
    ["", "https://www.youtube.com/watch?v=vvvvvvvvvvv"],
  );
  assert.equal(fs.existsSync(path.join(stale.dir, "k.tmp-1-ab.webm.part")), false, "받다 만 파일을 지웠다");

  await youtubeSource.getStream("https://www.youtube.com/watch?v=vvvvvvvvvvv");
  const broken = downloadRig(() => Object.assign(new Error("ERROR: Postprocessing: Conversion failed!"), { code: "stream-failed" }));
  await assert.rejects(youtubeSource.downloadAudio("https://www.youtube.com/watch?v=vvvvvvvvvvv", broken.build, broken.exec), /Conversion failed/);
  assert.equal(broken.ran.length, 1, "변환 실패는 다시 받지 않는다");
  assert.equal(recall("vvvvvvvvvvv"), null, "실패해도 지운다");
});

test("다운로드: 받아 둔 정보가 없으면 추출부터(지금 길)", async () => {
  const { ran, exec, build } = downloadRig();
  await youtubeSource.downloadAudio("https://www.youtube.com/watch?v=wwwwwwwwwww", build, exec);
  assert.deepEqual(
    ran.map((r) => [r.url, r.flags.loadInfoJson ?? null]),
    [["https://www.youtube.com/watch?v=wwwwwwwwwww", null]],
  );
});

test("다운로드의 낡은 주소 다시 받기는 받다 만 파일을 지우고 다시 받는다(포맷이 바뀌면 이어 붙인 파일이 깨진다)", async () => {
  let n = 0;
  const { dir, ran, exec, build } = downloadRig(() => (++n === 1 ? Object.assign(new Error("ERROR: unable to download video data: HTTP Error 403: Forbidden"), { stderr: "ERROR: unable to download video data: HTTP Error 403: Forbidden" }) : null));
  fs.writeFileSync(path.join(dir, "k.tmp-1-ab.webm.part"), "half");
  await youtubeSource.runYtDlp("https://www.youtube.com/watch?v=xxxxxxxxxxx", build, exec);
  assert.equal(ran.length, 2);
  assert.equal(fs.existsSync(path.join(dir, "k.tmp-1-ab.webm.part")), false);
});

const MEDIA_403 = "ERROR: unable to download video data: HTTP Error 403: Forbidden";
const refused = (stderr = MEDIA_403) => Object.assign(new Error(stderr), { stderr });
// 실행마다 넘긴 클라이언트 이름(기본값 시도는 null)
const clientsOf = (ran: Array<{ flags: YtDlpFlags }>) =>
  ran.map(
    (r) =>
      [r.flags.extractorArgs ?? []]
        .flat()
        .find((a) => a.startsWith("youtube:player_client="))
        ?.split("=")[1] ?? null,
  );
async function withOrder(order: string[], run: () => Promise<void>) {
  playerClients.order = order;
  playerClients.history.clear();
  try {
    await run();
  } finally {
    playerClients.order = [];
    playerClients.history.clear();
    playerClients.excluded.clear();
  }
}

test("다운로드: 미디어 주소가 막히면(403) 같은 클라이언트로 다시 받고, 풀리면 실패로 세지 않는다", () =>
  withOrder(["visionos", "mweb"], async () => {
    let n = 0;
    const { dir, ran, exec, build } = downloadRig(() => (++n < 3 ? refused() : null));
    fs.writeFileSync(path.join(dir, "k.tmp-1-ab.webm.part"), "half");
    await youtubeSource.runYtDlp("https://www.youtube.com/watch?v=aaaaaaaaaa1", build, exec);
    assert.deepEqual(clientsOf(ran), ["visionos", "visionos", "visionos"]);
    assert.deepEqual(playerClients.history.get("visionos"), ["ok"]);
    assert.equal(fs.existsSync(path.join(dir, "k.tmp-1-ab.webm.part")), false, "다운로드하다 만 파일을 삭제했다");
  }));

test("다운로드: 세 번 모두 막히면 실패 한 번으로 세고 다음 클라이언트로 간다", () =>
  withOrder(["visionos", "mweb"], async () => {
    let n = 0;
    const { ran, exec, build } = downloadRig(() => (++n <= 3 ? refused() : null));
    await youtubeSource.runYtDlp("https://www.youtube.com/watch?v=aaaaaaaaaa2", build, exec);
    assert.deepEqual(clientsOf(ran), ["visionos", "visionos", "visionos", "mweb"]);
    assert.deepEqual(playerClients.history.get("visionos"), ["ng"]);
    assert.equal(asText(faultReason(refused())), "HTTP 403 응답", "로그에 남기는 실패 원인");
  }));

test("다운로드: 요청 제한(429)과 추출 단계의 403은 같은 클라이언트로 되풀이하지 않는다", () =>
  withOrder(["visionos", "mweb"], async () => {
    for (const said of ["ERROR: unable to download video data: HTTP Error 429: Too Many Requests", "ERROR: [youtube] aaaaaaaaaa3: Unable to download API page: HTTP Error 403: Forbidden"]) {
      let n = 0;
      const { ran, exec, build } = downloadRig(() => (++n === 1 ? refused(said) : null));
      await youtubeSource.runYtDlp("https://www.youtube.com/watch?v=aaaaaaaaaa3", build, exec);
      assert.deepEqual(clientsOf(ran), ["visionos", "mweb"], said);
    }
  }));

test("다운로드를 다른 클라이언트로 다시 받기 전에도 받다 만 파일을 지운다", async () => {
  playerClients.order = ["web_embedded", "mweb"];
  try {
    const seen: boolean[] = [];
    const { dir, exec, build } = downloadRig(() => {
      seen.push(fs.existsSync(path.join(dir, "k.tmp-1-ab.webm.part")));
      fs.writeFileSync(path.join(dir, "k.tmp-1-ab.webm.part"), "half");
      return Object.assign(new Error("ERROR: Requested format is not available"), { stderr: "ERROR: Requested format is not available" });
    });
    await assert.rejects(youtubeSource.runYtDlp("https://www.youtube.com/watch?v=yyyyyyyyyyy", build, exec));
    assert.deepEqual(seen, [false, false, false], "시도마다 받다 만 파일 없이 시작한다");
  } finally {
    playerClients.order = [];
  }
});

// ── 오디오 전용 포맷 선택 ───────────────────────────────────────────

// 선택한 포맷만 다른 영상 정보(영상이 섞인 것, 오디오 전용)
const picked = (id: string, formatId: string, vcodec: string, extra: Record<string, unknown> = {}) => ({ ...video(id), format_id: formatId, vcodec, acodec: "mp4a.40.2", url: `https://rr1.googlevideo.com/${formatId}`, ...extra });

test("정보 추출: 클라이언트가 영상이 섞인 포맷만 주면 다음 클라이언트로 간다. 마지막 시도는 무엇이든 받되 작은 영상부터", async () => {
  playerClients.order = ["web_embedded", "mweb"];
  try {
    respond = (_url, flags) => (flags.extractorArgs ? picked("sssssssssss", "96", "avc1.640028") : picked("sssssssssss", "18", "avc1.42001E"));
    const info = await youtubeSource.getInfo("https://www.youtube.com/watch?v=sssssssssss");
    assert.equal(info.title, "영상 sssssssssss");
    assert.deepEqual(
      calls.map((c) => [c.flags.extractorArgs ?? null, c.flags.format, c.flags.formatSort ?? null]),
      [
        ["youtube:player_client=web_embedded", "bestaudio/best", null],
        ["youtube:player_client=mweb", "bestaudio/best", null],
        [null, "bestaudio/best", ["res:360"]],
      ],
    );
  } finally {
    playerClients.order = [];
  }
});

test("정보 추출: 오디오 전용을 주는 클라이언트에서 끝난다. 라이브는 영상이 섞여도 받는다", async () => {
  playerClients.order = ["visionos", "mweb"];
  try {
    respond = () => picked("aaaaaaaaaaa", "251", "none");
    await youtubeSource.getInfo("https://www.youtube.com/watch?v=aaaaaaaaaaa");
    assert.equal(calls.length, 1);

    calls.length = 0;
    respond = () => picked("lllllllllll", "95", "avc1.4D401F", { is_live: true, live_status: "is_live" });
    await youtubeSource.getInfo("https://www.youtube.com/watch?v=lllllllllll");
    assert.equal(calls.length, 1);
  } finally {
    playerClients.order = [];
  }
});

test("다운로드: 클라이언트 시도는 오디오 전용만 고르고, 마지막 시도는 작은 영상부터", async () => {
  playerClients.order = ["web_embedded"];
  try {
    const { ran, exec } = downloadRig(() => Object.assign(new Error("ERROR: Requested format is not available"), { stderr: "ERROR: Requested format is not available" }));
    const build = () => ({ output: path.join(TMP, "f.tmp-1-ab.opus"), format: youtubeSource.AUDIO_FORMAT, extractAudio: true });
    await assert.rejects(youtubeSource.runYtDlp("https://www.youtube.com/watch?v=ddddddddddd", build, exec));
    assert.deepEqual(
      ran.map((r) => [r.flags.format, r.flags.formatSort ?? null]),
      [
        ["bestaudio", null],
        ["bestaudio/best", ["res:360"]],
      ],
    );
  } finally {
    playerClients.order = [];
  }
});

test("쿠키 시도: 쿠키를 못 받아 건너뛴 클라이언트는 다음으로 간다(실패로 세지 않는다). 쿠키 시도는 무엇이든 받는다", async () => {
  playerClients.order = ["visionos", "web_embedded"];
  playerClients.history.clear();
  try {
    const { ran, exec } = downloadRig(() => (ran.length === 1 ? Object.assign(new Error("skipped"), { stderr: 'WARNING: [youtube] Skipping client "visionos" since it does not support cookies\nERROR: Requested format is not available' }) : null));
    const build = () => ({ output: path.join(TMP, "c.tmp-1-ab.opus"), format: youtubeSource.AUDIO_FORMAT, cookies: "jar" });
    await youtubeSource._runWithClients("https://www.youtube.com/watch?v=kkkkkkkkkkk", build, true, exec);
    assert.deepEqual(
      ran.map((r) => [r.flags.extractorArgs, r.flags.format, r.flags.formatSort ?? null]),
      [
        ["youtube:player_client=visionos", "bestaudio/best", ["res:360"]],
        ["youtube:player_client=web_embedded", "bestaudio/best", ["res:360"]],
      ],
    );
    assert.equal(playerClients.history.get("visionos"), undefined, "건너뛴 클라이언트는 기록하지 않는다");
  } finally {
    playerClients.order = [];
  }
});
