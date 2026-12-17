// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/store/track-edits.ts, src/usecases/track-info.ts: 사람의 수정은 판정보다 앞서고, 규칙 버전이 올라 다시 판정해도, 다시 재생돼 다시 판정해도 남으며,
// 되돌리면 이전 상태로 돌아간다. 이름 짝 끊기와 잇기는 봇의 인덱스와 통계가 읽는 이름 짝에 함께 반영된다

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { openTempStore } from "../helpers/temp-store.ts";

const store = openTempStore("track-edits-");
after(() => store.close());
const listening = await import("../../src/store/listening.ts");
const { trackInfoOf, allLinks } = await import("../../src/store/track-info.ts");
const edits = await import("../../src/store/track-edits.ts");
const { listeningDb } = await import("../../src/store/listening-db.ts");
const { purgeStep } = await import("../../src/store/listening-guilds.ts");
const { watchTrackInfo, judgeEdited, _idle } = await import("../../src/usecases/track-info.ts");
const { NameGroups } = await import("../../src/rules/name-groups.ts");
const { nameKey } = await import("../../src/rules/track-title.ts");

const AT = 3_600_000;
const item = (key: string, title: string, uploader: string) => ({ key, platform: "youtube", title, uploader, uploaderId: null, thumbnail: null, lengthMs: 200_000, kind: "track" as const, seenAt: AT });
const raw = (title: string, channel: string, channelId: string, cards: unknown[] = []) => ({ v: 2, title, channel, channelId, category: "Music", tags: [], descriptionHead: "", credits: [], cards, chapters: [] });
const songCard = (title: string, artist: string) => ({ title, subtitle: artist, secondary: "", video: null, kind: "song" });

// 가수 본인 채널의 공식 영상(곡 카드로 확인. 제목의 괄호 속 표기로 곡 제목 짝, 채널 이름의 두 표기로 가수 짝이 생긴다)
listening.putAudioMeta(item("yt:own", "가수갑 '나무 (Tree)' MV", "가수갑 / Project Zeta"), raw("가수갑 '나무 (Tree)' MV", "가수갑 / Project Zeta", "UC-own", [songCard("나무", "가수갑")]), "yt-dlp", AT);
// 근거 없이 제목에서만 읽은 후보
listening.putAudioMeta(item("yt:guess", "가수을 - 바람", "팬 채널"), raw("가수을 - 바람", "팬 채널", "UC-fan"), "yt-dlp", AT);

async function settled() {
  for (let i = 0; i < 400 && !_idle(); i++) await wait(5);
  assert.ok(_idle(), "판정이 끝나지 않았다");
}

const state = (key: string) => {
  const info = trackInfoOf(key);
  return [info?.evidence, info?.evidenceSource, info?.artists, info?.title];
};

// 모든 항목을 처음부터 다시 판정한다(규칙 버전이 오른 것과 같다)
async function rejudgeAll() {
  listeningDb.get().prepare("UPDATE track_info SET rule_version = 0").run();
  const stop = watchTrackInfo();
  try {
    await settled();
  } finally {
    stop();
  }
}
// 판정한 뒤에 다시 재생됐다(기동 뒤 훑기가 다시 판정한다)
function replayed(key: string) {
  listeningDb.get().prepare("UPDATE items SET last_seen = (SELECT judged_at FROM track_info WHERE target = ?) + 1 WHERE key = ?").run(key, key);
}

async function edited(targets: string[]) {
  const stop = watchTrackInfo();
  try {
    judgeEdited(targets);
    await settled();
  } finally {
    stop();
  }
}

test("항목 고치기: 고친 칸이 판정보다 앞서고, 다시 판정해도 남고, 고친 항목은 제목을 읽어 만든 이름 짝을 남기지 않으며, 되돌리면 이전 상태로 돌아간다", async () => {
  await rejudgeAll();
  const before = state("yt:own");
  assert.deepEqual(before.slice(0, 2), ["confirmed", "card"]);
  assert.ok(
    trackInfoOf("yt:own")?.links.some((l) => l.kind === "song"),
    "제목의 괄호 속 표기로 곡 제목 짝이 있다",
  );

  const id = edits.addEdit({ op: "set", target: "yt:own", fields: { title: "숲" } }, "운영자", AT);
  await edited(["yt:own"]);
  assert.deepEqual(state("yt:own"), ["confirmed", "card", ["가수갑"], "숲"], "가수를 고치지 않았으면 판정의 근거 그대로");
  const links = trackInfoOf("yt:own")?.links ?? [];
  assert.ok(links.length > 0 && links.every((l) => l.source === "uploader" || l.source === "channel"), "업로더 짝만 남는다");

  await rejudgeAll();
  assert.deepEqual(state("yt:own"), ["confirmed", "card", ["가수갑"], "숲"], "규칙 버전이 올라도 남는다");

  // 나중에 고친 필드가 앞서 고친 필드를 덮어쓴다
  const second = edits.addEdit({ op: "set", target: "yt:own", fields: { artists: ["가수갑", "가수병"] } }, "운영자", AT);
  await edited(["yt:own"]);
  assert.deepEqual(state("yt:own"), ["confirmed", "edit", ["가수갑", "가수병"], "숲"]);
  assert.equal(edits.currentEditOf("yt:own"), second);

  assert.equal(edits.undoEdit(second, "운영자", AT), true);
  assert.equal(edits.undoEdit(second, "운영자", AT), false, "이미 되돌린 것");
  await edited(["yt:own"]);
  assert.deepEqual(state("yt:own"), ["confirmed", "card", ["가수갑"], "숲"], "바로 앞 수정으로");
  edits.undoEdit(id, "운영자", AT);
  await edited(["yt:own"]);
  assert.deepEqual(state("yt:own"), before, "판정 결과로");
  assert.equal(edits.currentEditOf("yt:own"), null);
});

test("가수를 고치지 않은 수정: 후보의 곡 제목만 고치면 후보로 남고, 음악 아님으로 고치면 가수를 세지 않는다", async () => {
  await rejudgeAll();
  const title = edits.addEdit({ op: "set", target: "yt:guess", fields: { title: "바람2" } }, "운영자", AT);
  await edited(["yt:guess"]);
  assert.deepEqual(state("yt:guess"), ["candidate", null, ["가수을"], "바람2"]);
  edits.undoEdit(title, "운영자", AT);
  const kind = edits.addEdit({ op: "set", target: "yt:own", fields: { kind: "not-music" } }, "운영자", AT);
  await edited(["yt:own"]);
  assert.deepEqual([trackInfoOf("yt:own")?.kind, ...state("yt:own").slice(0, 2), trackInfoOf("yt:own")?.links.length], ["not-music", "none", null, 0]);
  edits.undoEdit(kind, "운영자", AT);
  await edited(["yt:guess", "yt:own"]);
  assert.deepEqual(state("yt:own").slice(0, 2), ["confirmed", "card"]);
});

test("후보 확인: 본 값이 판정 결과와 같으면 확인된 것으로 바뀌고, 다시 재생돼 다시 판정해도 남으며, 값이 달라졌으면 바뀌지 않는다", async () => {
  await rejudgeAll();
  assert.deepEqual(state("yt:guess"), ["candidate", null, ["가수을"], "바람"]);
  const wrong = edits.addEdit({ op: "confirm", target: "yt:guess", artists: ["가수을"], title: "다른 곡" }, "운영자", AT);
  await edited(["yt:guess"]);
  assert.equal(state("yt:guess")[0], "candidate", "본 값과 다르면 바뀌지 않는다");
  edits.undoEdit(wrong, "운영자", AT);

  const id = edits.addEdit({ op: "confirm", target: "yt:guess", artists: ["가수을"], title: "바람" }, "운영자", AT);
  await edited(["yt:guess"]);
  assert.deepEqual(state("yt:guess"), ["confirmed", "edit", ["가수을"], "바람"]);
  replayed("yt:guess");
  const stop = watchTrackInfo();
  try {
    await settled();
  } finally {
    stop();
  }
  assert.deepEqual(state("yt:guess"), ["confirmed", "edit", ["가수을"], "바람"], "다시 재생돼 다시 판정해도 남는다");
  edits.undoEdit(id, "운영자", AT);
  await edited(["yt:guess"]);
  assert.equal(state("yt:guess")[0], "candidate");
});

test("이름 짝 끊기와 잇기: 실제로 쓰는 이름 짝에서 빠지고 더해지며, 판정이 같은 짝을 다시 남겨도 끊긴 채로 유지되고, 되돌리면 이전 상태로 돌아간다", async () => {
  await rejudgeAll();
  const groups = () => new NameGroups(allLinks());
  assert.equal(groups().artistKey("가수갑"), groups().artistKey("Project Zeta"), "채널 이름의 두 표기로 이어져 있다");

  const cut = edits.addEdit({ op: "cut", kind: "artist", aKey: nameKey("Project Zeta"), bKey: nameKey("가수갑"), aName: "Project Zeta", bName: "가수갑" }, "운영자", AT);
  assert.notEqual(groups().artistKey("가수갑"), groups().artistKey("Project Zeta"), "끊긴다(키 순서와 상관없이)");
  await rejudgeAll();
  assert.notEqual(groups().artistKey("가수갑"), groups().artistKey("Project Zeta"), "다시 판정해도 끊긴 채");
  assert.equal(edits.activePairOf("cut", "artist", nameKey("가수갑"), nameKey("Project Zeta")), cut);

  const link = edits.addEdit({ op: "link", kind: "artist", aKey: nameKey("가수을"), bKey: nameKey("Singer Eul"), aName: "가수을", bName: "Singer Eul" }, "운영자", AT);
  assert.equal(groups().artistKey("Singer Eul"), groups().artistKey("가수을"));
  assert.equal(groups().artistName("Singer Eul"), "가수을", "원문 표기를 표시 이름으로");

  // 곡 제목 짝도 같은 길로 끊고 잇는다(키는 가수 키와 곡 제목 키)
  const songKey = (artist: string, title: string) => `${nameKey(artist)}\u0000${nameKey(title)}`;
  assert.equal(groups().songKey("song", ["가수갑"], "Tree"), groups().songKey("song", ["가수갑"], "나무"), "제목의 괄호 속 표기로 이어져 있다");
  const songCut = edits.addEdit({ op: "cut", kind: "song", aKey: songKey("가수갑", "Tree"), bKey: songKey("가수갑", "나무"), aName: "Tree", bName: "나무" }, "운영자", AT);
  assert.notEqual(groups().songKey("song", ["가수갑"], "Tree"), groups().songKey("song", ["가수갑"], "나무"));
  const songLink = edits.addEdit({ op: "link", kind: "song", aKey: songKey("가수을", "바람"), bKey: songKey("가수을", "Wind"), aName: "바람", bName: "Wind" }, "운영자", AT);
  assert.equal(groups().songKey("song", ["가수을"], "Wind"), groups().songKey("song", ["가수을"], "바람"));
  edits.undoEdit(songCut, "운영자", AT);
  edits.undoEdit(songLink, "운영자", AT);
  edits.undoEdit(cut, "운영자", AT);
  edits.undoEdit(link, "운영자", AT);
  assert.equal(groups().artistKey("가수갑"), groups().artistKey("Project Zeta"));
  assert.notEqual(groups().artistKey("Singer Eul"), groups().artistKey("가수을"));
});

test("정리: 항목의 수정은 항목과 함께, 이름에 건 수정은 그 이름을 쓰는 곡 정보가 없어지면 지운다", () => {
  const db = listeningDb.get();
  const count = (where: string) => db.prepare(`SELECT COUNT(*) FROM track_edits WHERE ${where}`).pluck().get() as number;
  edits.addEdit({ op: "link", kind: "artist", aKey: nameKey("아무도 안 쓰는 이름"), bKey: nameKey("Nobody"), aName: "아무도 안 쓰는 이름", bName: "Nobody" }, "운영자", AT);
  edits.addEdit({ op: "link", kind: "artist", aKey: nameKey("가수을"), bKey: nameKey("Singer Eul 2"), aName: "가수을", bName: "Singer Eul 2" }, "운영자", AT);
  // 재생에 쓰이지 않는 항목(yt:guess)은 정리가 지운다(두 항목 모두 재생이 없다)
  for (let i = 0; i < 20; i++) if (purgeStep(500, () => false).done) break;
  assert.equal(count("target = 'yt:guess'"), 0, "항목과 함께 지운다");
  assert.equal(count(`a_key = '${nameKey("아무도 안 쓰는 이름")}'`), 0, "쓰는 곳이 없는 이름의 수정");
  assert.equal(count(`b_key = '${nameKey("Singer Eul 2")}'`), 0, "항목이 지워져 가수을을 쓰는 곳도 없다");
});

test("정리: 규칙이 바뀌어 곡 제목 키가 달라진 곡 제목 짝의 수정은 지우지 않고 키를 갱신한다", () => {
  const keys = (id: number) => listeningDb.get().prepare("SELECT a_key, b_key FROM track_edits WHERE id = ?").raw().get(id);
  const purgeAll = () => {
    for (let i = 0; i < 20; i++) if (purgeStep(500, () => false).done) break;
  };
  const artist = nameKey("가수병");
  // 이전 규칙에서는 "Star-Band Live"의 곡 제목 키가 "Star"였다
  const id = edits.addEdit({ op: "link", kind: "song", aKey: `${artist}\u0000${nameKey("Star")}`, bKey: `${artist}\u0000${nameKey("별빛 악단")}`, aName: "Star-Band Live", bName: "별빛 악단" }, "운영자", AT);
  purgeAll();
  assert.deepEqual(keys(id), [`${artist}\u0000${nameKey("Star-Band Live")}`, `${artist}\u0000${nameKey("별빛 악단")}`]);
  // 다시 판정 전의 곡 정보(옛 키, 낮은 규칙 버전)가 남아 있는 동안에는 수정을 지우지 않는다
  const db = listeningDb.get();
  db.prepare("INSERT INTO track_info (target, kind, evidence, song_key, rule_version, judged_at) VALUES ('yt:stale', 'song', 'title', ?, 0, ?)").run(`${artist}\u0000${nameKey("Star")}`, AT);
  purgeAll();
  assert.ok(keys(id), "다시 판정이 끝나지 않았다");
  db.prepare("DELETE FROM track_info WHERE target = 'yt:stale'").run();
  purgeAll();
  assert.equal(keys(id), undefined, "다시 판정이 끝난 뒤에도 쓰는 곳이 없으면 지운다");
});
