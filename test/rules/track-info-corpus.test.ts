// src/rules/track-info.ts: 표본(test/fixtures/track-info/genre-sample.json)의 직접 적은 정답과 맞는다.
// 종류와 확인 여부는 허용되는 값 중 하나여야 하고, 확인된 가수는 정답의 이름 중 하나여야 하며 "나오면 틀린 이름"이면 안 된다.
// 규칙으로 풀 수 없다고 본 항목은 KNOWN에 까닭과 함께 둔다. 검증용 세트(holdout)는 규칙을 만드는 동안 보지 않고 따로 측정한다

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { judgeTrack, type TrackInfo } from "../../src/rules/track-info.ts";
import { nameForms, same } from "../../src/rules/track-title.ts";

type Answer = { k: string; a: string[]; t: string[]; e: string; no?: string[]; w?: string; note?: string };
type Item = { id: string; lengthMs: number; raw: Record<string, unknown>; answer: Answer; holdout: boolean };
const { items } = JSON.parse(fs.readFileSync(new URL("../fixtures/track-info/genre-sample.json", import.meta.url), "utf8")) as { items: Item[] };

/** 규칙으로 풀 수 없다고 본 항목과 까닭 */
const KNOWN: Record<string, string> = {
  BWNRfMLmdXw: "AI로 만든 패러디인데 제목과 설명란 앞부분에 AI, 패러디 표시가 없다",
  TaePX9sKIcQ: "트랩 리믹스인데 리믹스라는 말이 설명란에만 있다(설명란의 리믹스 언급은 공식 영상에도 흔해 보지 않는다)",
  "VYkWj_D2-xA": "재즈 스탠더드 연습 영상. 제목의 Learn으로 강의(음악 아님)가 된다. 정답은 곡이나 모름",
  "tGzABA-cDBQ": "뮤직비디오 모음인데 제목에 모음 표시가 없다(채널 이름 K-Pop 2020뿐)",
};

const EVIDENCE = { confirmed: "c", candidate: "p", none: "n" } as const;
const named = (name: string, list: string[]) => list.some((x) => same(nameForms(name), nameForms(x)));

/** 정답과 어긋난 점들. 맞으면 빈 배열 */
function problemsOf(info: TrackInfo, answer: Answer): string[] {
  const out: string[] = [];
  if (!answer.k.split("|").includes(info.kind)) out.push(`종류 ${info.kind}(정답 ${answer.k})`);
  if (!answer.e.split("|").includes(EVIDENCE[info.evidence])) out.push(`확인 ${info.evidence}(정답 ${answer.e})`);
  if (info.evidence === "confirmed") {
    if (answer.a.length && !info.artists.some((n) => named(n, answer.a))) out.push(`가수 ${info.artists.join(", ")}(정답 ${answer.a.join(" | ")})`);
    const wrong = info.artists.filter((n) => named(n, answer.no ?? []));
    if (wrong.length) out.push(`틀린 가수 ${wrong.join(", ")}`);
  }
  return out;
}

const judge = (item: Item) => judgeTrack({ key: `yt:${item.id}`, kind: "track", raw: item.raw, rawSource: "yt-dlp", requests: [], lengthMs: item.lengthMs });

test("표본: 규칙 개발용 세트가 정답과 맞는다(KNOWN 항목 제외)", () => {
  const misses = items
    .filter((item) => !item.holdout)
    .flatMap((item) => {
      const problems = problemsOf(judge(item), item.answer);
      return problems.length && !KNOWN[item.id] ? [`${item.id} ${String(item.raw.title).slice(0, 50)}: ${problems.join("; ")}`] : [];
    });
  assert.deepEqual(misses, []);
});

test("표본: KNOWN에 둔 항목은 지금도 틀린다(고쳐지면 KNOWN에서 뺀다)", () => {
  const fixed = Object.keys(KNOWN).filter((id) => {
    const item = items.find((one) => one.id === id);
    return item && !problemsOf(judge(item), item.answer).length;
  });
  assert.deepEqual(fixed, []);
});

export { problemsOf, judge, items };
