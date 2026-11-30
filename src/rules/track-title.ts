// 곡 정보 판정의 재료: 영상 제목을 가수와 곡으로 읽고, 표시(커버, 파생, 원곡 소리, 모음)를 찾고, 이름을 비교한다.
// 외부 요청 없이 글자만 본다. 목록과 규칙이 바뀌면 rules/track-info의 RULE_VERSION을 올린다

/** 보컬 합성 음원 표시(제목, 설명란). 있으면 곡을 만든 사람은 올린 사람이다 */
const VOCAL_SYNTH = /初音ミク|鏡音|巡音|\bGUMI\b|\bflower\b|v_?flower|\bIA\b|結月ゆかり|紲星あかり|重音テト|可不|\bKAFU\b|星界|裏命|ずんだもん|東北きりたん|琴葉|知声|歌愛ユキ|音街ウナ|雨衣|健音テイ|VOCALOID|ボカロ|\bUTAU\b|CeVIO|Synthesizer ?V|SynthV|NEUTRINO|Hatsune Miku|Kagamine|Megurine|Kasane Teto|Tsuina|보컬로이드|하츠네 미쿠/i;
/** 제목의 "곡 / 이름"에서 뒤쪽이 이 이름뿐이면 가수가 아니라 보컬 합성 음원이다 */
const VOCAL_SYNTH_NAME = /^(?:v4x?\s*)?(?:flower|初音ミク|鏡音リン|鏡音レン|巡音ルカ|GUMI|IA|可不|重音テト|KASANE TETO|結月ゆかり|花隈千冬|歌愛ユキ|足立レイ|雨衣|v flower)$/i;

// 커버 표시(제목). 설명란에서는 원곡 줄을 따로 본다
const COVER = /\bcover(?:ed)?\b|커버|歌ってみた|불러\s?(?:보았|봤)|カバー|翻唱|弾き語り/i;
// 설명란의 원곡 줄: "原曲：", "Original：", "本家様：", "원곡 :"
const ORIGINAL_LINE = /^\s*[◇◆■□・*-]*\s*(?:(?:original|原曲|원곡)\s*[:：]|(?:ご)?本家(?:様)?\s*[:：]?\s*(?:https?:|$))/im;
// 제목의 원곡 표시: "(원곡:김건모)"
const ORIGINAL_IN_TITLE = /(?:원곡|原曲|original)\s*[:：]\s*/i;
// 파생: 만든 사람이 따로 있는 영상(패러디, 팬 영상, nightcore, sped up, slowed). 리믹스는 곡 카드가 없을 때만 파생이다
const DERIVED = /패러디|팬영상|팬메이드|fan[- ]?made|parody|\bbootleg\b|\bmash-?up\b|マッシュアップ|매시업|音MAD|\bytpmv\b|nightcore|sped\s?up|slowed(?:\s*(?:\+|and|&)\s*reverb)?|\b(?:metal|rock|punk|8-?bit|chiptune|music\s?box|epic|trap|dubstep|phonk)\s+(?:version|edition|ver\b|remix|cover|arrangement)/i;
const REMIX = /\bremix\b|리믹스|リミックス/i;
const AI = /#suno\b|\bsuno\b|\budio\b|#ai노래|ai로\s?(?:제작|만든)|ai\s?(?:song|cover|커버)|\bai[- ]?generated\b/i;
// 원곡 소리에 영상만 붙인 것(번역 가사, 가사 영상, AMV, MMD)
const SOUND_ONLY = /번역|해석|가사|자막|\blyrics?\b|和訳|歌詞|翻訳|日本語字幕|한글자막|romanized|romaji|eng\s?sub|\bamv\b|\bmmd\b|\bmad\b/i;
// 모음(곡 하나가 아니다): 순위, 메들리, 작업용, 플레이리스트
const COMPILATION = /\btop\s*\d+\b|\[top\s*\d+\]|\bbest\s+(?:of|hit|songs|\d+)|\bhit\s+mix\b|\bmix\s+vol|메들리|모음|모아\s?듣기|作業用|メドレー|\bmedley\b|\bplaylist\b|플레이리스트|\b\d+\s+(?:[a-z]+\s+){0,2}(?:famous|best|hardest|greatest|songs|pieces|covers|standards|hits)\b|compilation|\b\d+\s*hours?\b|\b1\s*hour\b/i;
// 음악이 아니거나 곡으로 셀 수 없는 영상: 반주, 타입 비트, 강의, 게임 플레이, 공모전
const NOT_A_SONG = /backing\s*track|drum\s*track|type\s*beat|\bjam\s+track|lesson|tutorial|\blearn\b|강좌|講座|full\s*combo|gameplay|실황|歌枠|配信|\basmr\b|\bvlog\b|reaction|리액션|contest|공모전|\b(?:movie|film)\s+scene\b|명장면|名場面/i;
// 작품을 뜻하는 말: 이 말이 붙은 쪽이 작품이다
const WORK_WORD = /\b(?:original\s+sound\s?track|sound\s?track|o\.?s\.?t|bgm|trailer\s+music)\b|사운드트랙|サウンドトラック|サントラ/i;
// 가수로 쓰지 않을 말(애니, 영화 같은 작품의 종류)
const NOT_ARTIST = /^(?:tv\s*)?(?:アニメ|anime|映画|劇場版|ゲーム|game|ost|bgm|official|公式)$/i;
// 일본 애니 MV 제목에서 가수 이름 앞에 오는 말: 『작품』OP主題歌가수「곡」
const ANIME_LEAD = /^.*(?:』|」|主題歌|テーマソング|テーマ|挿入歌|オープニング|エンディング|\bOP\b|\bED\b|[/／|])\s*/;
// 괄호 안이 이것이면 지운다(영상 종류 표시)
const NOISE_IN = /official|music\s*video|\bmv\b|m\/v|lyric|audio|visualizer|animation|full\s*ver|remaster|performance|video|가사|자막|번역|歌詞|字幕|\bbga\b|\bsub\b|eng\s?subs?\b|romaji|\bhd\b|\b4k\b|cover|커버|オリジナル|original|kor\s*\/\s*eng|eng\s*\/\s*jpn/i;
// 버전 표기(곡 제목 대조와 합치기에서 뗀다)
const VERSION = /\s*[-–~〜(（[【][^)）\]】]*(?:\bver\b|version|remix|reprise|slowed|sped|edit|mix|live|instrumental|\binst\b|acoustic|tv\s?size|remaster(?:ed)?|full|short|game\s?ver)[^)）\]】]*[-–~〜)）\]】]?\s*$/i;

// 괄호 안의 작품 안내(애니, 영화, 주제가, 오프닝)
const WORK_NOTE = /アニメ|映画|劇場版|主題歌|テーマ|挿入歌|\bOP\b|\bED\b|\bopening\b|\bending\b|\banime\b/i;
// 제목 조각 하나가 영상 종류 표시뿐인 것("｜Official Music Video")
const NOISE_SEGMENT = /^(?:official\s+)?(?:music\s+video|mv|m\/v|video|audio|lyric\s+video|visualizer)$/i;
const BRACKET = /[[【(（]([^\]】)）]*)[\]】)）]/g;
// 괄호 안이 버전 표기면 곡 제목에 남긴다(별칭이 아니다)
const VERSION_WORD = /\b(?:ver|version|remix|reprise|slowed|sped|edit|mix|live|instrumental|inst|acoustic|tv\s?size|remaster(?:ed)?|full|short|karaoke|off\s?vocal|nightcore)\b/i;

type Script = "ja" | "ko" | "han" | "cyr" | "latin" | "none";
const scriptOf = (s: string): Script => (/[぀-ヿ]/.test(s) ? "ja" : /[가-힣]/.test(s) ? "ko" : /[一-鿿]/.test(s) ? "han" : /[Ѐ-ӿ]/.test(s) ? "cyr" : /[a-z]/i.test(s) ? "latin" : "none");

/** 앞뒤의 구분 기호와 연속된 공백을 정리한다 */
const trim = (s: string | null | undefined) =>
  String(s ?? "")
    .replace(/^[\s\-–—|ㅣ:·,]+(?=\S)|[\s\-–—|ㅣ:·,]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** 합치는 데 쓰는 이름. 소문자로 하고 라틴 글자의 악센트(Beyoncé와 Beyonce), 띄어쓰기, 기호를 뗀다. 가나의 탁점과 한글은 그대로다 */
const nameKey = (name: string) =>
  name
    .normalize("NFKC")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .normalize("NFC")
    .replace(/[\s\p{P}\p{S}]+/gu, "");

/** 이름 비교용: NFKC, 소문자, 글자와 숫자만 */
const norm = (s: string | null | undefined) =>
  String(s ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");

// 가나를 헵번식 로마자로(간단). 카드가 로마자로 준 이름을 원문과 잇는 데 쓴다
const KANA: Record<string, string> = {
  あ: "a",
  い: "i",
  う: "u",
  え: "e",
  お: "o",
  か: "ka",
  き: "ki",
  く: "ku",
  け: "ke",
  こ: "ko",
  さ: "sa",
  し: "shi",
  す: "su",
  せ: "se",
  そ: "so",
  た: "ta",
  ち: "chi",
  つ: "tsu",
  て: "te",
  と: "to",
  な: "na",
  に: "ni",
  ぬ: "nu",
  ね: "ne",
  の: "no",
  は: "ha",
  ひ: "hi",
  ふ: "fu",
  へ: "he",
  ほ: "ho",
  ま: "ma",
  み: "mi",
  む: "mu",
  め: "me",
  も: "mo",
  や: "ya",
  ゆ: "yu",
  よ: "yo",
  ら: "ra",
  り: "ri",
  る: "ru",
  れ: "re",
  ろ: "ro",
  わ: "wa",
  を: "o",
  ん: "n",
  が: "ga",
  ぎ: "gi",
  ぐ: "gu",
  げ: "ge",
  ご: "go",
  ざ: "za",
  じ: "ji",
  ず: "zu",
  ぜ: "ze",
  ぞ: "zo",
  だ: "da",
  ぢ: "ji",
  づ: "zu",
  で: "de",
  ど: "do",
  ば: "ba",
  び: "bi",
  ぶ: "bu",
  べ: "be",
  ぼ: "bo",
  ぱ: "pa",
  ぴ: "pi",
  ぷ: "pu",
  ぺ: "pe",
  ぽ: "po",
  ゃ: "ya",
  ゅ: "yu",
  ょ: "yo",
  ぁ: "a",
  ぃ: "i",
  ぅ: "u",
  ぇ: "e",
  ぉ: "o",
};
function romaji(s: string): string {
  const h = s.normalize("NFKC").replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
  let out = "";
  for (let i = 0; i < h.length; i++) {
    const c = h[i] as string;
    const n = h[i + 1];
    if (c === "っ" && n && KANA[n]) out += (KANA[n] as string)[0];
    else if (c === "ー") out += out.at(-1) ?? "";
    else if (n && /[ゃゅょ]/.test(n) && KANA[c]) {
      const base = KANA[c] as string;
      out += /^(?:shi|chi|ji)$/.test(base) ? base.slice(0, -1) + (KANA[n] as string).slice(1) : base.slice(0, -1) + KANA[n];
      i++;
    } else out += KANA[c] ?? c;
  }
  return out;
}

/** 같은 이름으로 볼 형태들(정규화, 가나면 로마자와 장음을 줄인 로마자) */
function variants(s: string): string[] {
  const v = new Set([norm(s)]);
  if (/[぀-ヿ]/.test(s)) {
    const r = norm(romaji(s));
    v.add(r);
    v.add(r.replace(/ou/g, "o").replace(/uu/g, "u"));
  }
  return [...v].filter((x) => x.length >= 2);
}

/** "이름 (다른 표기)"에서 이름과 별칭을 가른다. 괄호 안이 쉼표로 나뉜 여러 이름이거나 CV 표시면 구성원이라 별칭이 아니다 */
function nameAndAliases(text: string, { scripts = true } = {}): { name: string; aliases: string[] } {
  const aliases: string[] = [];
  let name = String(text).replace(/\s*[(（]([^)）]+)[)）]/g, (whole, inner: string) => {
    if (/\bcv\b[.:]?/i.test(inner) || inner.split(/[,、]/).length >= 2) return " ";
    if (/^(?:feat|ft)\.?\s/i.test(inner) || VERSION_WORD.test(inner)) return whole;
    aliases.push(trim(inner));
    return " ";
  });
  if (!scripts) return { name: trim(name), aliases: aliases.filter(Boolean) };
  // 한 이름을 두 표기로 이어 쓴 것("하나코 나나 HANAKO NANA", "Hearts2Hearts 하츠투하츠")
  const m = /^([가-힣぀-ヿ一-鿿][^a-z]*?)\s+([a-z][a-z0-9 .!*'&-]*)$/i.exec(trim(name)) ?? /^([a-z][a-z0-9 .!*'&-]*?)\s+([가-힣぀-ヿ一-鿿].*)$/i.exec(trim(name));
  if (m) {
    name = m[1] as string;
    aliases.push(trim(m[2]));
  }
  return { name: trim(name), aliases: aliases.filter(Boolean) };
}

/** 쉼표, 、, ×, ＋, ;, " x "로 이어진 이름을 나눈다. &와 and는 그룹 이름일 수 있어 나누지 않는다 */
const splitArtists = (text: string) =>
  String(text)
    .split(/\s*(?:,|、|×|\sx\s|\sX\s|＋|;)\s*/)
    .map(trim)
    .filter(Boolean);

/** "가수 feat. 다른 가수"의 앞과 뒤 */
function splitFeat(text: string): { main: string; feat: string[] } {
  const m = /^(.*?)\s*[(（[]?\s*(?:feat|ft|featuring)\b\.?\s*([^)）\]]+)[)）\]]?(.*)$/i.exec(String(text));
  return m ? { main: trim(`${m[1]} ${m[3]}`), feat: splitArtists(m[2] as string) } : { main: trim(text), feat: [] };
}

/** 채널 이름에서 Topic, VEVO, Official 같은 접미사를 뗀다 */
const cleanChannel = (c: string | null | undefined) =>
  String(c ?? "")
    .replace(/\s*[【[][^】\]]*[】\]]/g, " ")
    .replace(/\s*-\s*Topic$|VEVO$|\s*(?:official\s*)?(?:youtube\s*)?channel\s*$|\s*official\s*$/gi, "")
    .replace(/\s+/g, " ")
    .trim();

// 채널 이름 속 다른 표기의 구분: 슬래시, 세로줄, 띄어 쓴 별표("和楽器バンド * WagakkiBand", 붙여 쓴 별표는 이름의 일부다)
const CHANNEL_SPLIT = /\s*[/／|]\s*|\s+\*\s+/;

/** 채널 이름의 표기들(구분자로 나눈 것과 그 괄호 속 표기) */
const channelParts = (c: string | null | undefined) =>
  cleanChannel(c)
    .split(CHANNEL_SPLIT)
    .flatMap((p) => {
      const n = nameAndAliases(p);
      return [n.name, ...n.aliases];
    });

/** 올린 사람을 가수로 쓸 때의 이름: 채널 이름의 첫 표기("R.I.P / RIProducer"의 R.I.P, "TRAP CHICK 트랩칙"의 TRAP CHICK). 다른 표기는 이름 짝으로 잇는다 */
const channelArtist = (c: string | null | undefined) => {
  const first = cleanChannel(c).split(CHANNEL_SPLIT)[0] ?? "";
  return nameAndAliases(first).name || cleanChannel(c);
};

// 별칭으로 쓰지 않을 표기: 영상 종류와 언어 표시, 피처링, 출처 표시, 버전 표시
const NOT_ALIAS = /^(?:mv|m\/v|official|music\s*video|lyrics?|romanized|romaji|clip\s+officiel|video\s+oficial|v\d|ver\.?|version|full|hd|4k|audio|live|remix|from\s.+|w\/\s.+|with\s.+|feat\.?\s.+|ft\.?\s.+|prod\.?\s.+|cv\.?\s.+)$/i;
/** 별칭으로 쓸 만한 표기인가(두 글자 이상, 영상 종류나 피처링 표시가 아님) */
const isAlias = (s: string) => nameKey(s).length >= 2 && !NOT_ALIAS.test(trim(s)) && !/^\d+$/.test(nameKey(s));

/** 채널 이름을 비교할 형태들(구분자로 나뉜 다른 표기, 괄호 안 표기 포함) */
function channelForms(c: string | null | undefined): string[] {
  return [...new Set([cleanChannel(c), ...channelParts(c)].flatMap(variants))];
}

const nameForms = (name: string, aliases: string[] = []) => [...new Set([name, ...aliases].filter(Boolean).flatMap(variants))];

/** 두 이름이 같은지: 형태 하나가 같거나, 네 글자 이상인 형태가 다른 쪽에 포함되면 */
const same = (a: string[], b: string[]) => a.some((x) => b.some((y) => x === y || (Math.min(x.length, y.length) >= 4 && (x.includes(y) || y.includes(x)))));

// 따로 두는 버전(만든 사람이나 노래가 바뀐 것): 합치는 키에 남긴다
const KEPT_VERSION = /\b(?:remix|instrumental|inst|off\s?vocal|karaoke|slowed|sped\s?up|nightcore|(?:english|korean|japanese|chinese|spanish)\s+(?:ver(?:sion)?|lyrics?)|eng\s?ver|jp\s?ver|kor?\s?ver)\b|리믹스|インスト|オフボーカル|カラオケ|日本語ver|한국어\s?ver|영어\s?ver/i;

/** 따로 두는 버전 표기(있으면 그 말). 곡 정보의 version에 남긴다 */
const keptVersionOf = (title: string | null | undefined) => KEPT_VERSION.exec(String(title ?? ""))?.[0] ?? null;

/** 합치는 키: 합치는 버전 표기(Live, Acoustic, Remaster, TV Size 등)는 떼고 따로 두는 버전 표기는 남긴다 */
const mergeTitle = (s: string | null | undefined) => {
  const kept = keptVersionOf(s);
  const base = (stripVersion(s) || String(s ?? "")).replace(/^\d{1,2}\.\s+/, "");
  return kept && !KEPT_VERSION.test(base) ? `${base} ${kept}` : base;
};

/** 버전 표기를 뗀 곡 제목 */
const stripVersion = (s: string | null | undefined) => {
  let out = String(s ?? "").trim();
  for (let i = 0; i < 3; i++) {
    const next = out.replace(VERSION, "").trim();
    if (next === out || !next) break;
    out = next;
  }
  return out;
};

/** 제목에서 읽은 것. artists가 비면 제목에 가수가 없다 */
type TitleRead = {
  artists: string[];
  artistAliases: string[];
  featured: string[];
  title: string | null;
  titleAliases: string[];
  work: string | null;
  original: string | null;
  vocalSynth: boolean;
  /** 제목 모양: mv([MV] 가수 _ 곡), by(곡 by 가수), kagi(가수「곡」), quote(가수 '곡'), slash(곡 / 가수), colon(이름: 곡), work-dash(작품 - 곡), dash(가수 - 곡), many(셋 이상), many-named(셋 이상 중 채널, 태그와 같은 조각), none */
  shape: string;
};

type ReadContext = { raw: string; channel: string | null; cover: boolean; tags: string[] };
/** 제목 모양 하나가 나눈 것. artist가 null이면 그 모양에 가수가 없다 */
type Split = { artist: string | null; title: string | null; shape: string; work?: string | null; titleAlias?: string; vocalSynth?: boolean };

// 원곡 표시, 괄호(잡음, 보컬 합성 표시, 커버의 [곡 / 원작자], 맨 앞의 [작품]), 끝에 붙은 MV 표시, 맨 앞의 순번을 정리한다
function cleanTitle(rawTitle: string, cover: boolean, out: TitleRead): { t: string; workTag: string | null } {
  let t = String(rawTitle)
    .normalize("NFKC")
    .replace(/\p{Cf}/gu, "")
    .replace(/^[\p{Extended_Pictographic}\s]+/u, "")
    .replace(/\s*[ㅣᅵ|│]\s*/g, " | ");
  const ori = new RegExp(`\\s*[-–—(（]?\\s*${ORIGINAL_IN_TITLE.source}([^)）\\]]+)[)）]?`, "i").exec(t);
  if (ori) {
    out.original = trim(ori[1]);
    t = t.slice(0, ori.index) + t.slice(ori.index + ori[0].length);
  }
  let workTag: string | null = null;
  t = t.replace(BRACKET, (whole, inner: string, at: number) => {
    const kept = bracketOf(whole, inner, at, cover, out);
    if (kept.workTag) workTag = kept.workTag;
    return kept.text;
  });
  if (VOCAL_SYNTH.test(t)) out.vocalSynth = true;
  t = trim(t.replace(/\s*[-–—]?\s*(?:official\s*)?(?:music\s*video|\bmv\b|m\/v|official\s*video|official\s*audio|\(full\)|\bcover(?:ed)?\b|커버)\s*[-–—]?\s*$/i, "").replace(/^\d{1,2}[.)]\s+/, ""));
  return { t, workTag };
}

// 괄호 하나를 어떻게 할지: 남기는 글과 작품
function bracketOf(whole: string, inner: string, at: number, cover: boolean, out: TitleRead): { text: string; workTag?: string } {
  if (VOCAL_SYNTH.test(inner) && !/^\s*(?:original|オリジナル)/i.test(inner)) {
    out.vocalSynth = true;
    return { text: " " };
  }
  if (cover && /\s\/\s/.test(inner)) {
    const [song, author] = inner.split(/\s\/\s/);
    if (song) out.titleAliases.push(trim(song));
    if (author) out.original = trim(author);
    return { text: " " };
  }
  if (NOISE_IN.test(inner)) return { text: " " };
  // "(TVアニメ『작품』OPテーマソング)" 같은 작품 안내는 곡 제목이 아니다
  if ((whole[0] === "(" || whole[0] === "（") && WORK_NOTE.test(inner)) return { text: " " };
  if (whole[0] === "[" || whole[0] === "【") return at === 0 && !/^\s*(?:mv|official)/i.test(inner) ? { text: " ", workTag: trim(inner) } : { text: " " };
  return { text: whole };
}

// "곡 | 채널 이름", "곡 | Official Music Video": 채널과 같은 조각, 영상 종류 표시뿐인 조각은 뗀다(남는 조각이 있을 때)
function dropChannelSegments(t: string, channel: string | null): string {
  const segs = t.split(" | ").map(trim).filter(Boolean);
  if (segs.length < 2) return t;
  const ch = channelForms(channel);
  const keep = segs.filter((seg) => !NOISE_SEGMENT.test(seg) && !variants(seg).some((v) => ch.includes(v)));
  return keep.length && keep.length < segs.length ? keep.join(" | ") : t;
}

// 제목 모양들. 앞의 것부터 맞춰 본다
const shapeMv = (_t: string, c: ReadContext): Split | null => {
  const m = /^\s*\[MV\]\s*(.+?)\s*_\s*(.+)$/i.exec(c.raw.normalize("NFKC"));
  return m ? { artist: m[1] as string, title: trim((m[2] as string).replace(/\s*[/:].*$/, "")), shape: "mv" } : null;
};
const shapeBy = (t: string): Split | null => {
  if (/\s[-–—]\s/.test(t) && WORK_WORD.test(t)) return null;
  const m = /^[“"']?(.+?)[”"']?\s+by\s+(.+?)(?:\s+from\s+.*)?$/i.exec(t);
  return m ? { title: m[1] as string, artist: m[2] as string, shape: "by" } : null;
};
// 「곡」이 있으면 그것이 곡이고(『』는 작품에 많이 쓴다), 바로 앞의 이름이 가수다. 앞에 아무것도 없으면 뒤의 첫 이름
const shapeKagi = (t: string): Split | null => {
  // 중국어 제목은 《곡》이고 「」는 영화 이름에 쓰는 일이 많아 《》를 먼저 본다
  const m = /^(.*?)\s*《\s*(.+?)\s*》/.exec(t) ?? /^(.*?)\s*「\s*(.+?)\s*」/.exec(t) ?? /^(.*?)\s*『\s*(.+?)\s*』/.exec(t);
  if (!m) return null;
  const lead = trim((m[1] as string).replace(ANIME_LEAD, "").replace(/^[∴\s]+/, ""));
  const after = trim(
    t
      .slice(m.index + m[0].length)
      .split(/[\s"'“”]/)
      .find((w) => w.trim()) ?? "",
  );
  return { artist: (lead && !NOT_ARTIST.test(lead) ? lead : null) ?? (after || null), title: m[2] as string, shape: "kagi" };
};
const shapeQuote = (t: string): Split | null => {
  const m = /^(.+?)\s*['‘’“"]\s*(.+?)\s*['‘’”"]/.exec(t);
  return m && trim(m[1]).length > 1 ? { artist: m[1] as string, title: m[2] as string, shape: "quote" } : null;
};
// 일본식 "곡 / 가수". 뒤쪽이 보컬 합성 음원이면 가수가 아니고, 뒤쪽만 로마자면 원제와 영제의 쌍이다
const shapeSlash = (t: string, c: ReadContext): Split | null => {
  const m = /^(.+?)\s+\/\s+(.+)$/.exec(t);
  if (!m) return null;
  const title = m[1] as string;
  const side = splitFeat(m[2] as string).main;
  if (!c.cover && VOCAL_SYNTH_NAME.test(trim(side.replace(/\s*[(（[【].*$/, "")))) return { artist: null, title, shape: "slash", vocalSynth: true };
  const pair = !c.cover && scriptOf(side) === "latin" && scriptOf(title) !== "latin" && !channelForms(c.channel).some((x) => variants(side).includes(x));
  return pair ? { artist: null, title, shape: "slash", titleAlias: trim(side) } : { artist: m[2] as string, title, shape: "slash" };
};
// "작곡가: 곡"(클래식 제목)
const shapeColon = (t: string): Split | null => {
  const m = /^([^:：\d][^:：]{1,40})[:：]\s+(.+)$/.exec(t);
  return m ? { artist: m[1] as string, title: m[2] as string, shape: "colon" } : null;
};
// "가수 - 곡", "작품 - 곡", 셋 이상이면 채널이나 태그와 같은 조각이 가수
const shapeDash = (t: string, c: ReadContext): Split | null => {
  if (!/\s[-–—]\s/.test(t)) return null;
  const parts = t
    .split(/\s[-–—]\s/)
    .map(trim)
    .filter(Boolean);
  const workAt = parts.findIndex((p) => WORK_WORD.test(p));
  if (workAt >= 0) {
    const rest = parts.filter((_, i) => i !== workAt).join(" - ");
    const by = /^(.+?)\s+by\s+(.+)$/i.exec(rest);
    return { title: by ? (by[1] as string) : rest, artist: by ? (by[2] as string) : null, shape: "work-dash", work: trim((parts[workAt] as string).replace(WORK_WORD, "").replace(/\boriginal\b/i, "")) || null };
  }
  if (parts.length === 2) return { artist: parts[0] as string, title: parts[1] as string, shape: "dash" };
  const ch = channelForms(c.channel);
  const at = parts.findIndex((p) => same(variants(p), ch) || c.tags.some((tag) => norm(tag).length >= 2 && norm(p) === norm(tag)));
  return at >= 0 ? { artist: parts[at] as string, title: parts.find((_, i) => i !== at) ?? null, shape: "many-named" } : { artist: null, title: t, shape: "many" };
};
const SHAPES = [shapeMv, shapeBy, shapeKagi, shapeQuote, shapeSlash, shapeColon, shapeDash];

// 제목 모양으로 나눈다. "가수 - 곡 / 영제"는 영제를 뗀 앞쪽을 다시 나눈다
function splitOf(t: string, context: ReadContext): Split {
  const first = (text: string, shapes: typeof SHAPES) => shapes.reduce<Split | null>((found, shape) => found ?? shape(text, context), null);
  const split = first(t, SHAPES) ?? { artist: null, title: t, shape: "none" };
  if (split.shape !== "slash" || split.artist || split.vocalSynth || !split.title) return split;
  const inner = first(
    split.title,
    SHAPES.filter((shape) => shape !== shapeSlash && shape !== shapeMv),
  );
  return inner?.artist ? { ...split, artist: inner.artist, title: inner.title } : split;
}

// "곡 - 가수" 순서: 앞쪽이 채널과 다르고 뒤쪽이 채널과 같으면 뒤집는다
function swapIfReversed(out: TitleRead, channel: string | null) {
  if (!out.artists.length || !out.title || out.shape !== "dash") return;
  const ch = channelForms(channel);
  if (same(nameForms(out.artists[0] as string, out.artistAliases), ch) || !variants(out.title).some((v) => ch.includes(v))) return;
  const artist = out.title;
  out.title = out.artists.join(", ");
  out.artists = [artist];
  out.artistAliases = [];
}

/** 영상 제목을 가수와 곡으로 읽는다. cover: 커버 표시가 있는 영상(뒤쪽 조각이 부른 사람이다) */
function readTitle(rawTitle: string, channel: string | null, { cover = false, tags = [] as string[] } = {}): TitleRead {
  const out: TitleRead = { artists: [], artistAliases: [], featured: [], title: null, titleAliases: [], work: null, original: null, vocalSynth: false, shape: "none" };
  const cleaned = cleanTitle(rawTitle, cover, out);
  const t = dropChannelSegments(cleaned.t, channel);
  const context: ReadContext = { raw: rawTitle, channel, cover, tags };
  const split = splitOf(t, context);
  out.shape = split.shape;
  if (split.work) out.work = split.work;
  if (split.titleAlias) out.titleAliases.push(split.titleAlias);
  if (split.vocalSynth) out.vocalSynth = true;
  if (cleaned.workTag && !out.work && !VOCAL_SYNTH.test(cleaned.workTag)) out.work = cleaned.workTag;

  // 곡 제목: feat. 떼기, 괄호의 다른 표기는 별칭(버전 표기는 제목에 남긴다)
  const tf = splitFeat(split.title ?? "");
  out.featured.push(...tf.feat);
  // 곡 제목은 괄호 속 표기만 별칭으로 본다(문자 체계로 나누는 것은 사람 이름에만 맞다)
  const tn = nameAndAliases(tf.main.replace(/^["“”'‘’]+|["“”'‘’]+$/g, ""), { scripts: false });
  out.title = trim(tn.name) || trim(tf.main) || null;
  out.titleAliases.push(...tn.aliases);
  if (split.artist) {
    const af = splitFeat(split.artist);
    out.featured.push(...af.feat);
    const names = splitArtists(af.main).map((a) => nameAndAliases(a));
    out.artists = names.map((a) => a.name).filter(Boolean);
    out.artistAliases = names.flatMap((a) => a.aliases);
  }
  swapIfReversed(out, channel);
  out.titleAliases = [...new Set(out.titleAliases.filter((a) => a && a !== out.title))];
  return out;
}

// 음악이 아닌 영상(게임 시네마틱, 예고편, YTP). 음악을 가리키는 말이 함께 있으면 영상으로 보지 않는다(트레일러 음악, 시네마틱 배경음악)
const VIDEO_ONLY = /\bcinematic\b|\btrailer\b|\bteaser\b|\bytp\b|youtube\s*poop|시네마틱|예고편|트레일러|ティザー|予告/i;
const MUSIC_WORD = /\bmusic\b|\bsongs?\b|\btheme\b|\bo\.?s\.?t\b|\bbgm\b|sound\s?track|노래|음악|主題歌|挿入歌|楽曲/i;
// 악기로 연주한 영상(리코더, 피아노, 계산기). 커버 표시가 없어도 연주한 사람의 커버다
const PLAYED = /(?:리코더|피아노|기타|계산기|오카리나|칼림바|하모니카|recorder|piano|calculator|ocarina|kalimba|harmonica)\s*(?:로|으로)?\s*(?:연주|쳐\s?(?:보았|봤)|불어\s?(?:보았|봤)|커버|버전|cover\b|ver(?:sion)?\b)|연주해\s?(?:보았|봤)|演奏してみた|弾いてみた|吹いてみた|\bplayed\s+on\s+(?:a\s+)?(?:\w+\s+)?(?:recorder|piano|calculator|ocarina|kalimba)\b/i;

/**
 * 표시는 제목과 설명란 앞부분, 크레딧 줄에서만 찾는다. 태그는 공식 영상에도 cover, nightcore가 붙어 있어 보지 않는다.
 * coverTitle: 커버 표시가 제목에 있다(설명란의 원곡 줄만으로 커버로 판정된 것과 구분한다), video: 음악이 아닌 영상 표시, played: 악기 연주 표시, aiTitle: AI 곡 표시가 제목에 있다
 */
type Marks = { cover: boolean; coverTitle: boolean; video: boolean; played: boolean; aiTitle: boolean; derived: boolean; remix: boolean; ai: boolean; soundOnly: boolean; compilation: boolean; notASong: boolean; vocalSynth: boolean };

function marksOf(title: string, description: string): Marks {
  const t = String(title).normalize("NFKC");
  const head = String(description).slice(0, 1000);
  return {
    cover: COVER.test(t) || ORIGINAL_LINE.test(head) || (/^\s*vocal[^:\n]{0,20}[:：]/im.test(head) && /^\s*original[^:\n]{0,10}[:：]/im.test(head)),
    coverTitle: COVER.test(t),
    video: VIDEO_ONLY.test(t) && !MUSIC_WORD.test(t),
    played: PLAYED.test(t),
    aiTitle: AI.test(t),
    derived: DERIVED.test(t),
    remix: REMIX.test(t),
    ai: AI.test(`${t}\n${head}`),
    soundOnly: SOUND_ONLY.test(t),
    compilation: COMPILATION.test(t),
    notASong: NOT_A_SONG.test(t),
    vocalSynth: VOCAL_SYNTH.test(t) || VOCAL_SYNTH.test(head.slice(0, 400)),
  };
}

// 타이업 곡의 작품: 가수가 부른 곡이어도 제목이 어느 작품의 곡인지 밝히는 꼴. 앞의 것부터 본다.
// 『』만 작품으로 본다(「」는 곡 제목에 더 자주 쓰인다)
const TIE_IN: RegExp[] = [
  // TVアニメ『작품』, 映画「작품」, ゲーム『작품』, TV anime "작품"(작품 종류 말이 앞에 있으면 「」도 작품이다)
  /(?:tv\s*)?(?:アニメ|anime|映画|劇場版|ゲーム|ドラマ|game)\s*(?:『([^』]+)』|「([^」]+)」|["“]([^"”]+)["”])/i,
  // 『작품』 뒤에 OP, ED, 主題歌, 挿入歌, テーマ
  /『([^』]+)』[^『』]{0,30}?(?:\bOP\b|\bED\b|オープニング|エンディング|主題歌|挿入歌|テーマ)/i,
  // 【작품 主題歌 MV】
  /【([^】]+?)\s*(?:主題歌|挿入歌|オープニング|エンディング|OP|ED)/,
  // (작품 ending theme), (작품 Opening)
  /[(（]\s*([^()（）]+?)\s+(?:opening|ending)(?:\s+(?:theme|song))?\s*[)）]/i,
  // 곡 - From "작품"(Spotify 곡 이름)
  /[-–]\s*from\s+["“]([^"”]+)["”]/i,
  // 작품 - Opening 2 Full, 작품 Opening Song, 작품: Ending Theme. 작품은 Opening, Ending 바로 앞 조각(가수 - 곡 / 작품 Ending 꼴)
  /^(.+?)\s*(?:[-–|:]\s*)?\b(?:opening|ending)(?:\s+(?:theme|song))?(?:\s+\d+(?:\s*(?:and|&)\s*\d+)?)?(?:\s+(?:full|tv\s*size|theme|song))?(?=\s|$|[-–|:"“「『(（])/i,
  // 작품 OP Full, 작품 ED 2(대문자만. 소문자 Op. 은 클래식 작품번호, Ed 는 이름이다)
  /^(.+?)\s*(?:[-–|:]\s*)?\b(?:OP|ED)(?:\s*\d+)?(?:\s+(?:Full|FULL|Song|Theme))?(?=\s|$|[[(（【「『])/,
  // 작품op曲, 작품 OPムービー, 작품エンディングテーマ(띄어 쓰지 않은 일본어)
  /^([^「『【|/／]+?)\s*(?:OP|ED|op|ed|オープニング|エンディング)\s*(?:曲|テーマ|主題歌|ムービー|映像)/,
  // (from 작품)
  /[(（]\s*from\s+["“]?([^"”)）]+?)["”]?\s*[)）]/i,
  // (작품 OST Part.2), [드라마 '작품' OST]
  /[(（[【]\s*(?:드라마|영화|drama|movie)?\s*['"‘“]?([^'"’”)）\]】]+?)['"’”]?\s+o\.?s\.?t\b[^)）\]】]*[)）\]】]/i,
];

// 잡은 작품 이름 다듬기: 조각 나눔(" | ", " / ", " - ")의 마지막 조각에서 앞머리 꼬리표([Romaji/EngSub]), 끝의 full, tv size 표시, 시즌 표기를 뗀다
// (시즌마다 따로 세지 않고 한 작품으로)
const lastPiece = (name: string) =>
  trim(
    (name.split(/\s+[|/／]\s+|\s+[-–]\s+/).at(-1) ?? name)
      .replace(/^(?:\s*[[【][^\]】]*[\]】])+\s*/, "")
      .replace(/\s+(?:full|tv\s*size)\s*$/i, "")
      .replace(/\s*(?:\bseason\s*\d+|\b\d+(?:st|nd|rd|th)\s+season|第\s*\d+\s*期)\s*$/i, ""),
  );

// 작품 이름으로 쓸 만한가. 괄호를 열고 닫지 않은 조각은 제목 앞부분까지 잘못 잡은 것이다
const workLike = (name: string) => Boolean(name) && name.length <= 80 && !NOT_ARTIST.test(name) && (name.match(/[(（]/g)?.length ?? 0) <= (name.match(/[)）]/g)?.length ?? 0);

// 가수 「곡」 | 작품 | オープニング: OP, ED 표시뿐인 조각 바로 앞 조각
function markedPieceOf(t: string): string | null {
  const pieces = t.split(/\s*[|｜]\s*/);
  const at = pieces.findIndex((p, i) => i > 0 && /^(?:オープニング|エンディング|opening|ending|OP|ED)(?:\s*テーマ|\s+theme)?$/i.test(trim(p)));
  const found = at > 0 ? trim(pieces[at - 1] ?? "") : "";
  return workLike(found) ? found : null;
}

/** 제목이 밝히는 타이업 작품(애니, 게임, 드라마의 OP, ED, 주제가, OST). 없으면 null */
function tieInWorkOf(rawTitle: string): string | null {
  const t = String(rawTitle).normalize("NFKC");
  for (const pattern of TIE_IN) {
    const hit = pattern.exec(t);
    const found = lastPiece(hit?.[1] ?? hit?.[2] ?? hit?.[3] ?? "");
    if (workLike(found)) return found;
  }
  return markedPieceOf(t);
}

// 사운드트랙 앨범을 뜻하는 말: 제목의 작품 표시에 더해 영화, 게임의 Score
const ALBUM_WORK_WORD = new RegExp(`${WORK_WORD.source}|\\b(?:original\\s+)?(?:motion\\s+picture\\s+)?score\\b`, "i");

/**
 * 앨범 이름에서 작품. 앞머리 【작품】, 앨범 이름의 타이업 표기(ファティマ (TVアニメ「작품」OPテーマ), (From 작품)),
 * 사운드트랙 앨범이면 그 표시가 든 괄호와 표시를 떼고 " - ", ": " 앞쪽(Cyberpunk 2077: Radio, Vol. 2 (Original Soundtrack) → Cyberpunk 2077). 아니면 null
 */
function albumWorkOf(album: string | null | undefined): string | null {
  if (!album) return null;
  const a = album.normalize("NFKC");
  const lead = /^【([^】]+)】/.exec(a)?.[1];
  if (lead && !NOT_ARTIST.test(trim(lead))) return trim(lead);
  const tieIn = tieInWorkOf(a);
  if (tieIn) return tieIn;
  if (!ALBUM_WORK_WORD.test(a)) return null;
  const bare = trim(
    a
      .replace(/[(（[【][^)）\]】]*[)）\]】]/g, (part) => (ALBUM_WORK_WORD.test(part) ? " " : part))
      .replace(new RegExp(ALBUM_WORK_WORD.source, "gi"), " ")
      .replace(/(?:\b(?:original|game|anime|tv|the)\b|オリジナル|ゲーム|アニメ)\s*$/i, " "),
  );
  const head = trim(bare.split(/\s[-–]\s|:\s/)[0] ?? "");
  return head && !NOT_ARTIST.test(head) ? head : null;
}

export { nameKey, readTitle, marksOf, nameAndAliases, splitArtists, splitFeat, cleanChannel, channelArtist, channelParts, isAlias, channelForms, nameForms, variants, same, norm, trim, stripVersion, mergeTitle, keptVersionOf, romaji, tieInWorkOf, albumWorkOf, VOCAL_SYNTH, WORK_WORD, MUSIC_WORD };
export type { TitleRead, Marks };
