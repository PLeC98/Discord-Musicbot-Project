// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 외부 데이터가 준 장르를 통계 분포의 장르 그룹으로 옮긴다. 장르 그룹은 애플의 장르를 바탕으로 국내 음원 앱처럼 묶는다(록과 메탈은 한 그룹, J-rock은 J-POP).
// 맞는 것이 없으면 기타다(억지로 가까운 장르 그룹에 넣지 않는다)

const GENRE_GROUPS = ["kpop", "jpop", "pop", "ballad", "dance", "electronic", "hiphop", "rnb", "rock", "indie", "folk", "ost", "anime", "classical", "jazz", "latin", "world", "trot", "other"] as const;
type GenreGroup = (typeof GENRE_GROUPS)[number];

/** 정확히 같은 이름(정규화한 뒤). 낱말 규칙으로는 틀리게 가는 것과 일본어 표기 */
const EXACT: Record<string, GenreGroup> = {
  "korean ballad": "ballad",
  "k-ballad": "ballad",
  ballad: "ballad",
  "j-rock": "jpop",
  "visual kei": "jpop",
  "city pop": "jpop",
  "shibuya-kei": "jpop",
  渋谷系: "jpop",
  "j-core": "electronic",
  "happy hardcore": "electronic",
  "hardcore techno": "electronic",
  "trap edm": "electronic",
  "electro swing": "electronic",
  "future funk": "electronic",
  "dance-pop": "dance",
  "dance-rock": "rock",
  "electronic rock": "rock",
  "digital rock": "rock",
  "pop rock": "rock",
  "piano-rock": "rock",
  "funk rock": "rock",
  "funk metal": "rock",
  "pop punk": "rock",
  "ska punk": "rock",
  "pop rap": "hiphop",
  "emo rap": "hiphop",
  "hip hop soul": "rnb",
  "new jack swing": "rnb",
  "film scores": "ost",
  "films/games": "ost",
  "tv soundtrack": "ost",
  "rock opera": "rock",
  "rap rock": "rock",
  "rap metal": "rock",
  "chamber pop": "pop",
  "baroque pop": "pop",
  "art pop": "pop",
  "orchestral pop": "pop",
  "latin pop": "latin",
  "alternative dance": "dance",
  "dance rock": "rock",
  // 일본어 표기
  シンセポップ: "pop",
  エレクトロポップ: "pop",
  "ダンス・ポップ": "dance",
  ダンスロック: "rock",
  "ファンク・ロック": "rock",
  "ニュー・ウェイヴ": "rock",
  オルタナティブ: "rock",
  "オルタナティヴ・ロック": "rock",
  "ポップ・ミュージック": "pop",
  マンドポップ: "pop",
  "ポスト・ディスコ": "dance",
  "singer/songwriter": "folk",
  "singer-songwriter": "folk",
  "folk pop": "folk",
  "celtic folk": "world",
  "folk song": "folk",
  "new age": "other",
  instrumental: "other",
  holiday: "other",
  "asian music": "other",
  "international pop": "pop",
  "french pop": "pop",
  "teen pop": "pop",
  "pop latino": "latin",
  "baile funk": "latin",
  "reggae-pop": "world",
  アニメ: "anime",
  アニソン: "anime",
  ロック: "rock",
  日本のロック: "jpop",
  ハードロック: "rock",
  グランジ: "rock",
  ポップ: "pop",
  ダンス: "dance",
  エレクトロニック: "electronic",
  ヒップホップ: "hiphop",
  "ヒップホップ/ラップ": "hiphop",
  "コンテンポラリー・r&b": "rnb",
  ファンク: "rnb",
  ジャズ: "jazz",
  クラシック: "classical",
};

/** 낱말 규칙. 위에서부터 처음 맞는 것(좁은 규칙이 앞: symphonic metal은 클래식이 아니라 록/메탈) */
const RULES: ReadonlyArray<readonly [RegExp, GenreGroup]> = [
  [/\btrot\b|트로트/, "trot"],
  [/\bk-?pop\b|케이팝/, "kpop"],
  [/\bj-?pop\b|\bj-?rock\b|\bj-?rap\b|\bakishibu\b/, "jpop"],
  [/\banime\b|\banison\b/, "anime"],
  [/metal|metalcore|deathcore|djent|grindcore/, "rock"],
  [/hip[- ]?hop|\brap\b|\btrap\b|drill|grime|boom bap|gangsta/, "hiphop"],
  [/\brock\b|\bpunk\b|grunge|\bemo\b|hardcore|post-(hardcore|punk|rock|grunge)|shoegaze|garage rock|psychedelic|rockabilly|\bska\b|new wave|britpop/, "rock"],
  [/soundtrack|\bscore\b|video game|game music|\bmusical\b|\bost\b|show tunes/, "ost"],
  [/r&b|\brnb\b|rhythm (and|&) blues|\bsoul\b|\bfunk\b|motown|quiet storm/, "rnb"],
  [/\bedm\b|house|techno|trance|dubstep|brostep|drum and bass|\bdnb\b|jungle|breakbeat|breaks|electro|chiptune|bitpop|\b8-bit\b|\b16-bit\b|synthwave|vaporwave|future bass|hardstyle|garage|ambient|downtempo|chillout|idm|industrial|footwork|jersey club|amapiano|club|lo-?fi|glitch|artcore|hyperpop|electronica|electronic/, "electronic"],
  [/\bdance\b|disco|eurobeat|eurodance|hi-nrg/, "dance"],
  [/jazz|swing|bossa nova|big band|bebop|\bblues?\b.*jazz/, "jazz"],
  [/classical|baroque|romantic|opera|orchestral|symphon|chamber|concerto|sonata|waltz|impressionis|minimalism|choral|requiem/, "classical"],
  [/latin|reggaet|cumbia|bachata|salsa|merengue|mexican|mexicano|brazil|corrido|banda|norteñ|sertanej|samba|forró|tango|bolero|flamenco/, "latin"],
  [/afro|highlife|reggae|dancehall|soca|calypso|arabic|bollywood|filmi|bhangra|k?izomba|celtic|world|qawwali|klezmer|fado|gamelan|\bmpb\b/, "world"],
  [/\bfolk\b|country|bluegrass|americana|\bblues\b|singer.?songwriter|acoustic/, "folk"],
  [/\bindie\b|bedroom pop|lo-fi indie/, "indie"],
  [/\bpop\b|mandopop|cantopop|c-pop|synth-?pop|electropop|technopop|idol|kayōkyoku|kayokyoku|歌謡/, "pop"],
  // 다른 말 없이 쓴 alternative(iTunes)는 록이다
  [/alternative|オルタナ/, "rock"],
];

const normal = (name: string) => name.normalize("NFKC").toLowerCase().replace(/_/g, " ").replace(/\s+/g, " ").trim();

function genreGroupOf(name: string): GenreGroup {
  const key = normal(name);
  if (!key) return "other";
  const exact = EXACT[key];
  if (exact) return exact;
  return RULES.find(([pattern]) => pattern.test(key))?.[1] ?? "other";
}

/** 한국 고유 장르 그룹: 나라별 장르 그룹(K-POP)보다 투표가 같거나 많으면 이 그룹을 선택한다 */
const KOREAN: readonly GenreGroup[] = ["trot", "ballad"];
/** 나라별 장르 그룹: 장르에 하나라도 있으면 다른 그룹보다 먼저 선택한다(국내 음원 앱처럼 일본 곡의 록도 J-POP으로 묶는다) */
const REGIONAL: readonly GenreGroup[] = ["kpop", "jpop"];

/** 곡 하나의 장르 그룹(장르가 없으면 null): 한국 고유 그룹, 나라별 그룹, 투표 수(없으면 1) 합이 큰 그룹 순. 기타는 다른 그룹이 없을 때만 선택한다 */
function trackGenreGroup(genres: ReadonlyArray<string | { name: string; count?: number | null }>): GenreGroup | null {
  const sums = new Map<GenreGroup, number>();
  for (const g of genres) {
    const name = typeof g === "string" ? g : g.name;
    const weight = typeof g === "string" ? 1 : Math.max(1, g.count ?? 1);
    const group = genreGroupOf(name);
    sums.set(group, (sums.get(group) ?? 0) + weight);
  }
  if (!sums.size) return null;
  const regional = REGIONAL.filter((group) => sums.has(group)).sort((a, b) => (sums.get(b) ?? 0) - (sums.get(a) ?? 0))[0];
  const korean = KOREAN.filter((group) => sums.has(group)).sort((a, b) => (sums.get(b) ?? 0) - (sums.get(a) ?? 0))[0];
  if (korean && (sums.get(korean) ?? 0) >= (regional ? (sums.get(regional) ?? 0) : 0)) return korean;
  if (regional) return regional;
  const ranked = [...sums].filter(([group]) => group !== "other" || sums.size === 1);
  return ranked.reduce((best, next) => (next[1] > best[1] ? next : best))[0];
}

export { GENRE_GROUPS, genreGroupOf, trackGenreGroup };
export type { GenreGroup };
