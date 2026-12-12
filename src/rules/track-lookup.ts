// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 외부 조회의 키, 키와 요청의 대응, 다시 조회할 시점.
// 키는 실제로 보내는 글자로 만든다(판정 규칙이 바뀌어도 같은 질문이면 저장한 결과를 쓴다). AcoustID는 지문을 저장하지 않아 재생 항목 키로 만든다

const DAY_MS = 86_400_000;

type LookupRequest =
  { service: "musicbrainz"; op: "isrc"; isrc: string } | { service: "musicbrainz"; op: "find-artist"; name: string } | { service: "musicbrainz"; op: "find-recording"; artistId: string; title: string } | { service: "musicbrainz"; op: "recording"; id: string } | { service: "musicbrainz"; op: "artist"; id: string } | { service: "itunes"; op: "search"; country: string; term: string } | { service: "vocadb"; op: "youtube"; videoId: string } | { service: "acoustid"; op: "fingerprint"; target: string };

type LookupService = LookupRequest["service"];

/** 조회하는 글자: 호환 문자로 바꾸고 소문자, 공백 하나로(검색은 대소문자를 가리지 않는다) */
const queryText = (text: string) => text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

const SEP = "\u0000";
/** AcoustID 키의 앞머리(뒤는 재생 항목 키) */
const ACOUSTID = "acoustid:";
/** AcoustID로 조회하는 곡 정보의 종류(방송과 음악 아님은 조회하지 않는다) */
const ACOUSTID_KINDS: readonly string[] = ["song", "cover", "derivative", "unknown"];

function keyOf(r: LookupRequest): string {
  switch (r.op) {
    case "isrc":
      return `mb:isrc:${r.isrc}`;
    // 받는 개수가 바뀌면 키 앞머리를 바꾼다(개수가 다른 저장 결과를 쓰지 않게)
    case "find-artist":
      return `mb:artists:${r.name}`;
    case "find-recording":
      return `mb:find-recording:${r.artistId}${SEP}${r.title}`;
    case "recording":
      return `mb:recording:${r.id}`;
    case "artist":
      return `mb:artist:${r.id}`;
    case "search":
      return `itunes:${r.country}:${r.term}`;
    case "youtube":
      return `vocadb:youtube:${r.videoId}`;
    case "fingerprint":
      return `${ACOUSTID}${r.target}`;
  }
}

/** 키의 앞머리(서비스:조회)마다 나머지를 요청으로 읽는 것. 모르는 모양이면 null */
const PARSE: Record<string, (rest: string) => LookupRequest | null> = {
  "mb:isrc": (isrc) => ({ service: "musicbrainz", op: "isrc", isrc }),
  "mb:artists": (name) => ({ service: "musicbrainz", op: "find-artist", name }),
  "mb:recording": (id) => ({ service: "musicbrainz", op: "recording", id }),
  "mb:artist": (id) => ({ service: "musicbrainz", op: "artist", id }),
  "mb:find-recording": (rest) => {
    const [artistId = "", title = ""] = rest.split(SEP);
    return artistId && title ? { service: "musicbrainz", op: "find-recording", artistId, title } : null;
  },
  "vocadb:youtube": (videoId) => ({ service: "vocadb", op: "youtube", videoId }),
};

/** 모르는 모양이면 null */
function requestOf(key: string): LookupRequest | null {
  if (key.startsWith(ACOUSTID)) return key.length > ACOUSTID.length ? { service: "acoustid", op: "fingerprint", target: key.slice(ACOUSTID.length) } : null;
  const m = /^(mb|itunes|vocadb):([a-z-]+):(.+)$/s.exec(key);
  if (!m) return null;
  const [, service = "", op = "", rest = ""] = m;
  if (service === "itunes") return /^[a-z]{2}$/.test(op) ? { service: "itunes", op: "search", country: op, term: rest } : null;
  return PARSE[`${service}:${op}`]?.(rest) ?? null;
}

/** 이어서 없다는 응답을 받은 횟수마다 다시 조회하기까지의 간격. 다 쓰면 다시 조회하지 않는다(막 나온 곡은 며칠 뒤에 올라온다) */
const RETRY_AFTER_MS = [DAY_MS, 7 * DAY_MS, 30 * DAY_MS];

/** misses: 이어서 없다는 응답을 받은 횟수. null이면 다시 조회하지 않는다 */
function retryAtOf(misses: number, askedAt: number): number | null {
  if (misses <= 0) return null;
  const wait = RETRY_AFTER_MS[misses - 1];
  return wait === undefined ? null : askedAt + wait;
}

export { keyOf, requestOf, queryText, retryAtOf, RETRY_AFTER_MS, ACOUSTID, ACOUSTID_KINDS };
export type { LookupRequest, LookupService };
