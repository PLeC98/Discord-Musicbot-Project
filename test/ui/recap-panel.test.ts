// src/ui/recap-panel.ts: /recap 패널이 열리지 않은 리캡, 열린 리캡의 요약, 채널에 올린 리캡(메뉴와 버튼 없음, 내 리캡은 주인 이름)을 그린다

import { test } from "node:test";
import assert from "node:assert/strict";
import { textFor } from "../../src/ui/text/index.ts";
import { recapPanel, type RecapView } from "../../src/ui/recap-panel.ts";
import type { Recap, RecapEntry } from "../../src/rules/listening-recap.ts";

const KO = textFor("ko");
const HOUR = 3_600_000;
const entry = (title: string, artist: string, plays: number): RecapEntry => ({ key: `song:${title}`, title, artists: [artist], uploader: null, platform: null, thumbnail: null, confirmed: true, plays, heardMs: plays * 200_000, days: 3, keys: [`yt:${title}`] });
const open: Recap = {
  version: 2,
  opened: true,
  heardMs: 5 * HOUR,
  needMs: 0,
  chapters: [
    { kind: "intro", cards: [{ kind: "total", heardMs: 5 * HOUR, plays: 90, days: 10, longestStreak: 4, before: null, first: null }] },
    { kind: "songs", cards: [{ kind: "songs", entries: [entry("残響散歌", "Aimer", 30), entry("アイドル", "YOASOBI", 20), entry("唱", "Ado", 10)].map((e) => ({ ...e, move: null })) }] },
    { kind: "habits", cards: [{ kind: "personality", type: "night", value: 0.5, metrics: { night: 0.5 } }] },
  ],
};
const view = (over: Partial<RecapView> = {}): RecapView => ({ scope: "guild", period: { kind: "month", y: 2026, m: 10 }, choices: [{ kind: "month", y: 2026, m: 10 }], guildId: "g1", owner: null, canSwitch: true, canShare: true, shared: false, recording: true, ongoing: false, timeZone: "Asia/Seoul", recap: open, mosaic: null, ...over });
const textOf = (v: RecapView) => JSON.stringify(recapPanel(KO, v).view.toJSON());

test("열린 리캡: 들은 시간, 성향, 많이 들은 곡을 적고 기간 메뉴, 범위 바꾸기, 채널에 올리기를 단다", () => {
  const json = textOf(view());
  for (const part of ["서버 리캡 2026년 10월", "재생 **90번**", "밤에 듣는 편", "1. 残響散歌 - Aimer (30번)", "recap:period:guild", "recap:scope:me:month:2026-10", "recap:share:guild:month:2026-10"]) assert.ok(json.includes(part), part);
});

test("열리지 않은 리캡은 더 들어야 하는 시간을 알리고 채널에 올리기를 달지 않는다", () => {
  const json = textOf(view({ recap: { version: 2, opened: false, heardMs: HOUR, needMs: HOUR, chapters: [] } }));
  assert.ok(json.includes("아직 리캡을 만들 만큼 듣지 않았어요."));
  assert.ok(!json.includes("recap:share"));
});

test("채널에 올린 리캡은 메뉴와 버튼 없이 그린다. 서버 리캡은 센 채널의 기준을, 내 리캡은 주인 이름을 적는다", () => {
  const shared = textOf(view({ shared: true }));
  assert.ok(!shared.includes("recap:period") && !shared.includes("recap:share"));
  assert.ok(shared.includes("이 채널을 보는 사람 모두가 볼 수 있는 음성 채널의 기록만 담았어요."));
  assert.ok(textOf(view({ scope: "me" })).includes("recap:share:me:month:2026-10"), "서버 안에서는 내 리캡도 올릴 수 있다");
  assert.ok(!textOf(view({ scope: "me", canShare: false })).includes("recap:share"), "DM에서는 달지 않는다");
  assert.ok(textOf(view({ scope: "me", shared: true, owner: "철수" })).includes("철수님의 리캡 2026년 10월"));
});
