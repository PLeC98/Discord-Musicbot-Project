// 같은 가수, 같은 곡의 다른 표기를 묶는다. 곡 정보 판정이 항목마다 남긴 이름 짝(name_links)으로 묶음을 만들고,
// 묶음마다 대표 키와 표시 이름을 정한다. 통계 조회 워커와 봇 스레드(이미 확인된 곡과 대조)가 같은 묶음을 쓴다.
// 묶음은 기간과 상관없이 표 전체로 만든다(같은 가수가 기간에 따라 다른 이름으로 보이지 않게)

import { nameKey, mergeTitle } from "./track-title.ts";

/**
 * 이름 짝 하나. kind: artist는 가수끼리(b가 "up:"로 시작하면 올린 사람 채널), song은 같은 가수의 곡 제목끼리("가수 키|가수 키\0곡 키", 가수는 함께 부른 사람 모두).
 * source: 짝을 만든 근거(title 제목의 괄호, card 카드와 제목, channel 채널 이름의 두 표기, uploader 같은 채널, edit 사람이 이은 것, musicbrainz와 vocadb 외부 조회의 이름과 별칭), target: 짝을 남긴 재생 항목(사람이 이은 것은 "edit:수정 번호")
 */
type NameLink = { kind: "artist" | "song"; a: string; b: string; aName: string | null; bName: string | null; source: "title" | "card" | "channel" | "uploader" | "edit" | "musicbrainz" | "vocadb"; target: string };

// 라틴 글자가 아닌 표기(원문 표기)가 있으면 그것을 표시한다
const NON_LATIN = /[^\p{Script=Latin}\p{N}\p{P}\p{S}\s]/u;

class UnionFind {
  #parent = new Map<string, string>();
  find(x: string): string {
    let root = x;
    while (this.#parent.has(root) && this.#parent.get(root) !== root) root = this.#parent.get(root) as string;
    // 경로 압축
    let at = x;
    while (at !== root) {
      const next = this.#parent.get(at) as string;
      this.#parent.set(at, root);
      at = next;
    }
    return root;
  }
  union(a: string, b: string) {
    const ra = this.find(a);
    const rb = this.find(b);
    // 작은 키가 대표다(넣는 순서와 상관없이 같은 대표)
    if (ra === rb) return;
    if (ra < rb) this.#parent.set(rb, ra);
    else this.#parent.set(ra, rb);
  }
}

/** 이름 짝들로 만든 묶음. 짝이 없는 이름은 혼자 한 묶음이다 */
class NameGroups {
  readonly #artists = new UnionFind();
  readonly #songs = new UnionFind();
  // 대표 키마다 표시 이름(원문 표기 우선, 그다음 짝에 많이 나온 것, 그다음 글자 순)
  readonly #display = new Map<string, string>();

  constructor(links: readonly NameLink[] = []) {
    const job = this.#fill(links, Infinity);
    while (!job.next().done);
  }

  /**
   * 나눠 만들기: every번 작업할 때마다 멈추는 제너레이터(봇 스레드가 여러 틱에 걸쳐 돌린다). 다 돌면 묶음을 돌려준다. 결과는 생성자와 같다
   */
  static *build(links: readonly NameLink[], every = 1000): Generator<void, NameGroups> {
    const groups = new NameGroups();
    yield* groups.#fill(links, every);
    return groups;
  }

  *#fill(links: readonly NameLink[], every: number): Generator<void, void> {
    let work = 0;
    const tick = () => ++work % every === 0;
    const artistLinks = links.filter((l) => l.kind === "artist");
    for (const l of artistLinks) {
      this.#artists.union(l.a, l.b);
      if (tick()) yield;
    }
    const counts = new Map<string, Map<string, number>>();
    for (const l of artistLinks) {
      for (const [key, name] of [
        [l.a, l.aName],
        [l.b, l.bName],
      ] as const) {
        if (!name || key.startsWith("up:")) continue;
        const rep = this.#artists.find(key);
        const names = counts.get(rep) ?? new Map<string, number>();
        names.set(name, (names.get(name) ?? 0) + 1);
        counts.set(rep, names);
      }
      if (tick()) yield;
    }
    for (const [rep, names] of counts) {
      this.#display.set(rep, pickName(names));
      if (tick()) yield;
    }
    // 곡 제목의 짝은 가수 부분을 대표 키들(글자 순)로 바꿔 묶는다(가수 표기나 적은 순서가 달라도 같은 곡의 짝이 모인다)
    for (const l of links) {
      if (l.kind !== "song") continue;
      this.#songs.union(this.#songNode(l.a), this.#songNode(l.b));
      if (tick()) yield;
    }
  }

  #songNode(node: string): string {
    const [artists = "", title = ""] = node.split("\u0000");
    return `${this.#reps(artists.split("|")).join("|")}\u0000${title}`;
  }

  // 가수 키들의 대표 키(중복을 빼고 글자 순)
  #reps(keys: readonly string[]): string[] {
    return [...new Set(keys.filter(Boolean).map((k) => this.#artists.find(k)))].sort();
  }

  /** 가수 이름의 대표 키 */
  artistKey(name: string): string {
    return this.#artists.find(nameKey(name));
  }

  /** 가수 이름을 표시 이름으로. 묶음이 없으면 그대로 */
  artistName(name: string): string {
    return this.#display.get(this.artistKey(name)) ?? name;
  }

  /**
   * 저장된 합치는 키(판정이 이름 묶음 없이 만든 "종류:가수 키|가수 키\u0000곡 제목 키")를 대표 키로 바꾼다.
   * 이름과 곡 제목을 다시 정규화하지 않아 많은 항목을 빠르게 바꾼다. songKey(종류, 가수, 곡 제목)와 같은 값이다
   */
  fromStored(stored: string): string {
    const prefix = /^(cover|derivative|unknown|not-music|broadcast):/.exec(stored)?.[0] ?? "";
    const [artistPart = "", titleKey = ""] = stored.slice(prefix.length).split("\u0000");
    const reps = this.#reps(artistPart.split("|"));
    if (!reps.length) return stored;
    const titleRep = this.#songs.find(`${reps.join("|")}\u0000${titleKey}`).split("\u0000")[1] ?? "";
    return `${prefix}${reps.join("|")}\u0000${titleRep}`;
  }

  /** 저장된 합치는 키의 가수들의 대표 키 */
  artistsFromStored(stored: string): string[] {
    const body = stored.replace(/^(cover|derivative|unknown|not-music|broadcast):/, "");
    return (body.split("\u0000")[0] ?? "")
      .split("|")
      .filter(Boolean)
      .map((k) => this.#artists.find(k));
  }

  /** 합치는 키: 종류(곡, 사운드트랙이 아니면 붙인다), 가수의 대표 키(글자 순), 곡 제목의 대표 키. 가수나 제목이 없으면 null */
  songKey(kind: string, artists: readonly string[], title: string | null): string | null {
    if (!artists.length || !title) return null;
    const reps = this.#reps(artists.map(nameKey));
    const node = this.#songs.find(`${reps.join("|")}\u0000${nameKey(mergeTitle(title))}`);
    const titleRep = node.split("\u0000")[1] ?? "";
    return `${kind === "song" || kind === "soundtrack" ? "" : `${kind}:`}${reps.join("|")}\u0000${titleRep}`;
  }
}

function pickName(names: Map<string, number>): string {
  return [...names].sort(([a, x], [b, y]) => Number(NON_LATIN.test(b)) - Number(NON_LATIN.test(a)) || y - x || (a < b ? -1 : a > b ? 1 : 0))[0]?.[0] ?? "";
}

export { NameGroups };
export type { NameLink };
