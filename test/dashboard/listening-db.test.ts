// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/dashboard/listening-db.ts: 청취 기록 표의 읽기와 쓰기(수정 번호 대조, 고친 항목의 다시 판정, 이름 짝 표의 행 모으기), 고친 사람은 계정 삭제가 찾는 사용자 id(dashboard/ran-by)

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { openTempStore } from "../helpers/temp-store.ts";

const store = openTempStore("listening-db-");
const { closeStatsWorker } = await import("../../src/store/listening-query.ts");
after(async () => {
  await closeStatsWorker();
  store.close();
});
const listeningGrid = await import("../../src/dashboard/listening-db.ts");
const { listeningSearch } = await import("../../src/dashboard/contract/listening-db.ts");
const listening = await import("../../src/store/listening.ts");
const { watchTrackInfo, _idle } = await import("../../src/usecases/track-info.ts");
const { nameKey } = await import("../../src/rules/track-title.ts");
import type { ListeningLinkRow, ListeningQuery, ListeningTrackRow, ListeningEditRow } from "../../src/dashboard/contract/listening-db.ts";
const { ranBy } = await import("../../src/dashboard/ran-by.ts");
const { forgetEditor } = await import("../../src/store/track-edits.ts");
import type { Request } from "express";

const AT = 3_600_000;
const item = (key: string, title: string, uploader: string) => ({ key, platform: "youtube", title, uploader, uploaderId: null, thumbnail: null, lengthMs: 200_000, kind: "track" as const, seenAt: AT });
const raw = (title: string, channel: string, channelId: string, cards: unknown[] = []) => ({ v: 2, title, channel, channelId, category: "Music", tags: [], descriptionHead: "", credits: [], cards, chapters: [] });
const songCard = (title: string, artist: string) => ({ title, subtitle: artist, secondary: "", video: null, kind: "song" });

const stop = watchTrackInfo();
after(() => stop());
async function settled() {
  for (let i = 0; i < 400 && !_idle(); i++) await wait(5);
  assert.ok(_idle(), "판정이 끝나지 않았다");
}

listening.putAudioMeta(item("yt:own", "가수갑 '나무 (Tree)' MV", "가수갑 / Project Zeta"), raw("가수갑 '나무 (Tree)' MV", "가수갑 / Project Zeta", "UC-own", [songCard("나무", "가수갑")]), "yt-dlp", AT);
listening.putAudioMeta(item("yt:own2", "가수갑 '바다' MV", "가수갑 / Project Zeta"), raw("가수갑 '바다' MV", "가수갑 / Project Zeta", "UC-own", [songCard("바다", "가수갑")]), "yt-dlp", AT);
listening.putAudioMeta(item("yt:guess", "가수을 - 바람", "팬 채널"), raw("가수을 - 바람", "팬 채널", "UC-fan"), "yt-dlp", AT);
await settled();

const query = (table: ListeningQuery["table"], extra: Partial<ListeningQuery> = {}) => {
  const parsed = listeningGrid.queryOf(listeningSearch({ table, filters: {}, q: "", sort: [], offset: 0, limit: 200, ...extra } as ListeningQuery));
  assert.ok(parsed.ok);
  return parsed.query;
};
async function rows<T>(table: ListeningQuery["table"], extra: Partial<ListeningQuery> = {}): Promise<T[]> {
  const read = await listeningGrid.read(query(table, extra));
  assert.ok(read.ok, JSON.stringify(read));
  return read.page.rows as T[];
}
const track = async (target: string) => (await rows<ListeningTrackRow>("tracks")).find((r) => r.target === target) as ListeningTrackRow;

test("곡 정보 표: 재생 항목과 판정 결과를 보여 주고, 필터와 정렬은 캐시 DB 격자와 같은 식이다", async () => {
  const all = await rows<ListeningTrackRow>("tracks", { sort: [{ column: "target", dir: "asc" }] } as Partial<ListeningQuery>);
  assert.deepEqual(
    all.map((r) => [r.target, r.evidence, r.artists, r.title]),
    [
      ["yt:guess", "candidate", "가수을", "바람"],
      ["yt:own", "confirmed", "가수갑", "나무"],
      ["yt:own2", "confirmed", "가수갑", "바다"],
    ],
  );
  const filtered = await rows<ListeningTrackRow>("tracks", { filters: { evidence: "=candidate" } } as Partial<ListeningQuery>);
  assert.deepEqual(
    filtered.map((r) => r.target),
    ["yt:guess"],
  );
  const bad = listeningGrid.queryOf(new URLSearchParams({ table: "tracks", "f.nope": "x" }));
  assert.equal(bad.ok, false);
});

test("항목 고치기와 후보 확인: 본 수정 번호가 다르면 막히고, 쓰면 곧 다시 판정되며, 되돌릴 수 있다", async () => {
  const written = listeningGrid.write([{ op: "set", target: "yt:own", fields: { title: "숲" }, expect: null }], "운영자");
  assert.ok(written.ok);
  const [first] = written.written.results;
  assert.ok(first?.ok && first.id);
  await settled();
  const edited = await track("yt:own");
  assert.deepEqual([edited.title, edited.source, edited.edited], ["숲", "card", first.id]);

  const stale = listeningGrid.write([{ op: "set", target: "yt:own", fields: { title: "들" }, expect: null }], "운영자");
  assert.ok(stale.ok);
  assert.deepEqual(stale.written.results, [{ ok: false, code: "changed", current: first.id }]);

  const wrong = listeningGrid.write([{ op: "confirm", target: "yt:guess", artists: ["가수을"], title: "다른 곡", expect: null }], "운영자");
  assert.ok(wrong.ok);
  assert.deepEqual(wrong.written.results, [{ ok: false, code: "not-candidate" }]);
  const confirm = listeningGrid.write([{ op: "confirm", target: "yt:guess", artists: ["가수을"], title: "바람", expect: null }], "운영자");
  assert.ok(confirm.ok && confirm.written.results[0]?.ok);
  await settled();
  assert.deepEqual([(await track("yt:guess")).evidence, (await track("yt:guess")).source], ["confirmed", "edit"]);

  const undo = listeningGrid.write([{ op: "undo", id: first.id }], "운영자");
  assert.ok(undo.ok);
  assert.deepEqual(undo.written.results, [{ ok: true }]);
  assert.deepEqual(listeningGrid.write([{ op: "undo", id: first.id }], "운영자"), { ok: true, written: { results: [{ ok: false, code: "already" }] } });
  await settled();
  assert.equal((await track("yt:own")).title, "나무");
  const history = await rows<ListeningEditRow>("edits", { sort: [{ column: "id", dir: "asc" }] } as Partial<ListeningQuery>);
  assert.deepEqual(
    history.map((r) => [r.op, r.change, r.undoneAt !== null]),
    [
      ["set", "title=숲", true],
      ["confirm", "가수을 - 바람", false],
    ],
  );
});

test("이름 짝 표: 같은 두 키의 자동 짝은 한 행이고, 끊고 잇고 되돌릴 수 있다", async () => {
  const zeta = (all: ListeningLinkRow[]) => all.find((r) => r.kind === "artist" && [r.a, r.b].includes(nameKey("Project Zeta")));
  const before = zeta(await rows<ListeningLinkRow>("links")) as ListeningLinkRow;
  assert.deepEqual([before.state, before.items, before.source], ["auto", 2, "channel"], "두 영상이 남긴 같은 짝은 한 행");

  const cut = listeningGrid.write([{ op: "cut", kind: "artist", aKey: before.a, bKey: before.b }], "운영자");
  assert.ok(cut.ok && cut.written.results[0]?.ok);
  assert.deepEqual(listeningGrid.write([{ op: "cut", kind: "artist", aKey: before.b, bKey: before.a }], "운영자"), { ok: true, written: { results: [{ ok: false, code: "already" }] } }, "키 순서와 상관없이 같은 짝");
  const afterCut = zeta(await rows<ListeningLinkRow>("links")) as ListeningLinkRow;
  assert.equal(afterCut.state, "cut");

  const link = listeningGrid.write([{ op: "link", kind: "artist", a: "가수을", b: "Singer Eul" }], "운영자");
  assert.ok(link.ok && link.written.results[0]?.ok);
  const manual = (await rows<ListeningLinkRow>("links")).find((r) => r.state === "manual") as ListeningLinkRow;
  assert.deepEqual([manual.aName, manual.bName, manual.source], ["가수을", "Singer Eul", "edit"]);

  assert.ok(afterCut.editId);
  listeningGrid.write([{ op: "undo", id: afterCut.editId }], "운영자");
  assert.equal(zeta(await rows<ListeningLinkRow>("links"))?.state, "auto");
});

test("쓰기 검사: 하나라도 걸리면 아무것도 쓰지 않는다(같은 이름끼리 잇기, 고칠 칸이 없음)", async () => {
  const before = (await rows<ListeningEditRow>("edits")).length;
  const refused = listeningGrid.write(
    [
      { op: "link", kind: "artist", a: "가수병", b: "가수 병" },
      { op: "set", target: "yt:own", fields: {}, expect: null },
    ],
    "운영자",
  );
  assert.equal(refused.ok, false);
  assert.ok(!refused.ok && refused.errors?.map((e) => e.pointer).join() === "/ops/0/b,/ops/1/fields");
  assert.equal((await rows<ListeningEditRow>("edits")).length, before);
});

test("대시보드에서 고친 사람은 이름이 아니라 사용자 id 로 남아, 계정 삭제가 그 수정 내역을 찾는다", async () => {
  const req = { session: { user: { id: "100000000000000001", username: "운영자 이름" } } } as unknown as Request;
  const written = listeningGrid.write([{ op: "set", target: "yt:own2", fields: { title: "강" }, expect: null }], ranBy(req));
  assert.ok(written.ok && written.written.results[0]?.ok);
  assert.equal(forgetEditor("100000000000000001"), 1);
  await settled();
});
