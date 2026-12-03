// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/store/player-sessions.ts: 메모리 배열(trackState)과 DB 행이 같은 순서를 유지하는가.
// 저장소는 행을 위치로 찾으므로, 둘이 한 번이라도 어긋나면 이후의 모든 증분 쓰기가 엉뚱한 행을 건드린다.

import { test } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import * as trackState from "../../src/player/track-state.ts";
import { PlayerSessionStore, GAP, SEQ_LIMIT } from "../../src/store/player-sessions.ts";
import { createTables } from "../../src/store/state-db.ts";
import type { TrackIn, SessionState } from "../../src/store/player-sessions.ts";
import type { Tracks } from "../../src/player/track-state.ts";
import type { QueuedTrack } from "../../src/player/track.ts";

type Titled = { title?: string | null };

const G = "g1";

function open() {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  createTables(db);
  return { db, store: new PlayerSessionStore(db) };
}

let serial = 0;
const t = (title = `t${serial++}`): QueuedTrack => ({ title, duration: 0, platform: "youtube", pageUrl: `https://y/${title}`, requestKey: `https://y/${title}`, audioUrl: `https://www.youtube.com/watch?v=${title}` });
const titles = (arr: Titled[]) => arr.map((x) => x.title);

function snapshot(p: Tracks) {
  return { current: p.currentTrack?.title ?? null, queue: titles(p.queue), history: titles(p.previousTracks) };
}

function stored(store: PlayerSessionStore) {
  const s = store.load(G);
  if (!s) return { current: null, queue: [], history: [] };
  return { current: s.current?.title ?? null, queue: titles(s.queue), history: titles(s.history) };
}

// 저장된 세션. 없으면 실패
function loaded(store: PlayerSessionStore, guildId = G) {
  const s = store.load(guildId);
  assert.ok(s, `${guildId} 세션이 있다`);
  return s;
}

// 시드 고정 난수. 실패하면 같은 순서로 재현된다
function rng(seed: number) {
  let x = seed >>> 0;
  return (n: number) => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return Math.floor((x / 2 ** 32) * n);
  };
}

test("무작위 조작 2000회: 매 조작 뒤 메모리와 DB의 슬롯별 순서가 같다", () => {
  const { store } = open();
  const p: Tracks = { currentTrack: null, queue: [], previousTracks: [], loop: "off" };
  trackState.init(p);
  // 이전곡은 사본 위치를 trackState가 알려 준다. 그 알림만 받아 저장소로 옮긴다
  const onRewind = (track: TrackIn, copy: number, current: TrackIn | null) => store.rewind(G, track, { copy, current });
  // 통째로 다시 쓰라는 알림(이전곡이 기록 끝의 지금 곡을 건너뛴 때 등)은 실제 미러(session-mirror resync)처럼 그대로 옮겨 쓴다
  const onReplace = () => store.replaceTracks(G, { current: p.currentTrack, queue: p.queue, history: p.previousTracks });
  const skip = () => {};
  p.trackSink = { onRewind, onSetCurrent: skip, onEnqueue: skip, onTake: skip, onRetire: skip, onRemoveAt: skip, onMove: skip, onClearQueue: skip, onReset: skip, onReplace };
  const pick = rng(20260915);

  const ops = [
    () => {
      const ts = Array.from({ length: 1 + pick(3) }, () => t());
      trackState.enqueue(p, ts);
      store.append(G, ts);
    },
    () => {
      const ts = Array.from({ length: 1 + pick(2) }, () => t());
      trackState.enqueue(p, ts, { front: true });
      store.append(G, ts, { front: true });
    },
    () => {
      if (p.queue.length === 0) return;
      trackState.shiftNext(p);
      store.take(G, 0);
    },
    () => {
      // 점프와 같은 모양. 아무 위치의 곡이 현재곡이 된다
      if (p.queue.length === 0) return;
      const i = pick(p.queue.length);
      trackState.move(p, i, 0);
      trackState.shiftNext(p);
      store.move(G, i, 0);
      store.take(G, 0);
    },
    () => {
      if (!p.currentTrack) return;
      const requeue = pick(2) === 0;
      trackState.retire(p, p.currentTrack, { requeue });
      store.retire(G, p.currentTrack, { requeue });
    },
    () => {
      if (p.queue.length === 0) return;
      const i = pick(p.queue.length);
      trackState.removeAt(p, i);
      store.removeAt(G, i);
    },
    () => {
      p.loop = pick(2) === 0 ? "queue" : "off";
      trackState.rewind(p);
    },
    () => {
      if (p.queue.length < 2) return;
      const from = pick(p.queue.length);
      const to = pick(p.queue.length);
      trackState.move(p, from, to);
      store.move(G, from, to);
    },
    () => {
      const track = pick(3) === 0 ? null : t();
      trackState.setCurrent(p, track);
      store.setCurrent(G, track);
    },
  ];
  const rare = [
    () => {
      trackState.clearQueue(p);
      store.clearQueue(G);
    },
    () => {
      const history = pick(2) === 0;
      trackState.reset(p, { history });
      store.reset(G, { history });
    },
  ];

  for (let step = 0; step < 2000; step++) {
    const op = pick(40) === 0 ? rare[pick(rare.length)] : ops[pick(ops.length)];
    op();
    assert.deepEqual(stored(store), snapshot(p), `조작 ${step}번째에서 어긋남`);
  }
});

test("같은 위치에 계속 끼우면 간격이 닳는다. 재번호 후에도 순서가 맞다", () => {
  const { store } = open();
  const p: Tracks = { currentTrack: null, queue: [], previousTracks: [], loop: "off" };
  trackState.init(p);
  const ts = [t("A"), t("B"), t("C")];
  trackState.enqueue(p, ts);
  store.append(G, ts);

  let renumbered = 0;
  const real = store._renumber.bind(store);
  store._renumber = (...args) => {
    renumbered++;
    return real(...args);
  };

  // 마지막 곡을 1번 위치로. 매번 맨 앞 곡 바로 뒤의 간격이 반으로 준다
  for (let i = 0; i < 40; i++) {
    trackState.move(p, 2, 1);
    store.move(G, 2, 1);
    assert.deepEqual(stored(store).queue, titles(p.queue), `${i}번째 이동`);
  }
  assert.ok(renumbered >= 1, "10억 간격은 약 30번 만에 닳아야 한다");
});

test("정밀도 한계 가까이 가면 뒤에 붙이기 전에 재번호한다", () => {
  const { db, store } = open();
  store.append(G, [t("A"), t("B")]);
  db.prepare("UPDATE session_tracks SET seq = seq + ? WHERE guild_id = ?").run(SEQ_LIMIT, G);

  store.append(G, [t("C")]);
  const seqs = db
    .prepare<[string], { seq: number }>("SELECT seq FROM session_tracks WHERE guild_id = ? AND slot = 'queue' ORDER BY seq")
    .all(G)
    .map((r) => r.seq);
  assert.deepEqual(stored(store).queue, ["A", "B", "C"]);
  assert.ok(seqs.every((s) => Number.isSafeInteger(s)));
  assert.deepEqual(seqs, [0, GAP, 2 * GAP]);
});

test("기록은 상한을 넘으면 가장 오래된 것부터 버린다", () => {
  const { store } = open();
  for (let i = 0; i < trackState.HISTORY_MAX + 7; i++) store.retire(G, t(`h${i}`));
  const { history } = loaded(store);
  assert.equal(history.length, trackState.HISTORY_MAX);
  assert.equal(history[0].title, "h7");
});

test("트랙 필드: 링크 필드 셋과 표시 정보, 음원을 어떻게 알았나, 대기열 ID가 저장한 그대로 돌아오고, 요청자는 id만 남는다. 올린 사람(uploader), live는 저장하지 않는다", () => {
  const { store } = open();
  const track = {
    id: "amq:1",
    title: "노래",
    pageUrl: "https://anilist.co/anime/1",
    requestKey: "amq:1",
    audioUrl: "https://nawdist.animemusicquiz.com/a.mp3",
    audioFoundBy: "ledger",
    duration: 185,
    thumbnail: "https://img/1.jpg",
    artist: "가수",
    album: "앨범",
    uploader: "채널을 채우는 출처가 없어 저장하지 않는다",
    platform: "anisongdb",
    audioSourceKey: "dl:계산하는 값이라 저장하지 않는다",
    isLive: true,
    requestedBy: { id: "u1", username: "someone" },
  };
  // 대기열 ID는 track-state가 찍는 열거되지 않는 필드다
  Object.defineProperty(track, "entry", { value: 7, enumerable: false });
  store.setCurrent(G, track);

  assert.deepEqual(loaded(store).current, {
    id: "amq:1",
    title: "노래",
    pageUrl: "https://anilist.co/anime/1",
    requestKey: "amq:1",
    audioUrl: "https://nawdist.animemusicquiz.com/a.mp3",
    audioFoundBy: "ledger", // 음원 주소로 가리지 않고 저장한 값(직접 지정한 음원, 검색 결과를 링크 데이터에서 온 것과 섞지 않는다)
    duration: 185,
    thumbnail: "https://img/1.jpg",
    artist: "가수",
    album: "앨범",
    platform: "anisongdb",
    isLive: true,
    requesterId: "u1",
    entry: 7,
  });
  // 번호가 없는 곡(복원한 옛 곡 등)은 빈 값. 복원할 때 track-state가 새로 찍는다
  store.setCurrent(G, { title: "번호 없음", pageUrl: "https://y/2", requestKey: "https://y/2" });
  assert.equal(loaded(store).current?.entry, null);
});

test("세션 행: 저장, 조회, 위치 갱신은 위치만 바꾼다", () => {
  const { store } = open();
  store.saveSession(G, {
    voiceChannelId: "v1",
    textChannelId: "c1",
    volume: 40,
    loopMode: "queue",
    autoplay: "kpop",
    userPaused: true,
    positionMs: 12_345.6,
  });
  store.savePositions([{ guildId: G, positionMs: 99_000 }]);

  const { session } = loaded(store);
  assert.equal(session.positionMs, 99_000);
  assert.deepEqual({ ...session, positionMs: undefined }, { playId: null, voiceChannelId: "v1", textChannelId: "c1", volume: 40, loopMode: "queue", autoplay: "kpop", userPaused: true, positionMs: undefined, autoResume: true });
});

test("세션 행: /join으로만 이어 듣게 저장하면 자동 이어 틀기가 꺼지고, 표시만 다시 켜면 다른 열은 그대로다", () => {
  const { store } = open();
  store.saveSession(G, { voiceChannelId: "v1", textChannelId: "c1", volume: 40, positionMs: 7000, autoResume: false });
  assert.equal(loaded(store).session.autoResume, false);
  store.markAutoResume(G);
  const { session } = loaded(store);
  assert.equal(session.autoResume, true);
  assert.deepEqual([session.volume, session.positionMs], [40, 7000], "위치를 덮지 않는다");
  store.saveSession(G, { voiceChannelId: "v1" });
  assert.equal(loaded(store).session.autoResume, true, "빠지면 참");
});

test("지금 곡이 바뀌면(지정, 대기열에서 꺼내기, 비우기) 위치가 0이 된다. 앞 곡의 위치가 새 곡에 남지 않는다", () => {
  const { store } = open();
  const position = () => loaded(store).session.positionMs;
  store.saveSession(G, { voiceChannelId: "v1", textChannelId: "c1", volume: 100, loopMode: "off", autoplay: null, userPaused: false, positionMs: 0 });
  store.append(G, [t("q1"), t("q2")]);

  store.savePositions([{ guildId: G, positionMs: 238_000 }]);
  store.setCurrent(G, t("a"));
  assert.equal(position(), 0, "지정");

  store.savePositions([{ guildId: G, positionMs: 238_000 }]);
  assert.equal(store.take(G, 0), true);
  assert.equal(position(), 0, "대기열에서 꺼내기");

  store.savePositions([{ guildId: G, positionMs: 238_000 }]);
  store.setCurrent(G, null);
  assert.equal(position(), 0, "비우기");

  store.savePositions([{ guildId: G, positionMs: 238_000 }]);
  assert.equal(store.take(G, 5), false);
  assert.equal(position(), 238_000, "꺼낼 곡이 없으면 그대로");
});

test("반복 모드는 세 값만 받는다", () => {
  const { store } = open();
  const bad = { loopMode: "false" } as unknown as SessionState; // 타입 밖의 값을 표가 막는가
  assert.throws(() => store.saveSession(G, bad), /CHECK/);
});

test("세션을 삭제하면 그 길드의 트랙도 사라지고 다른 길드는 남는다", () => {
  const { store } = open();
  store.append(G, [t("A")]);
  store.append("g2", [t("B")]);
  store.removeSession(G);
  assert.equal(store.load(G), null);
  assert.deepEqual(titles(loaded(store, "g2").queue), ["B"]);
});

test("replaceTracks: 주어진 목록으로 통째로 바꾸고 기록은 상한까지만", () => {
  const { store } = open();
  store.append(G, [t("old")]);
  const history = Array.from({ length: trackState.HISTORY_MAX + 3 }, (_, i) => t(`h${i}`));
  store.replaceTracks(G, { current: t("C"), queue: [t("Q1"), t("Q2")], history });

  const s = loaded(store);
  assert.equal(s.current?.title, "C");
  assert.deepEqual(titles(s.queue), ["Q1", "Q2"]);
  assert.equal(s.history.length, trackState.HISTORY_MAX);
  assert.equal(s.history.at(-1)?.title, `h${trackState.HISTORY_MAX + 2}`);
});

test("liveAudioUrls: 현재곡과 대기열만. 기록은 지킬 필요가 없다", () => {
  const { store } = open();
  store.setCurrent(G, t("now"));
  store.append(G, [t("next"), { title: "스포티파이", requestKey: "https://open.spotify.com/track/x" }]);
  store.retire(G, t("past"));
  assert.deepEqual(store.liveAudioUrls().sort(), ["https://www.youtube.com/watch?v=next", "https://www.youtube.com/watch?v=now"], "음원 주소가 아직 없는 곡은 빠진다");
});

test("loadAll: 트랙이 없는 세션도 빈 목록으로 돌아온다", () => {
  const { store } = open();
  store.saveSession("idle", { voiceChannelId: "v", textChannelId: "c" });
  store.append(G, [t("A")]);
  const all = Object.fromEntries(store.loadAll().map((s) => [s.guildId, s]));
  assert.deepEqual(all.idle.queue, []);
  assert.equal(all.idle.current, null);
  assert.deepEqual(titles(all[G].queue), ["A"]);
});

test("모양이 틀린 행은 되읽을 때 버리고 DB에서도 삭제한다. 남은 곡의 위치가 메모리와 맞는다", () => {
  const { db, store } = open();
  store.append(G, [t("A"), t("B"), t("C")]);
  db.prepare("UPDATE session_tracks SET request_key = NULL WHERE title = 'B'").run(); // 손으로 고쳤거나 옛 코드가 남긴 행

  assert.deepEqual(titles(loaded(store).queue), ["A", "C"]);
  assert.equal(db.prepare<[], { n: number }>("SELECT COUNT(*) AS n FROM session_tracks").get()?.n, 2, "지워야 i번째 곡이 i번째 행이다");
  store.removeAt(G, 1);
  assert.deepEqual(titles(loaded(store).queue), ["A"], "자리로 지우는 것이 맞는 곡을 지운다");
});

test("트랙 필드: 음원을 어떻게 알았나는 아는 값만 되읽는다(모르는 값, 빈 값은 없음)", () => {
  const { store } = open();
  const base = { title: "노래", pageUrl: "https://y/2", requestKey: "https://y/2", audioUrl: "https://www.youtube.com/watch?v=aaaaaaaaaaa", platform: "youtube" };
  store.setCurrent(G, { ...base, audioFoundBy: "pinned" });
  assert.equal(loaded(store).current?.audioFoundBy, "pinned");
  store.setCurrent(G, { ...base, audioFoundBy: "옛 값" });
  assert.equal(loaded(store).current?.audioFoundBy, undefined);
  store.setCurrent(G, base);
  assert.equal(loaded(store).current?.audioFoundBy, undefined, "음원 주소가 요청과 달라도 링크 데이터에서 온 것으로 가리지 않는다");
});

test("세션 행: 곡 길이는 0보다 큰 유한한 수만 저장하고 나머지는 모름(null)", () => {
  const { store } = open();
  for (const [duration, expected] of [
    [185.5, 185.5],
    [0, null],
    [-1, null],
    [NaN, null],
    [Infinity, null],
    ["185", null],
    ["abc", null],
  ] as const) {
    store.setCurrent(G, { ...t(), duration: duration as never });
    assert.equal(loaded(store).current?.duration, expected, String(duration));
  }
});

// 항목 번호(열거되지 않는 필드)를 찍은 곡
const withEntry = (track: QueuedTrack, entry: number): QueuedTrack => Object.defineProperty(track, "entry", { value: entry, enumerable: false });

test("청취 기록의 재생 id와 곡마다의 넣은 경로, 자동재생 표시를 세션과 함께 다시 읽는다", () => {
  const { db, store } = open();
  store.saveSession(G, { playId: "play-1" });
  store.setCurrent(G, withEntry({ ...t("cur"), addedVia: "search" }, 1));
  store.append(G, [withEntry({ ...t("auto"), autoplay: true, autoplayGenre: "jpop", pickedFrom: "lastfm" }, 2), withEntry(t("plain"), 3)]);
  const s = loaded(store);
  assert.equal(s.session.playId, "play-1");
  assert.equal(s.current?.addedVia, "search");
  assert.deepEqual([s.queue[0]?.autoplay, s.queue[0]?.autoplayGenre, s.queue[0]?.pickedFrom], [true, "jpop", "lastfm"]);
  assert.equal(s.queue[1]?.addedVia, undefined);
  assert.equal(store.loadAll()[0]?.queue[0]?.autoplayGenre, "jpop");

  // 재생 id가 없어지면 행을 지운다. 곡이 끝나면 사라진 곡의 것을 치운다
  store.saveSession(G, { playId: null });
  assert.equal(loaded(store).session.playId, null);
  store.removeAt(G, 0);
  store.retire(G, t("done"));
  const entries = db.prepare("SELECT entry FROM session_track_marks WHERE guild_id = ?").all(G) as Array<{ entry: number }>;
  assert.deepEqual(
    entries.map((r) => r.entry),
    [1],
  );

  store.removeSession(G);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM session_track_marks").get() as { n: number }).n, 0);
});

test("곡마다 출처가 준 요청 메타데이터(requestMeta)도 세션과 함께 다시 읽고, 곡이 사라지면 치운다", () => {
  const { db, store } = open();
  store.saveSession(G, {});
  const requestMeta = { spotify: { id: "sp1", releaseDate: "2018-01-10" } };
  store.setCurrent(G, withEntry({ ...t("spf"), requestMeta }, 11));
  store.append(G, [withEntry({ ...t("auto2"), autoplay: true, requestMeta: { autoplay: { source: "lastfm", confidence: "high" } } }, 12)]);
  const s = loaded(store);
  assert.deepEqual(s.current?.requestMeta, requestMeta);
  assert.deepEqual(s.queue[0]?.requestMeta, { autoplay: { source: "lastfm", confidence: "high" } });
  assert.equal(s.queue[0]?.autoplay, true, "표시와 함께 붙는다");
  store.removeAt(G, 0);
  store.retire(G, t("done2"));
  assert.deepEqual(
    (db.prepare("SELECT entry FROM session_track_facts").all() as Array<{ entry: number }>).map((r) => r.entry),
    [11],
  );
  store.removeSession(G);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM session_track_facts").get() as { n: number }).n, 0);
});
