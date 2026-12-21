// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 곡 정보 판정 표본(test/fixtures/track-info/*.json)을 읽고, 판정을 손으로 적은 정답과 맞춰 어긋난 점을 낸다

import fs from "node:fs";
import { judgeTrack, type TrackInfo } from "../../src/rules/track-info.ts";
import { nameForms, norm, same, stripVersion } from "../../src/rules/track-title.ts";

/** 정답. k: 종류(여럿이면 |), a: 가수(표기가 여럿이면 모두), t: 곡 제목, e: 확인 여부(c 확인, p 후보, n 없음. 여럿이면 |), no: 가수로 나오면 틀린 이름, w: 작품 */
type Answer = { k: string; a: string[]; t: string[]; e: string; no?: string[]; w?: string; note?: string };
/** 표본 하나. holdout: 규칙을 고치는 동안 보지 않고 마지막에만 재는 부분 */
type Item = { id: string; lengthMs: number; raw: Record<string, unknown>; answer: Answer; holdout: boolean };

const sampleOf = (name: string): Item[] => (JSON.parse(fs.readFileSync(new URL(`../fixtures/track-info/${name}.json`, import.meta.url), "utf8")) as { items: Item[] }).items;

const EVIDENCE = { confirmed: "c", candidate: "p", none: "n" } as const;
const named = (name: string, list: string[]) => list.some((x) => same(nameForms(name), nameForms(x)));
const exactly = (name: string, list: string[]) => list.some((x) => nameForms(name).some((f) => nameForms(x).includes(f)));
// 곡 제목이 맞는지: 버전 표기를 뗀 두 제목 중 하나가 다른 쪽을 포함하는지 본다
const titled = (title: string | null, answer: string) => {
  const a = norm(stripVersion(title));
  const b = norm(stripVersion(answer));
  return Boolean(a && b && (a.includes(b) || b.includes(a)));
};

/** 정답과 어긋난 점들. 맞으면 빈 배열. work면 작품(w)도 본다 */
function problemsOf(info: TrackInfo, answer: Answer, { work = false }: { work?: boolean } = {}): string[] {
  const out: string[] = [];
  if (!answer.k.split("|").includes(info.kind)) out.push(`종류 ${info.kind}(정답 ${answer.k})`);
  if (!answer.e.split("|").includes(EVIDENCE[info.evidence])) out.push(`확인 ${info.evidence}(정답 ${answer.e})`);
  if (info.evidence === "confirmed") {
    if (answer.a.length && !info.artists.some((n) => named(n, answer.a))) out.push(`가수 ${info.artists.join(", ")}(정답 ${answer.a.join(" | ")})`);
    // 정답 이름과 형태가 똑같으면 no의 이름을 포함해도("GIMS", no "GIMS Music World") 틀린 가수가 아니다
    const wrong = info.artists.filter((n) => named(n, answer.no ?? []) && !exactly(n, answer.a));
    if (wrong.length) out.push(`틀린 가수 ${wrong.join(", ")}`);
    if (answer.t.length && !answer.t.some((t) => titled(info.title, t))) out.push(`곡 ${info.title ?? "없음"}(정답 ${answer.t.join(" | ")})`);
  }
  if (work && answer.w !== undefined && info.work && !norm(info.work).includes(norm(answer.w))) out.push(`작품 ${info.work}(정답 ${answer.w})`);
  return out;
}

const judge = (item: Item) => judgeTrack({ key: `yt:${item.id}`, kind: "track", raw: item.raw, rawSource: "yt-dlp", requests: [], lengthMs: item.lengthMs });

/** 표본의 어긋난 항목(known에 둔 것은 빼고). holdout을 넣을지 고른다 */
function missesOf(items: Item[], known: Record<string, string>, { holdout = false, work = false }: { holdout?: boolean; work?: boolean } = {}): string[] {
  return items
    .filter((item) => holdout || !item.holdout)
    .flatMap((item) => {
      const problems = problemsOf(judge(item), item.answer, { work });
      return problems.length && !known[item.id] ? [`${item.id} ${String(item.raw.title).slice(0, 50)}: ${problems.join("; ")}`] : [];
    });
}

/** known에 둔 항목 중 이제 맞는 것(known에서 뺄 것) */
const fixedOf = (items: Item[], known: Record<string, string>, { work = false }: { work?: boolean } = {}) =>
  Object.keys(known).filter((id) => {
    const item = items.find((one) => one.id === id);
    return item && !problemsOf(judge(item), item.answer, { work }).length;
  });

export { sampleOf, problemsOf, judge, missesOf, fixedOf };
export type { Answer, Item };
