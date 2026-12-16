// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 리캡 이야기 모드에 까는 곡 소리 구간. 리캡 응답을 만들 때 해당 사용자의 리캡에 든 곡 중 지금 캐시 파일이 있는 것에만 해당 사용자 전용 표(서명)를 붙이고,
// 표를 받으면 캐시 파일에서 곡의 가운데쯤을 잘라 봇과 같은 음량 정규화를 걸어 AAC(ADTS)로 준다. 캐시 파일만 읽고 요청으로 원본을 받게 하지 않는다.
// 리캡 값(연간 리캡 저장, 디스코드가 함께 쓴다)에는 표를 넣지 않는다

import crypto from "node:crypto";
import * as audioCache from "../store/audio-cache.ts";
import * as loudness from "../store/loudness.ts";
import { itemBriefOf } from "../store/listening.ts";
import { trackInfoOf } from "../store/track-info.ts";
import { clipSecret } from "../store/secrets.ts";
import { fixedGainOf } from "../player/gain-control.ts";
import { runFfmpeg } from "../media/ffmpeg/job.ts";
import { CACHE_FORMATS, inputFilter } from "../media/ffmpeg/input-filter.ts";
import { messageOf } from "../infra/error-text.ts";
import type { Recap, RecapEntry } from "../rules/listening-recap.ts";
import type { RecapClip } from "./contract/guilds.ts";
import logger from "../infra/log/logger.ts";
import { L } from "../infra/log/text.ts";
const log = logger.child({ category: "dashboard" });

/** 구간 길이(초) */
const CLIP_SEC = 30;
/** 곡의 어디서 시작하나(길이에 대한 비율). 도입부를 지나 곡의 얼굴이 나오는 즈음 */
const CLIP_AT = 0.35;
/** 표가 쓰일 수 있는 시간(ms). 리캡을 다시 불러오면 새 표를 받는다 */
const TOKEN_MS = 2 * 60 * 60 * 1000;
/** 만든 구간을 메모리에 두는 수(한 구간 약 600KB) */
const KEEP = 40;
/** 한 항목에서 캐시 파일을 찾아보는 재생 항목 키의 수(가수 줄은 그 가수의 곡 키가 많다) */
const KEYS_TRIED = 10;
/** 자르기 한 번의 제한 시간(ms) */
const CUT_TIMEOUT_MS = 15_000;
// 자르기는 봇에게 양보하는 낮은 우선순위로 돈다. 테스트만 바꾼다(전체 테스트 실행 중에는 시스템이 몇 초씩 멈춰 자르기가 15초를 넘길 때가 있다)
let cutOptions = { lowPriority: true, timeoutMs: CUT_TIMEOUT_MS };

const sign = (body: string) => crypto.createHmac("sha256", clipSecret()).update(body).digest("base64url");

/** userId에게만 쓸 수 있는 표. itemKey: 캐시 파일이 있는 재생 항목 키 */
function tokenOf(userId: string, itemKey: string, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ u: userId, k: itemKey, e: now + TOKEN_MS })).toString("base64url");
  return `${body}.${sign(body)}`;
}

/** 표를 확인해 재생 항목 키를 반환한다. 서명이 틀렸거나, 다른 사람의 것이거나, 끝났으면 null */
function readToken(token: string, userId: string, now = Date.now()): string | null {
  const [body, mac] = token.split(".");
  if (!body || !mac) return null;
  const want = Buffer.from(sign(body));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
  try {
    const { u, k, e } = JSON.parse(Buffer.from(body, "base64url").toString()) as { u?: unknown; k?: unknown; e?: unknown };
    return u === userId && typeof k === "string" && typeof e === "number" && e > now ? k : null;
  } catch {
    return null;
  }
}

const ARTIST_CARDS = new Set(["topArtist", "artists", "newArtists"]);

// 리캡에 나오는 곡과 가수 줄(소리를 깔 수 있는 것). 가수 줄은 뒤에: 곡 줄이 자기 곡을 먼저 가져가고 가수 줄은 남은 곡을 받는다
function entriesOf(recap: Recap): RecapEntry[] {
  const songs: RecapEntry[] = [];
  const artists: RecapEntry[] = [];
  for (const card of recap.chapters.flatMap((c) => c.cards)) {
    const into = ARTIST_CARDS.has(card.kind) ? artists : songs;
    if (card.kind === "topSong" || card.kind === "topArtist") into.push(card.entry);
    else if (card.kind === "total" && card.first) into.push(card.first.entry);
    else if (card.kind === "busiest" && card.song) into.push(card.song);
    else if (card.kind === "awards") into.push(...card.awards.map((a) => a.entry));
    else if (card.kind === "summary") into.push(...[card.topSong, card.topArtist].filter((e): e is RecapEntry => e !== null));
    else if ("entries" in card && Array.isArray(card.entries)) into.push(...(card.entries as RecapEntry[]).filter((e) => Array.isArray(e.keys)));
  }
  return [...songs, ...artists];
}

/**
 * 리캡의 줄 키마다 userId의 표. 캐시 파일이 없는 줄은 빠진다(소리 없이 넘어간다).
 * 줄마다 아직 다른 줄이 쓰지 않은 곡을 고르고(가수 페이지가 모두 1위 곡을 깔지 않게), 1위 곡의 재생 항목은 1위 곡 줄에만 준다(공개 전 페이지에서 나오지 않게).
 * more: 리캡 카드 밖의 곡 줄(이야기 화면의 더한 집계)마다 그 재생 항목 키. 카드의 줄 다음에 같은 규칙으로 붙인다
 */
function clipTokens(userId: string, recap: Recap, more: Readonly<Record<string, string[]>> = {}): Record<string, RecapClip> {
  const out: Record<string, RecapClip> = {};
  const songs = songsByKey(recap);
  const top = recap.chapters.flatMap((c) => c.cards).find((c) => c.kind === "topSong");
  const hidden = new Set(top?.entry.keys ?? []);
  const used = new Set<string>();
  const rows: Array<[string, string[]]> = [...entriesOf(recap).map((e): [string, string[]] => [e.key, e.keys]), ...Object.entries(more)];
  for (const [row, keys] of rows) {
    if (out[row]) continue;
    const own = row === top?.entry.key;
    const cached = keys.slice(0, KEYS_TRIED).filter((key) => (own || !hidden.has(key)) && audioCache.lookupByAudioKey(key)?.status === "cached");
    const key = cached.find((k) => !used.has(k)) ?? cached[0];
    if (!key) continue;
    used.add(key);
    out[row] = { token: tokenOf(userId, key), ...songOf(key, songs) };
  }
  return out;
}

// 재생 항목 키 → 리캡의 곡 줄(화면이 표시하는 것과 같은 이름). 곡 줄의 keys는 그 곡의 재생 항목들이다
function songsByKey(recap: Recap): Map<string, RecapEntry> {
  const out = new Map<string, RecapEntry>();
  for (const entry of entriesOf(recap)) if (!entry.key.startsWith("artist:") && !entry.key.startsWith("channel:")) for (const key of entry.keys) if (!out.has(key)) out.set(key, entry);
  return out;
}

// 고른 재생 항목의 곡 이름, 가수, 앨범 아트. 리캡에 그 곡 줄이 없으면(가수 줄이 고른 다른 곡) 곡 정보, 없으면 항목의 제목과 올린 사람
function songOf(key: string, songs: Map<string, RecapEntry>): Omit<RecapClip, "token"> {
  const song = songs.get(key);
  if (song) return { title: song.title, artist: song.artists[0] ?? song.uploader, thumbnail: song.thumbnail };
  const item = itemBriefOf(key);
  const info = trackInfoOf(key);
  return { title: info?.title ?? item?.title ?? null, artist: info?.artists[0] ?? item?.uploader ?? null, thumbnail: item?.thumbnail ?? null };
}

/** 한 사람이 동시에 기다릴 수 있는 자르기 수와 모두의 자르기 줄 길이. 넘으면 그 곡은 소리 없이 넘어간다(한 사람이 줄을 붙잡지 못하게) */
const PER_USER = 2;
const QUEUE_MAX = 8;

// 만든 구간(넣은 차례, 가장 오래된 것부터 버린다)과 만드는 중인 것. 자르기는 한 번에 하나씩(재생 인코딩과 다투지 않게)
const made = new Map<string, Buffer>();
const making = new Map<string, Promise<Buffer | null>>();
const waitingBy = new Map<string, number>();
let line: Promise<unknown> = Promise.resolve();
const warned = new Set<string>();

// 곡마다 한 번만 남긴다
function warnOnce(itemKey: string, text: ReturnType<typeof L.dashboard.recapClipFailed>) {
  if (warned.has(itemKey)) return;
  warned.add(itemKey);
  log.warn(text);
}

// ffmpeg 인자. 파일 입력이라 -ss는 -i 앞(입력 탐색). 캐시 파일은 봇이 만든 Ogg라 ogg, 파일만
function argsOf(file: string, length: number, gain: number): string[] {
  const start = length > CLIP_SEC ? Math.min(length * CLIP_AT, length - CLIP_SEC) : 0;
  const fadeOut = Math.max(0, Math.min(CLIP_SEC, length || CLIP_SEC) - 1.5);
  return ["-v", "error", ...inputFilter(CACHE_FORMATS, "file"), "-ss", start.toFixed(2), "-t", String(CLIP_SEC), "-i", file, "-vn", "-af", `volume=${gain.toFixed(2)}dB,afade=t=in:d=0.4,afade=t=out:st=${fadeOut.toFixed(2)}:d=1.5`, "-c:a", "aac", "-b:a", "160k", "-f", "adts", "pipe:1"];
}

// 봇과 같은 음량 정규화: 저장된 측정값(file > heard-full > heard-part)의 고정 게인(dB). 없으면 0
function gainOf(itemKey: string): number {
  const rows = loudness.rowsOf(itemKey);
  const stored = rows.file ?? rows["heard-full"] ?? rows["heard-part"];
  return stored ? (fixedGainOf(stored) ?? 0) : 0;
}

async function cut(itemKey: string, signal?: AbortSignal): Promise<Buffer | null> {
  if (signal?.aborted) return null;
  let release: (() => void) | null = null;
  try {
    const row = audioCache.lookupByAudioKey(itemKey);
    if (row?.status !== "cached" || !row.file_path) return null;
    release = audioCache.holdForExport([itemKey]);
    const started = Date.now();
    const result = await runFfmpeg(argsOf(row.file_path, row.duration_sec ?? 0, gainOf(itemKey)), { ...cutOptions, label: "recap-clip" });
    if (result.code === 0 && result.output.length) return result.output;
    if (result.timedOut) warnOnce(itemKey, L.dashboard.recapClipTimedOut({ key: itemKey, seconds: cutOptions.timeoutMs / 1000, ms: Date.now() - started }));
    else warnOnce(itemKey, L.dashboard.recapClipFailed({ key: itemKey, error: result.stderr.trim().split("\n").at(-1) || `code ${String(result.code)}` }));
    return null;
  } catch (error) {
    warnOnce(itemKey, L.dashboard.recapClipFailed({ key: itemKey, error: messageOf(error) }));
    return null;
  } finally {
    release?.();
  }
}

function keep(itemKey: string, clip: Buffer) {
  made.set(itemKey, clip);
  for (const old of made.keys()) {
    if (made.size <= KEEP) break;
    made.delete(old);
  }
}

/**
 * 재생 항목의 소리 구간. 캐시 파일이 없거나 자르지 못하면 null, 해당 사용자나 모두의 줄이 차 있으면 "busy".
 * 같은 항목을 동시에 호출하면 한 번만 자른다. signal: 요청이 끊기면 아직 시작하지 않은 자르기를 버린다
 */
function clipOf(itemKey: string, userId: string, signal?: AbortSignal): Promise<Buffer | null | "busy"> {
  const ready = made.get(itemKey);
  if (ready) return Promise.resolve(ready);
  const running = making.get(itemKey);
  if (running) return running;
  const mine = waitingBy.get(userId) ?? 0;
  if (mine >= PER_USER || making.size >= QUEUE_MAX) return Promise.resolve("busy");
  waitingBy.set(userId, mine + 1);
  const job = line.then(() => cut(itemKey, signal));
  line = job.catch(() => undefined);
  const done = job
    .then((clip) => {
      if (clip) keep(itemKey, clip);
      return clip;
    })
    .finally(() => {
      making.delete(itemKey);
      const left = (waitingBy.get(userId) ?? 1) - 1;
      if (left > 0) waitingBy.set(userId, left);
      else waitingBy.delete(userId);
    });
  making.set(itemKey, done);
  return done;
}

/** 테스트용: 자르기의 우선순위와 제한 시간을 바꾼다. null이면 되돌린다 */
const _cutWith = (options: Partial<typeof cutOptions> | null) => (cutOptions = { lowPriority: true, timeoutMs: CUT_TIMEOUT_MS, ...options });

export { clipTokens, readToken, clipOf, tokenOf, CLIP_SEC, _cutWith };
