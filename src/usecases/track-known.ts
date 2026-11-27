// 이미 확인된 곡의 색인(봇 스레드). 곡 정보 판정이 후보를 이미 확인된 곡과 대조할 때 쓴다.
// 자기 근거로 확인된 곡과 가수만 색인에 넣는다(대조로 확인한 항목은 넣지 않아, 판정 순서와 상관없이 같은 결과가 된다).
// 다시 만들 때마다 색인과 맞지 않게 된 항목(확인된 곡과 같아진 후보, 근거가 사라진 대조 확인)을 돌려준다

import { NameGroups, type NameLink } from "../rules/name-groups.ts";
import type { JudgeContext } from "../rules/track-info.ts";
import type { KnownRow } from "../store/track-info.ts";

const BY_MATCH = new Set(["known-song", "known-artist"]);

/** 색인 하나. 곡 정보 전부와 이름 짝 전부로 만든다 */
class KnownIndex {
  groups: NameGroups;
  // 합치는 키마다 자기 근거로 확인된 곡의 길이(ms, 모르면 null)
  readonly #songs = new Map<string, Array<number | null>>();
  // 자기 근거로 확인된 가수의 대표 키
  readonly #artists = new Set<string>();

  constructor(rows: readonly KnownRow[], links: readonly NameLink[]) {
    this.groups = new NameGroups(links);
    const job = this.#fill(rows, Infinity);
    while (!job.next().done);
  }

  /** 나눠 만들기: every번 작업할 때마다 멈추는 제너레이터(봇 스레드가 여러 틱에 걸쳐 돌린다). 결과는 생성자와 같다 */
  static *build(rows: readonly KnownRow[], links: readonly NameLink[], every = 1000): Generator<void, KnownIndex> {
    const index = new KnownIndex([], []);
    index.groups = yield* NameGroups.build(links, every);
    yield* index.#fill(rows, every);
    return index;
  }

  *#fill(rows: readonly KnownRow[], every: number): Generator<void, void> {
    let work = 0;
    for (const r of rows) {
      if (++work % every === 0) yield;
      if (r.evidence !== "confirmed" || BY_MATCH.has(r.source ?? "") || !r.songKey) continue;
      for (const key of this.groups.artistsFromStored(r.songKey)) this.#artists.add(key);
      if (r.kind !== "song") continue;
      const key = this.groups.fromStored(r.songKey);
      const lengths = this.#songs.get(key);
      if (lengths) lengths.push(r.lengthMs);
      else this.#songs.set(key, [r.lengthMs]);
    }
  }

  /** 판정에 넘길 봇 전체의 정보 */
  context(): JudgeContext {
    return {
      groups: this.groups,
      knownSong: (key) => this.#songs.get(key),
      knownArtist: (key) => this.#artists.has(key),
    };
  }

  /**
   * 이 색인과 맞지 않게 된 항목: 확인된 곡과 키가 같거나 가수가 모두 확인된 후보(곡), 대조로 확인했는데 그 근거가 이 색인에 없는 것.
   * 다시 판정해도 결과가 같은 후보가 매번 다시 나오지 않게, seen에 남긴 지난 판단과 같으면 빼고 seen을 갱신한다
   */
  stale(rows: readonly KnownRow[], seen: Map<string, string>): string[] {
    const job = this.staleJob(rows, seen, Infinity);
    let step = job.next();
    while (!step.done) step = job.next();
    return step.value;
  }

  /** stale를 나눠 돌리는 제너레이터(every번마다 멈춘다) */
  *staleJob(rows: readonly KnownRow[], seen: Map<string, string>, every = 1000): Generator<void, string[]> {
    const out: string[] = [];
    let work = 0;
    for (const r of rows) {
      if (++work % every === 0) yield;
      const mark = this.#markOf(r);
      if (mark === null) {
        seen.delete(r.target);
        continue;
      }
      if (seen.get(r.target) === mark) continue;
      seen.set(r.target, mark);
      if (mark !== "none") out.push(r.target);
    }
    return out;
  }

  // 항목 하나가 이 색인에서 어떤 상태인가: song(같은 곡이 확인됨), artist(가수가 모두 확인됨), lost(대조 확인의 근거가 없음), none(해당 없음), null(색인과 무관)
  #markOf(r: KnownRow): string | null {
    const byMatch = r.evidence === "confirmed" && BY_MATCH.has(r.source ?? "");
    const candidate = r.evidence === "candidate" && r.kind === "song";
    if (!byMatch && !candidate) return null;
    if (!r.songKey) return byMatch ? "lost" : "none";
    const song = this.#songs.has(this.groups.fromStored(r.songKey));
    const artists = this.groups.artistsFromStored(r.songKey);
    const artist = artists.length > 0 && artists.every((a) => this.#artists.has(a));
    if (byMatch) return (r.source === "known-song" ? song : artist) ? "none" : "lost";
    return song ? "song" : artist ? "artist" : "none";
  }
}

export { KnownIndex };
