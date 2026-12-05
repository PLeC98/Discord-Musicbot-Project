// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 자동재생 후보 풀. 소스에서 불러온 곡 목록을 쥐고 있다가 한 곡씩 내준다.
//
// 소스를 한 번 호출하면 곡이 무더기로 오는데 선택은 한 곡씩이라
// 매번 호출하면 나머지를 버리는 셈이다. 불러와 두고 나눠 쓴다.
//
// 키는 장르가 아니라 소스 설정 그 자체다. 섞일 일이 없고 설정을 고치면 옛 풀이 저절로 버려진다.
//
// 메모리에만 둔다. 잃어도 비용이 호출 한 번이고, 저장하면 채울 때 정한 무작위 오프셋이
// 다시 시작해도 남아 뜻이 없어진다.

import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "autoplay" });
import { messageOf } from "../rules/error-kind.ts";
import type { GenreSource } from "../config/genres.ts";
import type { Candidate } from "./sources/candidate.ts";
import { L } from "../infra/log/text.ts";

const TTL_MS = 60 * 60 * 1000; // 며칠 켜 둔 봇이 같은 풀에 갇히지 않게
const MAX_POOLS = 64; // 설정을 자주 고쳐도 무한히 늘지 않게
const MAX_TRACKS = 2000; // 함께 채운 목록을 보탤 때 한 풀이 쥐는 곡 수 상한

type Pool = { tracks: Candidate[]; fetchedAt: number; used: Set<string> };
const pools = new Map<string, Pool>();

// 키는 설정 내용으로 만든다. 키 순서가 달라도 같은 설정이면 같은 풀이어야 한다.
// weight는 뺀다. 어느 풀을 선택할지에만 쓰이지, 풀 내용과는 상관이 없다.
function keyOf(source: unknown): string {
  const stable = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(stable);
    if (v && typeof v === "object") {
      const obj = v as Record<string, unknown>;
      return Object.keys(obj)
        .filter((k) => k !== "weight")
        .sort()
        .reduce<Record<string, unknown>>((acc, k) => {
          if (obj[k] !== undefined) acc[k] = stable(obj[k]);
          return acc;
        }, {});
    }
    return v;
  };
  return JSON.stringify(stable(source));
}

// 곡 하나를 가리키는 값. 같은 곡이 두 번 나오지 않게 하는 데만 쓴다.
const idOf = (track: Candidate | null | undefined) => String(track?.sourceKey ?? track?.youtubeUrl ?? track?.audioUrl ?? `${track?.artist ?? ""}|${track?.title ?? ""}`);

// 같은 곡과 skip에 든 곡을 뺀다. 풀은 곡 수로 다 썼는지 본다
function unique(tracks: Candidate[], skip = new Set<string>()) {
  return tracks.filter((track) => {
    const id = idOf(track);
    if (skip.has(id)) return false;
    skip.add(id);
    return true;
  });
}

// 아직 낼 곡이 있고 오래되지 않았다
const usable = (pool: Pool, at: number) => pool.used.size < pool.tracks.length && at - pool.fetchedAt <= TTL_MS;

function sweep(now: number) {
  for (const [key, pool] of pools) if (now - pool.fetchedAt > TTL_MS) pools.delete(key);
  // 그래도 넘치면 오래된 것부터 버린다
  if (pools.size > MAX_POOLS) {
    const oldest = [...pools.entries()].sort((a, b) => a[1].fetchedAt - b[1].fetchedAt);
    for (const [key] of oldest.slice(0, pools.size - MAX_POOLS)) pools.delete(key);
  }
}

/**
 * 이 소스에서 곡 하나를 낸다. 낼 것이 없으면 null.
 *
 * @param source  설정에 적힌 소스 하나 ({ type, ... })
 * @param fill  풀을 채우는 함수. 곡 배열을 돌려준다
 * @param reject  호출부가 싫다고 할 곡(최근에 튼 곡 등)
 */
async function take(source: GenreSource, fill: (source: GenreSource) => Promise<Candidate[] | null | undefined>, reject?: (track: Candidate) => boolean): Promise<Candidate | null> {
  const now = Date.now();
  sweep(now);

  const key = keyOf(source);
  let pool = pools.get(key);

  // 비었거나, 다 썼거나, 오래됐으면 다시 채운다. 채울 때 무작위 오프셋을 새로 정하는 것은 fill의 몫이다.
  if (!pool || !usable(pool, now)) {
    let tracks: Candidate[];
    try {
      tracks = (await fill(source)) || [];
    } catch (error) {
      // 소스 하나가 죽어도 자동재생 전체가 죽지 않는다. 호출부가 다음 소스로 넘어간다
      log.warn(L.autoplay.sourceFailed({ type: source?.type, error: messageOf(error) }));
      return null;
    }
    if (!tracks.length) return null;
    // 채우는 사이 다른 서버가 이 소스를 새로 채웠으면 받은 곡을 그 풀에 보탠다. 덮으면 그 풀에서 이미 낸 곡이 다시 나오고,
    // 버리면 그 풀에 남은 곡이 이 서버가 싫다는 곡뿐일 때 빈손이 된다
    const other = pools.get(key);
    if (other && usable(other, Date.now())) {
      other.tracks.push(...unique(tracks, new Set(other.tracks.map(idOf))).slice(0, Math.max(0, MAX_TRACKS - other.tracks.length)));
      pool = other;
    } else {
      pool = { tracks: unique(tracks), fetchedAt: now, used: new Set() };
      pools.set(key, pool);
      log.debug(L.autoplay.poolFilled({ type: source?.type, count: tracks.length }));
    }
  }

  // 아직 안 쓴 것 중에서 무작위로 고른다. 호출부가 싫다는 것은 건너뛰되 썼다고 치지 않는다
  // 다른 서버는 그 곡을 받아도 되기 때문이다.
  const current = pool;
  const left = current.tracks.filter((t) => !current.used.has(idOf(t)));
  const ok = reject ? left.filter((t) => !reject(t)) : left;
  const from = ok.length ? ok : [];
  if (!from.length) return null;

  const picked = from[Math.floor(Math.random() * from.length)];
  pool.used.add(idOf(picked));
  return picked;
}

/** 지금 쥐고 있는 풀들의 상태. 로그와 테스트에서 본다. */
function stats() {
  return [...pools.entries()].map(([key, p]) => ({ key, total: p.tracks.length, used: p.used.size, age: Date.now() - p.fetchedAt }));
}

/** 테스트용. 풀을 전부 버린다. */
function _reset() {
  pools.clear();
}

export { take, stats, keyOf, _reset, TTL_MS, MAX_POOLS, MAX_TRACKS };
