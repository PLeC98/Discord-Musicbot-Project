// src/dashboard/recap-clips.ts: 리캡 소리 구간의 표는 그 사람, 그 항목, 그 시간에만 쓰이고, 캐시 파일이 있는 곡에만 붙으며, 구간은 캐시 파일에서 30초를 잘라 AAC로 준다.
// 한 사람이 자르기 줄을 붙잡지 못한다

import fs from "node:fs";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { openTempStore } from "../helpers/temp-store.ts";
import * as secrets from "../../src/store/secrets.ts";
import * as audioCache from "../../src/store/audio-cache.ts";
import { newSecretsKey } from "../../src/rules/secrets-key.ts";
import { clipOf, clipTokens, readToken, tokenOf, CLIP_SEC } from "../../src/dashboard/recap-clips.ts";
import { runFfmpeg } from "../../src/media/ffmpeg/job.ts";
import { ffmpegPath } from "../../src/media/ffmpeg/path.ts";
import type { Recap, RecapEntry } from "../../src/rules/listening-recap.ts";

const store = openTempStore("recap-clips-");
secrets._useKey(newSecretsKey());
after(() => {
  secrets._useKey();
  store.close();
});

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

test("캐시 파일이 있는 곡에만 표를 붙이고, 30초를 잘라 AAC 로 준다", { skip: hasFfmpeg ? false : "ffmpeg 바이너리 없음" }, async () => {
  await seed("yt:cached1", 90);
  const tokens = clipTokens("u1", recapOf([entry("song:a", ["yt:missing", "yt:cached1"]), entry("song:b", ["yt:nothing"])]));
  assert.deepEqual(Object.keys(tokens), ["song:a"], "캐시가 없는 곡은 빠진다");
  const key = readToken(tokens["song:a"] as string, "u1");
  assert.equal(key, "yt:cached1", "그 줄에서 캐시 파일이 있는 키");

  const clip = await clipOf("yt:cached1", "u1");
  assert.ok(clip instanceof Buffer && clip.length > 1000);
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
  const done = await Promise.all([first, again, second, other]);
  assert.ok(
    done.every((c) => c instanceof Buffer),
    "다른 사람의 자르기는 막히지 않는다",
  );
});
