// 외부 데이터가 준 장르(MusicBrainz의 세밀한 장르, iTunes의 큰 갈래, VocaDB 태그, 파일 태그)를 통계 분포의 갈래로 옮긴다.
// 갈래는 애플의 장르를 바탕으로 국내 음원 앱처럼 묶는다(록과 메탈은 한 갈래, 애플처럼 J-rock은 J-POP 아래). 안쪽 키는 영어이고 화면 이름은 문구 묶음에 있다.
// 정확히 같은 이름을 먼저 보고, 없으면 낱말 규칙을 위에서부터 본다(symphonic metal이 클래식이 아니라 록/메탈로 가도록 좁은 규칙이 앞에 있다).
// 맞는 것이 없으면 기타다(억지로 가까운 갈래에 넣지 않는다)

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
  // 일본어 표기(VocaDB, 위키데이터 쪽 이름)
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

/** 낱말 규칙. 위에서부터 보고 처음 맞는 것을 쓴다 */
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
  // 다른 말 없이 쓴 alternative(iTunes의 Alternative)는 록이다. alternative r&b, alternative pop은 앞 규칙이 먼저 잡는다
  [/alternative|オルタナ/, "rock"],
];

/** 장르 이름의 정규화: 소문자, 호환 문자, 앞뒤 공백, 밑줄과 전각 빗금 */
const normal = (name: string) => name.normalize("NFKC").toLowerCase().replace(/_/g, " ").replace(/\s+/g, " ").trim();

/** 장르 이름 하나의 갈래 */
function genreGroupOf(name: string): GenreGroup {
  const key = normal(name);
  if (!key) return "other";
  const exact = EXACT[key];
  if (exact) return exact;
  return RULES.find(([pattern]) => pattern.test(key))?.[1] ?? "other";
}

/** 한국 고유 갈래: 나라 갈래(K-POP)보다 투표가 같거나 많으면 그것 */
const KOREAN: readonly GenreGroup[] = ["trot", "ballad"];
/** 나라 갈래: 장르에 하나라도 있으면 다른 갈래보다 먼저(국내 음원 앱처럼 일본 곡의 록도 J-POP으로 묶는다) */
const REGIONAL: readonly GenreGroup[] = ["kpop", "jpop"];

/**
 * 곡 하나의 갈래: 한국 고유 갈래가 나라 갈래 이상으로 투표를 받았으면 그것, 다음으로 나라 갈래(둘이면 투표가 많은 쪽), 없으면 장르마다 갈래를 정하고 가중치(MusicBrainz의 투표 수, 없으면 1)를 갈래별로 더해 가장 큰 것. 같으면 앞에 나온 장르의 갈래.
 * 기타는 다른 갈래가 하나라도 있으면 고르지 않는다. 장르가 없으면 null
 */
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
