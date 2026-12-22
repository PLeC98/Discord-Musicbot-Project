// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 곡 정보 판정의 재료: 영상 제목을 가수와 곡으로 파싱하고, 표시(커버, 파생, 원곡 소리, 모음)를 찾고, 이름을 비교한다.
// 외부 요청 없이 글자만 본다. 목록과 규칙이 바뀌면 rules/track-info의 RULE_VERSION을 올린다

/** 보컬 합성 음원 표시(제목, 설명란). 있으면 곡을 만든 사람은 업로더다. KAITO, MEIKO는 사람 이름과 겹쳐 【】, [] 머리표일 때만 본다 */
const VOCAL_SYNTH = /初音ミク|鏡音|巡音|\bGUMI\b|\bflower\b|v_?flower|\bIA\b|結月ゆかり|紲星あかり|重音テト|可不|\bKAFU\b|星界|裏命|ずんだもん|東北きりたん|琴葉|知声|歌愛ユキ|音街ウナ|雨衣|健音テイ|ナースロボ|VOCALOID|ボカロ|\bUTAU\b|CeVIO|Synthesizer ?V|SynthV|NEUTRINO|Hatsune Miku|Kagamine|Megurine|Kasane Teto|Tsuina|보컬로이드|하츠네 미쿠|[【[]\s*(?:KAITO|MEIKO)\b/i;
/** 제목의 "곡 / 이름"에서 뒤쪽이 이 이름들뿐이면(、나 &로 여럿을 이어도) 가수가 아니라 보컬 합성 음원이다. 뒤의 SV, AI, V4X 같은 버전 표시는 떼고 본다 */
const VOCAL_SYNTH_NAME = /^(?:v4x?\s*)?(?:flower|初音ミク|鏡音リン|鏡音レン|巡音ルカ|GUMI|IA|可不|重音テト|KASANE TETO|結月ゆかり|花隈千冬|歌愛ユキ|足立レイ|雨衣|v flower|ナースロボ[_＿]?タイプ[TＴ])(?:\s*(?:SV|AI|NT|V\d+X?))?$/i;

// 커버 표시(제목). 설명란에서는 원곡 줄을 따로 본다. 곡 이름 속 단어(Cover Me, Take Cover)는 뺀다
const COVER = /(?<!\b(?:take|under)\s+)\bcover(?:ed)?\b(?!\s+(?:me|girl|up|story|art)\b)|\btribute\s+to\b|커버|歌ってみた|불러\s?(?:보았|봤)|カバー|翻唱|弾き語り/i;
// 댄스 커버: 음원은 원곡이라 커버가 아니다. "Dance Cover by 팀"은 팀 이름까지 춤 커버 표시다
const DANCE_COVER = /\bdance\s+cover(?:\s+by\s+[^|()[\]【】/]+)?|\bcover\s+dance\b|댄스\s?커버|커버\s?댄스|안무\s?커버|踊ってみた/gi;
// 공개 장소 춤 영상("KPOP IN PUBLIC")의 "Cover"도 춤 커버다
const IN_PUBLIC = /\b(?:k-?pop|dance)\s+in\s+public\b/i;
const danceOut = (t: string) => {
  const s = t.replace(DANCE_COVER, " ");
  return IN_PUBLIC.test(t) ? s.replace(/\bcover\b/gi, " ") : s;
};
// 제목을 나누기 전에 맨 앞의 부른 사람 소개("고등학생이 부른 가수 - 곡")를 뗀다. 뒤에 "노래", "영상"이 오면 곡 이름이나 영상 설명이라 두고("어느 오타쿠가 부른 노래"), 따옴표가 오면 떼지 않고 readTitle이 가수 칸에서 뺀다
const SUNG_BY_LEAD = /^((?:\s*[[【][^\]】]*[\]】])*\s*)[^-–—|/,'"‘’“”「」『』《》〈〉[【]*?\S(?<!(?:^|[\s'"‘“「『(])(?:니|네|내|제|너|우리|그대|당신|누))[이가]\s+(?:[^\s'"‘“「『]+\s+){0,2}?부(?:른|르는)(?:\.{2,}|…)?\s+(?!노래|영상|['"‘’“”「」『』《》〈〉])/u;
// 남의 곡을 부른 영상의 "X가 부른": X가 일반 명사(고등학생, 직장인, 남자, N살)이거나, 부른 뒤에 다른 가수의 곡임을 밝힌 것("Y의 '곡'", "가수 - 곡", "원곡:").
// 대명사 주어("니가 부르는 나의 이름")는 곡 이름이다
const SUNG_DESC = /(?:고등학생|중학생|초등학생|대학생|여고생|남고생|학생|직장인|회사원|일반인|비전공자|전공자|남자|여자|소녀|소년|아저씨|아줌마|할머니|할아버지|외국인|군인|성악가|무명\s?가수|인디\s?가수|트로트\s?가수|\d+\s?(?:세|살|년생))[이가]\s+(?:\S+\s+){0,2}?부(?:른|르는|른다면|르면)/;
const SUNG_OTHER = /\S(?<!(?:^|[\s'"‘“「『(])(?:니|네|내|제|너|우리|그대|당신|누))[이가]\s+(?:\S+\s+){0,2}?부(?:른|르는|른다면|르면)[.…]*\s+(?:[^\s'"‘“「『〈]+의\s*['"‘“「『〈]|[^-–—|'"‘“]+?\s[-–—]\s|.*(?:원곡|원작)\s*[:：])/;
// 버튜버가 부른 영상(커버 키워드 없이 "버튜버가 부른 가수 - 곡", "vtuber ... singing 곡")
const VTUBER_SINGS = /(?:버튜버|버츄얼|브이튜버)(?:가\s?부른|의\s)|\bvtubers?\b[^|]*\bsing(?:s|ing)?\b|\bsing(?:s|ing)?\b[^|]*\bvtubers?\b/i;
// 설명란의 커버 해시태그
const COVER_TAG = /#(?:cover|covers|coversong|vocalcover|보컬커버|커버|노래커버|歌ってみた|カバー|翻唱)(?![\p{L}\p{N}])/iu;
// 댄스 챌린지 해시태그: 음원은 원곡이라 업로더가 가수가 아니다
const DANCE_TAG = /#(?:dance|dancecover|coverdance|kpopdance|randomdance|challenge|챌린지|댄스|춤|踊ってみた)(?![\p{L}\p{N}])/iu;
const danceVideo = (t: string) => DANCE_TAG.test(t) || danceOut(t) !== t;
// 커버 문구의 수식어(악기, 장르, 편성, 부른 사람). 커버 키워드 앞에 이 말만 있으면 함께 뗀다
const COVER_DESC = String.raw`(?:piano|acoustic|rock|metal|punk|pop|jazz|blues|orchestral|orchestra|symphonic|violin|cello|viola|guitar|fingerstyle|bass|drums?|music\s?box|calculator|recorder|ocarina|kalimba|harp|harmonica|flute|sax(?:ophone)?|strings?|quartet|short|vtuber|female|male|english|korean|japanese|epic|8[- ]?bit|big\s+band|band|live|vocal|a\s?cappella|acapella|lo-?fi|instrumental|full|emotional|heavy|extra|chill|ballad|cinematic|unplugged|피아노|오르골|기타|바이올린|첼로|계산기|리코더|어쿠스틱|칼림바|오카리나|하모니카|드럼|악보|버튜버|ピアノ|オルゴール|ギター|電卓|アコースティック|バイオリン|楽譜)`;
const COVER_WORD = String.raw`(?:cover(?:ed)?|커버|カバー|翻唱)(?![a-z])`;
// 곡 제목에서 뗄 커버 문구: "- Violin Cover", "*Acoustic Cover* by 이름", "오르골 커버", "리코더 연주", "弾いてみた", "but it's played on 악기", 끝의 "Music Box ver."
const COVER_PHRASE = new RegExp(
  String.raw`\s*[-–—|/*]*\s*\*?(?:${COVER_DESC}[\s-]*)*${COVER_WORD}\*?(?:\s+by\s+[^|()[\]【】#]+)?` +
    String.raw`|(?<!(?:는|은|던|한|운|른|픈)\s*)\s*(?:${COVER_DESC}\s*)+(?:(?:로|으로)\s*)?(?:연주|演奏)(?!하는|한(?=\s|$)|할\s)(?:해\s?(?:보았|봤)(?:습니다|어요)?)?|\s*연주해\s?(?:보았|봤)(?:습니다|어요)?|\s*(?:ピアノ\s*)?(?:弾いて|歌って|吹いて|演奏して)みた` +
    String.raw`|\s*(?:${COVER_DESC}\s*)+(?:편곡|アレンジ|arrangement\b)` +
    String.raw`|\s*\bbut\s+it[’']?s\s+played\s+on\b[^|]*|\s*[-–—|]*\s*\*?(?:${COVER_DESC}\s*)+ver(?:sion)?\b\.?\*?(?=\s*(?:$|[|/(（]))`,
  "gi",
);
// 커버를 부른 사람: "cover by 이름", "[by 이름]", "(made by 이름)", 세그먼트나 괄호 하나가 "이름 Acoustic Cover"인 경우
const PERFORMER_BY = /\bcover(?:ed)?\s+by\s+([^|()[\]【】#]+)|[[【(（]\s*(?:made\s+|played\s+|sung\s+)?by\s+([^\])】）]+)[\])】）]/i;
// 영문 수식어는 단어 시작에서만 뗀다("Female"이 "Fe"와 "male"로, "K-Pop"이 "K"와 "Pop"으로 갈리지 않게)
const PERFORMER_NAMED = new RegExp(String.raw`^(.+?)\s*(?:(?<![a-z-])(?:${COVER_DESC}|[kjc]-?pop)(?:[\s-]*(?:${COVER_DESC}|[kjc]-?pop))*[\s-]*)?${COVER_WORD}\s*$`, "i");
// 커버 곡 이름 끝의 부른 방식("Creep - Duet", "Not Shy VOCAL DANCE ONE TAKE")과 가사 안내("| Lyrics Available")를 뗀다. "Flower Duet"처럼 이름 속 Duet은 구분자가 없어 그대로 둔다
const COVER_TAIL = /\s*[-–—|]\s*duet$|\s+(?:(?:vocal|dance)\s+)*one[- ]take$|\s*[|｜]\s*lyrics?\s+available\b.*$/i;
const ALL_DESC = new RegExp(String.raw`^(?:${COVER_DESC}\s*)+$`, "i");
// 장르, 분위기, 언어, 시대 수식어("Soulful R&B", "Classic Country", "'60s Style", "Spanish", "AI")
const GENRE_DESC = String.raw`soul(?:ful)?|r\s?&\s?b|rnb|country|classic|romantic|indie|ukulele|spanish|song|ai|talkbox|vintage|rock\s?['’]?n['’]?\s?roll|opm|bass\s+singer|new\s+year|style|smooth|motown|funk|['’‘]?\d0s|\d{4}['’]?s`;
// 그 밖의 수식어와 영상 종류("Official", "MASHUP", "Handpan", "live one-take", "Heart Touching", "Disney", "Irish")
const MORE_DESC = String.raw`[kjc]-?pop|official|mashup|medley|handpan|hang\s?drum|shamisen|erhu|guzheng|pan\s?flute|bamboo|loop|soft|garage|one[- ]take|group|complete|anime|mv|solo|heart\s+touching|emotive|wedding|lyrics?|lyrical|movie|film|soundtrack|ost|disney|irish|chinese|latin|french|german|italian|portuguese|tagalog|indonesian|thai|hindi|russian|arabic|filipino|brazilian|celtic|gregorian`;
// 장르, 언어, 분위기, 연주 방식 수식어("Gospel", "Reggae", "Vietnamese", "Live Looping", "보컬댄스 원테이크")
const EXTRA_DESC = String.raw`gospel|worship|praise|reggae|ska|folk|blues?\s?grass|grunge|emo|hardcore|metalcore|post[- ]?hardcore|djent|edm|house|trance|techno|dubstep|trap|drill|hip[- ]?hop|rap|afro(?:beats?)?|amapiano|bossa\s?nova|samba|salsa|bachata|cumbia|tango|flamenco|swing|ragtime|disco|synthwave|vaporwave|city\s?pop|shoegaze|riddim|dancehall|christmas|xmas|holiday|halloween|lullaby|gothic|symphony|powerful|island|tropical|vibes?|looping|deep|sad|happy|slowed|sped[- ]?up|reverb|nightcore|dance|choral|a\s?capella|vietnamese|indo|malay|turkish|persian|polish|dutch|swedish|norwegian|danish|finnish|greek|hebrew|ukrainian|bengali|tamil|telugu|urdu|punjabi|cantonese|mandarin|taiwanese|burmese|khmer|swahili|hawaiian|european|synth\s?v|vocaloid|utau|보컬|댄스|원테이크|라이브|밴드|버전|감성|여자|남자|여성|남성|키`;
// 수식어를 이어 붙인 말("CELLO & PIANO", "Acoustic Duet", "Smooth & Soulful R&B Soul", "'60s "Night Train" Style", "but it's Epic Dark Gothic")
const ALL_DESC_JOINED = new RegExp(String.raw`^(?:but\s+it['’]?s\s+)?(?:(?:${COVER_DESC}|${GENRE_DESC}|${MORE_DESC}|${EXTRA_DESC}|duet|trio|choir|edition|cinematic|symphonic|dark|reimagined|version|ver\.?|remix|chiptune|8[- ]?bit|"[^"]*")(?:\s*(?:&|\+|＆|×|\bx\b|\band\b|\bwith\b|,|-)?\s*))+$`, "i");
// 설명란의 원곡 줄: "原曲：", "Original：", "本家様：", "원곡 :"
const ORIGINAL_LINE = /^[^\S\n]*(?:[◇◆■□・*-]+\s*)?(?:(?:original|原曲|원곡)\s*[:：]|(?:ご)?本家(?:様)?\s*[:：]?\s*(?:https?:|$))/im;
// 제목의 원곡 표시: "(원곡:김건모)", "(원작: 곡)"
const ORIGINAL_IN_TITLE = /(?:원곡|원작|原曲|original)\s*[:：]\s*/i;
// 파생: 만든 사람이 따로 있는 영상(패러디, 팬 영상, nightcore, sped up, slowed, chopped and screwed). 리믹스는 곡 카드가 없을 때만 파생이다
const DERIVED =
  /\bchopped\s*(?:&|and|[-']?n[-']?)\s*screwed\b|\bscrewed\s*(?:&|and|[-']?n[-']?)\s*chopped\b|\bchopped\s+not\s+slopped\b|패러디|팬영상|팬메이드|fan[- ]?made|parody|\bbootleg\b|\bmash-?up\b|マッシュアップ|매시업|音MAD|\bytpmv\b|(?:nightcore|daycore|sped\s?up|speed\s?up|slowed(?:\s*(?:\+|and|&)\s*reverb)?)(?=\s*(?:$|[()[\]【】（）「」『』|/,+&\-–—~]|reverb|ver(?:sion)?\b|edit\b|remix\b|mix\b|official\b|audio\b|lyrics?\b|mv\b|m\/v|music\s+video|visuali[sz]er|tiktok|#))|\d(?:\.\d+)?\s*배속|\b(?:metal|rock|punk|8[- ]?bit|chiptune|music\s?box|epic|trap|dubstep|phonk|lo-?fi)\s+(?:version|edition|ver\b|remix|cover|arrangement|flip|style)|\bedit\s+audio\b|\baudio\s+edit\b|[([【]\s*(?:lo-?fi|8[- ]?bit|chiptune|karaoke)(?:\s+(?:version|ver\.?|remix|edit|flip|instrumental))?\s*[)\]】]|\bbut\s+(?:it'?s\s+|its\s+)?lo-?fi\b|\bkaraoke\s+(?:version|ver\b|instrumental|with\b)|[|｜]\s*karaoke\b|노래방|カラオケ/i;
const REMIX = /\bremix\b|리믹스|リミックス/i;
const AI = /#suno\b|\bsuno\b|\budio\b|#ai노래|ai로\s?(?:제작|만든)|ai\s?(?:song|cover|커버)|\bai[- ]?generated\b/i;
// 원곡 소리에 영상만 붙인 것(번역 가사, 가사 영상, AMV, MMD)
const SOUND_ONLY = /번역|해석|가사|자막|\blyrics?\b|和訳|歌詞|翻訳|日本語字幕|한글자막|romanized|romaji|eng\s?sub|\bamv\b|\bmmd\b|\bmad\b/i;
// 모음(곡 하나가 아니다): 순위, 메들리, 작업용, 플레이리스트
// 앨범 통째 영상의 표시(풀 앨범, 앨범 전곡). "album" 단어만으로는 곡 이름(Photo Album)과 구분되지 않아 통째, 전곡 표시만 본다
const ALBUM = /\bfull\s*(?:album|ep)\b|\(\s*(?:album|ep)\s*\)|\[\s*(?:full\s*)?(?:album|ep)\s*\]|풀\s?앨범|앨범\s?전곡|전곡\s?(?:듣기|재생|모음)|全曲|アルバム全曲|\balbum\s*stream\b/i;
const COMPILATION = /\btop\s*\d+\b|\[top\s*\d+\]|\bbest\s+(?:of|hit|songs|\d+)|\bhit\s+mix\b|\bmix\s+vol|메들리|모음|모아\s?듣기|作業用|メドレー|\bmedley\b|\bplaylist\b|플레이리스트|\b\d+\s+(?:[a-z]+\s+){0,2}(?:famous|best|hardest|greatest|songs|pieces|covers|standards|hits)\b|compilation|\b\d+\s*hours?\b|\b1\s*hour\b/i;
// 음악이 아니거나 곡으로 집계할 수 없는 영상: 반주, 타입 비트, 강의, 게임 플레이, 공모전
const NOT_A_SONG = /backing\s*track|drum\s*track|type\s*beat|\bjam\s+track|lesson|tutorial|\blearn\b|강좌|講座|full\s*combo|gameplay|실황|歌枠|配信|\basmr\b|\bvlog\b|reaction|리액션|contest|공모전|\b(?:movie|film)\s+scene\b|명장면|名場面/i;
// 작품을 뜻하는 말: 이 말이 붙은 쪽이 작품이다
const WORK_WORD = /\b(?:original\s+sound\s?track|sound\s?track|o\.?s\.?t|bgm|trailer\s+music)\b|사운드트랙|サウンドトラック|サントラ/i;
// 가수로 쓰지 않을 말(애니, 영화 같은 작품의 종류)
const NOT_ARTIST = /^(?:tv\s*)?(?:アニメ|anime|映画|劇場版|ゲーム|game|ost|bgm|official|公式)$/i;
// 일본 애니 MV 제목에서 가수 이름 앞에 오는 말: 『작품』OP主題歌가수「곡」
const ANIME_LEAD = /^.*(?:』|」|主題歌|テーマソング|テーマ|挿入歌|オープニング|エンディング|\bOP\b|\bED\b|[/／|])\s*/;
// 괄호 안이 이것이면 지운다(영상 종류 표시)
const NOISE_IN = /official|music\s*video|\bmv\b|m\/v|lyric|audio|visualizer|animation|full\s*ver|remaster|performance|video|가사|자막|번역|歌詞|字幕|\bbga\b|\bsub\b|\bhd\b|\b4k\b|cover|커버|オリジナル|original|kor\s*\/\s*eng|eng\s*\/\s*jpn/i;
// 버전 표기(곡 제목 대조와 합치기에서 뗀다). 키워드는 단어 단위로만 본다(credit, Alive 안의 edit, live는 버전이 아니다)
// "Mix"는 여는 괄호나 대시 바로 뒤, 정해 둔 수식어 뒤일 때만 버전이다(이름 + MIX가 곡 제목인 곡이 있다). TVサイズ는 괄호 안에 그것만 있을 때만(뒤에 가수 이름이 붙으면 다른 곡)
const VERSION_KEY = String.raw`(?:\b(?:ver|version\d*|remix(?:e[sd])?|reprise|slowed|sped|screwed|slopped|edit|live|instrumental|inst|acoustic|tv\s?size|full|short|mixed)\b|\bremaster\p{L}*|\b(?:original|extended|radio|club|single|album|main|clean|dirty|dub|vocal|mono|stereo|atmos|tv|full|short|long|(?:19|20)\d\d|\d{1,2}["”])[\s-]?mix\b|(?<=[-–~〜(（[【]\s*)mix\b|(?<=[(（[【]\s*)(?:tv\s?サイズ|フルサイズ)(?=\s*[)）\]】]))`;
// 대시와 버전 키워드 사이에는 괄호나 단어 사이가 아닌 대시가 올 수 없다(오면 제목의 첫 하이픈부터 지운다). 키워드 뒤는 끝까지 버전 표기("- Live at Budokan - 1978")이고 괄호 하나("- Live (2014)")로 끝날 수 있다
// 라틴 글자나 숫자 사이의 하이픈("Anne-Marie Live")은 닫는 대시로 끝날 때만 버전 표기의 시작으로 본다("-full ver.-")
const IN_BRACKET = String.raw`[^()（）[\]【】]*`;
const BEFORE_KEY = String.raw`(?:[^()（）[\]【】\-–~〜]|(?<=[\p{L}\p{N}])[-–](?=[\p{L}\p{N}]))*`;
const LATIN = String.raw`[\p{sc=Latin}\p{N}]`;
const VERSION = new RegExp(String.raw`\s*(?:[(（[【]${IN_BRACKET}${VERSION_KEY}${IN_BRACKET}[)）\]】]?|(?:(?<!${LATIN})[-–~〜]|[-–~〜](?!${LATIN}))${BEFORE_KEY}${VERSION_KEY}${IN_BRACKET}(?:[(（[【]${IN_BRACKET}[)）\]】])?|[-–~〜]${BEFORE_KEY}${VERSION_KEY}${IN_BRACKET}[-–~〜])\s*$`, "iu");

// 괄호 안의 작품 안내(애니, 영화, 주제가, 오프닝)
const WORK_NOTE = /アニメ|映画|劇場版|主題歌|テーマ|挿入歌|\bOP\b|\bED\b|\bopening\b|\bending\b|\banime\b/i;
// 제목 세그먼트 하나가 영상 종류 표시나 소개 문구뿐인 것("｜Official Music Video", "| Original Latin Song")
const NOISE_SEGMENT = /^(?:official\s+)?(?:music\s+video|mv|m\/v|video|audio|lyric\s+video|lyrics?|visualizer|(?:song\s+)?clip)$|^(?:an?\s+)?original\s+(?:[\p{L}&-]+\s+){0,2}songs?$/iu;
const BRACKET = /[[【(（]([^\]】)）]*)[\]】)）]/g;
// 대괄호를 먼저 뗀다. 대괄호 안의 소괄호("【初音ミク(V4X)】")를 따로 떼어 내면 대괄호 일부만 남는다
const SQUARE = /[[【]([^\]】]*)[\]】]/g;
// 안쪽 괄호부터 본다("(Sped Up Version (Audio))"에서 바깥 괄호를 반만 떼지 않게)
const ROUND = /[(（]([^()（）]*)[)）]/g;
// 괄호 안을 같은 길이의 다른 문자로 마스킹한다. 괄호 안의 "/"와 " - "("(Live - Acoustic Room/LADbible)")로 제목을 나누지 않게 한다
const masked = (s: string) => s.replace(/[(（[【][^)）\]】]*[)）\]】]/g, (m) => "\u0001".repeat(m.length));
// 괄호 안이 버전 표기면 곡 제목에 남긴다(별칭이 아니다)
const VERSION_WORD = /\b(?:ver|version|remix|reprise|slowed|sped|screwed|slopped|edit|mix|live|instrumental|inst|acoustic|tv\s?size|remaster(?:ed)?|full|short|karaoke|off\s?vocal|nightcore)\b/i;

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

/** "이름 (다른 표기)"에서 이름과 별칭을 나눈다. 괄호 안이 쉼표로 나뉜 여러 이름이거나 CV 표시면 구성원이라 별칭이 아니다 */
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
  // 로마자 단어 끝의 ft("Daft Punk", "Taylor Swift")는 피처링 표시가 아니다. 가나나 한글 바로 뒤의 feat.("れるりりfeat.")는 피처링 표시다
  const m = /^(.*?)(?<!\s)\s*(?:[(（[]\s*)?(?<![A-Za-z0-9])(?:feat|ft|featuring)\b\.?\s*([^)）\]]+)[)）\]]?(.*)$/i.exec(String(text));
  return m ? { main: trim(`${m[1]} ${m[3]}`), feat: splitArtists(m[2] as string) } : { main: trim(text), feat: [] };
}

/** 채널 이름에서 Topic, VEVO, Official 같은 접미사를 뗀다 */
const cleanChannel = (c: string | null | undefined) =>
  String(c ?? "")
    .replace(/\s*[【[][^】\]]*[】\]]/g, " ")
    .replace(/\s*-\s*Topic$|VEVO$|\s*(?:official\s*)?(?:youtube\s*)?channel\s*$|\s*official\s*$|\s*(?:公式)?(?:youtube)?(?:ちゃんねる|チャンネル)\s*$|\s*公式\s*$|\s*re-?upload(?:s|ed)?\s*$/gi, "")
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

/** 업로더를 가수로 쓸 때의 이름: 채널 이름의 첫 표기("R.I.P / RIProducer"의 R.I.P, "TRAP CHICK 트랩칙"의 TRAP CHICK). 다른 표기는 이름 짝으로 잇는다 */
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
  // 괄호 속 공식 표기("이지금 [IU Official]"의 IU)도 채널 이름이다. 공식 표시가 없는 괄호는 소속사, 그룹 이름이 많아 무시한다
  const official = [...String(c ?? "").matchAll(/[【[]([^】\]]*(?:official|公式)[^】\]]*)[】\]]/gi)].map((m) => cleanChannel(m[1]));
  return [...new Set([cleanChannel(c), ...channelParts(c), ...official].flatMap(variants))];
}

const nameForms = (name: string, aliases: string[] = []) => [...new Set([name, ...aliases].filter(Boolean).flatMap(variants))];

/** 두 이름이 같은지: 형태 하나가 같거나, 네 글자 이상인 형태가 다른 쪽에 포함되면 */
const same = (a: string[], b: string[]) => a.some((x) => b.some((y) => x === y || (Math.min(x.length, y.length) >= 4 && (x.includes(y) || y.includes(x)))));

// 분리 버전(만든 사람이나 노래가 바뀐 것): 정규화 키에 남긴다. 괄호 전체가 리믹스 표기면 리믹스한 사람까지 남긴다(이름이 다른 리믹스는 다른 곡)
const SPEED_WORD = String.raw`(?:chopped\s*(?:&|and|[-']?n[-']?)\s*screwed|screwed\s*(?:&|and|[-']?n[-']?)\s*chopped|chopped\s+not\s+slopped|nightcore|daycore|sped\s?up|speed\s?up|slowed(?:\s*(?:\+|and|&)\s*reverb)?)(?=\s*(?:$|[()\[\]【】（）「」『』|/,+&\-–—~]|reverb|ver(?:sion)?\b|edit\b|remix\b|mix\b|official\b|audio\b|lyrics?\b|mv\b|m\/v|music\s+video|visuali[sz]er|tiktok|#))`;
const KEPT_VERSION = new RegExp(
  String.raw`(?<=[(\[【]\s*)(?:lo-?fi|8[- ]?bit|chiptune|mr)(?:\s+(?:version|ver\.?|remix|edit|flip))?(?=\s*[)\]】])|\blo-?fi\s+(?:version|ver\b|remix|flip)|\b8[- ]?bit\s+(?:version|ver\b)|\b${SPEED_WORD}|노래방|반주|(?<=[(\[【]\s*(?:official\s+)?)(?!(?:19|20)\d\d\s)[^()\[\]【】]{0,40}?\bremix\b(?:\s+by\s+[^()\[\]【】]{1,40})?(?=\s*[)\]】])|(?<!\b(?:19|20)\d\d\s*)\bremix\b|(?<=[(\[【|｜]\s*)karaoke\b|\bkaraoke(?=\s+(?:version|ver\b|instrumental|with\b))|\b(?:instrumental|inst|off\s?vocal|a\s?cappella|acapella|(?:english|korean|japanese|chinese|spanish)\s+(?:ver(?:sion)?|lyrics?)|eng\s?ver|jp\s?ver|kor?\s?ver)\b|리믹스|インスト|オフボーカル|カラオケ|日本語ver|한국어\s?ver|영어\s?ver`,
  "i",
);

/** 분리 버전 표기(있으면 그 말). 곡 정보의 version에 남긴다 */
const keptVersionOf = (title: string | null | undefined) => KEPT_VERSION.exec(String(title ?? ""))?.[0] ?? null;

/** 정규화 키: 통합 버전 표기(Live, Acoustic, Remaster, TV Size 등)는 떼고 분리 버전 표기는 남긴다 */
const KEPT_ALL = new RegExp(KEPT_VERSION.source, "gi");
const keptVersionsOf = (title: string | null | undefined) => [...String(title ?? "").matchAll(KEPT_ALL)].map((m) => m[0]);
const mergeTitle = (s: string | null | undefined) => {
  const base = (stripVersion(s) || String(s ?? "")).replace(/^\d{1,2}\.\s+/, "");
  const inBase = new Set(keptVersionsOf(base).map((v) => v.toLowerCase()));
  const missing = [...new Set(keptVersionsOf(s).map((v) => v.toLowerCase()))].filter((v) => !inBase.has(v));
  return missing.length ? `${base} ${missing.join(" ")}` : base;
};

// 버전 표기를 찾는 끝부분의 길이. VERSION은 시작 위치마다 끝까지 훑어 긴 글(파일 태그 제목)에서 길이의 제곱 이상으로 느려지므로 끝에서만 찾는다
const VERSION_SCAN = 200;
const dropVersion = (s: string) => {
  const cut = Math.max(0, s.length - VERSION_SCAN);
  return s.slice(0, cut) + s.slice(cut).replace(VERSION, "");
};

// 끝 괄호가 앞의 제목을 반복하는 꼴(예: "もののけ姫(もののけ姫)")
const ECHO = /^(.+?)\s*[(（[【]([^()（）[\]【】]+)[)）\]】]\s*$/;
/** 끝 괄호 안의 글이 앞의 제목과 같으면 그 괄호를 뗀 제목 */
const withoutEcho = (title: string): string => {
  const m = ECHO.exec(title);
  return m && norm(m[1]) && norm(m[1]) === norm(m[2]) ? m[1]!.trim() : title;
};

/** 버전 표기를 뗀 곡 제목 */
const stripVersion = (s: string | null | undefined) => {
  let out = String(s ?? "").trim();
  for (let i = 0; i < 3; i++) {
    const next = dropVersion(out).trim();
    if (next === out || !next) break;
    out = next;
  }
  return out;
};

/** 제목에서 추출한 것. artists가 비면 제목에 가수가 없다 */
type TitleRead = {
  artists: string[];
  artistAliases: string[];
  featured: string[];
  title: string | null;
  titleAliases: string[];
  work: string | null;
  original: string | null;
  vocalSynth: boolean;
  /** 커버 영상 제목에 적힌 부른 사람("cover by 이름", "[by 이름]", "| 이름 Acoustic Cover"). 이름 하나에 여럿이 이어져 있을 수 있다 */
  performers: string[];
  /** performers 중 by 없이 세그먼트나 괄호의 '이름 수식어 cover'에서 추출한 것. 이름인지 설명 문구("Smooth Romantic R&B Cover")인지 제목만으로는 구분할 수 없다 */
  guessedPerformers: string[];
  /** 제목 형식으로 곡 쪽을 알 수 있다('"곡" - 가수'처럼 따옴표로 감싼 쪽) */
  sideKnown: boolean;
  /** 제목 형식: mv([MV] 가수 _ 곡), by(곡 by 가수), kagi(가수「곡」), quote(가수 '곡'), slash(곡 / 가수), colon(이름: 곡), work-dash(작품 - 곡), dash(가수 - 곡), many(셋 이상), many-named(셋 이상 중 채널, 태그와 같은 세그먼트), none */
  shape: string;
};

type ReadContext = { raw: string; channel: string | null; cover: boolean; tags: string[] };
/** 제목 형식 하나가 나눈 것. artist가 null이면 그 형식에 가수가 없다 */
type Split = { artist: string | null; title: string | null; shape: string; work?: string | null; titleAlias?: string; vocalSynth?: boolean; sideKnown?: boolean };

// 원곡 표시, 괄호(노이즈, 보컬 합성 표시, 커버의 [곡 / 원작자], 맨 앞의 [이름]), 끝에 붙은 MV 표시, 맨 앞의 순번을 정리한다
function cleanTitle(rawTitle: string, channel: string | null, cover: boolean, out: TitleRead): { t: string; lead: string | null } {
  let t = String(rawTitle)
    .normalize("NFKC")
    .replace(/[\p{Cf}︎️]/gu, "")
    .replace(/^[\p{Extended_Pictographic}\s]+/u, "")
    .replace(/\s*[ㅣᅵ|│┊┃]+\s*/g, " | ");
  t = danceOut(t).replace(SUNG_BY_LEAD, "$1");
  // 커버 제목 앞의 꾸밈 기호("✧*")는 뗀다. 커버가 아닌 곡은 기호가 곡 이름의 일부일 수 있어 그대로 둔다("◈*_回生")
  if (cover) t = coverParts(t.replace(/^(?=[\s*]*\p{So})[\p{So}\s*]+/u, ""), channel, out);
  const ori = new RegExp(`\\s*[-–—(（]?\\s*${ORIGINAL_IN_TITLE.source}([^)）\\]]+)[)）]?`, "i").exec(t);
  if (ori) {
    out.original = trim(ori[1]);
    t = t.slice(0, ori.index) + t.slice(ori.index + ori[0].length);
  }
  let lead: string | null = null;
  for (const bracket of [SQUARE, ROUND, ROUND, ROUND]) {
    const next = t.replace(bracket, (whole, inner: string, at: number) => {
      const kept = bracketOf(whole, inner, at, cover, out);
      if (kept.lead) lead = kept.lead;
      return kept.text;
    });
    if (next === t && bracket === ROUND) break;
    t = next;
  }
  // 끝에 붙은 해시태그("#shorts #vtuber")는 곡 제목이 아니다. 구분자 바로 뒤의 것("가수 - #곡")은 곡 제목이라 그대로 둔다
  t = t.replace(/(?<=[\p{L}\p{N})\]】」』!?.\p{Extended_Pictographic}])(?:\s+#\p{L}[^\s#]*)+\s*$/u, "");
  if (VOCAL_SYNTH.test(t)) out.vocalSynth = true;
  // 커버 제목 앞뒤에 같은 말을 되풀이한 꾸밈("가사가 후벼파네 .. 곡 - 가수 가사가 후벼파네 ..")은 뗀다
  if (cover)
    t = t
      .replace(COVER_PHRASE, " ")
      .replace(/^#(?=\p{L})|[\s\p{Extended_Pictographic}]+$/gu, "")
      .replace(/^\s*(\S.{3,40}?)\s+(.+?)[\s\p{Extended_Pictographic}]+\1\s*$/u, "$2");
  // 연속 공백 중간에서 시작하지 않고 대시를 공백과 묶어 둔다. 풀어 쓰면 긴 공백에서 백트래킹이 세제곱으로 늘어 봇이 멈춘다
  t = trim(t.replace(/(?<!\s)\s*(?:[-–—]\s*)?(?:official\s*)?(?:music\s*video|\bmv\b|m\/v|official\s*video|official\s*audio|lyric\s*video|\blyrics?\b|\(full\)|\bcover(?:ed)?\b|커버)(?:\s*[-–—])?\s*$/i, "").replace(/^\d{1,2}[.)]\s+/, ""));
  if (cover) t = trim(t.replace(COVER_TAIL, "")) || t;
  // 괄호 안쪽 끝의 공백을 뗀다(안쪽 괄호를 뗀 자리, "(Sped Up Version )")
  return { t: t.replace(/\s+([)）\]】])/g, "$1").replace(/([(（[【])\s+/g, "$1"), lead };
}

// 커버 제목에서 부른 사람을 추출해 뗀다. 커버 문구만 바깥에 두고 곡을 괄호에 넣은 제목("불러 보았다! [가수 - 곡]")은 괄호 안을 제목으로 쓴다
function coverParts(title: string, channel: string | null, out: TitleRead): string {
  const before = out.performers.length;
  const byOut = performerByOut(title, out);
  let t = namedSegmentsOut(byOut, out, out.performers.length > before);
  // "acoustic cover. 이름 × 이름": 이름 중 하나가 채널이면 부른 사람들이다
  const tail = new RegExp(String.raw`${COVER_WORD}[.:]\s+([^|()[\]【】#]+)$`, "i").exec(t);
  if (tail && splitArtists(tail[1] as string).some((n) => same(variants(n), channelForms(channel)))) {
    out.performers.push(trim(tail[1]));
    t = t.slice(0, tail.index) + "cover";
  }
  const square = /[[【]([^\]】]*\s[-–—]\s[^\]】]*)[\]】]/.exec(t);
  if (square) {
    const outside = (t.slice(0, square.index) + t.slice(square.index + square[0].length)).replace(/#\S+/g, " ");
    if (COVER.test(outside) && !/\s[-–—/]\s|[「『"“]/.test(outside)) t = square[1] as string;
  }
  // "vtuber concert singing 곡": singing 뒤가 곡이다
  const sung = VTUBER_SINGS.test(t) ? /\bsinging\s+(.+)$/i.exec(t) : null;
  if (sung) t = sung[1] as string;
  // "고음천재 버튜버가 부른 가수 - 곡": 부른 사람 소개는 곡 제목이 아니다
  t = t.replace(/^[^-–—|/]*?(?:버튜버|버츄얼|브이튜버)(?:가\s?부른|의)\s+/, "");
  out.performers = [...new Set(out.performers.filter(Boolean))];
  return t;
}

// "cover by 이름", "[by 이름]": 부른 사람을 추출하고 그 표기를 커버 표시로 바꾼다
function performerByOut(t: string, out: TitleRead): string {
  const by = PERFORMER_BY.exec(t);
  if (!by) return t;
  out.performers.push(performerName(by[1] ?? by[2] ?? ""));
  let head = t.slice(0, by.index);
  let tail = t.slice(by.index + by[0].length);
  // "곡 Violin (Covered by 이름)": 괄호를 벗겨 앞의 수식어와 이어 붙인다
  if (/[(（[【]\s*$/.test(head) && /^\s*[)）\]】]/.test(tail)) {
    head = head.replace(/\s*[(（[【]\s*$/, "");
    tail = tail.replace(/^\s*[)）\]】]/, "");
  }
  return head + (by[1] === undefined ? " " : " cover ") + tail;
}

// 괄호나 " | " 뒤 세그먼트 하나가 "이름 수식어 cover"면 그 이름이 부른 사람이다(첫 세그먼트는 곡이라 건너뛴다). 괄호는 뒤에서 노이즈 괄호로 떼고 세그먼트는 여기서 뗀다.
// "cover by 이름"을 이미 파싱했으면(byNamed) "Hozier Cover by 이름"의 앞의 이름은 부른 사람이 아니라 원곡자 후보로만 둔다
function namedSegmentsOut(t: string, out: TitleRead, byNamed = false): string {
  // 앞의 국기와 뒤의 해시태그, 이모지, 끝의 노이즈 괄호("| 이름 Cover (Lyrics)")는 이름이 아니다
  const noiseTail = (seg: string) => seg.replace(/\s*[[(（【]([^\])）】]*)[\])）】]\s*$/, (m, inner: string) => (NOISE_SEGMENT.test(trim(inner)) ? "" : m));
  const nameIn = (seg: string) => PERFORMER_NAMED.exec(trim(noiseTail(seg.replace(/^[\p{Regional_Indicator}\s]+/u, "").replace(/[#\p{Extended_Pictographic}].*$/u, ""))))?.[1];
  const descOnly = (n: string) => ALL_DESC.test(trim(n)) || ALL_DESC_JOINED.test(trim(n));
  const named = (seg: string) => {
    const name = nameIn(seg);
    return name && !descOnly(name) && !/\s[-–—]\s|\//.test(name) ? performerName(name) : null;
  };
  const guessed = (name: string | null) => {
    if (!name) return;
    if (!byNamed) out.performers.push(name);
    out.guessedPerformers.push(name);
  };
  for (const m of t.matchAll(/[[【(（]([^\])】）]*)[\])】）]/g)) guessed(named(m[1] as string));
  const segments = t.split(" | ");
  const kept = segments.filter((seg, i) => {
    const name = i > 0 ? named(seg) : null;
    guessed(name);
    // 수식어뿐인 "수식어 cover" 세그먼트도 곡 제목이 아니다
    const desc = i > 0 ? nameIn(seg) : undefined;
    return !name && !(desc !== undefined && descOnly(desc));
  });
  return kept.length < segments.length ? kept.join(" | ") : t;
}

// 부른 사람 이름에 붙은 해시태그, 영상 종류 표시, 다른 표기("박다혜┃dahye")를 뗀다
const performerName = (name: string) =>
  trim(
    (name.split(/\s*[|/]\s*/)[0] ?? "")
      .replace(/#\S+/g, " ")
      .replace(/\s*(?:official\s*)?(?:music\s*)?video\b.*$|\s+official\s*$/i, "")
      .replace(/[\s\p{Extended_Pictographic}]+$/u, ""),
  );

/** 외부 조회가 준 녹음 제목의 괄호 속 영상 종류 표시와 보컬 합성 음원 표시를 뗀다. 버전 표기는 남긴다 */
const cleanRecordingTitle = (title: string) =>
  title
    .replace(BRACKET, (whole, inner: string) => (!VERSION_WORD.test(inner) && (NOISE_IN.test(inner) || VOCAL_SYNTH.test(inner)) ? " " : whole))
    .replace(/\s+/g, " ")
    .trim() || title;

// 괄호 하나를 어떻게 할지: 남기는 글과 작품
function bracketOf(whole: string, inner: string, at: number, cover: boolean, out: TitleRead): { text: string; lead?: string } {
  if (VOCAL_SYNTH.test(inner) && !/^\s*(?:original|オリジナル)/i.test(inner)) {
    out.vocalSynth = true;
    return { text: " " };
  }
  if (cover && coverPairOut(inner, out)) return { text: " " };
  if (NOISE_IN.test(inner)) return { text: " " };
  // "(TVアニメ『작품』OPテーマソング)" 같은 작품 안내는 곡 제목이 아니다
  if ((whole[0] === "(" || whole[0] === "（") && WORK_NOTE.test(inner)) return { text: " " };
  if (whole[0] === "[" || whole[0] === "【") return at === 0 && !/^\s*(?:mv|official)/i.test(inner) ? { text: " ", lead: trim(inner) } : { text: " " };
  return { text: whole };
}

// 커버의 괄호 "[곡 / 원작자]": 곡은 별칭, 뒤쪽은 원곡자로 해석한다. 해시태그나 커버 표시가 든 세그먼트가 있으면 파싱하지 않고 false를 반환한다
function coverPairOut(inner: string, out: TitleRead): boolean {
  if (!/\s\/\s/.test(inner) || inner.split(/\s\/\s/).some((part) => /^\s*#/.test(part) || COVER.test(part))) return false;
  const [song, author] = inner.split(/\s\/\s/);
  if (song) out.titleAliases.push(trim(song));
  if (author) out.original = trim(author);
  return true;
}

// "곡 | 채널 이름", "곡 | Official Music Video": 채널과 같은 세그먼트, 영상 종류 표시뿐인 세그먼트는 뗀다(남는 세그먼트가 있을 때)
function dropChannelSegments(t: string, channel: string | null): string {
  const segs = t.split(" | ").map(trim).filter(Boolean);
  if (segs.length < 2) return t;
  // 첫 세그먼트가 따옴표로 감싼 곡 이름이면 뒤 세그먼트들은 작품, 제작사 같은 부가 정보다('"곡" | Official Song Clip | 작품')
  if (/^["“'‘].+["”'’]$/.test(segs[0] as string)) return segs[0] as string;
  const ch = channelForms(channel);
  const bare = segs.map((seg) => tailNoise(seg, ch));
  const keep = bare.filter((seg) => !NOISE_SEGMENT.test(seg) && !variants(seg).some((v) => ch.includes(v)));
  const changed = bare.some((seg, i) => seg !== segs[i]);
  return keep.length && (keep.length < segs.length || changed) ? keep.join(" | ") : t;
}

// 세그먼트 끝의 영상 종류 표시와 "- 채널"을 뗀다("Song Lyric Video", "Varus Music Video - League of Legends")
function tailNoise(seg: string, ch: string[]): string {
  const dash = /^(.+?)\s+[-–—]\s+(.+)$/.exec(seg);
  const s = dash && variants(dash[2] as string).some((v) => ch.includes(v)) ? (dash[1] as string) : seg;
  return withoutVideoTail(s);
}

const VIDEO_TAIL = /\s+(?:official\s+)?(?:(?:music|lyric(?:al)?)\s+video|(?:full\s+)?video\s+song)$/i;
/** 세그먼트 끝의 영상 종류 표시("Song Lyric Video", "Song Video Song")를 뗀다. 다 지워지면 그대로 둔다 */
function withoutVideoTail(seg: string): string {
  return trim(seg.replace(VIDEO_TAIL, "")) || seg;
}

// 제목 형식들. 앞의 것부터 맞춰 본다
const shapeMv = (_t: string, c: ReadContext): Split | null => {
  const m = /^\s*\[MV\]\s*(.+?)\s*_\s*(.+)$/i.exec(c.raw.normalize("NFKC"));
  return m ? { artist: m[1] as string, title: trim((m[2] as string).replace(/\s*[/:].*$/, "")), shape: "mv" } : null;
};
// 괄호 안의 버전 표기("(Movie Soundtrack Version)")는 작품 표시로 보지 않는다
const outsideVersion = (s: string) => s.replace(BRACKET, (whole, inner: string) => (VERSION_WORD.test(inner) ? " " : whole));
const unclosed = (s: string) => (s.match(/[(（[【]/g) ?? []).length > (s.match(/[)）\]】]/g) ?? []).length;
const shapeBy = (t: string): Split | null => {
  if (/\s[-–—]\s/.test(t) && WORK_WORD.test(outsideVersion(t))) return null;
  const m = /^[“"']?(.+?)[”"']?\s+by\s+(.+?)(?:\s+from\s+.*)?$/i.exec(t);
  // 괄호 안의 by("(made by 이름)")는 제목 형식이 아니다
  return m && !unclosed(m[1] as string) ? { title: m[1] as string, artist: m[2] as string, shape: "by" } : null;
};
// 작품 종류 단어("TVアニメ『작품』"의 앞쪽)
const WORK_KIND_BEFORE = /(?:tv\s*)?(?:アニメ|anime|映画|劇場版|ゲーム|game|ドラマ|drama|movie|film)\s*$/i;
// 제목 끝의 작품 안내("× TVアニメ『작품』")
const WORK_TAIL = /\s*(?:[×x]\s*)?(?:tv\s*)?(?:アニメ|anime|映画|劇場版|ゲーム|ドラマ)\s*『([^』]+)』[^\s「」]*\s*$/i;
// 밈 메들리("100 MEMES in 1 SONG")
const MEME_MEDLEY = /\b\d+\s+(?:[a-z]+\s+){0,2}memes\b|\b\d+\s+\S+\s+in\s+(?:1|one)\s+songs?\b/i;
const KAGI_NOISE = /^(?:\s|\||ミュージックビデオ|music\s*video|official|\bmv\b|m\/v|\bpv\b|video)+/i;
// 「곡」이 있으면 그것이 곡이고(『』는 작품에 많이 쓴다), 바로 앞의 이름이 가수다. 앞에 아무것도 없으면 뒤의 첫 이름
const shapeKagi = (t: string): Split | null => {
  // 중국어 제목은 《곡》이고 「」는 영화 이름에 쓰는 일이 많아 《》를 먼저 본다
  const m = /^(.*?)\s*《\s*(.+?)\s*》/.exec(t) ?? /^(.*?)\s*「\s*(.+?)\s*」/.exec(t) ?? /^(.*?)\s*『\s*(.+?)\s*』/.exec(t);
  if (!m) return null;
  // 작품 종류 바로 뒤의 『』("TVアニメ『작품』")는 작품이다
  if (m[0].endsWith("』") && WORK_KIND_BEFORE.test(m[1] as string)) return null;
  const lead = trim((m[1] as string).replace(ANIME_LEAD, "").replace(/^[∴\s]+/, ""));
  // 뒤의 이름은 영상 종류 표시("ミュージックビデオ", "MV")와 구분자를 건너뛴 첫 이름이고, 괄호 속 구성원은 뗀다.
  // 남은 것이 통째로 버전 표기("-full ver.-")면 이름이 없다(안에서 떼면 "BAND-MAID (Live ver.)"가 "BAND"가 된다)
  const tail = t.slice(m.index + m[0].length).replace(KAGI_NOISE, "");
  const rest = trim(dropVersion(tail)) ? tail : "";
  const after = trim((rest.split(/[\s"'“”]/).find((w) => w.trim()) ?? "").replace(/\s*[(（].*$/, ""));
  return { artist: (lead && !NOT_ARTIST.test(lead) ? lead : null) ?? (after || null), title: m[2] as string, shape: "kagi" };
};
// 따옴표 앞을 가수로 읽어도 되는지 본다. '가수 - 곡 (부제 "말")'처럼 대시 뒤에 열린 괄호 안이면 따옴표 부분은 곡 제목이 아니다
const namesArtist = (before: string) => trim(before).length > 1 && !(/\s[-–—]\s/.test(before) && unclosed(before));
const shapeQuote = (t: string, c: ReadContext): Split | null => {
  // 따옴표로 시작하는 제목("'eight' Acoustic Ver. Live Clip"): 따옴표 안이 곡이고 뒤는 영상 설명이다. 분리 버전 표기만 남긴다
  const head = /^['‘“"](.+?)['’”"](?!\p{L})(?:\s+(.*))?$/u.exec(t);
  if (head && !/^[-–—/|]/.test(head[2] ?? "") && !/['‘’“”"]/.test(head[2] ?? "")) {
    const kept = keptVersionOf(head[2]);
    return { artist: null, title: kept ? `${head[1]} (${kept})` : (head[1] as string), shape: "quote" };
  }
  // 단어 안의 아포스트로피("You’re"), 한 글자 축약("Rock 'n' Roll")은 따옴표가 아니다
  const m = /^(.+?)\s*(?<!\p{L})['‘’“"]\s*(.{2,}?)\s*['‘’”"](?!\p{L})/u.exec(t);
  if (!m || !namesArtist(m[1] as string)) return null;
  // 커버 제목 'VTUBER SINGS! "곡" - 원곡자': 따옴표 뒤 대시 다음이 원곡자이고 앞은 수식어다
  const after = c.cover ? /^\s*[-–—]\s*([^|]+)/.exec(t.slice(m.index + m[0].length))?.[1] : undefined;
  if (after && !VERSION_WORD.test(after) && !NOISE_IN.test(after)) return { artist: after, title: m[2] as string, shape: "quote" };
  // 'Beegie Adair Trio Performs "곡"', "가수의 '곡'": 이름 뒤의 동사와 "의"는 뗀다
  return { artist: trim((m[1] as string).replace(/\s+(?:performs?|plays?|sings?|presents?)$/i, "").replace(/(?<=[가-힣])의$/, "")), title: m[2] as string, shape: "quote" };
};
// "이름、이름", "이름&이름"이 모두 보컬 합성 음원 이름인지 본다
const synthOnly = (side: string) =>
  side
    .split(/\s*[、,&＆・]\s*/)
    .map((part) => trim(part.replace(/\s*[(（[【].*$/, "")))
    .every((part) => VOCAL_SYNTH_NAME.test(part));
// 일본식 "곡 / 가수". 뒤쪽이 보컬 합성 음원이면 가수가 아니고, 뒤쪽만 로마자면 원제와 영제의 쌍이다.
// 슬래시 앞뒤 중 한쪽만 띄웠거나 한글, 한자, 가나에 붙은 것도 나눈다(AC/DC, Beyoncé/JAY-Z, 1/3처럼 라틴 문자나 숫자 사이에 붙은 것은 이름의 일부이고, "w/ 이름"은 함께한 사람이다)
const shapeSlash = (t: string, c: ReadContext): Split | null => {
  const found = /^(.+?)(?:\s+\/\s*|(?<!\bw)\s*\/\s+|(?<=[぀-ヿ一-鿿가-힣])\/|\/(?=[぀-ヿ一-鿿가-힣]))(.+)$/i.exec(masked(t));
  if (!found) return null;
  const m = [found[0], t.slice(0, (found[1] as string).length), t.slice(found[0].length - (found[2] as string).length)];
  const title = m[1] as string;
  const side = splitFeat(m[2] as string).main;
  if (!c.cover && synthOnly(side)) return { artist: null, title, shape: "slash", vocalSynth: true };
  const pair = !c.cover && scriptOf(side) === "latin" && scriptOf(title) !== "latin" && !channelForms(c.channel).some((x) => variants(side).includes(x));
  return pair ? { artist: null, title, shape: "slash", titleAlias: trim(side) } : { artist: m[2] as string, title, shape: "slash" };
};
// "작곡가: 곡"(클래식 제목). 콜론 앞에 " - "가 있으면 "가수 - 곡: 부제"이므로 대시로 나눈다
const shapeColon = (t: string): Split | null => {
  const m = /^([^:：\d][^:：]{1,40})[:：]\s+(.+)$/.exec(t);
  return m && !/\s[-–—]\s/.test(m[1] as string) ? { artist: m[1] as string, title: m[2] as string, shape: "colon" } : null;
};
// "가수 - 곡", "작품 - 곡", 셋 이상이면 채널이나 태그와 같은 세그먼트가 가수
const shapeDash = (t: string, c: ReadContext): Split | null => {
  if (!/\s[-–—]\s/.test(t)) return null;
  // 커버 제목의 수식어뿐인 세그먼트("- Acoustic")는 가수도 곡도 아니다
  const cuts = [...masked(t).matchAll(/\s[-–—]\s/g)].map((m) => m.index);
  if (!cuts.length) return null;
  const pieces = [...cuts, t.length]
    .map((end, i) => t.slice(i ? (cuts[i - 1] as number) + 3 : 0, end))
    .map(trim)
    .filter((p) => p && !(c.cover && ALL_DESC.test(p)));
  // 커버에서는 괄호 안에만 작품 표시가 있는 세그먼트("Vangelis (Chariots Of Fire Soundtrack)")면 괄호 부분만 작품이고 나머지는 가수나 곡이다. 커버가 아니면 곡 이름은 곡 카드가 더 정확하다
  let bracketWork: string | null = null;
  const parts = pieces.map((p) => {
    const v = outsideVersion(p);
    const rest = trim(v.replace(BRACKET, " "));
    if (!c.cover || !rest || !WORK_WORD.test(v)) return p;
    const inner = [...v.matchAll(BRACKET)].find((m) => WORK_WORD.test(m[1] as string))?.[1] ?? "";
    bracketWork ??= trim(inner.replace(WORK_WORD, " ").replace(/\b(?:original|official|from|the|movie|part\s*\d+)\b/gi, " ")) || null;
    return trim(p.replace(BRACKET, (whole, inside: string) => (WORK_WORD.test(inside) ? " " : whole)));
  });
  const withWork = (s: Split): Split => (bracketWork ? { ...s, work: bracketWork } : s);
  const workAt = parts.findIndex((p) => WORK_WORD.test(outsideVersion(p)));
  if (workAt >= 0) {
    const rest = parts.filter((_, i) => i !== workAt).join(" - ");
    const by = /^(.+?)\s+by\s+(.+)$/i.exec(rest);
    return { title: by ? (by[1] as string) : rest, artist: by ? (by[2] as string) : null, shape: "work-dash", work: trim((parts[workAt] as string).replace(WORK_WORD, "").replace(/\boriginal\b/i, "")) || null };
  }
  // 따옴표로 감싼 쪽이 곡이다('"곡" - 가수')
  const quoted = (p: string) => /^["“'‘「『].+["”'’」』]$/.test(p);
  if (parts.length === 2) return withWork(quoted(parts[0] as string) && !quoted(parts[1] as string) ? { artist: parts[1] as string, title: parts[0] as string, shape: "dash", sideKnown: true } : { artist: parts[0] as string, title: parts[1] as string, shape: "dash" });
  if (parts.length === 1) return null;
  const ch = channelForms(c.channel);
  const at = parts.findIndex((p) => same(variants(p), ch) || c.tags.some((tag) => norm(tag).length >= 2 && norm(p) === norm(tag)));
  return withWork(at >= 0 ? { artist: parts[at] as string, title: parts.find((_, i) => i !== at) ?? null, shape: "many-named" } : { artist: null, title: t, shape: "many" });
};
// "채널이름-곡": 채널 이름 뒤에 띄어 쓰지 않은 대시
const shapeChannelDash = (t: string, c: ReadContext): Split | null => {
  const m = /^(.+?)\s*[-–]\s*(.+)$/.exec(t);
  return m && variants(m[1] as string).some((v) => channelForms(c.channel).includes(v)) ? { artist: m[1] as string, title: m[2] as string, shape: "dash" } : null;
};
const SHAPES = [shapeMv, shapeBy, shapeKagi, shapeQuote, shapeSlash, shapeColon, shapeDash, shapeChannelDash];

// 제목 형식으로 나눈다. "가수 - 곡 / 영제"는 영제를 뗀 앞쪽을 다시 나눈다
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

// "곡 - 가수" 순서("곡 - 가수 / 영제"도): 앞쪽이 채널과 다르고 뒤쪽이 채널과 같으면 뒤집는다
function swapIfReversed(out: TitleRead, channel: string | null) {
  if (!out.artists.length || !out.title || (out.shape !== "dash" && out.shape !== "slash")) return;
  const ch = channelForms(channel);
  if (same(nameForms(out.artists[0] as string, out.artistAliases), ch) || !variants(out.title).some((v) => ch.includes(v))) return;
  const artist = out.title;
  out.title = out.artists.join(", ");
  out.artists = [artist];
  out.artistAliases = [];
}

// 맨 앞의 [이름]: 채널 이름이면 가수다(【가수】곡 꼴이면 그 이름을 반환한다). 작품으로는 해석하지 않는다(가수, 보컬 합성 음원, 作業用BGM 같은 설명 문구가 대부분이다)
function leadTag(tag: string | null, channel: string | null): string | null {
  if (!tag || VOCAL_SYNTH.test(tag)) return null;
  return variants(tag).some((v) => channelForms(channel).includes(v)) ? tag : null;
}

/** 영상 제목을 가수와 곡으로 파싱한다. cover: 커버 표시가 있는 영상(뒤쪽 세그먼트가 부른 사람이다) */
function readTitle(rawTitle: string, channel: string | null, { cover = false, tags = [] as string[] } = {}): TitleRead {
  const out: TitleRead = { artists: [], artistAliases: [], featured: [], title: null, titleAliases: [], work: null, original: null, vocalSynth: false, performers: [], guessedPerformers: [], sideKnown: false, shape: "none" };
  const cleaned = cleanTitle(rawTitle, channel, cover, out);
  const t = dropChannelSegments(cutWorkTail(cleaned.t, out), channel);
  const context: ReadContext = { raw: rawTitle, channel, cover, tags };
  const split = splitOf(t, context);
  out.shape = split.shape;
  if (split.work) out.work = split.work;
  if (split.titleAlias) out.titleAliases.push(split.titleAlias);
  out.vocalSynth ||= Boolean(split.vocalSynth);
  out.sideKnown ||= Boolean(split.sideKnown);
  // "X가 부른 '곡'"의 앞쪽은 가수가 아니라 부른 사람 소개다
  const read = /부(?:른|르는)[.…]*$/.test(trim(split.artist)) ? null : (split.artist ?? leadTag(cleaned.lead, channel));
  const artist = cover ? coverSides(split, read, channel, out) : read;
  putTitle(out, split.title, cover);
  if (artist) {
    const af = splitFeat(artist);
    out.featured.push(...af.feat);
    const names = splitArtists(af.main).map((a) => nameAndAliases(a));
    out.artists = names.map((a) => a.name).filter(Boolean);
    out.artistAliases = names.flatMap((a) => a.aliases);
  }
  swapIfReversed(out, channel);
  tailBracketSong(out, rawTitle, channel);
  bgmSlashSong(out, rawTitle);
  out.titleAliases = [...new Set(out.titleAliases.filter((a) => a && a !== out.title))];
  return out;
}

// 제목 끝의 "× TVアニメ『작품』" 같은 작품 안내는 곡이 아니라 작품이다. 작품은 out.work에 넣고 뗀 제목을 반환한다
function cutWorkTail(text: string, out: TitleRead): string {
  const m = WORK_TAIL.exec(text);
  if (!m || !trim(text.slice(0, m.index))) return text;
  out.work = trim(m[1]);
  return text.slice(0, m.index);
}

// "배경음악 설명 문구 // 곡": 앞쪽이 배경음악 라이브러리의 설명이면 뒤쪽이 곡이다
function bgmSlashSong(out: TitleRead, rawTitle: string): void {
  const slashes = rawTitle.split(/\s\/\/\s/);
  if (slashes.length !== 2 || !BGM_DESC.test(slashes[0] as string) || BGM_DESC.test(slashes[1] as string)) return;
  out.title = trim(slashes[1]);
  out.artists = [];
}

const BGM_DESC = /\b(?:background\s+music|bgm|music\s+for\s+(?:videos?|vlogs?|youtube|creators)|royalty[- ]free|no\s+copyright|copyright[- ]free)\b/i;
// 파싱한 곡 제목이 문장("리코더로 불어봤습니다")이나 보컬 합성 음원 이름뿐이면 끝의 【곡】이 곡이다
const SENTENCE_END = /(?:습니다|봤다|봤어요|해봄|했다|했어요|てみた|てみました|ました)\s*$/;
function tailBracketSong(out: TitleRead, rawTitle: string, channel: string | null): void {
  const title = trim(out.title);
  const synthOnly = VOCAL_SYNTH.test(title) && !trim(title.replace(VOCAL_SYNTH, "").replace(/[(（][^)）]*[)）]/g, ""));
  if (!title || !(SENTENCE_END.test(title) || synthOnly)) return;
  const inner = trim(/【([^】]+)】\s*(?:#.*)?$/.exec(rawTitle)?.[1]);
  if (!inner || NOISE_IN.test(inner) || VERSION_WORD.test(inner) || VOCAL_SYNTH.test(inner) || COVER.test(inner) || variants(inner).some((v) => channelForms(channel).includes(v))) return;
  out.title = inner;
}

// 커버 제목에서 원곡자를 추출하고 부른 사람 쪽 이름을 반환한다. split.title을 바꿀 수 있다
function coverSides(split: Split, artist: string | null, channel: string | null, out: TitleRead): string | null {
  // 커버 제목의 「곡 / 원곡자」 형식
  const kagi = split.shape === "kagi" ? /^(.+?)\s*\/\s*(.+)$/.exec(split.title ?? "") : null;
  if (kagi) {
    split.title = kagi[1] as string;
    out.original ??= trim(kagi[2]);
  }
  // 커버 제목의 "곡 / 원곡자 - 부른 사람": 채널과 같은 쪽이 부른 사람이다
  const sides = artist && /\s[-–—]\s/.test(artist) ? artist.split(/\s[-–—]\s/).map(trim) : [];
  const own = sides.findIndex((side) => same(variants(side), channelForms(channel)));
  if (own < 0) return artist;
  out.original ??= sides.filter((_, i) => i !== own).join(", ") || null;
  return sides[own] as string;
}

// 곡 제목: feat. 떼기, 괄호의 다른 표기는 별칭(버전 표기는 제목에 남긴다)
function putTitle(out: TitleRead, title: string | null, cover: boolean): void {
  const tf = splitFeat(title ?? "");
  out.featured.push(...tf.feat);
  // 곡 제목은 괄호 속 표기만 별칭으로 본다(문자 체계로 나누는 것은 사람 이름에만 맞다)
  const tn = nameAndAliases(tf.main.replace(/^["“”'‘’]+|["“”'‘’]+$/g, ""), { scripts: false });
  const name = tn.name.replace(/^["“”'‘’]+|["“”'‘’]+$/g, "");
  // 커버 제목 앞의 해시태그 표시("#곡")는 뗀다. 커버가 아닌 곡은 이름에 붙은 것일 수 있다(#SELFIE)
  out.title = trim(cover ? name.replace(/^#(?=\p{L})/u, "") : name) || trim(tf.main) || null;
  out.titleAliases.push(...tn.aliases);
}

// 방송을 잘라 낸 클립. 노래가 든 클립(歌枠切り抜き, 歌ってみた)은 제외한다
const STREAM_CLIP = /切り抜き|키리누키/;
const SUNG = /歌|노래|sing|song|cover|カバー|커버/i;
// 음악이 아닌 영상(게임 시네마틱, 예고편, YTP). 음악을 가리키는 말이 함께 있으면 영상으로 보지 않는다(트레일러 음악, 시네마틱 배경음악)
const VIDEO_ONLY = /\bcinematic\b|\btrailer\b|\bteaser\b|\bytp\b|youtube\s*poop|시네마틱|예고편|트레일러|ティザー|トレーラー|紹介動画|予告/i;
const MUSIC_WORD = /\bmusic\b|\bsongs?\b|\btheme\b|\bo\.?s\.?t\b|\bbgm\b|sound\s?track|노래|음악|主題歌|挿入歌|楽曲/i;
// 악기로 연주한 영상(리코더, 피아노, 계산기). 커버 표시가 없어도 연주한 사람의 커버다
const PLAYED =
  /(?:리코더|피아노|기타|계산기|오카리나|칼림바|하모니카|바이올린|첼로|오케스트라|오르골|recorder|piano|calculator|ocarina|kalimba|harmonica|violin|cello|orchestral|orchestra|music\s?box|big\s+band|オーケストラ|オルゴール)\s*(?:로|으로)?\s*(?:연주|편곡|쳐\s?(?:보았|봤)|불어\s?(?:보았|봤)|커버|버전|cover\b|ver(?:sion)?\b|arrangement\b|アレンジ)|연주해\s?(?:보았|봤)|演奏してみた|弾いてみた|吹いてみた|\bplayed\s+on\s+(?:a\s+)?(?:\w+\s+)?(?:recorder|piano|calculator|ocarina|kalimba)\b/i;

/**
 * 표시는 제목과 설명란 앞부분, 크레딧 줄에서만 찾는다. 태그는 공식 영상에도 cover, nightcore가 붙어 있어 보지 않는다.
 * coverTitle: 커버 표시가 제목에 있다(설명란의 원곡 줄만으로 커버로 판정된 것과 구분한다), sungBy: 커버로 볼 근거가 제목의 "X가 부른"뿐이다, video: 음악이 아닌 영상 표시, played: 악기 연주 표시, dance: 춤 영상 표시(음원은 원곡이다), aiTitle: AI 곡 표시가 제목에 있다
 */
type Marks = { cover: boolean; coverTitle: boolean; sungBy: boolean; video: boolean; played: boolean; dance: boolean; aiTitle: boolean; derived: boolean; remix: boolean; ai: boolean; soundOnly: boolean; compilation: boolean; album: boolean; notASong: boolean; vocalSynth: boolean };

// 설명란 앞부분의 커버 표시: 커버 해시태그, 원곡 줄
const coverInHead = (head: string) => COVER_TAG.test(head) || ORIGINAL_LINE.test(head);
// 제목의 "X가 부른"(다른 커버 표시가 있으면 보지 않는다)
const sungByTitle = (t: string, marked: boolean) => !marked && (SUNG_DESC.test(t) || SUNG_OTHER.test(t));
// 설명란 앞부분의 Vocal 줄과 Original 줄
const coverCredits = (head: string) => /^\s*vocal[^:\n]{0,20}[:：]/im.test(head) && /^\s*original[^:\n]{0,10}[:：]/im.test(head);

function marksOf(title: string, description: string): Marks {
  const t = String(title).normalize("NFKC");
  const head = String(description).slice(0, 1000);
  const marked = COVER.test(danceOut(t)) || VTUBER_SINGS.test(t);
  const sungBy = sungByTitle(t, marked);
  const coverTitle = marked || sungBy;
  const dance = danceVideo(t);
  return {
    cover: coverTitle || coverInHead(head) || coverCredits(head),
    coverTitle,
    sungBy: sungBy && !coverInHead(head),
    // 커버나 연주 표시와 함께 쓴 cinematic("Cinematic Orchestral Cover")은 곡의 수식어다
    video: VIDEO_ONLY.test(t) && !MUSIC_WORD.test(t) && !coverTitle && !PLAYED.test(t),
    played: PLAYED.test(t),
    aiTitle: AI.test(t),
    derived: DERIVED.test(t),
    remix: REMIX.test(t),
    ai: AI.test(`${t}\n${head}`),
    soundOnly: SOUND_ONLY.test(t) || dance,
    dance,
    compilation: COMPILATION.test(t) || MEME_MEDLEY.test(t) || /\bmost\s+view(?:ed|s)?\b/i.test(t),
    album: ALBUM.test(t),
    notASong: NOT_A_SONG.test(t) || (STREAM_CLIP.test(t) && !SUNG.test(t)),
    vocalSynth: VOCAL_SYNTH.test(t) || VOCAL_SYNTH.test(head.slice(0, 400)),
  };
}

// 앨범 챕터 제목 앞의 곡 번호("01. ", "1) ", "03 - "). 구두점이 없는 숫자("7 Rings")는 곡 이름이라 두고, 숫자로만 된 제목도 둔다
const TRACK_NO = /^\s*\d{1,3}\s*[.)\]:-]\s*(?=\S)/;

// 챕터 제목 끝의 타임스탬프("곡 03:15", "곡 (1:02:03)")
const TRAILING_TIME = /(?<=\S)\s+[([]?\d{1,2}:\d{2}(?::\d{2})?[)\]]?\s*$/;

// 구두점 없는 곡 번호("01 새벽"). 챕터 대부분이 이어지는 번호로 시작할 때만 뗀다
const BARE_TRACK_NO = /^\s*\d{1,3}\s+(?=\S)/;

/** 앨범 통째 영상의 챕터 제목에서 앞의 곡 번호와 끝의 타임스탬프를 뗀 곡 이름. numbered: 챕터 대부분이 이어지는 번호로 시작해 구두점 없는 번호도 뗀다 */
const chapterSongOf = (title: string, numbered = false) => {
  const song = title.replace(TRAILING_TIME, "").replace(TRACK_NO, "");
  return (numbered ? song.replace(BARE_TRACK_NO, "") : song).trim();
};

export { ALBUM, DERIVED, KEPT_VERSION, nameKey, readTitle, cleanRecordingTitle, marksOf, nameAndAliases, splitArtists, splitFeat, cleanChannel, channelArtist, channelParts, isAlias, channelForms, nameForms, variants, same, norm, trim, stripVersion, withoutEcho, withoutVideoTail, mergeTitle, keptVersionOf, keptVersionsOf, chapterSongOf, romaji, VOCAL_SYNTH, COVER_DESC, WORK_WORD, MUSIC_WORD };
export type { TitleRead, Marks };
