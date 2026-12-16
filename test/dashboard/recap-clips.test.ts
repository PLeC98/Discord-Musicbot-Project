// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/dashboard/recap-clips.ts: 리캡 소리 구간의 표는 해당 사용자, 그 항목, 그 시간에만 쓰이고, 캐시 파일이 있는 곡에만 붙으며, 실제로 나오는 곡의 이름을 담는다. 구간은 캐시 파일에서 30초를 잘라 AAC로 준다.
// 한 사람이 자르기 줄을 붙잡지 못한다

import fs from "node:fs";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { openTempStore } from "../helpers/temp-store.ts";
import * as secrets from "../../src/store/secrets.ts";
import * as audioCache from "../../src/store/audio-cache.ts";
import { newSecretsKey } from "../../src/rules/secrets-key.ts";
import { _cutWith, clipOf, clipTokens, readToken, tokenOf, CLIP_SEC } from "../../src/dashboard/recap-clips.ts";
import { runFfmpeg } from "../../src/media/ffmpeg/job.ts";
import { ffmpegPath } from "../../src/media/ffmpeg/path.ts";
import type { Recap, RecapEntry } from "../../src/rules/listening-recap.ts";

const store = openTempStore("recap-clips-");
secrets._useKey(newSecretsKey());
// 테스트가 보는 것은 자른 결과다. 전체 테스트 실행 중에는 시스템이 몇 초씩 멈춰 봇의 상한(15초)을 넘길 때가 있어 상한을 넉넉히 둔다
_cutWith({ lowPriority: false, timeoutMs: 120_000 });
after(() => {
  _cutWith(null);
  secrets._useKey();
  store.close();
});

// 자르기 결과를 실패 메시지에 적는다(null 은 자르지 못함, "busy" 는 줄이 참)
const shapeOf = (clip: unknown) => (clip instanceof Buffer ? `Buffer(${clip.length})` : JSON.stringify(clip));

const hasFfmpeg = (() => {
  try {
    return Boolean(ffmpegPath());
  } catch {
    return false;
  }
})();

const entry = (key: string, keys: string[]): RecapEntry => ({ key, keys, title: key, artists: [], uploader: null, thumbnail: null, plays: 3, heardMs: 600_000, confirmed: true }) as unknown as RecapEntry;
const recapOf = (entries: RecapEntry[]): Recap => ({ version: 2, opened: true, heardMs: 1, needMs: 0, chapters: [{ kind: "songs", cards: [{ kind: "songs", entries: entries.map((e) => ({ ...e, move: null })) }] }] }) as unknown as Recap;

async function seed(key: string, seconds: number) {
  fs.mkdirSync(audioCache.cacheDir(), { recursive: true });
  const file = audioCache.getFilePath(key);
  const made = await runFfmpeg(["-v", "error", "-y", "-f", "lavfi", "-i", `sine=frequency=440:duration=${seconds}`, "-c:a", "libopus", "-b:a", "64k", "-f", "ogg", file]);
  assert.equal(made.code, 0, made.stderr);
  audioCache.recordDownloadStart(key, { title: key });
  audioCache.recordDownloadComplete(key, file, fs.statSync(file).size, { title: key });
  store.db().prepare("UPDATE audio_cache SET duration_sec = ? WHERE audio_key = ?").run(seconds, key);
}

test("표는 받은 사람, 그 항목에만 쓰이고, 고쳤거나 끝났으면 거절한다", () => {
  const now = 1_000_000;
  const token = tokenOf("u1", "yt:abc", now);
  assert.equal(readToken(token, "u1", now + 1000), "yt:abc");
  assert.equal(readToken(token, "u2", now + 1000), null, "다른 사람");
  assert.equal(readToken(token, "u1", now + 3 * 60 * 60 * 1000), null, "끝난 표");
  const [body, mac] = token.split(".");
  const forged = Buffer.from(JSON.stringify({ u: "u1", k: "yt:other", e: now + 10_000 })).toString("base64url");
  assert.equal(readToken(`${forged}.${mac}`, "u1", now), null, "다른 항목으로 바꾼 표");
  assert.equal(readToken(`${body}.${"A".repeat(mac?.length ?? 0)}`, "u1", now), null, "서명을 바꾼 표");
  assert.equal(readToken("말이 안 되는 표", "u1", now), null);
});

// 소리 파일 없이 캐시 행만 둔다(표 붙이기는 행만 본다)
function cachedRow(key: string) {
  fs.mkdirSync(audioCache.cacheDir(), { recursive: true });
  const file = audioCache.getFilePath(key);
  fs.writeFileSync(file, "");
  audioCache.recordDownloadStart(key, { title: key });
  audioCache.recordDownloadComplete(key, file, 1, { title: key });
}

test("가수 줄은 다른 줄이 쓰지 않은 곡을 받고, 1위 곡의 재생 항목은 1위 곡 줄에만 간다", () => {
  for (const key of ["yt:top", "yt:second", "yt:third"]) cachedRow(key);
  const top = entry("song:top", ["yt:top"]);
  const second = entry("song:second", ["yt:second"]);
  const artistA = entry("artist:a", ["yt:top", "yt:second", "yt:third"]);
  const artistB = entry("artist:b", ["yt:top"]);
  const recap = {
    version: 2,
    opened: true,
    heardMs: 1,
    needMs: 0,
    chapters: [
      {
        kind: "artists",
        cards: [
          { kind: "topArtist", entry: artistA, share: 0.5, topMonths: null, calendar: null },
          { kind: "artists", entries: [{ ...artistB, move: null }] },
        ],
      },
      {
        kind: "songs",
        cards: [
          { kind: "topSong", entry: top, share: 0.3, bestDay: null },
          { kind: "songs", entries: [top, second].map((e) => ({ ...e, move: null })) },
        ],
      },
    ],
  } as unknown as Recap;
  const keys = Object.fromEntries(Object.entries(clipTokens("u1", recap)).map(([k, c]) => [k, readToken(c.token, "u1")]));
  assert.equal(keys["song:top"], "yt:top");
  assert.equal(keys["song:second"], "yt:second");
  assert.equal(keys["artist:a"], "yt:third", "곡 줄이 쓰지 않은 그 가수의 곡");
  assert.equal(keys["artist:b"], undefined, "1위 곡밖에 없는 가수 줄은 소리가 없다");
  const clips = clipTokens("u1", recap);
  assert.equal(clips["song:second"]?.title, "song:second", "곡 줄의 소리는 그 곡의 이름을 담는다");
  assert.notEqual(clips["artist:a"]?.title, "artist:a", "가수 줄은 가수 이름이 아니라 고른 곡의 이름을 담는다");
  // 이야기 화면의 더한 집계가 가리키는 곡도 같은 규칙: 카드에 없는 곡은 표를 받고, 1위 곡의 재생 항목은 받지 못한다
  cachedRow("yt:wall");
  const more = Object.fromEntries(Object.entries(clipTokens("u1", recap, { "song:wall": ["yt:wall"], "song:top-again": ["yt:top"] })).map(([k, c]) => [k, readToken(c.token, "u1")]));
  assert.equal(more["song:wall"], "yt:wall");
  assert.equal(more["song:top-again"], undefined);
  assert.equal(more["song:top"], "yt:top");
});

test("캐시 파일이 있는 곡에만 표를 붙이고, 30초를 잘라 AAC 로 준다", { skip: hasFfmpeg ? false : "ffmpeg 바이너리 없음" }, async () => {
  await seed("yt:cached1", 90);
  const tokens = clipTokens("u1", recapOf([entry("song:a", ["yt:missing", "yt:cached1"]), entry("song:b", ["yt:nothing"])]));
  assert.deepEqual(Object.keys(tokens), ["song:a"], "캐시가 없는 곡은 빠진다");
  const key = readToken(tokens["song:a"]!.token, "u1");
  assert.equal(key, "yt:cached1", "그 줄에서 캐시 파일이 있는 키");

  const clip = await clipOf("yt:cached1", "u1");
  assert.ok(clip instanceof Buffer && clip.length > 1000, `자르기 결과: ${shapeOf(clip)}`);
  assert.equal((clip[0] as number) & 0xff, 0xff, "ADTS 동기 바이트로 시작한다");
  // 8kHz 모노 16비트로 풀어 길이를 잰다
  const pcm = await runFfmpeg(["-v", "error", "-f", "aac", "-i", "pipe:0", "-ac", "1", "-ar", "8000", "-f", "s16le", "pipe:1"], { input: clip });
  const seconds = pcm.output.length / 2 / 8000;
  assert.ok(Math.abs(seconds - CLIP_SEC) < 0.5, `${seconds}초`);
  assert.equal(await clipOf("yt:nothing", "u1"), null, "캐시 파일이 없으면 없다");
});

test("한 사람이 동시에 기다리는 자르기는 둘까지, 셋째는 busy(같은 곡은 하나로 묶여 세지 않는다)", { skip: hasFfmpeg ? false : "ffmpeg 바이너리 없음" }, async () => {
  await Promise.all([seed("yt:busy1", 40), seed("yt:busy2", 40), seed("yt:busy3", 40)]);
  const first = clipOf("yt:busy1", "u9");
  const again = clipOf("yt:busy1", "u9");
  const second = clipOf("yt:busy2", "u9");
  assert.equal(await clipOf("yt:busy3", "u9"), "busy");
  const other = clipOf("yt:busy3", "u8");
  assert.equal(first, again, "같은 곡은 같은 자르기를 기다린다");
  // 기다리는 자르기 수의 제한만 본다(자른 결과는 앞 테스트가 본다)
  const done = await Promise.all([first, second, other]);
  assert.ok(
    done.every((c) => c !== "busy"),
    `다른 사람의 자르기는 막히지 않는다: first, second, other = ${done.map(shapeOf).join(", ")}`,
  );
});
